// functions/_auth/crypto.js
   //
   // Password hashing utilities using the Web Crypto API (built into the
   // Workers runtime — no external package needed).
   //
   // Algorithm: PBKDF2 with SHA-256, 100,000 iterations, 16-byte random salt.
   // This is a well-established, standards-based choice for password hashing
   // when a dedicated library like bcrypt/argon2 isn't available.

   function bufferToHex(buffer) {
     return [...new Uint8Array(buffer)]
       .map((b) => b.toString(16).padStart(2, "0"))
       .join("");
   }

   function hexToBuffer(hex) {
     const bytes = new Uint8Array(hex.length / 2);
     for (let i = 0; i < hex.length; i += 2) {
       bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
     }
     return bytes.buffer;
   }

   // Hashes a plaintext password. Returns { hash, salt } — both hex strings.
   // Store BOTH in KV; you need the salt again to verify later.
   export async function hashPassword(password) {
     const salt = crypto.getRandomValues(new Uint8Array(16));
     const keyMaterial = await crypto.subtle.importKey(
       "raw",
       new TextEncoder().encode(password),
       "PBKDF2",
       false,
       ["deriveBits"]
     );
     const derivedBits = await crypto.subtle.deriveBits(
       { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
       keyMaterial,
       256
     );
     return {
       hash: bufferToHex(derivedBits),
       salt: bufferToHex(salt.buffer),
     };
   }

   // Re-hashes the given password with the STORED salt, and compares to the
   // STORED hash. Returns true/false. Never compare plaintext passwords directly.
   export async function verifyPassword(password, storedHashHex, storedSaltHex) {
     const salt = new Uint8Array(hexToBuffer(storedSaltHex));
     const keyMaterial = await crypto.subtle.importKey(
       "raw",
       new TextEncoder().encode(password),
       "PBKDF2",
       false,
       ["deriveBits"]
     );
     const derivedBits = await crypto.subtle.deriveBits(
       { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
       keyMaterial,
       256
     );
     return bufferToHex(derivedBits) === storedHashHex;
   }