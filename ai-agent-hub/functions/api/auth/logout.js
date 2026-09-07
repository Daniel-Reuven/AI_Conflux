// functions/api/auth/logout.js
   //
   // POST /api/auth/logout
   // Clears the session cookie. Doesn't need to touch KV — sessions are
   // stateless signed tokens, so "logging out" just means the browser
   // stops sending a valid cookie.

   import { buildClearCookieHeader } from "../../_auth/cookies.js";

   export async function onRequestPost(context) {
     return new Response(JSON.stringify({ success: true }), {
       status: 200,
       headers: {
         "Content-Type": "application/json",
         "Set-Cookie": buildClearCookieHeader(),
       },
     });
   }