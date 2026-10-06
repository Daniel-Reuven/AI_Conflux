# AI Conflux — API reference & testing

Every backend route of [AI Conflux](./README.md), with request/response shapes and a ready-to-run **Windows PowerShell** test for each. All routes are Cloudflare Pages Functions under `functions/api/` and return JSON.

Base URL: `https://ai-conflux.pages.dev` (or a preview URL such as `https://<branch>.ai-conflux.pages.dev` to test a branch before merging).

---

## Conventions

- **Response shape:** every route returns `success: true|false`; failures add `error: "<message>"` and an HTTP status (400 bad input, 401 not logged in, 403 not yours, 404 not found, 409 conflict).
- **Auth:** protected routes need the `session` cookie set by signup/login. In PowerShell, create a session once with `-SessionVariable mySession` (signup or login), then pass `-WebSession $mySession` to every later call.
- **Agent / provider ids:** `gemini`, `openai`, `claude` (plus `dummy` for `/api/chat` and conversations only).
- **Key ids:** each saved key has an `id` (a UUID, or `legacy-<provider>` for keys saved before multiple keys per provider existed). Get them from `/api/keys/list`.
- **Key isolation:** every conversation belongs to exactly **one** saved key and is only ever sent with that key — never another key, not even of the same provider (keys may belong to different provider accounts, and the full history goes out with every message). If a key is removed and its conversations kept, they become **read-only**.
- **Session check:** every protected route also verifies the account still exists, so a cookie from a deleted account gets 401.

### Quick start

```powershell
$base = "https://ai-conflux.pages.dev"

# Log in once (or use the signup call below) - stores the cookie in $mySession
Invoke-RestMethod -Uri "$base/api/auth/login" -Method POST -ContentType "application/json" `
  -Body '{"username":"testuser2","password":"testpassword123"}' -SessionVariable mySession
```

All examples below assume `$base` and `$mySession` are set.

---

## Health

### `GET /api/ping`
Proves Functions routing works. No auth.

```powershell
Invoke-RestMethod -Uri "$base/api/ping" -Method GET
```
**Expected:** `{"status":"ok","message":"...","timestamp":"..."}`

### `GET /api/test-crypto` *(temporary)*
Runs 4 self-tests of the crypto helpers: correct password verifies, wrong password is rejected, session token round-trips, tampered token is rejected. No auth. Scheduled for removal.

```powershell
Invoke-RestMethod -Uri "$base/api/test-crypto" -Method GET
```
**Expected:** `{"allPassed":true,"results":{...}}`

---

## Auth — `functions/api/auth/`

### `POST /api/auth/signup`
Creates an account and logs in immediately (sets the `session` cookie). Stores only a PBKDF2 hash + salt, plus the accepted Terms version and time.

**Body:** `{ "username": string, "password": string, "acceptedTerms": true }`
- `username`: 3–32 chars, letters / numbers / underscore (stored lowercase)
- `password`: at least 8 chars
- `acceptedTerms`: must be exactly `true` (the Terms of Service checkbox)

```powershell
Invoke-RestMethod -Uri "$base/api/auth/signup" -Method POST -ContentType "application/json" `
  -Body '{"username":"testuser3","password":"testpassword123","acceptedTerms":true}' `
  -SessionVariable mySession
```
**Expected (201):** `{"success":true,"userId":"...","username":"testuser3"}`
**Username taken (409):** `{"success":false,"error":"This username is already taken"}`
**Terms not accepted (400):** `{"success":false,"error":"You must accept the Terms of Service to sign up"}`

### `POST /api/auth/login`
**Body:** `{ "username": string, "password": string }` — issues a fresh session cookie.

```powershell
Invoke-RestMethod -Uri "$base/api/auth/login" -Method POST -ContentType "application/json" `
  -Body '{"username":"testuser2","password":"testpassword123"}' -SessionVariable mySession
```
**Expected (200):** `{"success":true,"userId":"...","username":"..."}`
**Wrong credentials (401):** `{"success":false,"error":"Invalid username or password"}`

### `GET /api/auth/me`
Returns the logged-in user from the session cookie.

```powershell
Invoke-RestMethod -Uri "$base/api/auth/me" -Method GET -WebSession $mySession
```
**Expected:** `{"success":true,"userId":"...","username":"..."}`
**No/invalid session (401):** `{"success":false,"error":"Not logged in"}` or `"Invalid or expired session"`

### `POST /api/auth/logout`
Clears the cookie. Sessions are stateless signed tokens, so nothing changes in KV.

