// public/js/settings.js
//
// Settings modal: API keys + account. Self-contained - call
// initSettings() once on page load.
//
// API keys (several per provider are allowed):
//   - The list shows every saved key: provider, name, how many
//     conversations belong to it (each conversation belongs to exactly one
//     key - key isolation), its last known usage limits (limits.js), and
//     Edit / Remove buttons. Keys themselves
//     are never shown (the server never returns them).
//   - "+ Add new provider" opens a form: pick the provider type first,
//     then the matching fields appear (name, API key, and a Workspace ID
//     field for Claude only) plus where-to-get-a-key help.
//   - Edit: rename a key and/or paste a replacement key (same id, so its
//     conversations stay linked).
//   - Remove: if the key has conversations, asks whether to delete them
//     too, or keep them READ-ONLY (readable, copyable, forwardable and
//     deletable, but no longer continuable - they never move to another
//     key, since that key may belong to a different account).
//   After any change, keys.js notifyKeysChanged() lets chat.js refresh.
//
// Account: "Delete account" asks for the password, then calls
// POST /api/auth/delete-account (removes ALL of the user's data from KV)
// and reloads the page, which lands on the login screen.

import { PROVIDER_META, fetchKeys, getCachedKeys, notifyKeysChanged } from "./keys.js";
import { showToast } from "./toast.js";
import { describeLimits, clearLimits, clearAllLimits } from "./limits.js";

const settingsModal = document.getElementById("settings-modal");
const settingsError = document.getElementById("settings-error");
const keyListEl = document.getElementById("key-list");
const addButton = document.getElementById("add-key-button");
const addForm = document.getElementById("add-key-form");

function showSettingsError(message) {
  settingsError.textContent = message;
  settingsError.classList.remove("hidden");
}

function clearSettingsError() {
  settingsError.classList.add("hidden");
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  return res.json();
}

// Small DOM helper: el("button", { className: "x", type: "button" }, "Text")
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([k, v]) => {
    if (k === "dataset") Object.assign(node.dataset, v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  });
  children.flat().forEach((c) => node.append(c));
  return node;
}

function pluralConversations(n) {
  return `${n} conversation${n === 1 ? "" : "s"}`;
}

// ------------------------------------------------------------- key list

function renderKeyList() {
  const keys = getCachedKeys();
  keyListEl.innerHTML = "";

  if (keys.length === 0) {
    keyListEl.append(el("p", { className: "key-list-empty" },
      "No API keys yet. Add one to start chatting — Gemini keys are free."));
    return;
  }

  keys.forEach((key) => keyListEl.append(buildKeyRow(key)));
}

function buildKeyRow(key) {
  const meta = PROVIDER_META[key.provider] || { label: key.provider };
  const row = el("div", { className: "key-row" });

  const head = el("div", { className: "key-row-head" },
    el("span", { className: "provider-badge", dataset: { provider: key.provider } }, meta.label),
    el("span", { className: "key-row-name" }, key.label),
  );
  const details = [key.conversationCount ? pluralConversations(key.conversationCount) : "No conversations yet"];
  if (key.hasWorkspaceId) details.push("Workspace ID set");
  const sub = el("p", { className: "key-row-meta" }, details.join(" · "));
  const limits = el("p", { className: "key-row-limits" }, describeLimits(key.id, key.provider));

  const actions = el("div", { className: "key-row-actions" });
  const editBtn = el("button", { type: "button", className: "btn btn-secondary" }, "Edit");
  const removeBtn = el("button", { type: "button", className: "btn btn-danger" }, "Remove");
  actions.append(editBtn, removeBtn);

  const panel = el("div", { className: "key-row-panel hidden" });

  editBtn.addEventListener("click", () => {
    panel.replaceChildren(buildEditPanel(key, () => panel.classList.add("hidden")));
    panel.classList.toggle("hidden");
  });
  removeBtn.addEventListener("click", () => {
    panel.replaceChildren(buildRemovePanel(key, () => panel.classList.add("hidden")));
    panel.classList.remove("hidden");
  });

  row.append(head, sub, limits, actions, panel);
  return row;
}

