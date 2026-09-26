// public/js/state.js
//
// Shared state singleton. pendingConversations tracks which
// conversationIds currently have a request in flight to an agent - used
// to block sending a second message into the SAME conversation before
// the first reply arrives, while leaving every other conversation fully
// usable in the meantime (switching agents/conversations is unaffected).

export const state = {
 currentConversationId: null,
 currentAgentId: "dummy",
 pendingConversations: new Set(),
};