```powershell
Invoke-RestMethod -Uri "$base/api/auth/logout" -Method POST -WebSession $mySession
```
**Expected:** `{"success":true}`

### `POST /api/auth/delete-account`
**Body:** `{ "password": string }` — re-confirms the password, then permanently deletes **all** of the user's data: every conversation in their index, the index itself, all saved keys and the account record. Clears the cookie; other devices' cookies stop working immediately. Costs one KV delete per conversation + 3 (free plan: 1,000 deletes/day).

```powershell
Invoke-RestMethod -Uri "$base/api/auth/delete-account" -Method POST -ContentType "application/json" `
  -Body '{"password":"testpassword123"}' -WebSession $mySession
```
**Expected:** `{"success":true,"deleted":true,"deletedConversations":3}`
**Wrong password (401):** `{"success":false,"error":"Incorrect password"}` · **No password (400):** `"Enter your password to confirm"`

---

## API keys — `functions/api/keys/` (login required)

A user can save several keys per provider (up to 20 in total). Secrets are AES-GCM encrypted and are **never** returned by any endpoint.

### `POST /api/keys/save`
Adds a new key, or updates an existing one.

**Add:** `{ "provider": "gemini" | "openai" | "claude", "apiKey": string, "label"?: string, "workspaceId"?: string }`
- `label`: up to 40 chars; defaults to "Gemini key", "Gemini key 2", …
- `workspaceId`: optional, only meaningful for Claude keys spanning multiple workspaces.

**Update:** `{ "keyId": string, "apiKey"?: string, "label"?: string, "workspaceId"?: string }` — `apiKey` replaces the secret (and its workspace id); `label` renames. The id stays the same, so conversations stay linked.

```powershell
# Add two Gemini keys
$k1 = Invoke-RestMethod -Uri "$base/api/keys/save" -Method POST -ContentType "application/json" `
  -Body '{"provider":"gemini","apiKey":"YOUR-GEMINI-KEY","label":"Personal"}' -WebSession $mySession
$k2 = Invoke-RestMethod -Uri "$base/api/keys/save" -Method POST -ContentType "application/json" `
  -Body '{"provider":"gemini","apiKey":"ANOTHER-GEMINI-KEY","label":"Work"}' -WebSession $mySession

# Rename one
Invoke-RestMethod -Uri "$base/api/keys/save" -Method POST -ContentType "application/json" `
  -Body (@{ keyId = $k2.key.id; label = "Office" } | ConvertTo-Json) -WebSession $mySession
```
**Expected:** `{"success":true,"saved":true,"key":{"id":"...","provider":"gemini","label":"Personal","hasWorkspaceId":false,"createdAt":"..."}}`
**Errors:** unknown provider or missing key (400) · unknown `keyId` (404) `"Key not found"` · limit reached (400) `"You can save up to 20 keys"`

### `GET /api/keys/list`
Lists saved keys without secrets, with how many conversations used each.

```powershell
Invoke-RestMethod -Uri "$base/api/keys/list" -Method GET -WebSession $mySession
```
**Expected:** `{"success":true,"keys":[{"id":"...","provider":"gemini","label":"Personal","hasWorkspaceId":false,"createdAt":"...","conversationCount":2}],"providers":["gemini"]}`
(`conversationCount` = conversations that belong to that key.)
(`providers` = unique provider names, kept for older callers.)

### `POST /api/keys/delete`
**Body:** `{ "keyId": string, "deleteConversations"?: boolean }`
- `deleteConversations: true` also permanently deletes every conversation that belongs to this key.
- Otherwise those conversations are kept **read-only**: still listed, readable and deletable, but `/api/chat` refuses to send in them (409). They never move to another key.
- Legacy body `{ "provider": "gemini" }` removes **all** keys of that provider.
- Removing a key that doesn't exist is a successful no-op (`"deleted":false`).

```powershell
Invoke-RestMethod -Uri "$base/api/keys/delete" -Method POST -ContentType "application/json" `
  -Body (@{ keyId = $k2.key.id; deleteConversations = $true } | ConvertTo-Json) -WebSession $mySession
