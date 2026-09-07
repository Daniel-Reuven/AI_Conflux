// functions/api/keys/save.js
//
// POST /api/keys/save
// Body: { provider: "openai" | "gemini" | "claude", apiKey: string, workspaceId?: string }
// Requires login. Stores { apiKey, workspaceId } as a JSON string,
// ENCRYPTED as a whole, under KV key "userkeys:{userId}". workspaceId is
// optional and currently only meaningful for Claude (multi-workspace
// keys) - other providers simply never send it.

import { requireAuth } from "../../_auth/requireAuth.js";
import { encryptSecret } from "../../_auth/encryption.js";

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

 const { provider, apiKey, workspaceId } = body;
 if (!VALID_PROVIDERS.includes(provider) || !apiKey) {
   return json(
     { success: false, error: `provider must be one of ${VALID_PROVIDERS.join(", ")}, and apiKey is required` },
     400
   );
 }

 const keysStorageKey = `userkeys:${session.userId}`;
 const existingRaw = await env.USERS_KV.get(keysStorageKey);
 const existingKeys = existingRaw ? JSON.parse(existingRaw) : {};

 const payload = JSON.stringify({ apiKey, workspaceId: workspaceId || null });
 existingKeys[provider] = await encryptSecret(payload, env.ENCRYPTION_KEY);

 await env.USERS_KV.put(keysStorageKey, JSON.stringify(existingKeys));

 return json({ success: true, provider, saved: true });
}

function json(obj, status = 200) {
 return new Response(JSON.stringify(obj), {
   status,
   headers: { "Content-Type": "application/json" },
 });
}