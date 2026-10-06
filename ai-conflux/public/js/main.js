// public/js/main.js
//
// Entry point - loaded via <script type="module" src="/js/main.js">.
// Wires the independent modules together: auth tells us when a session
// starts/ends, and we forward that into chat.js.

import { initTheme } from "./theme.js";
import { initAuth } from "./auth.js";
import { initSettings } from "./settings.js";
import { initAbout } from "./about.js";
import { initChat, onChatScreenShown, onChatScreenHidden } from "./chat.js";

initTheme();
initSettings();
initAbout();
initChat();

initAuth(
  () => onChatScreenShown(), // onLoggedIn
  () => onChatScreenHidden() // onLoggedOut
);