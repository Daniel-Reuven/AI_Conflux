// tests/api/conversations.test.mjs
//
// Endpoint tests for functions/api/conversations/*: create (key required),
// list (per key + archived read-only), get, delete, and ownership checks.

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as signup from "../../functions/api/auth/signup.js";
import * as save from "../../functions/api/keys/save.js";
import * as keysDelete from "../../functions/api/keys/delete.js";
import * as create from "../../functions/api/conversations/create.js";
import * as list from "../../functions/api/conversations/list.js";
import * as get from "../../functions/api/conversations/get.js";
import * as del from "../../functions/api/conversations/delete.js";
import { createEnv, createClient, signupAndLogin } from "../helpers.mjs";

let env, client, keyA, keyB;
beforeEach(async () => {
  env = createEnv();
  client = createClient(env);
  await signupAndLogin(client, signup, "dan");
  keyA = (await client.post(save, { provider: "gemini", apiKey: "A", label: "A" })).body.key;
  keyB = (await client.post(save, { provider: "gemini", apiKey: "B", label: "B" })).body.key;
});

describe("POST /api/conversations/create", () => {
  it("binds a conversation to exactly one key of the right provider", async () => {
    const res = await client.post(create, { agentId: "gemini", keyId: keyA.id });
    assert.equal(res.status, 200);
    assert.equal(res.body.keyId, keyA.id);
    assert.equal(JSON.parse(await env.USERS_KV.get(`conversation:${res.body.conversationId}`)).keyId, keyA.id);
  });

  it("rejects a missing key, another provider's key, or an unknown agent", async () => {
    assert.equal((await client.post(create, { agentId: "gemini" })).status, 400);
    assert.equal((await client.post(create, { agentId: "openai", keyId: keyA.id })).status, 400);
    assert.equal((await client.post(create, { agentId: "nope" })).status, 400);
  });

  it("dummy conversations need no key", async () => {
    const res = await client.post(create, { agentId: "dummy" });
    assert.equal(res.status, 200);
    assert.equal(res.body.keyId, null);
  });
});

describe("GET /api/conversations/list", () => {
  it("separates conversations per key and adds read-only ones as archived", async () => {
    const a = (await client.post(create, { agentId: "gemini", keyId: keyA.id })).body;
    const b = (await client.post(create, { agentId: "gemini", keyId: keyB.id })).body;
    let res = await client.get(list, `agentId=gemini&keyId=${keyA.id}`);
    assert.deepEqual(res.body.conversations.map((c) => c.conversationId), [a.conversationId]);

    await client.post(keysDelete, { keyId: keyB.id }); // keep B's conversation read-only
    res = await client.get(list, `agentId=gemini&keyId=${keyA.id}`);
    const archived = res.body.conversations.find((c) => c.conversationId === b.conversationId);
    assert.equal(archived.readOnly, true);
  });

  it("filters by agent", async () => {
    await client.post(create, { agentId: "gemini", keyId: keyA.id });
    await client.post(create, { agentId: "dummy" });
    const res = await client.get(list, "agentId=dummy");
    assert.equal(res.body.conversations.length, 1);
    assert.equal(res.body.conversations[0].agentId, "dummy");
  });
});

describe("GET /api/conversations/get + POST /api/conversations/delete", () => {
  it("returns the conversation with its key, 404 if missing", async () => {
    const c = (await client.post(create, { agentId: "gemini", keyId: keyA.id })).body;
    const res = await client.get(get, `id=${c.conversationId}`);
    assert.equal(res.body.conversation.keyId, keyA.id);
    assert.equal(res.body.conversation.readOnly, false);
    assert.equal((await client.get(get, "id=missing")).status, 404);
    assert.equal((await client.get(get, "")).status, 400);
  });

  it("another user can neither read nor delete it (403)", async () => {
    const c = (await client.post(create, { agentId: "gemini", keyId: keyA.id })).body;
    const intruder = createClient(env);
    await signupAndLogin(intruder, signup, "mallory");
    assert.equal((await intruder.get(get, `id=${c.conversationId}`)).status, 403);
    assert.equal((await intruder.post(del, { conversationId: c.conversationId })).status, 403);
    assert.notEqual(await env.USERS_KV.get(`conversation:${c.conversationId}`), null);
  });

  it("delete removes the conversation and its sidebar entry", async () => {
    const c = (await client.post(create, { agentId: "dummy" })).body;
    const res = await client.post(del, { conversationId: c.conversationId });
    assert.equal(res.body.deleted, true);
    assert.equal(await env.USERS_KV.get(`conversation:${c.conversationId}`), null);
    assert.equal((await client.get(list, "agentId=dummy")).body.conversations.length, 0);
  });
});
