// functions/api/conversations/list.js
//
// GET /api/conversations/list?agentId={agentId}&keyId={keyId}
// Requires login. Returns this user's conversations, most recently updated
// first, each with:
//   keyId    - the saved key it belongs to (key isolation, see
//              functions/_keys/keystore.js; null for "dummy")
//   readOnly - true if that key was removed and the conversation kept
// Filters (both optional):
//   agentId - only that agent's conversations
//   keyId   - only that key's conversations, PLUS the agent's read-only
//             ones (they belong to no usable key, and the sidebar shows them
//             in an "archived" group under every key of that provider)
// Malformed legacy index entries (from before the index format existed)
// are skipped so old test data can't break the sidebar.

import { requireAuth } from "../../_auth/requireAuth.js";
import { loadKeyStore, resolveConversationKey } from "../../_keys/keystore.js";

export async function onRequestGet(context) {
  const { request, env } = context;

  const session = await requireAuth(request, env);
  if (!session) {
    return json({ success: false, error: "Not logged in" }, 401);
  }

  const url = new URL(request.url);
  const agentIdFilter = url.searchParams.get("agentId");
  const keyIdFilter = url.searchParams.get("keyId");

  const raw = await env.USERS_KV.get(`userconversations:${session.userId}`);
  const index = raw ? JSON.parse(raw) : [];
  const store = await loadKeyStore(env, session.userId);

  let conversations = index
    .filter((c) => c && typeof c.conversationId === "string")
    .filter((c) => !agentIdFilter || c.agentId === agentIdFilter)
    .map((c) => {
      const { keyId, readOnly } = resolveConversationKey(c, store);
      return {
        conversationId: c.conversationId,
        agentId: c.agentId,
        keyId,
        readOnly,
        title: c.title,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      };
    });

  if (keyIdFilter) {
    conversations = conversations.filter((c) => c.readOnly || c.keyId === keyIdFilter);
  }

  conversations.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  return json({ success: true, conversations });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}