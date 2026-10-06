// tests/api/chat.test.mjs
//
// Endpoint tests for functions/api/chat.js: provider calls (stubbed - no
// real AI is contacted), KEY ISOLATION, read-only conversations, history,
// titles, and rate-limit snapshots.

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as signup from "../../functions/api/auth/signup.js";
import * as save from "../../functions/api/keys/save.js";
import * as keysDelete from "../../functions/api/keys/delete.js";
import * as create from "../../functions/api/conversations/create.js";
import * as get from "../../functions/api/conversations/get.js";
import * as chat from "../../functions/api/chat.js";
import { createEnv, createClient, signupAndLogin, stubProviders } from "../helpers.mjs";

let env, client, stub, keyA, keyB;
beforeEach(async () => {
  env = createEnv();
  client = createClient(env);
  stub = stubProviders();
  await signupAndLogin(client, signup, "dan");
  keyA = (await client.post(save, { provider: "gemini", apiKey: "ACCOUNT-A" })).body.key;
  keyB = (await client.post(save, { provider: "gemini", apiKey: "ACCOUNT-B" })).body.key;
});
afterEach(() => stub.restore());

const newConversation = async (keyId) => (await client.post(create, { agentId: "gemini", keyId })).body.conversationId;

describe("basics", () => {
  it("dummy echoes without login", async () => {
    const res = await createClient(env).post(chat, { agentId: "dummy", message: "hello" });
    assert.equal(res.body.text, "Echo: hello");
    assert.equal(stub.calls.length, 0);
  });

  it("validates input", async () => {
    assert.equal((await client.post(chat, { agentId: "gemini" })).status, 400);
    assert.equal((await client.post(chat, { agentId: "nope", message: "x" })).status, 400);
    assert.equal((await createClient(env).post(chat, { agentId: "gemini", message: "x" })).status, 401);
  });

  it("explains when no key is saved for the provider", async () => {
    const res = await client.post(chat, { agentId: "openai", message: "x" });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /No openai API key/);
  });
});

describe("key isolation", () => {
  it("a conversation is only ever sent with its own key", async () => {
    const id = await newConversation(keyA.id);
    await client.post(chat, { agentId: "gemini", message: "secret about A", conversationId: id, keyId: keyA.id });

    const refused = await client.post(chat, { agentId: "gemini", message: "now on B", conversationId: id, keyId: keyB.id });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /different API key/);
    assert.ok(stub.calls.every((c) => c.apiKey === "ACCOUNT-A"), "key B must never receive A's history");
  });

  it("without keyId the conversation's own key is used, with the full history", async () => {
    const id = await newConversation(keyB.id);
    await client.post(chat, { agentId: "gemini", message: "one", conversationId: id });
    const res = await client.post(chat, { agentId: "gemini", message: "two", conversationId: id });
    assert.equal(res.body.keyId, keyB.id);
    const last = stub.calls.at(-1);
    assert.equal(last.apiKey, "ACCOUNT-B");
    assert.equal(last.body.contents.length, 3); // user, model, user
  });

  it("a conversation whose key was removed is read-only (409)", async () => {
    const id = await newConversation(keyA.id);
    await client.post(keysDelete, { keyId: keyA.id });
    const res = await client.post(chat, { agentId: "gemini", message: "x", conversationId: id });
    assert.equal(res.status, 409);
    assert.equal(res.body.readOnly, true);
    assert.equal(stub.calls.length, 0);
  });

  it("an older multi-key record is pinned to its key on save", async () => {
    const id = await newConversation(keyA.id);
    const raw = JSON.parse(await env.USERS_KV.get(`conversation:${id}`));
    delete raw.keyId;
    raw.keyIds = [keyA.id]; // shape from before key isolation
    await env.USERS_KV.put(`conversation:${id}`, JSON.stringify(raw));
    await client.post(chat, { agentId: "gemini", message: "x", conversationId: id });
    const saved = JSON.parse(await env.USERS_KV.get(`conversation:${id}`));
    assert.equal(saved.keyId, keyA.id);
    assert.equal(saved.keyIds, undefined);
  });
});

describe("conversation rules", () => {
  it("rejects another agent and other users' conversations", async () => {
    const id = await newConversation(keyA.id);
    assert.equal((await client.post(chat, { agentId: "dummy", message: "x", conversationId: id })).status, 400);
    const intruder = createClient(env);
    await signupAndLogin(intruder, signup, "mallory");
    assert.equal((await intruder.post(chat, { agentId: "gemini", message: "x", conversationId: id })).status, 403);
    assert.equal((await client.post(chat, { agentId: "gemini", message: "x", conversationId: "missing" })).status, 404);
  });

  it("saves both turns, tags the reply with its key, and builds a plain-text title", async () => {
    const id = await newConversation(keyA.id);
    await client.post(chat, { agentId: "gemini", message: "**Bold** title with my_var\n- item", conversationId: id });
    const { conversation } = (await client.get(get, `id=${id}`)).body;
    assert.equal(conversation.messages.length, 2);
    assert.equal(conversation.messages[1].keyId, keyA.id);
    assert.equal(conversation.title, "Bold title with my_var item");
  });

  it("does not save anything when the provider fails", async () => {
    const id = await newConversation(keyA.id);
    stub.providers.gemini = () => stub.json(400, { error: { message: "API key not valid" } });
    const res = await client.post(chat, { agentId: "gemini", message: "x", conversationId: id });
    assert.equal(res.body.success, false);
    assert.equal(res.body.error, "API key not valid");
    assert.equal((await client.get(get, `id=${id}`)).body.conversation.messages.length, 0);
  });
});

describe("usage limits", () => {
  it("passes OpenAI rate-limit headers through as `limits`", async () => {
    const key = (await client.post(save, { provider: "openai", apiKey: "OAI" })).body.key;
    stub.providers.openai = () => stub.json(200, { choices: [{ message: { content: "hi" } }] }, {
      "x-ratelimit-limit-requests": "500", "x-ratelimit-remaining-requests": "497", "x-ratelimit-reset-requests": "1s",
    });
    const res = await client.post(chat, { agentId: "openai", message: "x", keyId: key.id });
    assert.equal(res.body.limits.provider, "openai");
    assert.equal(res.body.limits.requests.remaining, 497);
  });

  it("turns a Gemini daily-quota 429 into a readable error + snapshot", async () => {
    stub.providers.gemini = () => stub.json(429, { error: { code: 429, details: [
      { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{
        quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
        quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaValue: "250" }] },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "42s" }] } });
    const res = await client.post(chat, { agentId: "gemini", message: "x", keyId: keyA.id });
    assert.equal(res.body.success, false);
    assert.match(res.body.error, /daily limit reached \(250 requests\).*midnight Pacific/);
    assert.equal(res.body.limits.exhausted.scope, "day");
  });
});
