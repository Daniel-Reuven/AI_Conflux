// functions/api/keys/delete.js
//
// POST /api/keys/delete
// Body: { keyId: string, deleteConversations?: boolean }
// Requires login. Removes one saved key. If deleteConversations is true,
// also permanently deletes every conversation that was used with that key
// (per the keyIds recorded by api/chat.js; see _keys/keystore.js), from
// both conversation:{id} and the sidebar index. Otherwise those
// conversations are kept and keep working with any other key of the
// same provider.
//
// Legacy body { provider } (from before multiple keys per provider)
// removes ALL keys of that provider.
//
// Response: { success, deleted, deletedKeyIds: [...], deletedConversationIds: [...] }
// Removing a key that doesn't exist is a successful no-op (deleted: false).
// Nothing exists on the provider's side to revoke - to fully invalidate a
// key, also revoke it in the provider's own console.

import { requireAuth } from "../../_auth/requireAuth.js";
import { loadKeyStore, saveKeyStore, conversationUsesKey } from "../../_keys/keystore.js";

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

  const { keyId, provider, deleteConversations } = body;
  if (!keyId && !provider) {
    return json({ success: false, error: "keyId is required" }, 400);
  }

  const store = await loadKeyStore(env, session.userId);
  const targets = store.keys.filter((k) => (keyId ? k.id === keyId : k.provider === provider));
  if (targets.length === 0) {
    return json({ success: true, deleted: false, deletedKeyIds: [], deletedConversationIds: [] });
  }

  const targetIds = targets.map((k) => k.id);
  store.keys = store.keys.filter((k) => !targetIds.includes(k.id));
  await saveKeyStore(env, session.userId, store);

  let deletedConversationIds = [];
  if (deleteConversations === true) {
    const indexKey = `userconversations:${session.userId}`;
    const indexRaw = await env.USERS_KV.get(indexKey);
    const index = indexRaw ? JSON.parse(indexRaw) : [];

    const toDelete = index.filter(
      (c) =>
        c && typeof c.conversationId === "string" &&
        targets.some((t) => c.agentId === t.provider && conversationUsesKey(c, t.id))
    );
    deletedConversationIds = toDelete.map((c) => c.conversationId);

    if (deletedConversationIds.length > 0) {
      await Promise.all(deletedConversationIds.map((id) => env.USERS_KV.delete(`conversation:${id}`)));
      const remaining = index.filter((c) => !deletedConversationIds.includes(c?.conversationId));
      await env.USERS_KV.put(indexKey, JSON.stringify(remaining));
    }
  }

  return json({ success: true, deleted: true, deletedKeyIds: targetIds, deletedConversationIds });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}