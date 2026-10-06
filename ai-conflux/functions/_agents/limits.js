// functions/_agents/limits.js
//
// Turns each provider's rate-limit information into ONE common shape, so
// the frontend can show "requests left / when it refills" next to a key
// without knowing provider details. Used by the adapters in this folder.
//
// Common shape (every field optional - providers report different things):
//   {
//     provider: "openai" | "claude" | "gemini",
//     model: "gpt-4o-mini",
//     capturedAt: "<ISO time this snapshot was taken>",
//     requests: { limit, remaining, resetAt },   // resetAt = ISO time it's full again
//     tokens:   { limit, remaining, resetAt },
//     exhausted: {                                // only when a limit was hit (HTTP 429)
//       scope: "minute" | "day" | "unknown",
//       limit,                                    // e.g. 20 (requests/day), if known
//       retryAt: "<ISO time>"                     // if the provider said how long to wait
//     }
//   }
//
// Where the data comes from:
//   OpenAI  - x-ratelimit-{limit,remaining,reset}-{requests,tokens} headers on
//             every response; reset is a duration like "6m0s", "1s", "12ms".
//   Claude  - anthropic-ratelimit-{requests,tokens}-{limit,remaining,reset}
//             headers on every response; reset is an RFC 3339 timestamp.
//   Gemini  - no rate-limit headers at all; only a 429 error body that names
//             the exceeded quota (QuotaFailure) and a retryDelay (RetryInfo).
//             For DAILY quotas the retryDelay is not the real wait - per
//             Google's docs, requests-per-day quotas reset at midnight
//             Pacific time - so retryAt is set to the next Pacific midnight.
// Limits are enforced per provider ACCOUNT/PROJECT, so two keys from the same
// account report the same numbers.

function toInt(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : null;
}

// "1h2m3.5s" / "6m0s" / "12ms" / "59.7" (bare seconds) -> milliseconds, or null.
export function parseDurationMs(text) {
  if (!text) return null;
  const s = String(text).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s) * 1000);
  const units = { h: 3600000, m: 60000, s: 1000, ms: 1 };
  let total = 0;
  let matched = false;
  for (const [, num, unit] of s.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    total += parseFloat(num) * units[unit];
    matched = true;
  }
  return matched ? Math.round(total) : null;
}

function isoIn(ms, now) {
  return ms === null ? null : new Date(now + ms).toISOString();
}

function bucket(limit, remaining, resetAt) {
  const b = { limit: toInt(limit), remaining: toInt(remaining), resetAt: resetAt || null };
  return b.limit === null && b.remaining === null && !b.resetAt ? null : b;
}

function base(provider, model, now) {
  return { provider, model, capturedAt: new Date(now).toISOString() };
}

// Removes empty buckets; returns null if nothing useful was found.
function finish(snapshot) {
  for (const k of ["requests", "tokens", "exhausted"]) if (!snapshot[k]) delete snapshot[k];
  return snapshot.requests || snapshot.tokens || snapshot.exhausted ? snapshot : null;
}

// Seconds from a standard Retry-After header (number of seconds), or null.
function retryAfterMs(headers) {
  const v = headers.get("retry-after");
  return v && /^\d+(\.\d+)?$/.test(v) ? Math.round(parseFloat(v) * 1000) : null;
}

export function openaiLimits(headers, model, status, now = Date.now()) {
  const h = (name) => headers.get(name);
  const snapshot = base("openai", model, now);
  snapshot.requests = bucket(h("x-ratelimit-limit-requests"), h("x-ratelimit-remaining-requests"),
    isoIn(parseDurationMs(h("x-ratelimit-reset-requests")), now));
  snapshot.tokens = bucket(h("x-ratelimit-limit-tokens"), h("x-ratelimit-remaining-tokens"),
    isoIn(parseDurationMs(h("x-ratelimit-reset-tokens")), now));
  if (status === 429) {
    snapshot.exhausted = { scope: "unknown", limit: null, retryAt: isoIn(retryAfterMs(headers), now) };
  }
  return finish(snapshot);
}

export function claudeLimits(headers, model, status, now = Date.now()) {
  const h = (name) => headers.get(`anthropic-ratelimit-${name}`);
  const snapshot = base("claude", model, now);
  snapshot.requests = bucket(h("requests-limit"), h("requests-remaining"), h("requests-reset"));
  // Combined tokens if reported, otherwise fall back to input tokens.
  snapshot.tokens = bucket(h("tokens-limit"), h("tokens-remaining"), h("tokens-reset")) ||
    bucket(h("input-tokens-limit"), h("input-tokens-remaining"), h("input-tokens-reset"));
  if (status === 429) {
    snapshot.exhausted = { scope: "minute", limit: null, retryAt: isoIn(retryAfterMs(headers), now) };
  }
  return finish(snapshot);
}

// Next midnight in America/Los_Angeles (handles PST/PDT via Intl).
export function nextPacificMidnight(now = Date.now()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles", hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(now)).map((p) => [p.type, p.value])
  );
  const elapsedMs = ((Number(parts.hour) % 24) * 3600 + Number(parts.minute) * 60 + Number(parts.second)) * 1000;
  return new Date(now - elapsedMs + 24 * 3600 * 1000 - (now % 1000)).toISOString();
}

// Only called for a Gemini 429. errorBody = the parsed JSON response.
export function geminiLimits(errorBody, model, now = Date.now()) {
  const details = errorBody?.error?.details || [];
  const quota = details.find((d) => String(d["@type"]).endsWith("QuotaFailure"));
  const retry = details.find((d) => String(d["@type"]).endsWith("RetryInfo"));
  const violation = quota?.violations?.[0] || {};
  const quotaId = violation.quotaId || "";

  const scope = /PerDay/i.test(quotaId) ? "day" : /PerMinute/i.test(quotaId) ? "minute" : "unknown";
  const snapshot = base("gemini", model, now);
  snapshot.exhausted = {
    scope,
    limit: toInt(violation.quotaValue),
    metric: /token/i.test(violation.quotaMetric || "") ? "tokens" : "requests",
    retryAt: scope === "day" ? nextPacificMidnight(now) : isoIn(parseDurationMs(retry?.retryDelay), now),
  };
  return snapshot;
}

// Readable error text for a rate-limit hit, used by the adapters.
export function limitMessage(providerLabel, snapshot) {
  const ex = snapshot?.exhausted;
  if (!ex) return `${providerLabel} rate limit reached. Try again shortly.`;
  const what = ex.scope === "day" ? "daily" : ex.scope === "minute" ? "per-minute" : "usage";
  const amount = ex.limit ? ` (${ex.limit} ${ex.metric || "requests"})` : "";
  let wait = "";
  if (ex.scope === "day" && snapshot.provider === "gemini") {
    wait = " Daily quotas reset at midnight Pacific time.";
  } else if (ex.retryAt) {
    const secs = Math.max(1, Math.round((new Date(ex.retryAt) - Date.now()) / 1000));
    wait = secs < 120 ? ` Try again in about ${secs}s.` : ` Try again in about ${Math.round(secs / 60)} min.`;
  }
  return `${providerLabel} ${what} limit reached${amount} for ${snapshot.model}.${wait || " Try again later."}`;
}