// functions/api/auth/me.js
   //
   // GET /api/auth/me
   // Reads the session cookie, verifies its signature, and returns the
   // logged-in user's info. Returns 401 if no valid session exists.

   import { verifySessionToken } from "../../_auth/session.js";
   import { getSessionTokenFromRequest } from "../../_auth/cookies.js";

   export async function onRequestGet(context) {
     const { request, env } = context;

     const token = getSessionTokenFromRequest(request);
     if (!token) {
       return json({ success: false, error: "Not logged in" }, 401);
     }

     const payload = await verifySessionToken(token, env.SESSION_SECRET);
     if (!payload) {
       return json({ success: false, error: "Invalid or expired session" }, 401);
     }

     return json({ success: true, userId: payload.userId, username: payload.username });
   }

   function json(obj, status = 200) {
     return new Response(JSON.stringify(obj), {
       status,
       headers: { "Content-Type": "application/json" },
     });
   }