// functions/api/keys/list.js
//
// GET /api/keys/list
// Requires login. Lists the user's saved keys WITHOUT the secrets:
//   { success, keys: [{ id, provider, label, hasWorkspaceId, createdAt,
//                       conversationCount }], providers: ["gemini", ...] }
// conversationCount = how many conversations belong to that key (key
// isolation: each conversation belongs to exactly one key - see
// functions/_keys/keystore.js). From the sidebar index, one extra KV read.
// Settings uses it to ask "delete them, or keep them read-only?" before
// removing a key.
// `providers` (unique provider names) is kept for older callers.

import { requireAuth } from "../../_auth/requireAuth.js";
import { loadKeyStore, publicKeyInfo, resolveConversationKey } from "../../_keys/keystore.js";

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

  const owners = index.map((c) => resolveConversationKey(c, store).keyId);
  const keys = store.keys.map((key) => ({
    ...publicKeyInfo(key),
    conversationCount: owners.filter((id) => id === key.id).length,
  }));

  return json({ success: true, keys, providers: [...new Set(keys.map((k) => k.provider))] });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}