```
**Expected:** `{"success":true,"deleted":true,"deletedKeyIds":["..."],"deletedConversationIds":["..."],"readOnlyConversations":0}`

---

## Conversations — `functions/api/conversations/` (login required)

Each conversation is bound to one agent at creation. All routes check ownership.

### `POST /api/conversations/create`
**Body:** `{ "agentId": "gemini" | "openai" | "claude" | "dummy", "keyId": string }`
`keyId` is required for real providers and must be one of your keys **for that provider**; the conversation belongs to that key for good. Ignored for `dummy`.

```powershell
$conv = Invoke-RestMethod -Uri "$base/api/conversations/create" -Method POST -ContentType "application/json" `
  -Body (@{ agentId = "gemini"; keyId = $k1.key.id } | ConvertTo-Json) -WebSession $mySession
$conv
```
**Expected:** `{"success":true,"conversationId":"...","agentId":"gemini","keyId":"..."}`
**Unknown agent (400):** `"Unknown agentId"` · **Missing/wrong key (400):** `"Choose one of your gemini API keys (keyId) for this conversation"`

### `GET /api/conversations/list?agentId={agentId}&keyId={keyId}`
This user's conversations, most recently updated first. Both filters are optional:
- `agentId` — only that agent's conversations.
- `keyId` — only that key's conversations **plus** that agent's read-only ones (they belong to no usable key; the web app shows them in an "archived" group).

```powershell
Invoke-RestMethod -Uri "$base/api/conversations/list?agentId=gemini&keyId=$($k1.key.id)" -Method GET -WebSession $mySession
```
**Expected:** `{"success":true,"conversations":[{"conversationId":"...","agentId":"gemini","keyId":"...","readOnly":false,"title":"...","createdAt":"...","updatedAt":"..."}]}`

### `GET /api/conversations/get?id={conversationId}`
Full message history.

```powershell
Invoke-RestMethod -Uri "$base/api/conversations/get?id=$($conv.conversationId)" -Method GET -WebSession $mySession
```
**Expected:** `{"success":true,"conversation":{"conversationId":"...","userId":"...","agentId":"gemini","keyId":"...","readOnly":false,"messages":[{"role":"user","content":"...","timestamp":"..."},{"role":"assistant","content":"...","timestamp":"...","keyId":"..."}],"title":"...","createdAt":"..."}}`
**Not yours (403):** `"Not your conversation"` · **Missing (404):** `"Conversation not found"`

### `POST /api/conversations/delete`
**Body:** `{ "conversationId": string }`. Permanently removes the history and its sidebar entry. Nothing exists on the provider side to delete — adapters make stateless calls.

```powershell
Invoke-RestMethod -Uri "$base/api/conversations/delete" -Method POST -ContentType "application/json" `
  -Body (@{ conversationId = $conv.conversationId } | ConvertTo-Json) -WebSession $mySession
```
**Expected:** `{"success":true,"deleted":true}`

---

## Chat — `functions/api/chat.js`

### `POST /api/chat`
Sends a message through the agent registry. With a `conversationId`, the conversation history is sent as context — **always with the conversation's own key** — and, on success, both turns are appended (the first message, stripped of Markdown, becomes the title). The assistant turn records the `keyId` that produced it.

**Body:** `{ "agentId": "gemini" | "openai" | "claude" | "dummy", "message": string, "conversationId"?: string, "keyId"?: string }`

`message` is Markdown (the web composer sends formatted text as Markdown).

| Case | Requirement |
|---|---|
| `dummy`, no `conversationId` | No login needed — plumbing test |
| `gemini` / `openai` / `claude`, no `conversationId` | Login + a saved key. `keyId` picks it; without it, the provider's first key is used. Stateless one-off, nothing saved. |
| with `conversationId` | Login; the conversation must be yours and belong to the same `agentId`. Its **own key** is used: `keyId` may be omitted, and a different `keyId` is rejected (400). A read-only conversation (key removed) is refused (409). |

```powershell
# Dummy - no auth
Invoke-RestMethod -Uri "$base/api/chat" -Method POST -ContentType "application/json" `
  -Body '{"agentId":"dummy","message":"hello world"}'
```
**Expected:** `{"success":true,"text":"Echo: hello world","error":null,"conversationId":null,"keyId":null}`

```powershell
# Gemini inside a saved conversation, using a specific key ($conv from create, $k1 from keys/save)
Invoke-RestMethod -Uri "$base/api/chat" -Method POST -ContentType "application/json" `
  -Body (@{ agentId = "gemini"; message = "Say hello in exactly 5 words."; conversationId = $conv.conversationId; keyId = $k1.key.id } | ConvertTo-Json) `
  -WebSession $mySession
```
**Expected:** `{"success":true,"text":"<model reply>","error":null,"conversationId":"...","keyId":"...","limits":{...}}`

