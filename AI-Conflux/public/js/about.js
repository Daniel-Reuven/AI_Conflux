// public/js/about.js
//
// Wires the About modal (non-technical project overview) — opened from
// either the "About this project" link on the auth screen or the
// "About" link in the chat header, both of which exist regardless of
// login state. Same interaction pattern as settings.js: click outside
// the card or the × button to close. Self-contained - call initAbout()
// once on page load.

export function initAbout() {
  const aboutModal = document.getElementById("about-modal");

  function openAbout(e) {
    e.preventDefault();
    aboutModal.classList.remove("hidden");
  }

  function closeAbout() {
    aboutModal.classList.add("hidden");
  }

  document.getElementById("about-link").addEventListener("click", openAbout);
  document.getElementById("about-link-auth").addEventListener("click", openAbout);
  document.getElementById("about-close").addEventListener("click", closeAbout);

  aboutModal.addEventListener("click", (e) => {
    if (e.target === aboutModal) closeAbout();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !aboutModal.classList.contains("hidden")) closeAbout();
  });
}
