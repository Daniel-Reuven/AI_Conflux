// public/js/toast.js
//
// Lightweight toast notifications - small messages that appear briefly
// in a corner of the screen, e.g. "Switched to Gemini", "Loading
// conversation...". Auto-dismiss after a few seconds. No dependencies.

const container = document.getElementById("toast-container");

export function showToast(message, duration = 2500) {
 const toast = document.createElement("div");
 toast.className = "toast";
 toast.textContent = message;
 container.appendChild(toast);

 // Trigger the entrance animation on the next frame
 requestAnimationFrame(() => toast.classList.add("visible"));

 setTimeout(() => {
   toast.classList.remove("visible");
   toast.addEventListener("transitionend", () => toast.remove());
 }, duration);
}