// public/js/chat.js
//
// The chat screen: per-agent conversation sidebar (a slide-in drawer on
// phones), opening/deleting conversations, sending messages, forwarding
// a message to another agent, and the API-key picker in the header.
//
// - Input: rich-text editor (editor.js) - multi-line + formatting, sent
//   as Markdown. User AND assistant messages are rendered as sanitized
//   Markdown (marked + DOMPurify).
// - Keys + ISOLATION: several keys per provider are allowed, and each key
//   has its OWN conversations (keys may belong to different provider
//   accounts, and the whole history is sent with every message). The
//   header's #key-select picks the key; switching it clears the open chat
//   and shows that key's conversations. A conversation is only ever sent
//   with its own key (the server enforces this too). Content moves between
//   keys only via Forward, one message at a time.
// - Read-only: if a key is removed and its conversations kept, they're
//   listed in an "archived" group, can be read/copied/forwarded/deleted,
//   but not continued.
// - Usage limits: each /api/chat reply carries the provider's rate-limit
//   snapshot for the key used; it's saved in this browser (limits.js) and
//   shown as the key dropdown's tooltip and under the key in Settings.
// - Pending state: while a request is in flight for a conversation, only
//   THAT conversation's input is disabled (thinking indicator + ⏳ in the
//   sidebar); other conversations/agents stay usable
//   (state.pendingConversations, see state.js).
// - Mobile: under ~700px the sidebar is an off-canvas drawer opened by
//   the ☰ button (#sidebar-toggle) and closed by the backdrop, Escape,
//   or picking/creating a conversation.

import { state } from "./state.js";
import { showToast } from "./toast.js";
import { createEditor } from "./editor.js";
import { fetchKeys, keysForProvider, getSelectedKeyId, setSelectedKeyId, findKey } from "./keys.js";
import { saveLimits, describeLimits, clearAllLimits } from "./limits.js";

const messagesEl = document.getElementById("messages");
const chatError = document.getElementById("chat-error");
const messageForm = document.getElementById("message-form");
const sendButton = document.getElementById("send-button");
const agentSelect = document.getElementById("agent-select");
const keySelect = document.getElementById("key-select");
const sidebar = document.getElementById("conversation-sidebar");
const sidebarToggle = document.getElementById("sidebar-toggle");
const sidebarBackdrop = document.getElementById("sidebar-backdrop");
const sidebarTitle = document.getElementById("sidebar-title");
const readonlyNotice = document.getElementById("readonly-notice");

const AGENT_LABELS = {
  dummy: "Dummy (test)",
  gemini: "Gemini",
  openai: "OpenAI",
  claude: "Claude",
};
const agentLabel = (id) => AGENT_LABELS[id] || id;

let editor = null;
let currentReadOnly = false; // open conversation's key was removed

// The key whose conversations are shown (null for dummy / no key yet).
function currentKeyId() {
  return state.currentAgentId === "dummy" ? null : getSelectedKeyId(state.currentAgentId);
}

// ---------------------------------------------------------------- errors

function showChatError(message) {
  chatError.textContent = message;
  chatError.classList.remove("hidden");
}

function clearChatError() {
  chatError.classList.add("hidden");
}

// -------------------------------------------------------------- markdown

// User text is rendered with breaks:true so single line breaks show as
// typed; assistant text uses standard Markdown rules.
function renderMarkdown(text, { breaks = false } = {}) {
  return DOMPurify.sanitize(marked.parse(text, { breaks }));
}

// ---------------------------------------------------------- mobile drawer

const isDrawerLayout = () => window.matchMedia("(max-width: 43.75rem)").matches;

function openSidebar() {
  sidebar.classList.add("open");
  sidebarBackdrop.classList.add("open");
  sidebarToggle.setAttribute("aria-expanded", "true");
}

function closeSidebar() {
  sidebar.classList.remove("open");
  sidebarBackdrop.classList.remove("open");
  sidebarToggle.setAttribute("aria-expanded", "false");
}

// ------------------------------------------------------------ key picker

function renderKeySelect() {
  const agentId = state.currentAgentId;
  if (agentId === "dummy") {
    keySelect.classList.add("hidden");
    updateSidebarTitle();
    return;
  }
  keySelect.classList.remove("hidden");
  keySelect.innerHTML = "";

  const keys = keysForProvider(agentId);
  if (keys.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No key — add one in Settings";
    keySelect.appendChild(option);
    keySelect.disabled = true;
    updateSidebarTitle();
    return;
  }

  keySelect.disabled = false;
  keys.forEach((key) => {
    const option = document.createElement("option");
    option.value = key.id;
    option.textContent = key.label;
    keySelect.appendChild(option);
  });
  keySelect.value = getSelectedKeyId(agentId);
  updateKeyTooltip();
  updateSidebarTitle();
}

