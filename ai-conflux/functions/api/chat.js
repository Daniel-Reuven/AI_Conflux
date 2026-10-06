// functions/api/chat.js
//
// POST /api/chat
// Body: { agentId: string, message: string, conversationId?: string, keyId?: string }
//
// Sends a message through the agent registry (functions/_agents/index.js).
// For real agents (not "dummy") it decrypts one of the user's saved keys
// for that provider:
//   - keyId given -> that exact key (must belong to this user + provider)
//   - no keyId    -> the provider's first saved key (keeps old clients and
//                    the PowerShell tests in API.md working)
//
// With a conversationId, the conversation's history is sent as context
// and, on success, both turns are appended. The assistant turn records
// the keyId that produced it, and the conversation (plus its sidebar
// index entry) records every keyId it was used with in `keyIds` - this is
// what lets "delete this key" offer to delete its conversations too.
// Conversations from before keyIds existed are treated as used with the
// legacy key (see _keys/keystore.js) and are seeded with it here.
//
// Response: { success, text, error, conversationId, keyId, limits }
// limits = the adapter's rate-limit snapshot for the key that was used
// (see functions/_agents/limits.js), passed straight through; the browser
// keeps it (public/js/limits.js) to show next to the key. Not stored in KV.

import { getAgent } from "../_agents/index.js";
import { requireAuth } from "../_auth/requireAuth.js";
import { loadKeyStore, decryptKey, legacyKeyId } from "../_keys/keystore.js";

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ success: false, error: "Invalid JSON body" }, 400);
  }

  const { agentId, message, conversationId, keyId } = body;
  if (!agentId || !message) {
    return json({ success: false, error: "agentId and message are required" }, 400);
  }

  let agent;
  try {
    agent = getAgent(agentId);
  } catch (err) {
    return json({ success: false, error: err.message }, 400);
  }

  let session = null;
  let conversation = null;
  let conversationHistory = [];

  if (conversationId) {
    session = await requireAuth(request, env);
    if (!session) return json({ success: false, error: "Not logged in" }, 401);

    const raw = await env.USERS_KV.get(`conversation:${conversationId}`);
    if (!raw) {
      return json({ success: false, error: "Conversation not found" }, 404);
    }
    conversation = JSON.parse(raw);
    if (conversation.userId !== session.userId) {
      return json({ success: false, error: "Not your conversation" }, 403);
    }
    if (conversation.agentId !== agentId) {
      return json(
        { success: false, error: `This conversation belongs to ${conversation.agentId}, not ${agentId}` },
        400
      );
    }
    conversationHistory = conversation.messages.map((m) => ({ role: m.role, content: m.content }));
  }

  let apiKey = null;
  let workspaceId = null;
  let usedKeyId = null;
  if (agentId !== "dummy") {
    if (!session) {
      session = await requireAuth(request, env);
      if (!session) return json({ success: false, error: "Not logged in" }, 401);
    }

    const store = await loadKeyStore(env, session.userId);
    const providerKeys = store.keys.filter((k) => k.provider === agentId);
    const key = keyId ? providerKeys.find((k) => k.id === keyId) : providerKeys[0];

    if (keyId && !key) {
      return json(
        { success: false, error: "That API key no longer exists - pick another key or add one in Settings" },
        400
      );
    }
    if (!key) {
      return json({ success: false, error: `No ${agentId} API key saved for this account` }, 400);
    }

    ({ apiKey, workspaceId } = await decryptKey(key, env.ENCRYPTION_KEY));
    usedKeyId = key.id;
  }

  const result = await agent.sendMessage({ message, conversationHistory, apiKey, workspaceId });

  if (conversation && result.success) {
    const now = new Date().toISOString();
    const isFirstMessage = conversation.messages.length === 0;

    conversation.messages.push({ role: "user", content: message, timestamp: now });
    const assistantTurn = { role: "assistant", content: result.text, timestamp: now };
    if (usedKeyId) assistantTurn.keyId = usedKeyId;
    conversation.messages.push(assistantTurn);

    if (isFirstMessage) {
      const plain = plainTextTitle(message);
      conversation.title = plain.length > 40 ? plain.slice(0, 40) + "…" : plain;
    }

    if (usedKeyId) {
      const keyIds = Array.isArray(conversation.keyIds) ? conversation.keyIds : [legacyKeyId(agentId)];
      if (!keyIds.includes(usedKeyId)) keyIds.push(usedKeyId);
      conversation.keyIds = keyIds;
    }

    await env.USERS_KV.put(`conversation:${conversationId}`, JSON.stringify(conversation));

    const indexKey = `userconversations:${session.userId}`;
    const indexRaw = await env.USERS_KV.get(indexKey);
    const index = indexRaw ? JSON.parse(indexRaw) : [];
    const entry = index.find((c) => c.conversationId === conversationId);
    if (entry) {
      entry.updatedAt = now;
      if (isFirstMessage) entry.title = conversation.title;
      if (conversation.keyIds) entry.keyIds = conversation.keyIds;
      await env.USERS_KV.put(indexKey, JSON.stringify(index));
    }
  }

  return json({ ...result, conversationId: conversationId || null, keyId: usedKeyId });
}

// Sidebar titles come from the first message, which is Markdown (the
// composer sends formatting as Markdown) - strip the syntax so the title
// reads "Bold title ..." rather than "**Bold title** ...".
function plainTextTitle(markdown) {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")           // fenced code blocks
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")   // links / images -> their text
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "") // headings, quotes, list markers
    .replace(/(^|\W)_{1,2}(\S(?:.*?\S)?)_{1,2}(?=\W|$)/g, "$1$2") // _italic_ / __bold__ (keeps my_var)
    .replace(/[*`~|]/g, "")                    // emphasis, code, strike, table pipes
    .replace(/\s+/g, " ")
    .trim();
  return text || "New conversation";
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}