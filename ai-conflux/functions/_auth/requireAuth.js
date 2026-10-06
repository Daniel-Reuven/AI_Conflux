// functions/_auth/requireAuth.js
//
// Shared guard for protected routes. Returns the verified session payload
// ({ userId, username }) if logged in, or null if not. Callers should
// return a 401 response when this returns null.
//
// Besides checking the cookie's HMAC signature, this confirms the account
// still exists (one KV read): sessions are stateless signed tokens, so
// without this check a cookie issued before an account was deleted
// (e.g. on another device) would keep working for up to 7 days. It also
// rejects an old cookie if the username was later re-registered by
// someone else, because the new account has a different userId.

import { verifySessionToken } from "./session.js";
import { getSessionTokenFromRequest } from "./cookies.js";

export async function requireAuth(request, env) {
  const token = getSessionTokenFromRequest(request);
  if (!token) return null;

  let payload;
  try {
    payload = await verifySessionToken(token, env.SESSION_SECRET);
  } catch {
    return null; // malformed token (bad base64/JSON) - treat as logged out
  }
  if (!payload || !payload.userId || !payload.username) return null;

  const raw = await env.USERS_KV.get(`users:${payload.username.toLowerCase()}`);
  if (!raw) return null;
  const user = JSON.parse(raw);
  if (user.userId !== payload.userId) return null;

  return payload;
}