function updateSidebarTitle() {
  const key = findKey(currentKeyId());
  sidebarTitle.textContent = key ? `Conversations · ${key.label}` : "Conversations";
  sidebarTitle.title = key ? `Only conversations of the key “${key.label}”` : "";
}

// Hover text on the key dropdown = last known usage limits of that key.
function updateKeyTooltip() {
  keySelect.title = keySelect.value ? describeLimits(keySelect.value, state.currentAgentId) : "";
}

// --------------------------------------------------------- input / state

// Enables/disables the editor + Send based on whether the CURRENTLY
// VIEWED conversation is pending. Call whenever currentConversationId
// changes or a request starts/finishes.
function syncInputEnabled() {
  const isPending = state.pendingConversations.has(state.currentConversationId);
  const blocked = isPending || currentReadOnly;
  editor.setDisabled(blocked, currentReadOnly ? "Read-only conversation" : isPending ? "Waiting for a reply…" : "Type a message…");
  sendButton.disabled = blocked;
  readonlyNotice.classList.toggle("hidden", !currentReadOnly);
  // Read-only: hide the composer entirely (a draft typed for another
  // conversation stays in it, untouched, for when the user goes back).
  messageForm.classList.toggle("hidden", currentReadOnly);
  readonlyNotice.textContent = currentReadOnly
    ? "Read-only: this conversation's API key was removed. You can still read, copy and forward its messages."
    : "";
}

function resetView() {
  currentReadOnly = false;
  state.currentConversationId = null;
  messagesEl.innerHTML = "";
  clearChatError();
  syncInputEnabled();
}

function scrollToBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function appendThinkingIndicator() {
  const div = document.createElement("div");
  div.className = "message assistant thinking message-enter";
  div.dataset.thinking = "true";
  const body = document.createElement("div");
  body.className = "message-body";
  for (let i = 0; i < 3; i++) {
    const dot = document.createElement("span");
    dot.className = "thinking-dot";
    body.appendChild(dot);
  }
  div.appendChild(body);
  messagesEl.appendChild(div);
  scrollToBottom();
}

function removeThinkingIndicator() {
  messagesEl.querySelector('[data-thinking="true"]')?.remove();
}

// ------------------------------------------------------------ forwarding

// Switches the header (agent + key) to a forward target.
function selectTarget(agentId, keyId) {
  agentSelect.value = agentId;
  state.currentAgentId = agentId;
  if (keyId) setSelectedKeyId(agentId, keyId);
  renderKeySelect();
}

function targetLabel(agentId, keyId) {
  const key = keyId ? findKey(keyId) : null;
  return agentLabel(agentId) + (key ? ` · ${key.label}` : "");
}

function forwardToNewConversation(content, agentId, keyId) {
  selectTarget(agentId, keyId);
  resetView();
  editor.setMarkdown(content);
  showToast(`Forwarded to a new ${targetLabel(agentId, keyId)} chat — edit and send`);
  refreshConversationList();
}

async function forwardToExistingConversation(content, agentId, keyId, conversationId) {
  selectTarget(agentId, keyId);
  clearChatError();
  showToast("Loading conversation…");

  await openConversation(conversationId);

  if (!state.pendingConversations.has(conversationId)) {
    editor.setMarkdown(content);
    showToast(`Forwarded into a ${targetLabel(agentId, keyId)} chat — edit and send`);
  } else {
    showToast("That conversation is still waiting for a reply — try again shortly");
  }
}

// Forward targets: Dummy, plus one entry per saved key ("Gemini · Work").
// Picking a key lists only THAT key's (non-read-only) conversations.
function forwardTargets() {
  const targets = [{ agentId: "dummy", keyId: null }];
  ["gemini", "openai", "claude"].forEach((agentId) => {
    keysForProvider(agentId).forEach((key) => targets.push({ agentId, keyId: key.id }));
  });
  return targets;
}

