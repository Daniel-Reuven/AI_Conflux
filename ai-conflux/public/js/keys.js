// public/js/keys.js
//
// Shared client-side view of the user's saved API keys, used by both
// settings.js (manage keys) and chat.js (the key picker in the header).
//
// - PROVIDER_META: display name, "where do I get a key" help and whether
//   the provider takes an extra Workspace ID field (Claude only).
// - fetchKeys(): GET /api/keys/list -> caches [{ id, provider, label,
//   hasWorkspaceId, createdAt, conversationCount }] (never the secrets).
// - Selected key per provider is remembered in localStorage
//   ("ai-conflux:key:<provider>") so the picker survives reloads.
// - notifyKeysChanged(detail): fires a "keys-changed" DOM event after
//   Settings adds/edits/removes keys so chat.js can refresh its picker
//   and sidebar. detail.deletedConversationIds lists conversations that
//   were deleted together with a key.

export const PROVIDER_META = {
  gemini: {
    label: "Gemini",
    hasWorkspace: false,
    infoHtml:
      'Free via <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a> — sign in with a Google account and create a key. No billing required.',
  },
  openai: {
    label: "OpenAI",
    hasWorkspace: false,
    infoHtml:
      'Create a secret key at <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">OpenAI Platform → API keys</a> — a separate account from ChatGPT, and billing must be set up before it works.',
  },
  claude: {
    label: "Claude",
    hasWorkspace: true,
    infoHtml:
      'Create a key at <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer">Anthropic Console → API Keys</a> — requires billing set up. Only add a Workspace ID if your key spans multiple workspaces.',
  },
};

let cachedKeys = [];

export async function fetchKeys() {
  const res = await fetch("/api/keys/list", { credentials: "include" });
  const data = await res.json();
  if (data.success) cachedKeys = data.keys;
  return data;
}

export function getCachedKeys() {
  return cachedKeys;
}

export function keysForProvider(provider) {
  return cachedKeys.filter((k) => k.provider === provider);
}

export function findKey(keyId) {
  return cachedKeys.find((k) => k.id === keyId) || null;
}

function storageName(provider) {
  return `ai-conflux:key:${provider}`;
}

// The remembered key for a provider if it still exists, else its first key, else null.
export function getSelectedKeyId(provider) {
  const keys = keysForProvider(provider);
  if (keys.length === 0) return null;
  let saved = null;
  try { saved = localStorage.getItem(storageName(provider)); } catch { /* storage blocked */ }
  return keys.some((k) => k.id === saved) ? saved : keys[0].id;
}

export function setSelectedKeyId(provider, keyId) {
  try { localStorage.setItem(storageName(provider), keyId); } catch { /* storage blocked */ }
}

export function notifyKeysChanged(detail = {}) {
  document.dispatchEvent(new CustomEvent("keys-changed", { detail }));
}