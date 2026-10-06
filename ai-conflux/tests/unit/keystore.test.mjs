// tests/unit/keystore.test.mjs
//
// Unit tests for functions/_keys/keystore.js - the key storage format,
// migration of older data, and KEY ISOLATION (which key owns a conversation).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  loadKeyStore, saveKeyStore, cleanLabel, defaultLabel, resolveConversationKey, legacyKeyId,
} from "../../functions/_keys/keystore.js";
import { createEnv } from "../helpers.mjs";

describe("loadKeyStore", () => {
  it("returns an empty v2 store for a new user", async () => {
    assert.deepEqual(await loadKeyStore(createEnv(), "u1"), { v: 2, keys: [] });
  });

  it("migrates the old one-key-per-provider format in memory", async () => {
    const env = createEnv();
    await env.USERS_KV.put("userkeys:u1", JSON.stringify({ gemini: "iv:ct", bogus: "x" }));
    const store = await loadKeyStore(env, "u1");
    assert.equal(store.keys.length, 1);
    assert.equal(store.keys[0].id, "legacy-gemini");
    assert.equal(store.keys[0].label, "Gemini key");
  });

  it("saves in v2 format", async () => {
    const env = createEnv();
    await saveKeyStore(env, "u1", { keys: [{ id: "k1", provider: "openai" }] });
    assert.deepEqual(JSON.parse(await env.USERS_KV.get("userkeys:u1")), { v: 2, keys: [{ id: "k1", provider: "openai" }] });
  });
});

describe("labels", () => {
  it("cleans user labels", () => {
    assert.equal(cleanLabel("  Work\u0007 key  "), "Work key");
    assert.equal(cleanLabel("x".repeat(60)).length, 40);
    assert.equal(cleanLabel(42), "");
  });

  it("numbers default labels per provider", () => {
    assert.equal(defaultLabel("gemini", []), "Gemini key");
    assert.equal(defaultLabel("gemini", [{ provider: "gemini" }, { provider: "openai" }]), "Gemini key 2");
  });
});

describe("resolveConversationKey (key isolation)", () => {
  const store = { keys: [{ id: "A", provider: "gemini" }, { id: "B", provider: "gemini" }, { id: legacyKeyId("gemini"), provider: "gemini" }] };

  it("uses an explicit keyId", () => {
    assert.deepEqual(resolveConversationKey({ agentId: "gemini", keyId: "B" }, store), { keyId: "B", readOnly: false });
  });

  it("is read-only when the owning key no longer exists", () => {
    assert.deepEqual(resolveConversationKey({ agentId: "gemini", keyId: "gone" }, store), { keyId: "gone", readOnly: true });
  });

  it("never treats another provider's key as the owner", () => {
    assert.equal(resolveConversationKey({ agentId: "openai", keyId: "A" }, store).readOnly, true);
  });

  it("maps single-key-era conversations to the legacy key", () => {
    assert.deepEqual(resolveConversationKey({ agentId: "gemini" }, store), { keyId: "legacy-gemini", readOnly: false });
  });

  it("maps multi-key-era keyIds to the most recent key that still exists", () => {
    assert.equal(resolveConversationKey({ agentId: "gemini", keyIds: ["A", "gone"] }, store).keyId, "A");
    assert.deepEqual(resolveConversationKey({ agentId: "gemini", keyIds: ["gone1", "gone2"] }, store), { keyId: "gone1", readOnly: true });
  });

  it("gives dummy conversations no key", () => {
    assert.deepEqual(resolveConversationKey({ agentId: "dummy" }, store), { keyId: null, readOnly: false });
  });
});