function buildEditPanel(key, close) {
  const meta = PROVIDER_META[key.provider] || {};
  const nameInput = el("input", { type: "text", value: key.label, maxLength: 40, placeholder: "Name" });
  const keyInput = el("input", { type: "password", placeholder: "New API key (leave empty to keep the current one)", autocomplete: "off" });
  const wsInput = meta.hasWorkspace
    ? el("input", { type: "text", placeholder: "Workspace ID (optional — multi-workspace keys only)" })
    : null;

  const save = el("button", { type: "button", className: "btn btn-primary" }, "Save");
  const cancel = el("button", { type: "button", className: "btn btn-secondary" }, "Cancel");
  cancel.addEventListener("click", close);
  save.addEventListener("click", async () => {
    clearSettingsError();
    const body = { keyId: key.id, label: nameInput.value };
    if (keyInput.value.trim()) {
      body.apiKey = keyInput.value.trim();
      if (wsInput) body.workspaceId = wsInput.value.trim();
    }
    save.disabled = true;
    const data = await postJson("/api/keys/save", body);
    save.disabled = false;
    if (!data.success) return showSettingsError(data.error || "Could not save");
    showToast("Key updated");
    await refreshKeys();
  });

  return el("div", { className: "form-stack" },
    el("label", { className: "field-label" }, "Name", nameInput),
    el("label", { className: "field-label" }, "Replace key", keyInput),
    wsInput ? el("label", { className: "field-label" }, "Workspace ID", wsInput) : "",
    el("div", { className: "button-row" }, save, cancel),
  );
}

function buildRemovePanel(key, close) {
  const count = key.conversationCount || 0;
  const cancel = el("button", { type: "button", className: "btn btn-secondary" }, "Cancel");
  cancel.addEventListener("click", close);

  async function remove(deleteConversations, button) {
    clearSettingsError();
    button.disabled = true;
    const data = await postJson("/api/keys/delete", { keyId: key.id, deleteConversations });
    button.disabled = false;
    if (!data.success) return showSettingsError(data.error || "Could not remove key");
    clearLimits(key.id);
    const n = data.deletedConversationIds?.length || 0;
    const kept = data.readOnlyConversations || 0;
    showToast(n ? `Key and ${pluralConversations(n)} deleted`
      : kept ? `Key removed — ${pluralConversations(kept)} kept read-only` : "Key removed");
    await refreshKeys({ deletedConversationIds: data.deletedConversationIds || [] });
  }

  if (count === 0) {
    const confirmBtn = el("button", { type: "button", className: "btn btn-danger" }, "Remove key");
    confirmBtn.addEventListener("click", () => remove(false, confirmBtn));
    return el("div", { className: "form-stack" },
      el("p", { className: "panel-text" }, `Remove “${key.label}”? Also revoke it in the provider's console if it may have leaked.`),
      el("div", { className: "button-row" }, confirmBtn, cancel),
    );
  }

  const withConvs = el("button", { type: "button", className: "btn btn-danger" }, `Remove key + delete ${pluralConversations(count)}`);
  const keyOnly = el("button", { type: "button", className: "btn btn-secondary" }, "Remove key, keep them read-only");
  withConvs.addEventListener("click", () => remove(true, withConvs));
  keyOnly.addEventListener("click", () => remove(false, keyOnly));

  return el("div", { className: "form-stack" },
    el("p", { className: "panel-text" },
      `“${key.label}” has ${pluralConversations(count)}. Delete them too (can't be undone), or keep them read-only? ` +
      "Read-only conversations can still be read, copied, forwarded and deleted, but not continued — " +
      "they won't move to another key, since it may belong to a different account."),
    el("div", { className: "button-row" }, withConvs, keyOnly, cancel),
  );
}

// ------------------------------------------------------- add-key form

function resetAddForm() {
  addForm.reset();
  addForm.querySelector("[data-provider-fields]").classList.add("hidden");
  addForm.classList.add("hidden");
  addButton.classList.remove("hidden");
}