function buildForwardMenu(content) {
  const menu = document.createElement("div");
  menu.className = "forward-menu hidden";

  function renderTargets() {
    menu.innerHTML = "";
    const targets = forwardTargets();
    targets.forEach(({ agentId, keyId }) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = targetLabel(agentId, keyId);
      btn.addEventListener("click", () => showConversations(agentId, keyId));
      menu.appendChild(btn);
    });
    if (targets.length === 1) {
      const hint = document.createElement("span");
      hint.className = "forward-hint";
      hint.textContent = "Add API keys in Settings to forward to real agents.";
      menu.appendChild(hint);
    }
  }

  async function showConversations(agentId, keyId) {
    menu.innerHTML = "";
    const submenu = document.createElement("div");
    submenu.className = "forward-submenu";
    const loading = document.createElement("div");
    loading.className = "loading-text";
    loading.textContent = "Loading conversations…";
    submenu.appendChild(loading);
    menu.appendChild(submenu);

    const qs = `agentId=${agentId}` + (keyId ? `&keyId=${encodeURIComponent(keyId)}` : "");
    const res = await fetch(`/api/conversations/list?${qs}`, { credentials: "include" });
    const data = await res.json();
    submenu.innerHTML = "";

    const newOption = document.createElement("button");
    newOption.type = "button";
    newOption.className = "new-conversation-option";
    newOption.textContent = `+ New ${targetLabel(agentId, keyId)} conversation`;
    newOption.addEventListener("click", () => {
      forwardToNewConversation(content, agentId, keyId);
      menu.classList.add("hidden");
    });
    submenu.appendChild(newOption);

    if (data.success) {
      data.conversations.filter((c) => !c.readOnly).forEach((conv) => {
        const convBtn = document.createElement("button");
        convBtn.type = "button";
        convBtn.textContent = conv.title || "Untitled conversation";
        convBtn.addEventListener("click", () => {
          forwardToExistingConversation(content, agentId, keyId, conv.conversationId);
          menu.classList.add("hidden");
        });
        submenu.appendChild(convBtn);
      });
    }
  }

  menu.renderTargets = renderTargets;
  return menu;
}

// -------------------------------------------------------------- messages

// options: { agentId, keyId, animate } - agentId/keyId only for replies;
// animate only for messages just sent/received (not history reloads).
function appendMessage(role, content, { agentId = null, keyId = null, animate = false } = {}) {
  const div = document.createElement("div");
  div.className = `message ${role}` + (animate ? " message-enter" : "");

  if (role === "assistant" && agentId) {
    const tag = document.createElement("span");
    tag.className = "agent-tag";
    const key = keyId ? findKey(keyId) : null;
    tag.textContent = agentLabel(agentId) + (key ? ` · ${key.label}` : "");
    div.appendChild(tag);
  }

  const body = document.createElement("div");
  body.className = "message-body";
  body.innerHTML = renderMarkdown(content, { breaks: role === "user" });
  div.appendChild(body);

  const actions = document.createElement("div");
  actions.className = "message-actions";

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "copy-button";
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(content);
      showToast("Copied to clipboard");
    } catch {
      showToast("Could not copy — clipboard access denied");
    }
  });
  actions.appendChild(copyBtn);

  const forwardBtn = document.createElement("button");
  forwardBtn.type = "button";
  forwardBtn.className = "copy-button";
  forwardBtn.textContent = "Forward";
  actions.appendChild(forwardBtn);

  const forwardMenu = buildForwardMenu(content);
  actions.appendChild(forwardMenu);
  forwardBtn.addEventListener("click", () => {
    if (forwardMenu.classList.contains("hidden")) forwardMenu.renderTargets(); // keys may have changed
    forwardMenu.classList.toggle("hidden");
  });

  div.appendChild(actions);
  messagesEl.appendChild(div);
  scrollToBottom();
  return div;
}

// --------------------------------------------------------- conversations

async function startNewConversation() {
  const res = await fetch("/api/conversations/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ agentId: state.currentAgentId, keyId: currentKeyId() }),
  });
  const data = await res.json();
  if (data.success) {
    state.currentConversationId = data.conversationId;
    currentReadOnly = false;
    clearChatError();
    syncInputEnabled();
    await refreshConversationList();
  } else {
    showChatError(data.error || "Could not start a new conversation");
  }
}

function buildConversationItem(conv) {
  const isPending = state.pendingConversations.has(conv.conversationId);
  const item = document.createElement("div");
  item.className = "conversation-item";
  if (conv.conversationId === state.currentConversationId) item.classList.add("active");
  if (!conv.title || isPending) item.classList.add("empty-title");
  if (conv.readOnly) item.classList.add("read-only");

  const titleBtn = document.createElement("button");
  titleBtn.type = "button";
  titleBtn.className = "conversation-item-title";
  titleBtn.textContent = (conv.title || "New conversation") + (isPending ? " ⏳" : "");
  titleBtn.addEventListener("click", () => {
    openConversation(conv.conversationId);
    if (isDrawerLayout()) closeSidebar();
  });

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "conversation-item-delete";
  deleteBtn.textContent = "✕";
  deleteBtn.title = "Delete conversation";
  deleteBtn.setAttribute("aria-label", `Delete conversation "${conv.title || "New conversation"}"`);
  deleteBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (confirm("Delete this conversation permanently?")) deleteConversation(conv.conversationId);
  });

  item.appendChild(titleBtn);
  item.appendChild(deleteBtn);
  return item;
}

