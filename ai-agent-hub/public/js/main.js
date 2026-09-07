// public/js/main.js
//
// Entry point - loaded via <script type="module" src="/js/main.js">.
// Wires the independent modules together: auth tells us when a session
// starts/ends, and we forward that into chat.js and theme.js as needed.

import { initTheme } from "./theme.js";
import { initAuth } from "./auth.js";
import { initSettings } from "./settings.js";
import { initChat, onChatScreenShown } from "./chat.js";
import { state } from "./state.js";

initTheme();
initSettings();
initChat();

initAuth(
  () => onChatScreenShown(),       // onLoggedIn
  () => { state.currentConversationId = null; } // onLoggedOut
);