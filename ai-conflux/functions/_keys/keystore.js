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
// KEY ISOLATION: every conversation belongs to exactly ONE saved key
// (conversation.keyId, mirrored in its sidebar index entry). It is only
// ever continued with that key - never with another key, not even of the
// same provider, because two keys may belong to different provider
// accounts and sending the history would leak it across accounts. If the
// key is removed and the user keeps the conversations, they become
// read-only (still readable/forwardable, no sending).
// Older data is mapped lazily by resolveConversationKey() below; the
// record is rewritten with a plain keyId the next time it is saved.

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

// Which key a conversation (or its sidebar index entry) belongs to.
// Returns { keyId, readOnly }:
//   keyId    - the owning key's id (null for the dummy agent / no key at all)
//   readOnly - true when that key no longer exists (removed, conversations kept)
// Mapping of older records (before key isolation):
//   keyId field present           -> that key
//   keyIds: [..] (multi-key era)  -> the most recently added key in it that
//                                    still exists, else the first one (read-only)
//   keyIds: []  (created, unused) -> the provider's first saved key
//   no key info (single-key era)  -> "legacy-<provider>"
export function resolveConversationKey(entry, store) {
  if (!entry || entry.agentId === "dummy") return { keyId: null, readOnly: false };

  const providerKeys = store.keys.filter((k) => k.provider === entry.agentId);
  const exists = (id) => providerKeys.some((k) => k.id === id);

  let keyId;
  if (typeof entry.keyId === "string") {
    keyId = entry.keyId;
  } else if (Array.isArray(entry.keyIds) && entry.keyIds.length > 0) {
    keyId = [...entry.keyIds].reverse().find(exists) || entry.keyIds[0];
  } else if (Array.isArray(entry.keyIds)) {
    keyId = providerKeys[0]?.id || null;
  } else {
    keyId = legacyKeyId(entry.agentId);
  }

  return { keyId, readOnly: !keyId || !exists(keyId) };
}