// public/js/auth.js
//
// Login/signup/logout + session check. Signup sends acceptedTerms (from
// the Terms of Service checkbox) - see public/terms.html.
// Exports initAuth(onLoggedIn, onLoggedOut) - the
// caller (main.js) supplies a callback that runs whenever a session becomes
// active (fresh login, signup, or an already-valid cookie on page load),
// so this module doesn't need to know anything about the chat screen.

const authScreen = document.getElementById("auth-screen");
const chatScreen = document.getElementById("chat-screen");
const authError = document.getElementById("auth-error");

function showError(message) {
  authError.textContent = message;
  authError.classList.remove("hidden");
}

function clearError() {
  authError.classList.add("hidden");
}

function resetToLoginView() {
  document.getElementById("signup-form").classList.add("hidden");
  document.getElementById("login-form").classList.remove("hidden");
  document.getElementById("show-login-text").classList.add("hidden");
  document.querySelector(".switch-text").classList.remove("hidden");
  clearError();
}

export function initAuth(onLoggedIn, onLoggedOut) {
  function showChatScreen(username) {
    authScreen.classList.add("hidden");
    chatScreen.classList.remove("hidden");
    document.getElementById("user-username").textContent = username;
    onLoggedIn(username);
  }

  function showAuthScreen() {
    authScreen.classList.remove("hidden");
    chatScreen.classList.add("hidden");
    resetToLoginView();
  }

  document.getElementById("show-signup").addEventListener("click", (e) => {
    e.preventDefault();
    document.getElementById("login-form").classList.add("hidden");
    document.getElementById("signup-form").classList.remove("hidden");
    document.querySelector(".switch-text").classList.add("hidden");
    document.getElementById("show-login-text").classList.remove("hidden");
    clearError();
  });

  document.getElementById("show-login").addEventListener("click", (e) => {
    e.preventDefault();
    resetToLoginView();
  });

  document.getElementById("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearError();
    const username = document.getElementById("login-username").value;
    const password = document.getElementById("login-password").value;

    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();

    if (data.success) {
      showChatScreen(data.username);
    } else {
      showError(data.error || "Login failed");
    }
  });

  document.getElementById("signup-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearError();
    const username = document.getElementById("signup-username").value;
    const password = document.getElementById("signup-password").value;
    // Terms consent checkbox (index.html #signup-terms). The browser's
    // native `required` normally blocks submit already; this check is a
    // fallback with a readable message. The server re-checks it too.
    const acceptedTerms = document.getElementById("signup-terms").checked;
    if (!acceptedTerms) {
      showError("Please accept the Terms of Service to create an account");
      return;
    }

    const res = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ username, password, acceptedTerms }),
    });
    const data = await res.json();

    if (data.success) {
      showChatScreen(data.username);
    } else {
      showError(data.error || "Signup failed");
    }
  });

  document.getElementById("logout-link").addEventListener("click", async (e) => {
    e.preventDefault();
    await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    onLoggedOut();
    showAuthScreen();
  });

  // Initial session check on page load
  (async () => {
    const res = await fetch("/api/auth/me", { credentials: "include" });
    const data = await res.json();
    if (data.success) {
      showChatScreen(data.username);
    } else {
      showAuthScreen();
    }
  })();
}