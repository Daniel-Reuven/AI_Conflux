// functions/api/auth/signup.js
   //
   // POST /api/auth/signup
   // Body: { username: string, password: string, acceptedTerms: true }
   //
   // acceptedTerms must be exactly true (the Terms of Service checkbox on
   // the signup form). The accepted terms version + timestamp are stored
   // on the user record, so if public/terms.html changes materially later
   // we can tell who accepted which version. KEEP TERMS_VERSION IN SYNC
   // with the "Version" line at the top of public/terms.html.
   //
   // Creates a new user record in USERS_KV under key "users:{username}",
   // storing only the password HASH and SALT (never the plaintext password).
   // On success, logs the user in immediately by issuing a session cookie.
   //
   // NOTE: No email verification exists in this app (see README) — usernames
   // are used instead of email specifically to avoid implying a verification
   // flow we don't have.

   import { hashPassword } from "../../_auth/crypto.js";
   import { createSessionToken } from "../../_auth/session.js";
   import { buildSetCookieHeader } from "../../_auth/cookies.js";

   const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,32}$/;
   const TERMS_VERSION = "2026-10-06.2";

   export async function onRequestPost(context) {
     const { request, env } = context;

     let body;
     try {
       body = await request.json();
     } catch {
       return json({ success: false, error: "Invalid JSON body" }, 400);
     }

     const { username, password, acceptedTerms } = body;
     if (!username || !password) {
       return json({ success: false, error: "username and password are required" }, 400);
     }
     if (acceptedTerms !== true) {
       return json({ success: false, error: "You must accept the Terms of Service to sign up" }, 400);
     }
     if (!USERNAME_REGEX.test(username)) {
       return json(
         { success: false, error: "Username must be 3-32 characters, letters/numbers/underscore only" },
         400
       );
     }
     if (password.length < 8) {
       return json({ success: false, error: "Password must be at least 8 characters" }, 400);
     }

     const userKey = `users:${username.toLowerCase()}`;

     const existing = await env.USERS_KV.get(userKey);
     if (existing) {
       return json({ success: false, error: "This username is already taken" }, 409);
     }

     const userId = crypto.randomUUID();
     const { hash, salt } = await hashPassword(password);

     const userRecord = {
       userId,
       username: username.toLowerCase(),
       passwordHash: hash,
       passwordSalt: salt,
       createdAt: new Date().toISOString(),
       termsVersion: TERMS_VERSION,
       termsAcceptedAt: new Date().toISOString(),
     };

     await env.USERS_KV.put(userKey, JSON.stringify(userRecord));

     const token = await createSessionToken(
       { userId, username: userRecord.username },
       env.SESSION_SECRET
     );

     return new Response(
       JSON.stringify({ success: true, userId, username: userRecord.username }),
       {
         status: 201,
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