// functions/_agents/openaiAgent.js
//
// Real adapter for OpenAI's Chat Completions API.
// Contract (same for every adapter): sendMessage({...}) returns
//   { success, text, error, limits }
// limits = rate-limit snapshot read from OpenAI's x-ratelimit-* response
// headers (requests/tokens remaining and when they refill), in the common
// shape described in ./limits.js - or null if OpenAI sent none.

import { openaiLimits, limitMessage } from "./limits.js";

const MODEL = "gpt-4o-mini";

export async function sendMessage({ message, conversationHistory = [], apiKey }) {
  if (!apiKey) {
    return { success: false, text: null, error: "No OpenAI API key provided", limits: null };
  }

  const messages = [
    ...conversationHistory.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: message },
  ];

  let response;
  try {
    response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model: MODEL, messages }),
    });
  } catch (err) {
    return { success: false, text: null, error: `Network error: ${err.message}`, limits: null };
  }

  const limits = openaiLimits(response.headers, MODEL, response.status);
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = response.status === 429 && !/quota|billing/i.test(data.error?.message || "")
      ? limitMessage("OpenAI", limits)
      : data.error?.message || "OpenAI API error";
    return { success: false, text: null, error, limits };
  }

  return { success: true, text: data.choices[0].message.content, error: null, limits };
}