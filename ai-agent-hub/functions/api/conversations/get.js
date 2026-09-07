// functions/api/conversations/get.js
   //
   // GET /api/conversations/get?id={conversationId}
   // Requires login. Returns the full message history for a conversation,
   // but ONLY if it belongs to the logged-in user (ownership check prevents
   // one user reading another user's conversation by guessing an id).

   import { requireAuth } from "../../_auth/requireAuth.js";

   export async function onRequestGet(context) {
     const { request, env } = context;

     const session = await requireAuth(request, env);
     if (!session) {
       return json({ success: false, error: "Not logged in" }, 401);
     }

     const url = new URL(request.url);
     const conversationId = url.searchParams.get("id");
     if (!conversationId) {
       return json({ success: false, error: "Missing ?id= query parameter" }, 400);
     }

     const raw = await env.USERS_KV.get(`conversation:${conversationId}`);
     if (!raw) {
       return json({ success: false, error: "Conversation not found" }, 404);
     }

     const conversation = JSON.parse(raw);
     if (conversation.userId !== session.userId) {
       return json({ success: false, error: "Not your conversation" }, 403);
     }

     return json({ success: true, conversation });
   }

   function json(obj, status = 200) {
     return new Response(JSON.stringify(obj), {
       status,
       headers: { "Content-Type": "application/json" },
     });
   }