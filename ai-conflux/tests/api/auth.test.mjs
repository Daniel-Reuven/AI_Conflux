// tests/api/auth.test.mjs
//
// Endpoint tests for functions/api/auth/*: signup (incl. Terms consent),
// login, me, logout, delete-account - against a fake in-memory KV.

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as signup from "../../functions/api/auth/signup.js";
import * as login from "../../functions/api/auth/login.js";
import * as me from "../../functions/api/auth/me.js";
import * as logout from "../../functions/api/auth/logout.js";
import * as deleteAccount from "../../functions/api/auth/delete-account.js";
import * as keysSave from "../../functions/api/keys/save.js";
import * as convCreate from "../../functions/api/conversations/create.js";
import { createEnv, createClient, signupAndLogin } from "../helpers.mjs";

let env, client;
beforeEach(() => { env = createEnv(); client = createClient(env); });

describe("POST /api/auth/signup", () => {
  it("rejects signup without accepting the Terms", async () => {
    const res = await client.post(signup, { username: "dan", password: "password123" });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Terms of Service/);
  });

  it("validates username and password", async () => {
    assert.equal((await client.post(signup, { username: "ab", password: "password123", acceptedTerms: true })).status, 400);
    assert.equal((await client.post(signup, { username: "bad name!", password: "password123", acceptedTerms: true })).status, 400);
    assert.equal((await client.post(signup, { username: "dan", password: "short", acceptedTerms: true })).status, 400);
    assert.equal((await client.post(signup, "not json")).status, 400);
  });

  it("creates the user, logs in, stores only a hash + the Terms version", async () => {
    const res = await client.post(signup, { username: "Dan_R", password: "password123", acceptedTerms: true });
    assert.equal(res.status, 201);
    assert.equal(res.body.username, "dan_r");
    assert.ok(client.cookie.startsWith("session="));
    const record = JSON.parse(await env.USERS_KV.get("users:dan_r"));
    assert.ok(record.passwordHash && record.passwordSalt);
    assert.ok(!JSON.stringify(record).includes("password123"));
    assert.match(record.termsVersion, /^\d{4}-\d{2}-\d{2}/);
    assert.ok(record.termsAcceptedAt);
  });

  it("rejects a taken username (case-insensitive)", async () => {
    await client.post(signup, { username: "dan", password: "password123", acceptedTerms: true });
    const res = await createClient(env).post(signup, { username: "DAN", password: "password123", acceptedTerms: true });
    assert.equal(res.status, 409);
  });
});

describe("POST /api/auth/login + GET /api/auth/me + POST /api/auth/logout", () => {
  beforeEach(async () => { await signupAndLogin(client, signup, "dan"); client.cookie = ""; });

  it("logs in with the right password only", async () => {
    assert.equal((await client.post(login, { username: "dan", password: "wrong-pass" })).status, 401);
    assert.equal((await client.post(login, { username: "nobody", password: "password123" })).status, 401);
    const ok = await client.post(login, { username: "DAN", password: "password123" });
    assert.equal(ok.status, 200);
    assert.equal((await client.get(me)).body.username, "dan");
  });

  it("me rejects missing, forged and malformed cookies", async () => {
    assert.equal((await client.get(me)).status, 401);
    client.cookie = "session=" + btoa(JSON.stringify({ userId: "x", username: "dan" })) + ".deadbeef";
    assert.equal((await client.get(me)).status, 401);
    client.cookie = "session=%%%not-base64%%%.abc";
    assert.equal((await client.get(me)).status, 401);
  });

  it("logout clears the cookie", async () => {
    await client.post(login, { username: "dan", password: "password123" });
    const res = await client.post(logout);
    assert.match(res.headers.get("Set-Cookie"), /Max-Age=0/);
    assert.equal(client.cookie, "");
    assert.equal((await client.get(me)).status, 401);
  });
});

describe("POST /api/auth/delete-account", () => {
  it("requires login and the correct password", async () => {
    assert.equal((await client.post(deleteAccount, { password: "x" })).status, 401);
    await signupAndLogin(client, signup, "dan");
    assert.equal((await client.post(deleteAccount, {})).status, 400);
    assert.equal((await client.post(deleteAccount, { password: "wrong-pass" })).status, 401);
  });

  it("deletes ALL of the user's data and invalidates old cookies on every device", async () => {
    await signupAndLogin(client, signup, "dan");
    const otherDevice = createClient(env);
    otherDevice.cookie = client.cookie;
    const key = (await client.post(keysSave, { provider: "gemini", apiKey: "K1" })).body.key;
    await client.post(convCreate, { agentId: "gemini", keyId: key.id });
    await client.post(convCreate, { agentId: "dummy" });

    const res = await client.post(deleteAccount, { password: "password123" });
    assert.equal(res.status, 200);
    assert.equal(res.body.deletedConversations, 2);
    assert.equal(env.USERS_KV.data.size, 0, `left behind: ${[...env.USERS_KV.data.keys()]}`);
    assert.equal((await otherDevice.get(me)).status, 401);
  });

  it("an old cookie doesn't work for a NEW account with the same username", async () => {
    await signupAndLogin(client, signup, "dan");
    const oldCookie = client.cookie;
    await client.post(deleteAccount, { password: "password123" });
    await signupAndLogin(createClient(env), signup, "dan");
    client.cookie = oldCookie;
    assert.equal((await client.get(me)).status, 401);
  });
});
