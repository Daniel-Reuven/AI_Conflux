// tests/unit/crypto.test.mjs
//
// Unit tests for the security helpers in functions/_auth/:
//   crypto.js     - PBKDF2 password hashing
//   session.js    - HMAC-signed session tokens
//   encryption.js - AES-GCM encryption of stored API keys
// Replaces the old public /api/test-crypto route (removed).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "../../functions/_auth/crypto.js";
import { createSessionToken, verifySessionToken } from "../../functions/_auth/session.js";
import { encryptSecret, decryptSecret } from "../../functions/_auth/encryption.js";
import { randomHex } from "../helpers.mjs";

describe("password hashing (PBKDF2)", () => {
  it("verifies the correct password and rejects a wrong one", async () => {
    const { hash, salt } = await hashPassword("correct-horse-battery-staple");
    assert.equal(await verifyPassword("correct-horse-battery-staple", hash, salt), true);
    assert.equal(await verifyPassword("wrong-password", hash, salt), false);
  });

  it("never stores the password itself, and salts each hash differently", async () => {
    const a = await hashPassword("same-password");
    const b = await hashPassword("same-password");
    assert.ok(!a.hash.includes("same-password"));
    assert.notEqual(a.salt, b.salt);
    assert.notEqual(a.hash, b.hash);
  });
});

describe("session tokens (HMAC-SHA256)", () => {
  const secret = randomHex(32);

  it("round-trips the payload", async () => {
    const token = await createSessionToken({ userId: "u1", username: "dan" }, secret);
    assert.deepEqual(await verifySessionToken(token, secret), { userId: "u1", username: "dan" });
  });

  it("rejects a tampered token", async () => {
    const token = await createSessionToken({ userId: "u1", username: "dan" }, secret);
    assert.equal(await verifySessionToken(token.slice(0, -2) + "00", secret), null);
    const forgedPayload = btoa(JSON.stringify({ userId: "admin", username: "admin" }));
    assert.equal(await verifySessionToken(`${forgedPayload}.${token.split(".")[1]}`, secret), null);
  });

  it("rejects a token signed with another secret", async () => {
    const token = await createSessionToken({ userId: "u1", username: "dan" }, randomHex(32));
    assert.equal(await verifySessionToken(token, secret), null);
  });
});

describe("API key encryption (AES-256-GCM)", () => {
  const key = randomHex(32);

  it("round-trips a secret", async () => {
    const stored = await encryptSecret("sk-test-123", key);
    assert.ok(!stored.includes("sk-test-123"));
    assert.equal(await decryptSecret(stored, key), "sk-test-123");
  });

  it("uses a fresh random IV every time", async () => {
    const a = await encryptSecret("same-key", key);
    const b = await encryptSecret("same-key", key);
    assert.notEqual(a, b);
    assert.notEqual(a.split(":")[0], b.split(":")[0]);
  });

  it("detects tampering and wrong keys (decryption fails)", async () => {
    const stored = await encryptSecret("sk-test-123", key);
    const [iv, ct] = stored.split(":");
    const flipped = ct[0] === "A" ? "B" + ct.slice(1) : "A" + ct.slice(1);
    await assert.rejects(decryptSecret(`${iv}:${flipped}`, key));
    await assert.rejects(decryptSecret(stored, randomHex(32)));
  });
});
