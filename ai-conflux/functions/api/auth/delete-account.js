// functions/api/auth/delete-account.js
//
// POST /api/auth/delete-account
// Body: { password: string }
// Requires login AND the account password (re-confirmed so a forgotten,
// logged-in browser can't be used to wipe someone's account).
//
// Permanently deletes everything this user has in KV:
//   conversation:{id}          - every conversation listed in their index
//   userconversations:{userId} - the sidebar index
//   userkeys:{userId}          - all saved (encrypted) API keys
//   users:{username}           - the account itself
// then clears the session cookie. Other devices' cookies stop working
// right away too, because requireAuth checks that the account exists.
//
// Cost: one KV delete per conversation + 3. The free plan allows 1,000
// deletes/day per account and 1,000 KV operations per request, so an
// account with ~990+ conversations could not be deleted in one go.
// Nothing is stored on the AI providers' side by this app (calls are
// stateless), so there is nothing to delete there.

import { requireAuth } from "../../_auth/requireAuth.js";
import { verifyPassword } from "../../_auth/crypto.js";
import { buildClearCookieHeader } from "../../_auth/cookies.js";
import { keysStorageKey } from "../../_keys/keystore.js";

export async function onRequestPost(context) {
  const { request, env } = context;

  const session = await requireAuth(request, env);
  if (!session) {
    return json({ success: false, error: "Not logged in" }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ success: false, error: "Invalid JSON body" }, 400);
  }

  const { password } = body;
  if (!password) {
    return json({ success: false, error: "Enter your password to confirm" }, 400);
  }

  const userKey = `users:${session.username.toLowerCase()}`;
  const raw = await env.USERS_KV.get(userKey);
  if (!raw) {
    return json({ success: false, error: "Account not found" }, 404);
  }
  const user = JSON.parse(raw);
  const isValid = await verifyPassword(password, user.passwordHash, user.passwordSalt);
  if (!isValid) {
    return json({ success: false, error: "Incorrect password" }, 401);
  }

  const indexKey = `userconversations:${session.userId}`;
  const indexRaw = await env.USERS_KV.get(indexKey);
  const index = indexRaw ? JSON.parse(indexRaw) : [];
  const conversationIds = index
    .filter((c) => c && typeof c.conversationId === "string")
    .map((c) => c.conversationId);

  await Promise.all(conversationIds.map((id) => env.USERS_KV.delete(`conversation:${id}`)));
  await env.USERS_KV.delete(indexKey);
  await env.USERS_KV.delete(keysStorageKey(session.userId));
  await env.USERS_KV.delete(userKey);

  return new Response(
    JSON.stringify({ success: true, deleted: true, deletedConversations: conversationIds.length }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Set-Cookie": buildClearCookieHeader(),
      },
    }
  );
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}