// public/js/settings.js
//
// API key settings modal (save/replace/cancel/remove per provider).
// Self-contained - call initSettings() once on page load.

const PROVIDERS = ["gemini", "openai", "claude"];

export function initSettings() {
const settingsModal = document.getElementById("settings-modal");
const settingsError = document.getElementById("settings-error");

function showSettingsError(message) {
settingsError.textContent = message;
settingsError.classList.remove("hidden");
}

function clearSettingsError() {
settingsError.classList.add("hidden");
}

async function refreshKeyStatuses() {
const res = await fetch("/api/keys/list", { credentials: "include" });
const data = await res.json();
if (!data.success) {
  showSettingsError(data.error || "Could not load key status");
  return;
}

PROVIDERS.forEach((provider) => {
  const statusEl = document.querySelector(`[data-status="${provider}"]`);
  const connectedViewEl = document.querySelector(`[data-connected-view="${provider}"]`);
  const inputViewEl = document.querySelector(`[data-input-view="${provider}"]`);
  const connected = data.providers.includes(provider);

  statusEl.textContent = connected ? "Connected" : "Not connected";
  statusEl.setAttribute("data-connected", connected ? "true" : "false");

  if (connected) {
    connectedViewEl.classList.remove("hidden");
    inputViewEl.classList.add("hidden");
  } else {
    connectedViewEl.classList.add("hidden");
    inputViewEl.classList.remove("hidden");
  }
});
}

document.getElementById("settings-link").addEventListener("click", (e) => {
e.preventDefault();
clearSettingsError();
settingsModal.classList.remove("hidden");
refreshKeyStatuses();
});

document.getElementById("settings-close").addEventListener("click", () => {
settingsModal.classList.add("hidden");
});

settingsModal.addEventListener("click", (e) => {
if (e.target === settingsModal) settingsModal.classList.add("hidden");
});

document.querySelectorAll("[data-save]").forEach((button) => {
 button.addEventListener("click", async () => {
   const provider = button.getAttribute("data-save");
   const input = document.querySelector(`[data-key-input="${provider}"]`);
   const apiKey = input.value.trim();

   // Workspace ID field only exists for Claude's row - optional chaining
   // means this is simply undefined for other providers.
   const workspaceInput = document.querySelector(`[data-workspace-input="${provider}"]`);
   const workspaceId = workspaceInput ? workspaceInput.value.trim() : undefined;

   if (!apiKey) {
     showSettingsError("Enter a key before saving");
     return;
   }

   clearSettingsError();
   const res = await fetch("/api/keys/save", {
     method: "POST",
     headers: { "Content-Type": "application/json" },
     credentials: "include",
     body: JSON.stringify({ provider, apiKey, workspaceId: workspaceId || undefined }),
   });
   const data = await res.json();

   if (data.success) {
     input.value = "";
     if (workspaceInput) workspaceInput.value = "";
     refreshKeyStatuses();
   } else {
     showSettingsError(data.error || "Could not save key");
   }
 });
});

document.querySelectorAll("[data-remove]").forEach((button) => {
button.addEventListener("click", async () => {
  const provider = button.getAttribute("data-remove");
  clearSettingsError();

  const res = await fetch("/api/keys/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ provider }),
  });
  const data = await res.json();

  if (data.success) {
    refreshKeyStatuses();
  } else {
    showSettingsError(data.error || "Could not remove key");
  }
});
});

document.querySelectorAll("[data-replace]").forEach((button) => {
button.addEventListener("click", () => {
  const provider = button.getAttribute("data-replace");
  document.querySelector(`[data-connected-view="${provider}"]`).classList.add("hidden");
  document.querySelector(`[data-input-view="${provider}"]`).classList.remove("hidden");
});
});

document.querySelectorAll("[data-cancel]").forEach((button) => {
button.addEventListener("click", () => {
  const provider = button.getAttribute("data-cancel");
  document.querySelector(`[data-key-input="${provider}"]`).value = "";
  refreshKeyStatuses();
});
});
}