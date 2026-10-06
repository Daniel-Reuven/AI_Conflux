// public/js/chat.js
//
// The chat screen: per-agent conversation sidebar (a slide-in drawer on
// phones), opening/deleting conversations, sending messages, forwarding
// a message to another agent, and the API-key picker in the header.
//
// - Input: rich-text editor (editor.js) - multi-line + formatting, sent
//   as Markdown. User AND assistant messages are rendered as sanitized
//   Markdown (marked + DOMPurify).
// - Keys: several keys per provider are allowed; the header's
//   #key-select picks which one new messages use (remembered per
//   provider, see keys.js). Each reply is tagged with the key that
//   produced it.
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

const AGENT_LABELS = {
  dummy: "Dummy (test)",
  gemini: "Gemini",
  openai: "OpenAI",
  claude: "Claude",
};
const agentLabel = (id) => AGENT_LABELS[id] || id;

let editor = null;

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
  editor.setDisabled(isPending, isPending ? "Waiting for a reply…" : "Type a message…");
  sendButton.disabled = isPending;
}

function resetView() {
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

function forwardToNewConversation(content, targetAgentId) {
  agentSelect.value = targetAgentId;
  state.currentAgentId = targetAgentId;
  renderKeySelect();
  resetView();
  editor.setMarkdown(content);
  showToast(`Forwarded to a new ${agentLabel(targetAgentId)} chat — edit and send`);
  refreshConversationList();
}

async function forwardToExistingConversation(content, targetAgentId, conversationId) {
  agentSelect.value = targetAgentId;
  state.currentAgentId = targetAgentId;
  renderKeySelect();
  clearChatError();
  showToast("Loading conversation…");

  await openConversation(conversationId);

  if (!state.pendingConversations.has(conversationId)) {
    editor.setMarkdown(content);
    showToast(`Forwarded into an existing ${agentLabel(targetAgentId)} chat — edit and send`);
  } else {
    showToast("That conversation is still waiting for a reply — try again shortly");
  }
}

function buildForwardMenu(content) {
  const menu = document.createElement("div");
  menu.className = "forward-menu hidden";

  Object.keys(AGENT_LABELS).forEach((agentKey) => {
    const agentBtn = document.createElement("button");
    agentBtn.type = "button";
    agentBtn.textContent = AGENT_LABELS[agentKey];
    agentBtn.addEventListener("click", async () => {
      menu.innerHTML = "";
      const submenu = document.createElement("div");
      submenu.className = "forward-submenu";
      const loading = document.createElement("div");
      loading.className = "loading-text";
      loading.textContent = "Loading conversations…";
      submenu.appendChild(loading);
      menu.appendChild(submenu);

      const res = await fetch(`/api/conversations/list?agentId=${agentKey}`, { credentials: "include" });
      const data = await res.json();
      submenu.innerHTML = "";

      const newOption = document.createElement("button");
      newOption.type = "button";
      newOption.className = "new-conversation-option";
      newOption.textContent = `+ New ${AGENT_LABELS[agentKey]} conversation`;
      newOption.addEventListener("click", () => {
        forwardToNewConversation(content, agentKey);
        menu.classList.add("hidden");
      });
      submenu.appendChild(newOption);

      if (data.success) {
        data.conversations.forEach((conv) => {
          const convBtn = document.createElement("button");
          convBtn.type = "button";
          convBtn.textContent = conv.title || "Untitled conversation";
          convBtn.addEventListener("click", () => {
            forwardToExistingConversation(content, agentKey, conv.conversationId);
            menu.classList.add("hidden");
          });
          submenu.appendChild(convBtn);
        });
      }
    });
    menu.appendChild(agentBtn);
  });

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
  forwardBtn.addEventListener("click", () => forwardMenu.classList.toggle("hidden"));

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
    body: JSON.stringify({ agentId: state.currentAgentId }),
  });
  const data = await res.json();
  if (data.success) {
    state.currentConversationId = data.conversationId;
    clearChatError();
    syncInputEnabled();
    await refreshConversationList();
  } else {
    showChatError(data.error || "Could not start a new conversation");
  }
}

async function refreshConversationList() {
  const agentId = state.currentAgentId;
  const res = await fetch(`/api/conversations/list?agentId=${agentId}`, { credentials: "include" });
  const data = await res.json();
  if (!data.success || agentId !== state.currentAgentId) return; // agent switched meanwhile

  const listEl = document.getElementById("conversation-list");
  listEl.innerHTML = "";

  if (data.conversations.length === 0) {
    const empty = document.createElement("p");
    empty.className = "conversation-empty";
    empty.textContent = `No ${agentLabel(agentId)} conversations yet.`;
    listEl.appendChild(empty);
    return;
  }

  data.conversations.forEach((conv) => {
    const isPending = state.pendingConversations.has(conv.conversationId);
    const item = document.createElement("div");
    item.className = "conversation-item";
    if (conv.conversationId === state.currentConversationId) item.classList.add("active");
    if (!conv.title || isPending) item.classList.add("empty-title");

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
    listEl.appendChild(item);
  });
}

async function openConversation(conversationId) {
  clearChatError();

  const res = await fetch(`/api/conversations/get?id=${conversationId}`, { credentials: "include" });
  const data = await res.json();

  if (!data.success) {
    showChatError(data.error || "Could not load conversation");
    return;
  }

  state.currentConversationId = conversationId;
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

  const message = editor.getMarkdown();
  if (!message) return;

  // Captured now: the user may switch agent/key while the reply is pending.
  const agentId = state.currentAgentId;
  const keyId = agentId === "dummy" ? null : getSelectedKeyId(agentId);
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

  keySelect.addEventListener("change", () => {
    setSelectedKeyId(state.currentAgentId, keySelect.value);
    updateKeyTooltip();
    const key = findKey(keySelect.value);
    if (key) showToast(`Using key “${key.label}”`);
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