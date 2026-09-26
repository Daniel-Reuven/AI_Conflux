// functions/api/keys/delete.js
//
// POST /api/keys/delete
// Body: { provider: "openai" | "gemini" | "claude" }
// Requires login. Removes the logged-in user's stored (encrypted) API key
// for the given provider from KV. This file was missing from the project
// even though the frontend (public/js/settings.js) and the README both
// already assumed it existed — that mismatch is what caused the "Remove"
// button to silently fail with a console error (the frontend called
// POST /api/keys/delete, got Cloudflare's 404 HTML page back instead of
// JSON, and calling res.json() on that threw).
//
// Storage shape (same as save.js/list.js): under KV key
// "userkeys:{userId}" we store one JSON object whose keys are provider
// names and whose values are the encrypted secret blob for that
// provider, e.g. { "openai": "<iv>:<ciphertext>", "gemini": "..." }.
// Deleting a key just means removing that property and writing the
// object back - we never touch the provider's side, since we never
// created anything there (BYOK keys aren't "sessions" with the provider).

import { requireAuth } from "../../_auth/requireAuth.js";

const VALID_PROVIDERS = ["openai", "gemini", "claude"];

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

  const { provider } = body;
  if (!VALID_PROVIDERS.includes(provider)) {
    return json(
      { success: false, error: `provider must be one of ${VALID_PROVIDERS.join(", ")}` },
      400
    );
  }

  const keysStorageKey = `userkeys:${session.userId}`;
  const existingRaw = await env.USERS_KV.get(keysStorageKey);
  const existingKeys = existingRaw ? JSON.parse(existingRaw) : {};

  // Nothing to delete - not an error, just a no-op that still reports success
  // so the frontend UI (which just wants to end up "not connected") is happy.
  if (!existingKeys[provider]) {
    return json({ success: true, provider, deleted: false });
  }

  delete existingKeys[provider];
  await env.USERS_KV.put(keysStorageKey, JSON.stringify(existingKeys));

  return json({ success: true, provider, deleted: true });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}