// functions/api/keys/list.js
//
// GET /api/keys/list
// Requires login. Lists the user's saved keys WITHOUT the secrets:
//   { success, keys: [{ id, provider, label, hasWorkspaceId, createdAt,
//                       conversationCount }], providers: ["gemini", ...] }
// conversationCount = how many conversations were used with that key
// (from the sidebar index - one extra KV read). Settings uses it to ask
// "delete those conversations too?" before removing a key.
// `providers` (unique provider names) is kept for older callers.

import { requireAuth } from "../../_auth/requireAuth.js";
import { loadKeyStore, publicKeyInfo, conversationUsesKey } from "../../_keys/keystore.js";

export async function onRequestGet(context) {
  const { request, env } = context;

  const session = await requireAuth(request, env);
  if (!session) {
    return json({ success: false, error: "Not logged in" }, 401);
  }

  const store = await loadKeyStore(env, session.userId);

  const indexRaw = await env.USERS_KV.get(`userconversations:${session.userId}`);
  const index = (indexRaw ? JSON.parse(indexRaw) : []).filter(
    (c) => c && typeof c.conversationId === "string"
  );

  const keys = store.keys.map((key) => ({
    ...publicKeyInfo(key),
    conversationCount: index.filter((c) => c.agentId === key.provider && conversationUsesKey(c, key.id)).length,
  }));

  return json({ success: true, keys, providers: [...new Set(keys.map((k) => k.provider))] });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}