// functions/api/chat.js
//
// POST /api/chat
// Body: { agentId: string, message: string, conversationId?: string }
//
// Decrypts the stored per-provider secret, which since the Claude
// workspace-id fix is JSON: { apiKey, workspaceId }. Falls back to
// treating it as a plain API key string if JSON.parse fails, so keys
// saved before this change keep working without re-entry.

import { getAgent } from "../_agents/index.js";
import { requireAuth } from "../_auth/requireAuth.js";
import { decryptSecret } from "../_auth/encryption.js";

export async function onRequestPost(context) {
 const { request, env } = context;

 let body;
 try {
   body = await request.json();
 } catch {
   return json({ success: false, error: "Invalid JSON body" }, 400);
 }

 const { agentId, message, conversationId } = body;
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
 if (agentId !== "dummy") {
   if (!session) {
     session = await requireAuth(request, env);
     if (!session) return json({ success: false, error: "Not logged in" }, 401);
   }

   const keysStorageKey = `userkeys:${session.userId}`;
   const raw = await env.USERS_KV.get(keysStorageKey);
   const storedKeys = raw ? JSON.parse(raw) : {};

   if (!storedKeys[agentId]) {
     return json({ success: false, error: `No ${agentId} API key saved for this account` }, 400);
   }

   const decrypted = await decryptSecret(storedKeys[agentId], env.ENCRYPTION_KEY);
   try {
     const parsed = JSON.parse(decrypted);
     apiKey = parsed.apiKey;
     workspaceId = parsed.workspaceId || null;
   } catch {
     apiKey = decrypted; // legacy plain-string key saved before this change
   }
 }

 const result = await agent.sendMessage({ message, conversationHistory, apiKey, workspaceId });

 if (conversation && result.success) {
   const now = new Date().toISOString();
   const isFirstMessage = conversation.messages.length === 0;

   conversation.messages.push({ role: "user", content: message, timestamp: now });
   conversation.messages.push({ role: "assistant", content: result.text, timestamp: now });

   if (isFirstMessage) {
     conversation.title = message.length > 40 ? message.slice(0, 40) + "…" : message;
   }

   await env.USERS_KV.put(`conversation:${conversationId}`, JSON.stringify(conversation));

   const indexKey = `userconversations:${session.userId}`;
   const indexRaw = await env.USERS_KV.get(indexKey);
   const index = indexRaw ? JSON.parse(indexRaw) : [];
   const entry = index.find((c) => c.conversationId === conversationId);
   if (entry) {
     entry.updatedAt = now;
     if (isFirstMessage) entry.title = conversation.title;
     await env.USERS_KV.put(indexKey, JSON.stringify(index));
   }
 }

 return json({ ...result, conversationId: conversationId || null });
}

function json(obj, status = 200) {
 return new Response(JSON.stringify(obj), {
   status,
   headers: { "Content-Type": "application/json" },
 });
}