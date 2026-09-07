// functions/api/auth/login.js
   //
   // POST /api/auth/login
   // Body: { username: string, password: string }
   //
   // Verifies credentials against the stored hash/salt in USERS_KV.
   // On success, issues a fresh session cookie.

   import { verifyPassword } from "../../_auth/crypto.js";
   import { createSessionToken } from "../../_auth/session.js";
   import { buildSetCookieHeader } from "../../_auth/cookies.js";

   export async function onRequestPost(context) {
     const { request, env } = context;

     let body;
     try {
       body = await request.json();
     } catch {
       return json({ success: false, error: "Invalid JSON body" }, 400);
     }

     const { username, password } = body;
     if (!username || !password) {
       return json({ success: false, error: "username and password are required" }, 400);
     }

     const userKey = `users:${username.toLowerCase()}`;
     const raw = await env.USERS_KV.get(userKey);
     if (!raw) {
       return json({ success: false, error: "Invalid username or password" }, 401);
     }

     const userRecord = JSON.parse(raw);
     const isValid = await verifyPassword(password, userRecord.passwordHash, userRecord.passwordSalt);
     if (!isValid) {
       return json({ success: false, error: "Invalid username or password" }, 401);
     }

     const token = await createSessionToken(
       { userId: userRecord.userId, username: userRecord.username },
       env.SESSION_SECRET
     );

     return new Response(
       JSON.stringify({ success: true, userId: userRecord.userId, username: userRecord.username }),
       {
         status: 200,
         headers: {
           "Content-Type": "application/json",
           "Set-Cookie": buildSetCookieHeader(token),
         },
       }
     );
   }

   function json(obj, status = 200) {
     return new Response(JSON.stringify(obj), {
       status,
       headers: { "Content-Type": "application/json" },
     });
   }