// Sidebar = the selected key's conversations, then an "archived" group with
// the provider's read-only conversations (their key was removed).
async function refreshConversationList() {
  const agentId = state.currentAgentId;
  const keyId = currentKeyId();
  const listEl = document.getElementById("conversation-list");

  const qs = `agentId=${agentId}` + (keyId ? `&keyId=${encodeURIComponent(keyId)}` : "");
  const res = await fetch(`/api/conversations/list?${qs}`, { credentials: "include" });
  const data = await res.json();
  if (!data.success || agentId !== state.currentAgentId || keyId !== currentKeyId()) return; // switched meanwhile

  const active = data.conversations.filter((c) => !c.readOnly && (agentId === "dummy" || c.keyId === keyId));
  const archived = data.conversations.filter((c) => c.readOnly);

  listEl.innerHTML = "";
  if (agentId !== "dummy" && !keyId) {
    const hint = document.createElement("p");
    hint.className = "conversation-empty";
    hint.textContent = `Add a ${agentLabel(agentId)} API key in Settings to start.`;
    listEl.appendChild(hint);
  } else if (active.length === 0) {
    const empty = document.createElement("p");
    empty.className = "conversation-empty";
    empty.textContent = "No conversations with this key yet.";
    listEl.appendChild(empty);
  }
  active.forEach((conv) => listEl.appendChild(buildConversationItem(conv)));

  if (archived.length > 0) {
    const heading = document.createElement("p");
    heading.className = "conversation-group";
    heading.textContent = "Archived · key removed (read-only)";
    listEl.appendChild(heading);
    archived.forEach((conv) => listEl.appendChild(buildConversationItem(conv)));
  }
}

async function openConversation(conversationId) {
  clearChatError();

  const res = await fetch(`/api/conversations/get?id=${conversationId}`, { credentials: "include" });
  const data = await res.json();

  if (!data.success) {
    showChatError(data.error || "Could not load conversation");
    return;
  }

  const conv = data.conversation;
  state.currentConversationId = conversationId;
  currentReadOnly = !!conv.readOnly;
  // Keep the header on the conversation's own key (e.g. when forwarding
  // into an existing conversation), so the next send uses that key.
  if (!conv.readOnly && conv.keyId && conv.keyId !== currentKeyId()) {
    setSelectedKeyId(conv.agentId, conv.keyId);
    renderKeySelect();
  }
  messagesEl.innerHTML = "";
  data.conversation.messages.forEach((m) => {
    appendMessage(m.role, m.content, m.role === "assistant"
      ? { agentId: data.conversation.agentId, keyId: m.keyId || null }
      : {});
  });

  if (state.pendingConversations.has(conversationId)) appendThinkingIndicator();
  syncInputEnabled();
  await refreshConversationList();
}

async function deleteConversation(conversationId) {
  const res = await fetch("/api/conversations/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ conversationId }),
  });
  const data = await res.json();

  if (!data.success) {
    showChatError(data.error || "Could not delete conversation");
    return;
  }

  if (conversationId === state.currentConversationId) resetView();
  showToast("Conversation deleted");
  await refreshConversationList();
}

// ------------------------------------------------------------------ send

