// functions/_agents/claudeAgent.js
//
// Real adapter for Anthropic's Claude API. Contract (same for every
// adapter): sendMessage({...}) returns { success, text, error, limits }.
// limits = rate-limit snapshot read from the anthropic-ratelimit-* response
// headers (requests/tokens remaining and when they refill), in the common
// shape described in ./limits.js - or null if none were sent.
//
// Some Anthropic API keys are scoped to multiple workspaces rather than
// one - those REQUIRE an anthropic-workspace-id header on every request
// (single-workspace keys don't need it). workspaceId is optional here;
// if the user's key needs it and it's missing, Anthropic's own error
// message explains exactly what's needed, which we surface as-is.

import { claudeLimits, limitMessage } from "./limits.js";

const MODEL = "claude-sonnet-5";
const API_VERSION = "2023-06-01";

export async function sendMessage({ message, conversationHistory = [], apiKey, workspaceId }) {
  if (!apiKey) {
    return { success: false, text: null, error: "No Claude API key provided", limits: null };
  }

  const messages = [
    ...conversationHistory.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: message },
  ];

  const headers = {
    "Content-Type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": API_VERSION,
  };
  if (workspaceId) {
    headers["anthropic-workspace-id"] = workspaceId;
  }

  let response;
  try {
    response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers,
      body: JSON.stringify({ model: MODEL, max_tokens: 1024, messages }),
    });
  } catch (err) {
    return { success: false, text: null, error: `Network error: ${err.message}`, limits: null };
  }

  const limits = claudeLimits(response.headers, MODEL, response.status);
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = response.status === 429 ? limitMessage("Claude", limits) : data.error?.message || "Claude API error";
    return { success: false, text: null, error, limits };
  }

  const textBlock = data.content?.find((block) => block.type === "text");
  if (!textBlock) {
    return { success: false, text: null, error: "Claude returned no text content", limits };
  }

  return { success: true, text: textBlock.text, error: null, limits };
}