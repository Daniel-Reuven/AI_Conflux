// tests/unit/limits.test.mjs
//
// Unit tests for functions/_agents/limits.js - turning each provider's
// rate-limit headers / 429 errors into the common `limits` shape.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseDurationMs, openaiLimits, claudeLimits, geminiLimits, nextPacificMidnight, limitMessage,
} from "../../functions/_agents/limits.js";

const NOW = Date.parse("2026-10-06T12:00:00Z");
const headers = (obj) => new Headers(obj);

describe("parseDurationMs", () => {
  it("parses OpenAI-style durations and bare seconds", () => {
    assert.equal(parseDurationMs("6m0s"), 360000);
    assert.equal(parseDurationMs("1s"), 1000);
    assert.equal(parseDurationMs("12ms"), 12);
    assert.equal(parseDurationMs("1h2m3.5s"), 3723500);
    assert.equal(parseDurationMs("59.70"), 59700);
    assert.equal(parseDurationMs(""), null);
    assert.equal(parseDurationMs("soon"), null);
  });
});

describe("openaiLimits", () => {
  it("reads requests/tokens and converts reset durations to clock times", () => {
    const l = openaiLimits(headers({
      "x-ratelimit-limit-requests": "500", "x-ratelimit-remaining-requests": "499", "x-ratelimit-reset-requests": "120ms",
      "x-ratelimit-limit-tokens": "200000", "x-ratelimit-remaining-tokens": "199980", "x-ratelimit-reset-tokens": "6m0s",
    }), "gpt-4o-mini", 200, NOW);
    assert.deepEqual(l.requests, { limit: 500, remaining: 499, resetAt: "2026-10-06T12:00:00.120Z" });
    assert.deepEqual(l.tokens, { limit: 200000, remaining: 199980, resetAt: "2026-10-06T12:06:00.000Z" });
    assert.equal(l.provider, "openai");
    assert.equal(l.exhausted, undefined);
  });

  it("marks a 429 as exhausted, using Retry-After", () => {
    const l = openaiLimits(headers({ "x-ratelimit-remaining-requests": "0", "retry-after": "20" }), "gpt-4o-mini", 429, NOW);
    assert.equal(l.exhausted.retryAt, "2026-10-06T12:00:20.000Z");
  });

  it("returns null when no rate-limit headers are present", () => {
    assert.equal(openaiLimits(headers({}), "gpt-4o-mini", 200, NOW), null);
  });
});

describe("claudeLimits", () => {
  it("reads anthropic-ratelimit-* headers (RFC 3339 resets)", () => {
    const l = claudeLimits(headers({
      "anthropic-ratelimit-requests-limit": "50", "anthropic-ratelimit-requests-remaining": "48",
      "anthropic-ratelimit-requests-reset": "2026-10-06T12:01:00Z",
      "anthropic-ratelimit-tokens-limit": "30000", "anthropic-ratelimit-tokens-remaining": "29000",
      "anthropic-ratelimit-tokens-reset": "2026-10-06T12:00:30Z",
    }), "claude-sonnet-5", 200, NOW);
    assert.deepEqual(l.requests, { limit: 50, remaining: 48, resetAt: "2026-10-06T12:01:00Z" });
    assert.equal(l.tokens.remaining, 29000);
  });

  it("falls back to input-token headers when combined tokens are absent", () => {
    const l = claudeLimits(headers({
      "anthropic-ratelimit-input-tokens-limit": "40000", "anthropic-ratelimit-input-tokens-remaining": "39000",
    }), "claude-sonnet-5", 200, NOW);
    assert.equal(l.tokens.limit, 40000);
  });
});

describe("geminiLimits + nextPacificMidnight", () => {
  const body = (quotaId, quotaValue, metric, retryDelay) => ({
    error: { code: 429, status: "RESOURCE_EXHAUSTED", details: [
      { "@type": "type.googleapis.com/google.rpc.QuotaFailure",
        violations: [{ quotaMetric: metric, quotaId, quotaValue }] },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay },
    ] },
  });

  it("daily quota -> resets at the next midnight Pacific (not Google's retryDelay)", () => {
    const l = geminiLimits(body("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "250",
      "generativelanguage.googleapis.com/generate_content_free_tier_requests", "42s"), "gemini-3.6-flash", NOW);
    assert.equal(l.exhausted.scope, "day");
    assert.equal(l.exhausted.limit, 250);
    assert.equal(l.exhausted.metric, "requests");
    assert.equal(l.exhausted.retryAt, "2026-10-07T07:00:00.000Z"); // PDT = UTC-7
  });

  it("per-minute token quota -> uses retryDelay", () => {
    const l = geminiLimits(body("GenerateContentInputTokensPerModelPerMinute-FreeTier", "250000",
      "generativelanguage.googleapis.com/generate_content_free_tier_input_token_count", "15s"), "gemini-3.6-flash", NOW);
    assert.equal(l.exhausted.scope, "minute");
    assert.equal(l.exhausted.metric, "tokens");
    assert.equal(l.exhausted.retryAt, "2026-10-06T12:00:15.000Z");
  });

  it("handles summer (PDT) and winter (PST) time", () => {
    assert.equal(nextPacificMidnight(Date.parse("2026-10-06T06:30:00Z")), "2026-10-06T07:00:00.000Z");
    assert.equal(nextPacificMidnight(Date.parse("2026-12-15T07:59:59Z")), "2026-12-15T08:00:00.000Z");
    assert.equal(nextPacificMidnight(Date.parse("2026-12-15T08:00:01Z")), "2026-12-16T08:00:00.000Z");
  });
});

describe("limitMessage", () => {
  it("explains Gemini daily limits with the Pacific-midnight reset", () => {
    const msg = limitMessage("Gemini", { provider: "gemini", model: "gemini-3.6-flash",
      exhausted: { scope: "day", limit: 250, metric: "requests", retryAt: "2026-10-07T07:00:00.000Z" } });
    assert.equal(msg, "Gemini daily limit reached (250 requests) for gemini-3.6-flash. Daily quotas reset at midnight Pacific time.");
  });

  it("gives a generic message when nothing is known", () => {
    assert.match(limitMessage("OpenAI", null), /OpenAI rate limit reached/);
  });
});
