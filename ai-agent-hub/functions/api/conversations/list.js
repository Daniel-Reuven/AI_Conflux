// functions/api/conversations/list.js
//
// GET /api/conversations/list?agentId={agentId}
// Requires login. Returns this user's conversation index, most recently
// updated first. ?agentId= filters to just that agent's conversations
// (conversations are single-agent - see conversations/create.js).
// Defensively filters out malformed legacy entries (from before this
// indexing format existed, back in Step 11) so old test data can't
// break the sidebar or produce "conversation not found" clicks.

import { requireAuth } from "../../_auth/requireAuth.js";

export async function onRequestGet(context) {
 const { request, env } = context;

 const session = await requireAuth(request, env);
 if (!session) {
   return json({ success: false, error: "Not logged in" }, 401);
 }

 const url = new URL(request.url);
 const agentIdFilter = url.searchParams.get("agentId");

 const indexKey = `userconversations:${session.userId}`;
 const raw = await env.USERS_KV.get(indexKey);
 const index = raw ? JSON.parse(raw) : [];

 let valid = index.filter((c) => c && typeof c.conversationId === "string");
 if (agentIdFilter) {
   valid = valid.filter((c) => c.agentId === agentIdFilter);
 }

 const sorted = [...valid].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

 return json({ success: true, conversations: sorted });
}

function json(obj, status = 200) {
 return new Response(JSON.stringify(obj), {
   status,
   headers: { "Content-Type": "application/json" },
 });
}