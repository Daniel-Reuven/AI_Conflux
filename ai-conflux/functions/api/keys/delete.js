// functions/api/keys/delete.js
//
// POST /api/keys/delete
// Body: { keyId: string, deleteConversations?: boolean }
// Requires login. Removes one saved key. Each conversation belongs to
// exactly one key (key isolation - see functions/_keys/keystore.js), so the
// key's conversations are either:
//   - deleteConversations: true  -> permanently deleted (conversation:{id}
//                                   + sidebar index entry), or
//   - otherwise                  -> kept READ-ONLY: still listed (in the
//                                   sidebar's "archived" group), readable,
//                                   forwardable and deletable, but /api/chat
//                                   refuses to send in them (409).
//
// Legacy body { provider } (from before multiple keys per provider)
// removes ALL keys of that provider.
//
// Response: { success, deleted, deletedKeyIds: [...], deletedConversationIds: [...], readOnlyConversations: n }
// Removing a key that doesn't exist is a successful no-op (deleted: false).
// Nothing exists on the provider's side to revoke - to fully invalidate a
// key, also revoke it in the provider's own console.

import { requireAuth } from "../../_auth/requireAuth.js";
import { loadKeyStore, saveKeyStore, resolveConversationKey } from "../../_keys/keystore.js";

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
    return json({ success: true, deleted: false, deletedKeyIds: [], deletedConversationIds: [], readOnlyConversations: 0 });
  }

  const targetIds = targets.map((k) => k.id);

  // Find the key's conversations BEFORE removing it (afterwards they'd
  // resolve as read-only).
  const indexKey = `userconversations:${session.userId}`;
  const indexRaw = await env.USERS_KV.get(indexKey);
  const index = indexRaw ? JSON.parse(indexRaw) : [];
  const owned = index.filter(
    (c) => c && typeof c.conversationId === "string" && targetIds.includes(resolveConversationKey(c, store).keyId)
  );
  const ownedIds = owned.map((c) => c.conversationId);

  store.keys = store.keys.filter((k) => !targetIds.includes(k.id));
  await saveKeyStore(env, session.userId, store);

  let deletedConversationIds = [];
  if (deleteConversations === true && ownedIds.length > 0) {
    await Promise.all(ownedIds.map((id) => env.USERS_KV.delete(`conversation:${id}`)));
    await env.USERS_KV.put(indexKey, JSON.stringify(index.filter((c) => !ownedIds.includes(c?.conversationId))));
    deletedConversationIds = ownedIds;
  } else if (owned.length > 0) {
    const wasAmbiguous = new Set(owned.filter((c) => typeof c.keyId !== "string").map((c) => c.conversationId));
    // Pin kept conversations to the removed key explicitly, so older
    // records can't later resolve to some other key - they stay read-only.
    const pin = new Map(owned.map((c) => [c.conversationId, resolveConversationKey(c, { keys: targets }).keyId]));
    index.forEach((c) => {
      if (c && pin.has(c.conversationId)) {
        c.keyId = pin.get(c.conversationId);
        delete c.keyIds;
      }
    });
    await env.USERS_KV.put(indexKey, JSON.stringify(index));

    // The conversation records themselves only need rewriting when they
    // don't already name their key (multi-key-era records with a keyIds
    // list could otherwise resolve to another, still-existing key).
    const ambiguous = owned.filter((c) => wasAmbiguous.has(c.conversationId));
    await Promise.all(ambiguous.map(async (c) => {
      const recKey = `conversation:${c.conversationId}`;
      const raw = await env.USERS_KV.get(recKey);
      if (!raw) return;
      const record = JSON.parse(raw);
      record.keyId = pin.get(c.conversationId);
      delete record.keyIds;
      await env.USERS_KV.put(recKey, JSON.stringify(record));
    }));
  }

  return json({
    success: true,
    deleted: true,
    deletedKeyIds: targetIds,
    deletedConversationIds,
    readOnlyConversations: deleteConversations === true ? 0 : ownedIds.length,
  });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}