**`limits`** — the provider's rate-limit snapshot for the key used (also present on rate-limit errors), or `null`. It is not stored server-side; the web app keeps it in the browser and shows it under each key in Settings.

```json
{
  "provider": "openai", "model": "gpt-4o-mini", "capturedAt": "2026-10-06T11:36:00.000Z",
  "requests": { "limit": 500, "remaining": 497, "resetAt": "2026-10-06T11:36:00.360Z" },
  "tokens":   { "limit": 200000, "remaining": 198750, "resetAt": "2026-10-06T11:40:30.000Z" },
  "exhausted": { "scope": "minute | day | unknown", "limit": 250, "metric": "requests", "retryAt": "..." }
}
```
- **OpenAI / Claude:** `requests` + `tokens` come from response headers on every call (`resetAt` = when that bucket is full again). Claude rounds remaining tokens to the nearest thousand.
- **Gemini:** Google sends no rate-limit headers, so `limits` is `null` on success. On a 429 it contains only `exhausted`, parsed from the error body; for daily quotas `retryAt` is the next midnight Pacific time (when Google resets them).
- `exhausted` appears only when a limit was hit (HTTP 429), and the `error` text then says which limit and when to retry.
- Limits belong to the provider **account/project**, not the individual key.

**Rate-limit errors** (provider HTTP 429) return readable text, e.g. `"Gemini daily limit reached (250 requests) for gemini-3.6-flash. Daily quotas reset at midnight Pacific time."` or `"Claude per-minute limit reached for claude-sonnet-5. Try again in about 35s."` OpenAI "out of credit" errors keep OpenAI's own billing message.

**Common errors:** no saved key (400) `"No gemini API key saved for this account"` · other key than the conversation's (400) `"This conversation belongs to a different API key…"` · read-only conversation (409, `"readOnly":true`) `"This conversation's API key was removed, so it's read-only…"` · deleted/unknown `keyId` (400) `"That API key no longer exists - pick another key or add one in Settings"` · wrong agent for the conversation (400) `"This conversation belongs to claude, not gemini"` · provider failure → `success:false` with the provider's own message (invalid key, quota exceeded, Anthropic asking for a workspace id…).

---

## Static pages

| Path | File |
|---|---|
| `/` | `public/index.html` (app) |
| `/terms` | `public/terms.html` (Terms of Service) |

```powershell
(Invoke-WebRequest -Uri "$base/terms").StatusCode   # Expected: 200
```

---

## Full smoke test

Runs signup → save key → create conversation → chat → list → delete key (with conversations) → delete account. Replace the key first; uses a random username, and cleans up after itself.

```powershell
$base = "https://ai-conflux.pages.dev"
$user = "smoke_" + (Get-Random -Maximum 99999)

Invoke-RestMethod "$base/api/auth/signup" -Method POST -ContentType "application/json" `
  -Body (@{ username = $user; password = "smoketest123"; acceptedTerms = $true } | ConvertTo-Json) -SessionVariable s
$k = Invoke-RestMethod "$base/api/keys/save" -Method POST -ContentType "application/json" `
  -Body '{"provider":"gemini","apiKey":"YOUR-GEMINI-KEY","label":"Smoke"}' -WebSession $s
$c = Invoke-RestMethod "$base/api/conversations/create" -Method POST -ContentType "application/json" `
  -Body (@{ agentId = "gemini"; keyId = $k.key.id } | ConvertTo-Json) -WebSession $s
Invoke-RestMethod "$base/api/chat" -Method POST -ContentType "application/json" `
  -Body (@{ agentId = "gemini"; message = "Reply with **OK**"; conversationId = $c.conversationId; keyId = $k.key.id } | ConvertTo-Json) -WebSession $s
Invoke-RestMethod "$base/api/keys/list" -WebSession $s                  # conversationCount = 1
Invoke-RestMethod "$base/api/keys/delete" -Method POST -ContentType "application/json" `
  -Body (@{ keyId = $k.key.id; deleteConversations = $true } | ConvertTo-Json) -WebSession $s
Invoke-RestMethod "$base/api/conversations/list" -WebSession $s         # empty
Invoke-RestMethod "$base/api/auth/delete-account" -Method POST -ContentType "application/json" `
  -Body '{"password":"smoketest123"}' -WebSession $s
Invoke-RestMethod "$base/api/auth/me" -WebSession $s                    # 401 - account gone
```

Note: each run uses roughly 6 KV writes and 4 deletes (free plan: 1,000 of each per day per account). The last call is expected to fail with 401 — that's the check that the account is gone.