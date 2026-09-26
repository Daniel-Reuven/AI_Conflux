// public/js/settings.js
//
// API key settings modal (save/replace/cancel/remove per provider),
// plus the per-provider "i" info button that reveals a brief
// explanation of how to get that provider's API key (added in the
// Task-2 design pass). Self-contained - call initSettings() once on
// page load.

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

// --- "How to get a key" info popovers -------------------------------
// Tap-to-toggle (not hover-only) so it works on touch devices too.
// Only one popover is open at a time.

function closeAllInfoPopovers() {
 document.querySelectorAll(".key-info-popover").forEach((el) => el.classList.add("hidden"));
 document.querySelectorAll("[data-info-toggle]").forEach((btn) => btn.setAttribute("aria-expanded", "false"));
}

document.querySelectorAll("[data-info-toggle]").forEach((button) => {
 button.addEventListener("click", (e) => {
   e.stopPropagation();
   const provider = button.getAttribute("data-info-toggle");
   const popover = document.getElementById(`key-info-${provider}`);
   const isOpen = !popover.classList.contains("hidden");
   closeAllInfoPopovers();
   if (!isOpen) {
     popover.classList.remove("hidden");
     button.setAttribute("aria-expanded", "true");
   }
 });
});

document.addEventListener("click", (e) => {
 if (!e.target.closest(".key-info-popover") && !e.target.closest("[data-info-toggle]")) {
   closeAllInfoPopovers();
 }
});

document.addEventListener("keydown", (e) => {
 if (e.key === "Escape") closeAllInfoPopovers();
});

document.getElementById("settings-link").addEventListener("click", (e) => {
e.preventDefault();
clearSettingsError();
settingsModal.classList.remove("hidden");
refreshKeyStatuses();
});

document.getElementById("settings-close").addEventListener("click", () => {
settingsModal.classList.add("hidden");
closeAllInfoPopovers();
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
