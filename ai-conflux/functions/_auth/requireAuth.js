// functions/_auth/requireAuth.js
   //
   // Shared guard for protected routes. Returns the verified session payload
   // ({ userId, email }) if logged in, or null if not. Callers should return
   // a 401 response when this returns null.

   import { verifySessionToken } from "./session.js";
   import { getSessionTokenFromRequest } from "./cookies.js";

   export async function requireAuth(request, env) {
     const token = getSessionTokenFromRequest(request);
     if (!token) return null;
     return verifySessionToken(token, env.SESSION_SECRET);
   }