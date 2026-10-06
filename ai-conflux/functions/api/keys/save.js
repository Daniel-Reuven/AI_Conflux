// functions/api/keys/save.js
//
// POST /api/keys/save
// Requires login. Adds a NEW key, or updates an existing one (several
// keys per provider are allowed - e.g. a personal and a work Gemini key).
//
// Add:    { provider: "gemini"|"openai"|"claude", apiKey: string,
//           label?: string, workspaceId?: string }
// Update: { keyId: string, apiKey?: string, label?: string, workspaceId?: string }
//         - apiKey given  -> replaces the secret (and workspaceId with it)
//         - label given   -> renames the key
//         The key keeps its id, so conversations that used it stay linked.
//
// The secret { apiKey, workspaceId } is AES-GCM encrypted as a whole
// before storage. workspaceId only matters for Claude multi-workspace keys.
// Response: { success, saved: true, key: { id, provider, label, hasWorkspaceId, createdAt } }
// (never the key itself). Storage format: see functions/_keys/keystore.js.

import { requireAuth } from "../../_auth/requireAuth.js";
import { encryptSecret } from "../../_auth/encryption.js";
import {
  PROVIDERS, MAX_KEYS_PER_USER, loadKeyStore, saveKeyStore,
  publicKeyInfo, cleanLabel, defaultLabel,
} from "../../_keys/keystore.js";

export async function onRequestPost(context) {
  const { request, env } = context;

  const session = await requireAuth(request, env);
  if (!session) {
    return json({ success: false, error: "Not logged in" }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ success: false, error: "Invalid JSON body" }, 400);
  }

  const { keyId, provider, label } = body;
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId.trim() : "";

  const store = await loadKeyStore(env, session.userId);

  async function encrypt() {
    return encryptSecret(JSON.stringify({ apiKey, workspaceId: workspaceId || null }), env.ENCRYPTION_KEY);
  }

  // ---- Update an existing key ----
  if (keyId) {
    const key = store.keys.find((k) => k.id === keyId);
    if (!key) {
      return json({ success: false, error: "Key not found" }, 404);
    }
    if (!apiKey && label === undefined) {
      return json({ success: false, error: "Nothing to update - send apiKey and/or label" }, 400);
    }
    if (apiKey) {
      key.secret = await encrypt();
      key.hasWorkspaceId = !!workspaceId;
    }
    if (label !== undefined) {
      key.label = cleanLabel(label) || key.label;
    }
    await saveKeyStore(env, session.userId, store);
    return json({ success: true, saved: true, key: publicKeyInfo(key) });
  }

  // ---- Add a new key ----
  if (!PROVIDERS.includes(provider) || !apiKey) {
    return json(
      { success: false, error: `provider must be one of ${PROVIDERS.join(", ")}, and apiKey is required` },
      400
    );
  }
  if (store.keys.length >= MAX_KEYS_PER_USER) {
    return json({ success: false, error: `You can save up to ${MAX_KEYS_PER_USER} keys` }, 400);
  }

  const key = {
    id: crypto.randomUUID(),
    provider,
    label: cleanLabel(label) || defaultLabel(provider, store.keys),
    secret: await encrypt(),
    hasWorkspaceId: !!workspaceId,
    createdAt: new Date().toISOString(),
  };
  store.keys.push(key);
  await saveKeyStore(env, session.userId, store);

  return json({ success: true, saved: true, key: publicKeyInfo(key) });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}