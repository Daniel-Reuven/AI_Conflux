// functions/_auth/session.js
   //
   // Creates and verifies signed session tokens using HMAC-SHA256.
   // The token format is: base64(payloadJSON) + "." + hex(signature)
   // Because it's signed (not encrypted), don't put secrets in the payload —
   // just non-sensitive identifiers like userId/email. Anyone can READ it,
   // but nobody can FORGE or TAMPER with it without knowing SESSION_SECRET.

   function bufferToHex(buffer) {
     return [...new Uint8Array(buffer)]
       .map((b) => b.toString(16).padStart(2, "0"))
       .join("");
   }

   async function importHmacKey(secretHex) {
     const keyBytes = new Uint8Array(
       secretHex.match(/.{1,2}/g).map((byte) => parseInt(byte, 16))
     );
     return crypto.subtle.importKey(
       "raw",
       keyBytes,
       { name: "HMAC", hash: "SHA-256" },
       false,
       ["sign", "verify"]
     );
   }

   // payload: plain object, e.g. { userId, email }
   // secretHex: the SESSION_SECRET value from env
   export async function createSessionToken(payload, secretHex) {
     const key = await importHmacKey(secretHex);
     const payloadB64 = btoa(JSON.stringify(payload));
     const signature = await crypto.subtle.sign(
       "HMAC",
       key,
       new TextEncoder().encode(payloadB64)
     );
     return `${payloadB64}.${bufferToHex(signature)}`;
   }

   // Returns the decoded payload if the token is valid, otherwise null.
   export async function verifySessionToken(token, secretHex) {
     const [payloadB64, sigHex] = token.split(".");
     if (!payloadB64 || !sigHex) return null;

     const key = await importHmacKey(secretHex);
     const expectedSig = await crypto.subtle.sign(
       "HMAC",
       key,
       new TextEncoder().encode(payloadB64)
     );
     const expectedHex = bufferToHex(expectedSig);

     if (expectedHex !== sigHex) return null; // tampered or wrong secret
     return JSON.parse(atob(payloadB64));
   }