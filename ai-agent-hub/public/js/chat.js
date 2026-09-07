// public/js/chat.js
//
// Per-agent conversations: sidebar list, open, delete, message sending,
// forwarding, and per-conversation "pending" state - while a request is
// in flight for a conversation, that conversation's input is disabled
// and shows a thinking indicator; OTHER conversations/agents remain
// fully usable (see state.pendingConversations in state.js).

import { state } from "./state.js";
import { showToast } from "./toast.js";

const messagesEl = document.getElementById("messages");
const chatError = document.getElementById("chat-error");
const messageForm = document.getElementById("message-form");
const messageInput = document.getElementById("message-input");
const sendButton = document.getElementById("send-button");
const agentSelect = document.getElementById("agent-select");

const AGENT_LABELS = {
 dummy: "Dummy (test)",
 gemini: "Gemini",
 openai: "OpenAI",
 claude: "Claude",
};

function showChatError(message) {
 chatError.textContent = message;
 chatError.classList.remove("hidden");
}

function clearChatError() {
 chatError.classList.add("hidden");
}

function renderMarkdown(text) {
 const rawHtml = marked.parse(text);
 return DOMPurify.sanitize(rawHtml);
}

// Enables/disables the input+button based on whether the CURRENTLY
// VIEWED conversation is pending. Call this any time currentConversationId
// changes or a request starts/finishes.
function syncInputEnabled() {
 const isPending = state.pendingConversations.has(state.currentConversationId);
 messageInput.disabled = isPending;
 sendButton.disabled = isPending;
 messageInput.placeholder = isPending ? "Waiting for a reply…" : "Type a message...";
}

function appendThinkingIndicator() {
 const div = document.createElement("div");
 div.className = "message assistant thinking";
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
 messagesEl.scrollTop = messagesEl.scrollHeight;
 return div;
}

function removeThinkingIndicator() {
 const el = messagesEl.querySelector('[data-thinking="true"]');
 if (el) el.remove();
}

function forwardToNewConversation(content, targetAgentId) {
 agentSelect.value = targetAgentId;
 state.currentAgentId = targetAgentId;
 state.currentConversationId = null;
 messagesEl.innerHTML = "";
 clearChatError();
 syncInputEnabled();
 messageInput.value = content;
 messageInput.focus();
 showToast(`Forwarded to new ${AGENT_LABELS[targetAgentId] || targetAgentId} chat — edit and send`);
 refreshConversationList();
}

async function forwardToExistingConversation(content, targetAgentId, conversationId) {
 agentSelect.value = targetAgentId;
 state.currentAgentId = targetAgentId;
 clearChatError();
 showToast("Loading conversation…");

 await openConversation(conversationId);

 if (!state.pendingConversations.has(conversationId)) {
   messageInput.value = content;
   messageInput.focus();
   showToast(`Forwarded into existing ${AGENT_LABELS[targetAgentId] || targetAgentId} chat — edit and send`);
 } else {
   showToast("That conversation is still waiting for a reply — try again shortly");
 }
}