function onProviderChosen() {
  const provider = addForm.elements.provider.value;
  const meta = PROVIDER_META[provider];
  const fields = addForm.querySelector("[data-provider-fields]");
  if (!meta) {
    fields.classList.add("hidden");
    return;
  }
  fields.classList.remove("hidden");
  addForm.querySelector("[data-provider-info]").innerHTML = meta.infoHtml; // static, trusted text
  addForm.querySelector("[data-workspace-field]").classList.toggle("hidden", !meta.hasWorkspace);
  addForm.elements.label.placeholder = `Name (optional), e.g. “Personal ${meta.label}”`;
  addForm.elements.apiKey.placeholder = `Paste ${meta.label} API key`;
  addForm.elements.apiKey.focus();
}

async function submitAddForm(e) {
  e.preventDefault();
  clearSettingsError();
  const provider = addForm.elements.provider.value;
  const apiKey = addForm.elements.apiKey.value.trim();
  if (!PROVIDER_META[provider]) return showSettingsError("Choose a provider first");
  if (!apiKey) return showSettingsError("Paste the API key before saving");

  const body = { provider, apiKey, label: addForm.elements.label.value };
  if (PROVIDER_META[provider].hasWorkspace) body.workspaceId = addForm.elements.workspaceId.value.trim();

  const submit = addForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  const data = await postJson("/api/keys/save", body);
  submit.disabled = false;
  if (!data.success) return showSettingsError(data.error || "Could not save key");

  showToast(`Saved “${data.key.label}”`);
  resetAddForm();
  await refreshKeys();
}

// ------------------------------------------------------ account deletion

function initAccountDeletion() {
  const openBtn = document.getElementById("delete-account-open");
  const panel = document.getElementById("delete-account-panel");
  const password = document.getElementById("delete-account-password");
  const confirmBtn = document.getElementById("delete-account-confirm");

  openBtn.addEventListener("click", () => {
    panel.classList.remove("hidden");
    openBtn.classList.add("hidden");
    password.focus();
  });
  document.getElementById("delete-account-cancel").addEventListener("click", () => {
    panel.classList.add("hidden");
    openBtn.classList.remove("hidden");
    password.value = "";
  });
  confirmBtn.addEventListener("click", async () => {
    clearSettingsError();
    if (!password.value) return showSettingsError("Enter your password to confirm");
    confirmBtn.disabled = true;
    const data = await postJson("/api/auth/delete-account", { password: password.value });
    confirmBtn.disabled = false;
    if (!data.success) return showSettingsError(data.error || "Could not delete account");
    password.value = "";
    clearAllLimits();
    showToast("Account and all data deleted");
    setTimeout(() => window.location.reload(), 900);
  });
}

// ----------------------------------------------------------------- init

async function refreshKeys(changeDetail) {
  const data = await fetchKeys();
  if (!data.success) {
    showSettingsError(data.error || "Could not load your keys");
    return;
  }
  renderKeyList();
  if (changeDetail !== undefined) notifyKeysChanged(changeDetail);
}

function openSettings() {
  clearSettingsError();
  resetAddForm();
  // Don't show the list from the last time the modal was open (counts and
  // limits may have changed since) - show a placeholder until fresh data.
  keyListEl.replaceChildren(el("p", { className: "key-list-empty" }, "Loading your keys…"));
  settingsModal.classList.remove("hidden");
  refreshKeys();
}

function closeSettings() {
  settingsModal.classList.add("hidden");
}

export function initSettings() {
  document.getElementById("settings-link").addEventListener("click", (e) => {
    e.preventDefault();
    openSettings();
  });
  document.getElementById("settings-close").addEventListener("click", closeSettings);
  settingsModal.addEventListener("click", (e) => {
    if (e.target === settingsModal) closeSettings();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !settingsModal.classList.contains("hidden")) closeSettings();
  });

  addButton.addEventListener("click", () => {
    clearSettingsError();
    addButton.classList.add("hidden");
    addForm.classList.remove("hidden");
    addForm.elements.provider.focus();
  });
  addForm.elements.provider.addEventListener("change", onProviderChosen);
  addForm.querySelector("[data-add-cancel]").addEventListener("click", resetAddForm);
  addForm.addEventListener("submit", submitAddForm);

  initAccountDeletion();
}