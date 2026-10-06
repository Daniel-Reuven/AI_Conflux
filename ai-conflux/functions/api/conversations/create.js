// functions/api/conversations/create.js
//
// POST /api/conversations/create
// Body: { agentId: string }
// Requires login. Creates a new empty conversation OWNED BY ONE AGENT -
// every message sent in this conversation goes to that same agent
// (switch providers by opening/creating a different conversation, not by
// switching mid-thread). Stored in KV as:
//   conversation:{conversationId} -> { userId, agentId, messages: [], title, createdAt }
// Lightweight per-user index for fast sidebar listing:
//   userconversations:{userId} -> [{ conversationId, agentId, title, createdAt, updatedAt, keyIds }, ...]
// keyIds starts empty and is filled in by api/chat.js with every saved
// API key the conversation is used with (an EMPTY array, rather than a
// missing field, marks it as created after multi-key support - see
// functions/_keys/keystore.js).

import { requireAuth } from "../../_auth/requireAuth.js";
import { getAgent } from "../../_agents/index.js";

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

 const conversationId = crypto.randomUUID();
 const now = new Date().toISOString();

 const conversation = {
   conversationId,
   userId: session.userId,
   agentId,
   messages: [],
   title: null,
   createdAt: now,
   keyIds: [],
 };

 await env.USERS_KV.put(`conversation:${conversationId}`, JSON.stringify(conversation));

 const indexKey = `userconversations:${session.userId}`;
 const existingIndexRaw = await env.USERS_KV.get(indexKey);
 const existingIndex = existingIndexRaw ? JSON.parse(existingIndexRaw) : [];
 existingIndex.unshift({ conversationId, agentId, title: null, createdAt: now, updatedAt: now, keyIds: [] });
 await env.USERS_KV.put(indexKey, JSON.stringify(existingIndex));

 return json({ success: true, conversationId, agentId });
}

function json(obj, status = 200) {
 return new Response(JSON.stringify(obj), {
   status,
   headers: { "Content-Type": "application/json" },
 });
}