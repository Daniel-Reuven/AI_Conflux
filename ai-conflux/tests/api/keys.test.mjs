// tests/api/keys.test.mjs
//
// Endpoint tests for functions/api/keys/*: save (add/update), list, delete
// (delete conversations vs keep them read-only).

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as signup from "../../functions/api/auth/signup.js";
import * as save from "../../functions/api/keys/save.js";
import * as list from "../../functions/api/keys/list.js";
import * as del from "../../functions/api/keys/delete.js";
import * as convCreate from "../../functions/api/conversations/create.js";
import * as convGet from "../../functions/api/conversations/get.js";
import { createEnv, createClient, signupAndLogin } from "../helpers.mjs";

let env, client;
beforeEach(async () => { env = createEnv(); client = createClient(env); await signupAndLogin(client, signup); });

describe("POST /api/keys/save", () => {
  it("requires login", async () => {
    assert.equal((await createClient(env).post(save, { provider: "gemini", apiKey: "K" })).status, 401);
  });

  it("adds several keys per provider with numbered default labels", async () => {
    const a = await client.post(save, { provider: "gemini", apiKey: "K1" });
    const b = await client.post(save, { provider: "gemini", apiKey: "K2", label: "Work" });
    const c = await client.post(save, { provider: "gemini", apiKey: "K3" });
    assert.equal(a.body.key.label, "Gemini key");
    assert.equal(b.body.key.label, "Work");
    assert.equal(c.body.key.label, "Gemini key 3");
    assert.equal(a.body.key.secret, undefined);
  });

  it("validates input", async () => {
    assert.equal((await client.post(save, { provider: "nope", apiKey: "K" })).status, 400);
    assert.equal((await client.post(save, { provider: "gemini" })).status, 400);
    assert.equal((await client.post(save, { keyId: "missing", label: "x" })).status, 404);
  });

  it("renames and replaces a key without changing its id", async () => {
    const { key } = (await client.post(save, { provider: "claude", apiKey: "K1" })).body;
    const renamed = await client.post(save, { keyId: key.id, label: "Team" });
    assert.equal(renamed.body.key.label, "Team");
    const replaced = await client.post(save, { keyId: key.id, apiKey: "K2", workspaceId: "ws_1" });
    assert.equal(replaced.body.key.id, key.id);
    assert.equal(replaced.body.key.hasWorkspaceId, true);
    assert.equal((await client.post(save, { keyId: key.id })).status, 400); // nothing to update
  });

  it("caps the number of keys at 20", async () => {
    for (let i = 0; i < 20; i++) await client.post(save, { provider: "openai", apiKey: `K${i}` });
    assert.equal((await client.post(save, { provider: "openai", apiKey: "K21" })).status, 400);
  });
});

describe("GET /api/keys/list", () => {
  it("never returns secrets and counts conversations per key", async () => {
    const a = (await client.post(save, { provider: "gemini", apiKey: "SECRET-A" })).body.key;
    const b = (await client.post(save, { provider: "gemini", apiKey: "SECRET-B" })).body.key;
    await client.post(convCreate, { agentId: "gemini", keyId: a.id });
    await client.post(convCreate, { agentId: "gemini", keyId: a.id });
    const res = await client.get(list);
    assert.ok(!JSON.stringify(res.body).includes("SECRET"));
    assert.ok(!JSON.stringify(res.body).includes("secret"));
    assert.equal(res.body.keys.find((k) => k.id === a.id).conversationCount, 2);
    assert.equal(res.body.keys.find((k) => k.id === b.id).conversationCount, 0);
    assert.deepEqual(res.body.providers, ["gemini"]);
  });
});

describe("POST /api/keys/delete", () => {
  let key, conv;
  beforeEach(async () => {
    key = (await client.post(save, { provider: "gemini", apiKey: "K1" })).body.key;
    conv = (await client.post(convCreate, { agentId: "gemini", keyId: key.id })).body;
  });

  it("deleteConversations: true removes the key and its conversations", async () => {
    const res = await client.post(del, { keyId: key.id, deleteConversations: true });
    assert.deepEqual(res.body.deletedConversationIds, [conv.conversationId]);
    assert.equal(await env.USERS_KV.get(`conversation:${conv.conversationId}`), null);
  });

  it("otherwise keeps the conversations read-only", async () => {
    const res = await client.post(del, { keyId: key.id });
    assert.equal(res.body.readOnlyConversations, 1);
    const got = await client.get(convGet, `id=${conv.conversationId}`);
    assert.equal(got.body.conversation.readOnly, true);
  });

  it("is a no-op for unknown keys and needs a keyId", async () => {
    assert.equal((await client.post(del, { keyId: "missing" })).body.deleted, false);
    assert.equal((await client.post(del, {})).status, 400);
  });

  it("legacy { provider } body removes all keys of that provider", async () => {
    await client.post(save, { provider: "gemini", apiKey: "K2" });
    const res = await client.post(del, { provider: "gemini" });
    assert.equal(res.body.deletedKeyIds.length, 2);
  });
});
