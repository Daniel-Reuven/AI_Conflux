// tests/helpers.mjs
//
// Shared helpers for the automated tests (run with: node --test "tests/**/*.test.mjs").
// Uses only Node's built-in test runner and Web APIs - no npm packages.
//
//   createEnv()        -> a fresh fake Cloudflare `env`: in-memory KV (USERS_KV)
//                         + random SESSION_SECRET / ENCRYPTION_KEY. Each test
//                         gets its own, so tests never share data.
//   createClient(env)  -> calls Pages Function handlers the way Cloudflare does
//                         (onRequestGet / onRequestPost with { request, env })
//                         and keeps the session cookie between calls, like a
//                         browser. Returns { status, body, headers }.
//   stubProviders()    -> replaces global fetch so NO real AI provider is ever
//                         called. Records every provider call and lets a test
//                         choose each provider's response.
//   signupAndLogin()   -> creates a user (accepting the Terms) on a client.
//
// Nothing here touches the real KV, real API keys or the internet.

export function createEnv() {
  const data = new Map();
  const kv = {
    data, // exposed so tests can inspect / seed raw storage
    async get(key) { return data.has(key) ? data.get(key) : null; },
    async put(key, value) { data.set(key, String(value)); },
    async delete(key) { data.delete(key); },
  };
  return { USERS_KV: kv, SESSION_SECRET: randomHex(32), ENCRYPTION_KEY: randomHex(32) };
}

export function randomHex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function createClient(env) {
  let cookie = "";

  async function call(module, method, { body, query = "" } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (cookie) headers.Cookie = cookie;
    const request = new Request(`https://test.local/api${query ? `?${query}` : ""}`, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const handler = module[method === "GET" ? "onRequestGet" : "onRequestPost"] || module.onRequest;
    const response = await handler({ request, env });

    const setCookie = response.headers.get("Set-Cookie");
    if (setCookie) {
      const value = setCookie.split(";")[0];
      cookie = value.endsWith("=") ? "" : value; // "session=" (Max-Age=0) = logged out
    }
    const text = await response.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    return { status: response.status, body: parsed, headers: response.headers };
  }

  return {
    get: (module, query) => call(module, "GET", { query }),
    post: (module, body) => call(module, "POST", { body }),
    get cookie() { return cookie; },
    set cookie(value) { cookie = value; },
  };
}

// Provider stubs. Default replies: success, echoing which key was used.
// Override per test, e.g. providers.gemini = () => json(429, {...}).
export function stubProviders() {
  const calls = [];
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });

  const providers = {
    gemini: ({ apiKey }) => json(200, { candidates: [{ content: { parts: [{ text: `gemini reply via ${apiKey}` }] } }] }),
    openai: ({ apiKey }) => json(200, { choices: [{ message: { content: `openai reply via ${apiKey}` } }] }),
    claude: ({ apiKey }) => json(200, { content: [{ type: "text", text: `claude reply via ${apiKey}` }] }),
  };

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(init.body) : {};
    let provider, apiKey;
    if (u.includes("generativelanguage.googleapis.com")) { provider = "gemini"; apiKey = init.headers["x-goog-api-key"]; }
    else if (u.includes("api.openai.com")) { provider = "openai"; apiKey = init.headers.Authorization?.replace("Bearer ", ""); }
    else if (u.includes("api.anthropic.com")) { provider = "claude"; apiKey = init.headers["x-api-key"]; }
    else throw new Error(`Test tried to reach the network: ${u}`);
    const call = { provider, apiKey, body, headers: init.headers };
    calls.push(call);
    return providers[provider](call);
  };

  return {
    providers,
    calls,
    json,
    restore() { globalThis.fetch = realFetch; },
  };
}

export async function signupAndLogin(client, signupModule, username = "tester", password = "password123") {
  const res = await client.post(signupModule, { username, password, acceptedTerms: true });
  if (res.status !== 201) throw new Error(`signup failed: ${JSON.stringify(res.body)}`);
  return res.body;
}
