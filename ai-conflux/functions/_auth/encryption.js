// functions/_auth/encryption.js
   //
   // Encrypts/decrypts stored API keys using AES-GCM (authenticated encryption
   // — tampering with ciphertext is detected, not just theoretically possible
   // to overlook). Uses the app-level ENCRYPTION_KEY secret (NOT any user's
   // AI provider key) to derive the actual AES key.
   //
   // Output format: base64(iv) + ":" + base64(ciphertext)
   // A random IV (initialization vector) per encryption is required for
   // AES-GCM security — never reuse an IV with the same key.

   async function importAesKey(secretHex) {
     const keyBytes = new Uint8Array(
       secretHex.match(/.{1,2}/g).map((byte) => parseInt(byte, 16))
     );
     // AES-256-GCM needs a 32-byte key; our secret is 32 random bytes (64 hex chars)
     return crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, [
       "encrypt",
       "decrypt",
     ]);
   }

   function bufferToBase64(buffer) {
     return btoa(String.fromCharCode(...new Uint8Array(buffer)));
   }

   function base64ToBuffer(base64) {
     return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;
   }

   export async function encryptSecret(plaintext, encryptionKeyHex) {
     const key = await importAesKey(encryptionKeyHex);
     const iv = crypto.getRandomValues(new Uint8Array(12)); // 96-bit IV, standard for GCM
     const ciphertext = await crypto.subtle.encrypt(
       { name: "AES-GCM", iv },
       key,
       new TextEncoder().encode(plaintext)
     );
     return `${bufferToBase64(iv)}:${bufferToBase64(ciphertext)}`;
   }

   export async function decryptSecret(stored, encryptionKeyHex) {
     const [ivB64, ciphertextB64] = stored.split(":");
     const key = await importAesKey(encryptionKeyHex);
     const iv = new Uint8Array(base64ToBuffer(ivB64));
     const plaintextBuffer = await crypto.subtle.decrypt(
       { name: "AES-GCM", iv },
       key,
       base64ToBuffer(ciphertextB64)
     );
     return new TextDecoder().decode(plaintextBuffer);
   }