async function handleSend() {
  clearChatError();

  if (state.pendingConversations.has(state.currentConversationId)) {
    showToast("Still waiting for a reply in this conversation");
    return;
  }
  if (currentReadOnly) {
    showToast("This conversation is read-only — forward a message to continue elsewhere");
    return;
  }

  const message = editor.getMarkdown();
  if (!message) return;

  // Captured now: the user may switch agent/key while the reply is pending.
  // The server only accepts the conversation's own key (key isolation).
  const agentId = state.currentAgentId;
  const keyId = currentKeyId();
  if (agentId !== "dummy" && !keyId) {
    showChatError(`No ${agentLabel(agentId)} API key yet — add one in Settings.`);
    return;
  }

  if (!state.currentConversationId) {
    await startNewConversation();
    if (!state.currentConversationId) return;
  }
  const conversationId = state.currentConversationId;

  const userBubble = appendMessage("user", message, { animate: true });
  editor.clear();

  state.pendingConversations.add(conversationId);
  syncInputEnabled();
  appendThinkingIndicator();
  refreshConversationList();

  // On failure the message was NOT saved server-side: remove the bubble
  // and give the text back so nothing typed is lost.
  function restoreDraft() {
    userBubble.remove();
    if (editor.isEmpty()) editor.setMarkdown(message);
  }

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ agentId, message, conversationId, keyId }),
    });
    const data = await res.json();
    state.pendingConversations.delete(conversationId);

    // Remember the provider's rate-limit snapshot for this key (success OR
    // a rate-limit error both carry one), then refresh the tooltip.
    if (data.limits && (data.keyId || keyId)) {
      saveLimits(data.keyId || keyId, data.limits);
      updateKeyTooltip();
    }

    if (state.currentConversationId === conversationId) {
      removeThinkingIndicator();
      syncInputEnabled();
      if (data.success) {
        appendMessage("assistant", data.text, { agentId, keyId: data.keyId, animate: true });
      } else {
        restoreDraft();
        showChatError(data.error || "Something went wrong");
      }
    } else if (data.success) {
      showToast(`Reply ready in your ${agentLabel(agentId)} conversation`);
    } else {
      showToast(`${agentLabel(agentId)} request failed: ${data.error || "unknown error"}`);
    }

    await refreshConversationList();
  } catch (err) {
    state.pendingConversations.delete(conversationId);
    if (state.currentConversationId === conversationId) {
      removeThinkingIndicator();
      syncInputEnabled();
      restoreDraft();
      showChatError("Network error: " + err.message);
    }
    refreshConversationList();
  }
}

// ------------------------------------------------------------------ init

export function initChat() {
  editor = createEditor({
    el: document.getElementById("message-input"),
    toolbar: document.getElementById("editor-toolbar"),
    onSubmit: handleSend,
  });

  messageForm.addEventListener("submit", (e) => {
    e.preventDefault();
    handleSend();
  });

  document.getElementById("sidebar-new-chat").addEventListener("click", (e) => {
    e.preventDefault();
    resetView();
    startNewConversation();
    if (isDrawerLayout()) closeSidebar();
    editor.focus();
  });

  agentSelect.addEventListener("change", () => {
    state.currentAgentId = agentSelect.value;
    renderKeySelect();
    resetView();
    showToast(`Switched to ${agentLabel(agentSelect.value)}`);
    refreshConversationList();
  });

  // Each key has its own conversations: switching key closes the open
  // chat and shows that key's list.
  keySelect.addEventListener("change", () => {
    setSelectedKeyId(state.currentAgentId, keySelect.value);
    updateKeyTooltip();
    updateSidebarTitle();
    resetView();
    refreshConversationList();
    const key = findKey(keySelect.value);
    if (key) showToast(`Switched to “${key.label}” — showing its conversations`);
  });

  // Mobile drawer
  sidebarToggle.addEventListener("click", () => {
    sidebar.classList.contains("open") ? closeSidebar() : openSidebar();
  });
  sidebarBackdrop.addEventListener("click", closeSidebar);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && sidebar.classList.contains("open")) closeSidebar();
  });
  window.matchMedia("(max-width: 43.75rem)").addEventListener("change", (e) => {
    if (!e.matches) closeSidebar(); // back to desktop layout
  });

  // Settings added/edited/removed keys (see keys.js / settings.js)
  document.addEventListener("keys-changed", (e) => {
    renderKeySelect();
    const deleted = e.detail?.deletedConversationIds || [];
    if (deleted.includes(state.currentConversationId)) resetView();
    else if (state.currentConversationId) openConversation(state.currentConversationId); // may now be read-only
    refreshConversationList();
  });

  // Close an open Forward menu when tapping/clicking anywhere else.
  // composedPath() is the path at dispatch time - needed because picking
  // an agent replaces the menu's buttons, detaching e.target.
  document.addEventListener("click", (e) => {
    const path = e.composedPath();
    document.querySelectorAll(".forward-menu:not(.hidden)").forEach((menu) => {
      if (!path.includes(menu.parentElement)) menu.classList.add("hidden");
    });
  });

  syncInputEnabled();
}

export async function onChatScreenShown() {
  state.currentAgentId = agentSelect.value;
  await fetchKeys();
  renderKeySelect();
  refreshConversationList();
}

export function onChatScreenHidden() {
  clearAllLimits(); // logout: don't leave another user's usage data in this browser
  closeSidebar();
  resetView();
  editor.clear();
}