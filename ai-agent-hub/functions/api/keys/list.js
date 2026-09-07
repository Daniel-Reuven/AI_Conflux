// functions/api/keys/list.js
   //
   // GET /api/keys/list
   // Requires login. Returns which providers this user has a saved key for.
   // Deliberately does NOT return the decrypted key — this route is for
   // rendering "OpenAI: connected" style UI, not for reading secrets back.

   import { requireAuth } from "../../_auth/requireAuth.js";

   export async function onRequestGet(context) {
     const { request, env } = context;

     const session = await requireAuth(request, env);
     if (!session) {
       return json({ success: false, error: "Not logged in" }, 401);
     }

     const keysStorageKey = `userkeys:${session.userId}`;
     const raw = await env.USERS_KV.get(keysStorageKey);
     const stored = raw ? JSON.parse(raw) : {};

     return json({ success: true, providers: Object.keys(stored) });
   }

   function json(obj, status = 200) {
     return new Response(JSON.stringify(obj), {
       status,
       headers: { "Content-Type": "application/json" },
     });
   }