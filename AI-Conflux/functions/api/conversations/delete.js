// functions/api/conversations/delete.js
//
// POST /api/conversations/delete
// Body: { conversationId: string }
// Requires login. Permanently deletes the conversation's full history
// from KV and removes its sidebar index entry. This is the ONLY place
// conversation history is stored - our adapters (openaiAgent.js,
// geminiAgent.js) send the full history as part of each stateless API
// call and never create a persistent "thread"/"session" on the
// provider's side, so there is nothing separate to delete from OpenAI
// or Gemini. Deleting here fully removes it.

import { requireAuth } from "../../_auth/requireAuth.js";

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

 const { conversationId } = body;
 if (!conversationId) {
   return json({ success: false, error: "conversationId is required" }, 400);
 }

 const conversationKey = `conversation:${conversationId}`;
 const raw = await env.USERS_KV.get(conversationKey);
 if (raw) {
   const conversation = JSON.parse(raw);
   if (conversation.userId !== session.userId) {
     return json({ success: false, error: "Not your conversation" }, 403);
   }
 }

 await env.USERS_KV.delete(conversationKey);

 const indexKey = `userconversations:${session.userId}`;
 const indexRaw = await env.USERS_KV.get(indexKey);
 const index = indexRaw ? JSON.parse(indexRaw) : [];
 const updatedIndex = index.filter((c) => c.conversationId !== conversationId);
 await env.USERS_KV.put(indexKey, JSON.stringify(updatedIndex));

 return json({ success: true, deleted: true });
}

function json(obj, status = 200) {
 return new Response(JSON.stringify(obj), {
   status,
   headers: { "Content-Type": "application/json" },
 });
}