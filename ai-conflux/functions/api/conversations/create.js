// functions/api/conversations/create.js
//
// POST /api/conversations/create
// Body: { agentId: string, keyId?: string }
// Requires login. Creates a new empty conversation owned by ONE agent and,
// for real providers, ONE saved API key (key isolation - see
// functions/_keys/keystore.js). Every message in it goes to that agent with
// that key; switching key or provider means opening/creating another
// conversation. keyId is required for gemini/openai/claude and must be one
// of the user's keys for that provider; it's ignored for "dummy".
//
// Stored in KV as:
//   conversation:{conversationId} -> { conversationId, userId, agentId, keyId, messages: [], title, createdAt }
// plus an entry in the per-user sidebar index:
//   userconversations:{userId} -> [{ conversationId, agentId, keyId, title, createdAt, updatedAt }, ...]

import { requireAuth } from "../../_auth/requireAuth.js";
import { getAgent } from "../../_agents/index.js";
import { loadKeyStore } from "../../_keys/keystore.js";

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

  const { agentId } = body;
  try {
    getAgent(agentId);
  } catch {
    return json({ success: false, error: "Unknown agentId" }, 400);
  }

  let keyId = null;
  if (agentId !== "dummy") {
    keyId = body.keyId;
    const store = await loadKeyStore(env, session.userId);
    if (!keyId || !store.keys.some((k) => k.id === keyId && k.provider === agentId)) {
      return json({ success: false, error: `Choose one of your ${agentId} API keys (keyId) for this conversation` }, 400);
    }
  }

  const conversationId = crypto.randomUUID();
  const now = new Date().toISOString();

  const conversation = {
    conversationId,
    userId: session.userId,
    agentId,
    keyId,
    messages: [],
    title: null,
    createdAt: now,
  };

  await env.USERS_KV.put(`conversation:${conversationId}`, JSON.stringify(conversation));

  const indexKey = `userconversations:${session.userId}`;
  const existingIndexRaw = await env.USERS_KV.get(indexKey);
  const existingIndex = existingIndexRaw ? JSON.parse(existingIndexRaw) : [];
  existingIndex.unshift({ conversationId, agentId, keyId, title: null, createdAt: now, updatedAt: now });
  await env.USERS_KV.put(indexKey, JSON.stringify(existingIndex));

  return json({ success: true, conversationId, agentId, keyId });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}