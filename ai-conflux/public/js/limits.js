// public/js/limits.js
//
// Remembers and formats the provider rate-limit snapshot of each saved key
// ("Requests 48/50 · refills 14:32"), shown under the key in Settings and
// as a tooltip on the header's key dropdown.
//
// Snapshots arrive with every /api/chat reply (`limits`, built by
// functions/_agents/limits.js) and are kept ONLY in this browser's
// localStorage ("ai-conflux:limits:<keyId>") - no KV writes, so this costs
// nothing against the free-tier write quota. Trade-offs:
//   - it's the state as of the last message sent from THIS browser;
//   - limits belong to the provider account/project, so keys from the same
//     account show the same numbers;
//   - Gemini reports nothing until a limit is hit (then: which limit and
//     when to retry).
// Cleared when a key is removed, on logout, and on account deletion.

const PREFIX = "ai-conflux:limits:";

export function saveLimits(keyId, snapshot) {
  if (!keyId || !snapshot) return;
  try { localStorage.setItem(PREFIX + keyId, JSON.stringify(snapshot)); } catch { /* storage blocked/full */ }
}

export function getLimits(keyId) {
  try {
    const raw = localStorage.getItem(PREFIX + keyId);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearLimits(keyId) {
  try { localStorage.removeItem(PREFIX + keyId); } catch { /* ignore */ }
}

export function clearAllLimits() {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

// 29400 -> "29.4k", 1200000 -> "1.2M"
function compact(n) {
  if (n === null || n === undefined) return "?";
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}k`;
  return String(n);
}

// Clock time for a future moment; includes the date if it isn't today.
function clock(iso) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return sameDay ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

function ago(iso) {
  const mins = Math.round((Date.now() - new Date(iso)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

function bucketText(label, b, isTokens) {
  if (!b) return null;
  const num = isTokens ? compact : (n) => (n === null || n === undefined ? "?" : String(n));
  let text = `${label} ${num(b.remaining)}/${num(b.limit)}`;
  if (b.resetAt) {
    text += new Date(b.resetAt) <= Date.now() ? " (refilled since)" : ` · full at ${clock(b.resetAt)}`;
  }
  return text;
}

// One line of text for a key, or a provider-appropriate hint when there is
// no snapshot yet. provider = "gemini" | "openai" | "claude".
export function describeLimits(keyId, provider) {
  const s = getLimits(keyId);

  if (!s) {
    return provider === "gemini"
      ? "Live limits aren't reported by Google — details appear here if a limit is hit."
      : "Usage limits appear here after your first message with this key.";
  }

  const parts = [];
  if (s.exhausted) {
    const ex = s.exhausted;
    const stillBlocked = !ex.retryAt || new Date(ex.retryAt) > Date.now();
    const which = ex.scope === "day" ? "Daily" : ex.scope === "minute" ? "Per-minute" : "Rate";
    const amount = ex.limit ? ` (${ex.limit} ${ex.metric || "requests"})` : "";
    parts.push(stillBlocked
      ? `⚠ ${which} limit reached${amount}${ex.retryAt ? ` · retry after ${clock(ex.retryAt)}` : ""}`
      : `${which} limit was reached${amount} — should be available again`);
  }
  const req = bucketText("Requests", s.requests, false);
  const tok = bucketText("Tokens", s.tokens, true);
  if (req) parts.push(req);
  if (tok) parts.push(tok);

  return `${parts.join(" · ")} — ${s.model}, as of ${ago(s.capturedAt)}`;
}