function buildForwardMenu(content) {
 const menu = document.createElement("div");
 menu.className = "forward-menu hidden";

 Object.keys(AGENT_LABELS).forEach((agentKey) => {
   const agentBtn = document.createElement("button");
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

     const res = await fetch(`/api/conversations/list?agentId=${agentKey}`, {
       credentials: "include",
     });
     const data = await res.json();

     submenu.innerHTML = "";

     const newOption = document.createElement("button");
     newOption.className = "new-conversation-option";
     newOption.textContent = "+ New conversation";
     newOption.addEventListener("click", () => {
       forwardToNewConversation(content, agentKey);
       menu.classList.add("hidden");
     });
     submenu.appendChild(newOption);

     if (data.success && data.conversations.length > 0) {
       data.conversations.forEach((conv) => {
         const convBtn = document.createElement("button");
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

function appendMessage(role, content, agentId) {
 const div = document.createElement("div");
 div.className = `message ${role}`;

 if (role === "assistant" && agentId) {
   const tag = document.createElement("span");
   tag.className = "agent-tag";
   tag.textContent = agentId;
   div.appendChild(tag);
 }

 const body = document.createElement("div");
 body.className = "message-body";
 if (role === "assistant") {
   body.innerHTML = renderMarkdown(content);
 } else {
   body.textContent = content;
 }
 div.appendChild(body);

 const actions = document.createElement("div");
 actions.className = "message-actions";

 const copyBtn = document.createElement("button");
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
 forwardBtn.className = "copy-button";
 forwardBtn.textContent = "Forward";
 actions.appendChild(forwardBtn);

 const forwardMenu = buildForwardMenu(content);
 actions.appendChild(forwardMenu);

 forwardBtn.addEventListener("click", () => {
   forwardMenu.classList.toggle("hidden");
 });

 div.appendChild(actions);
 messagesEl.appendChild(div);
 messagesEl.scrollTop = messagesEl.scrollHeight;
}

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
 const res = await fetch(`/api/conversations/list?agentId=${state.currentAgentId}`, {
   credentials: "include",
 });
 const data = await res.json();
 if (!data.success) return;

 const listEl = document.getElementById("conversation-list");
 listEl.innerHTML = "";

 data.conversations.forEach((conv) => {
   const item = document.createElement("div");
   item.className = "conversation-item";
   if (conv.conversationId === state.currentConversationId) item.classList.add("active");
   if (!conv.title) item.classList.add("empty-title");
   if (state.pendingConversations.has(conv.conversationId)) item.classList.add("empty-title");

   const titleSpan = document.createElement("span");
   titleSpan.className = "conversation-item-title";
   const pendingSuffix = state.pendingConversations.has(conv.conversationId) ? " ⏳" : "";
   titleSpan.textContent = (conv.title || "New conversation") + pendingSuffix;
   titleSpan.addEventListener("click", () => openConversation(conv.conversationId));

   const deleteBtn = document.createElement("span");
   deleteBtn.className = "conversation-item-delete";
   deleteBtn.textContent = "✕";
   deleteBtn.title = "Delete conversation";
   deleteBtn.addEventListener("click", (e) => {
     e.stopPropagation();
     deleteConversation(conv.conversationId);
   });

   item.appendChild(titleSpan);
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
   appendMessage(m.role, m.content, m.role === "assistant" ? data.conversation.agentId : null);
 });

 if (state.pendingConversations.has(conversationId)) {
   appendThinkingIndicator();
 }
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

 if (conversationId === state.currentConversationId) {
   state.currentConversationId = null;
   messagesEl.innerHTML = "";
 }
 showToast("Conversation deleted");
 await refreshConversationList();
}

export function initChat() {
 document.getElementById("sidebar-new-chat").addEventListener("click", (e) => {
   e.preventDefault();
   messagesEl.innerHTML = "";
   startNewConversation();
 });

 agentSelect.addEventListener("change", () => {
   state.currentAgentId = agentSelect.value;
   state.currentConversationId = null;
   messagesEl.innerHTML = "";
   clearChatError();
   syncInputEnabled();
   showToast(`Switched to ${AGENT_LABELS[agentSelect.value] || agentSelect.value}`);
   refreshConversationList();
 });

 messageForm.addEventListener("submit", async (e) => {
   e.preventDefault();
   clearChatError();

   const message = messageInput.value.trim();
   if (!message) return;

   if (state.pendingConversations.has(state.currentConversationId)) {
     showToast("Still waiting for a reply in this conversation");
     return;
   }

   if (!state.currentConversationId) {
     await startNewConversation();
     if (!state.currentConversationId) return;
   }

   const conversationId = state.currentConversationId;

   appendMessage("user", message);
   messageInput.value = "";

   state.pendingConversations.add(conversationId);
   syncInputEnabled();
   appendThinkingIndicator();
   refreshConversationList();

   try {
     const res = await fetch("/api/chat", {
       method: "POST",
       headers: { "Content-Type": "application/json" },
       credentials: "include",
       body: JSON.stringify({
         agentId: state.currentAgentId,
         message,
         conversationId,
       }),
     });
     const data = await res.json();

     state.pendingConversations.delete(conversationId);

     // Only touch the visible UI if the user is still looking at THIS
     // conversation - they may have switched away while it was pending.
     if (state.currentConversationId === conversationId) {
       removeThinkingIndicator();
       if (data.success) {
         appendMessage("assistant", data.text, state.currentAgentId);
       } else {
         showChatError(data.error || "Something went wrong");
       }
       syncInputEnabled();
     } else if (data.success) {
       showToast(`Reply ready in "${AGENT_LABELS[state.currentAgentId] || state.currentAgentId}" conversation`);
     }

     await refreshConversationList();
   } catch (err) {
     state.pendingConversations.delete(conversationId);
     if (state.currentConversationId === conversationId) {
       removeThinkingIndicator();
       showChatError("Network error: " + err.message);
       syncInputEnabled();
     }
   }
 });
}

export function onChatScreenShown() {
 state.currentAgentId = agentSelect.value;
 refreshConversationList();
}