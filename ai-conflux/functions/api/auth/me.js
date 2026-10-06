// functions/api/auth/me.js
//
// GET /api/auth/me
// Returns the logged-in user's info, or 401. Uses the shared requireAuth
// guard, so a valid-looking cookie for a deleted account is rejected too.

import { requireAuth } from "../../_auth/requireAuth.js";

export async function onRequestGet(context) {
  const { request, env } = context;

  const session = await requireAuth(request, env);
  if (!session) {
    return json({ success: false, error: "Not logged in" }, 401);
  }

  return json({ success: true, userId: session.userId, username: session.username });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}