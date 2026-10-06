// functions/api/chat.js
//
// POST /api/chat
// Body: { agentId: string, message: string, conversationId?: string, keyId?: string }
//
// Sends a message through the agent registry (functions/_agents/index.js).
// For real agents (not "dummy") it decrypts ONE of the user's saved keys.
//
// KEY ISOLATION (see functions/_keys/keystore.js): a saved conversation
// belongs to exactly one key and is only ever sent with that key, because
// two keys of the same provider may belong to different accounts and the
// full history goes out with every request.
//   - with conversationId: the conversation's own key is used. A keyId for
//     a different key is rejected (400). If the conversation's key was
//     removed, the conversation is read-only (409).
//   - without conversationId (stateless one-off): keyId picks the key; if
//     omitted, the provider's first saved key is used (keeps the
//     PowerShell tests in API.md simple).
//
// On success both turns are appended; the assistant turn records its keyId.
// Records from before key isolation are rewritten with a plain keyId here.
//
// Response: { success, text, error, conversationId, keyId, limits }
// limits = the adapter's rate-limit snapshot for the key that was used
// (see functions/_agents/limits.js), passed straight through; the browser
// keeps it (public/js/limits.js) to show next to the key. Not stored in KV.

import { getAgent } from "../_agents/index.js";
import { requireAuth } from "../_auth/requireAuth.js";
import { loadKeyStore, decryptKey, resolveConversationKey } from "../_keys/keystore.js";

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
    let key;

    if (conversation) {
      const owner = resolveConversationKey(conversation, store);
      if (owner.readOnly) {
        return json({
          success: false,
          error: "This conversation's API key was removed, so it's read-only. Forward a message to another key's conversation to continue.",
          readOnly: true,
        }, 409);
      }
      if (keyId && keyId !== owner.keyId) {
        return json({
          success: false,
          error: "This conversation belongs to a different API key. Switch back to that key, or Forward the message to a conversation of this key.",
        }, 400);
      }
      key = providerKeys.find((k) => k.id === owner.keyId);
    } else {
      key = keyId ? providerKeys.find((k) => k.id === keyId) : providerKeys[0];
      if (keyId && !key) {
        return json({ success: false, error: "That API key no longer exists - pick another key or add one in Settings" }, 400);
      }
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

    // Pin the conversation to its key (also migrates older records).
    if (usedKeyId) conversation.keyId = usedKeyId;
    delete conversation.keyIds;

    await env.USERS_KV.put(`conversation:${conversationId}`, JSON.stringify(conversation));

    const indexKey = `userconversations:${session.userId}`;
    const indexRaw = await env.USERS_KV.get(indexKey);
    const index = indexRaw ? JSON.parse(indexRaw) : [];
    const entry = index.find((c) => c.conversationId === conversationId);
    if (entry) {
      entry.updatedAt = now;
      if (isFirstMessage) entry.title = conversation.title;
      if (usedKeyId) entry.keyId = usedKeyId;
      delete entry.keyIds;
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