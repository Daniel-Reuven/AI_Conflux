// public/js/theme.js
//
// Theme toggle (dark default, persisted in localStorage). Self-contained -
// call initTheme() once on page load.

export function initTheme() {
  const themeToggleBtn = document.getElementById("theme-toggle");

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    themeToggleBtn.textContent = theme === "dark" ? "☀️" : "🌙";
    localStorage.setItem("theme", theme);
  }

  applyTheme(localStorage.getItem("theme") || "dark");

  themeToggleBtn.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    applyTheme(current === "dark" ? "light" : "dark");
  });
}