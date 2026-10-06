// functions/_keys/keystore.js
//
// Shared helpers for a user's saved API keys. Every route that touches
// keys (keys/save, keys/list, keys/delete, chat, auth/delete-account)
// goes through here, so the storage format lives in ONE place.
//
// Storage (KV key "userkeys:{userId}"), current format v2 - several keys
// per provider are allowed:
//   { "v": 2, "keys": [
//       { "id": "<uuid>", "provider": "gemini", "label": "Work",
//         "secret": "<iv>:<ciphertext>", "hasWorkspaceId": false,
//         "createdAt": "<iso>" }, ... ] }
// "secret" is AES-GCM encrypted (see _auth/encryption.js) and decrypts to
// JSON { apiKey, workspaceId } - or, for keys saved before the
// workspace-id change, to the plain API key string.
//
// Legacy format (one key per provider), still read transparently:
//   { "openai": "<iv>:<ciphertext>", "gemini": "..." }
// Each legacy entry becomes a key with id "legacy-<provider>". The store
// is rewritten in v2 format the next time it is saved - no migration
// script and no re-entry of keys needed.
//
// Conversations record which keys they were used with (keyIds, written
// by api/chat.js). Conversations from before that change have no keyIds
// and are treated as used with the legacy key of their provider.

import { decryptSecret } from "../_auth/encryption.js";

export const PROVIDERS = ["gemini", "openai", "claude"];
export const PROVIDER_LABELS = { gemini: "Gemini", openai: "OpenAI", claude: "Claude" };
export const MAX_KEYS_PER_USER = 20;
export const MAX_LABEL_LENGTH = 40;

export function keysStorageKey(userId) {
  return `userkeys:${userId}`;
}

export function legacyKeyId(provider) {
  return `legacy-${provider}`;
}

// Returns { v: 2, keys: [...] } - always the v2 shape, migrating legacy data in memory.
export async function loadKeyStore(env, userId) {
  const raw = await env.USERS_KV.get(keysStorageKey(userId));
  if (!raw) return { v: 2, keys: [] };

  const parsed = JSON.parse(raw);
  if (parsed && parsed.v === 2 && Array.isArray(parsed.keys)) return parsed;

  const keys = Object.entries(parsed || {})
    .filter(([provider, secret]) => PROVIDERS.includes(provider) && typeof secret === "string")
    .map(([provider, secret]) => ({
      id: legacyKeyId(provider),
      provider,
      label: `${PROVIDER_LABELS[provider]} key`,
      secret,
      hasWorkspaceId: false,
      createdAt: null,
    }));
  return { v: 2, keys };
}

export async function saveKeyStore(env, userId, store) {
  await env.USERS_KV.put(keysStorageKey(userId), JSON.stringify({ v: 2, keys: store.keys }));
}

// Safe-to-return description of a key - NEVER includes the secret.
export function publicKeyInfo(key) {
  return {
    id: key.id,
    provider: key.provider,
    label: key.label,
    hasWorkspaceId: !!key.hasWorkspaceId,
    createdAt: key.createdAt,
  };
}

// Decrypts a stored key -> { apiKey, workspaceId }.
export async function decryptKey(key, encryptionKeyHex) {
  const decrypted = await decryptSecret(key.secret, encryptionKeyHex);
  try {
    const parsed = JSON.parse(decrypted);
    return { apiKey: parsed.apiKey, workspaceId: parsed.workspaceId || null };
  } catch {
    return { apiKey: decrypted, workspaceId: null }; // legacy plain-string secret
  }
}

// Trims a user-supplied label, strips control characters, caps the length.
export function cleanLabel(label) {
  if (typeof label !== "string") return "";
  return label.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_LABEL_LENGTH);
}

// "Gemini key", then "Gemini key 2", "Gemini key 3", ...
export function defaultLabel(provider, keys) {
  const count = keys.filter((k) => k.provider === provider).length;
  const base = `${PROVIDER_LABELS[provider]} key`;
  return count === 0 ? base : `${base} ${count + 1}`;
}

// Was this conversation (or its sidebar index entry) used with keyId?
export function conversationUsesKey(entry, keyId) {
  const ids = Array.isArray(entry.keyIds) ? entry.keyIds : [legacyKeyId(entry.agentId)];
  return ids.includes(keyId);
}