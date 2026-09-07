// functions/api/test-crypto.js
   //
   // TEMPORARY test route: GET /api/test-crypto
   // Runs both crypto helpers against known test cases and reports pass/fail.
   // Delete this file once signup/login endpoints are built and tested for real.

   import { hashPassword, verifyPassword } from "../_auth/crypto.js";
   import { createSessionToken, verifySessionToken } from "../_auth/session.js";

   export async function onRequestGet(context) {
     const { env } = context;
     const results = {};

     // Test 1: correct password verifies true
     const { hash, salt } = await hashPassword("correct-horse-battery-staple");
     results.correctPasswordVerifies = await verifyPassword(
       "correct-horse-battery-staple",
       hash,
       salt
     );

     // Test 2: wrong password verifies false
     results.wrongPasswordRejected = !(await verifyPassword(
       "wrong-password",
       hash,
       salt
     ));

     // Test 3: session token round-trip
     const token = await createSessionToken(
       { userId: "test-user-1", email: "test@example.com" },
       env.SESSION_SECRET
     );
     const decoded = await verifySessionToken(token, env.SESSION_SECRET);
     results.sessionRoundTrips =
       decoded?.userId === "test-user-1" && decoded?.email === "test@example.com";

     // Test 4: tampered token is rejected
     const tamperedToken = token.slice(0, -2) + "00";
     const tamperedResult = await verifySessionToken(tamperedToken, env.SESSION_SECRET);
     results.tamperedTokenRejected = tamperedResult === null;

     const allPassed = Object.values(results).every((v) => v === true);

     return new Response(JSON.stringify({ allPassed, results }, null, 2), {
       headers: { "Content-Type": "application/json" },
     });
   }