# AI Agent Hub

A multi-agent AI chat interface hosted entirely on Cloudflare's free-tier services. Users select an AI provider (OpenAI, Google Gemini, Anthropic Claude), send text/files, and can forward results between agents. Each user brings their own API keys (BYOK), stored encrypted server-side.

**Live URL:** https://ai-agent-hub-9fm.pages.dev
test alert 2
---

## Tech stack

| Layer | Technology |
|---|---|
| Hosting | Cloudflare Pages |
| Backend | Cloudflare Pages Functions (JavaScript) |
| Database | Cloudflare Workers KV (binding: `USERS_KV`) |
| Auth | Custom — **username** (not email) + PBKDF2 password hashing + HMAC-signed session cookies (Web Crypto API, no external library). Email was dropped: Cloudflare has no free way to send verification/reset emails to arbitrary user addresses (native Email Sending requires Workers Paid plan; the old free MailChannels relay was shut down Aug 2024), so an unverified email field added complexity with no real benefit over a username. |
| Secret storage | Per-user API keys encrypted with AES-GCM before being written to KV |
| App secrets | `SESSION_SECRET` (signs sessions), `ENCRYPTION_KEY` (encrypts stored user API keys) — both stored via `wrangler pages secret put` |
| Local tooling | Node.js v24.19.0, npm 11.17.0, Wrangler 4.120.x, PyCharm (as editor + terminal) |
| Frontend libs | `marked` (markdown parsing), `DOMPurify` (HTML sanitization) — both CDN-loaded, free, client-side only, paired specifically so raw model output is never inserted as unsanitized HTML |
| Planned Phase 2 | R2 for file/image storage (current Wrangler OAuth token lacks R2 scope — re-auth needed when we get there) |

**Design principle:** no monolith. The chat route (`/api/chat`) doesn't know how any specific AI provider works — it looks up an adapter module from a central registry (`functions/_agents/index.js`) and delegates to it. Adding a new agent means adding one adapter file + one registry line; nothing else changes.

---

## Project structure (as of latest step)

```
ai-agent-hub/
├── public/
│   ├── index.html                  # auth screen (login/signup) + chat screen shell + settings modal
│   ├── styles.css                  # dark/light theme via CSS vars, 150% base scale, toasts, markdown styling
│   └── js/
│       ├── state.js                # shared state singleton (currentConversationId, currentAgentId)
│       ├── theme.js                # dark/light theme toggle
│       ├── auth.js                 # login/signup/logout/session check
│       ├── settings.js             # per-provider API key management modal
│       ├── toast.js                # toast notifications
│       ├── chat.js                 # conversation sidebar, messages, markdown rendering, copy buttons
│       └── main.js                 # entry point, wires modules together
├── functions/
│   ├── api/
│   │   ├── ping.js                 # GET  /api/ping
│   │   ├── chat.js                 # POST /api/chat
│   │   ├── test-crypto.js          # GET  /api/test-crypto (temporary, remove before launch)
│   │   ├── auth/
│   │   │   ├── signup.js           # POST /api/auth/signup
│   │   │   ├── login.js            # POST /api/auth/login
│   │   │   ├── me.js               # GET  /api/auth/me
│   │   │   └── logout.js           # POST /api/auth/logout
│   │   ├── keys/
│   │   │   ├── save.js              # POST /api/keys/save
│   │   │   ├── list.js              # GET  /api/keys/list
│   │   │   └── delete.js            # POST /api/keys/delete
│   │   └── conversations/
│   │       ├── create.js            # POST /api/conversations/create
│   │       └── get.js               # GET  /api/conversations/get?id=
│   ├── _agents/
│   │   ├── index.js                # agent registry (getAgent)
│   │   ├── dummyAgent.js           # echo-only test agent
│   │   ├── openaiAgent.js          # real OpenAI adapter (needs OpenAI billing to use)
│   │   └── geminiAgent.js          # real Gemini adapter (genuinely free tier)
│   └── _auth/
│       ├── crypto.js               # password hashing (PBKDF2)
│       ├── session.js              # session token sign/verify (HMAC)
│       ├── cookies.js              # cookie build/read helpers
│       ├── encryption.js           # AES-GCM encrypt/decrypt for stored API keys
│       └── requireAuth.js          # shared "is this request logged in" guard
└── wrangler.toml                   # KV namespace binding + project config
```

---

## API Endpoints

### `GET /api/ping`
Health check — proves Functions routing works. No auth required.

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/ping" -Method GET
```
**Expected:** `{"status":"ok","message":"...","timestamp":"..."}`

---

### `POST /api/chat`
Sends a message to an agent adapter. Auto-fetches and decrypts the logged-in user's saved key for that provider. If `conversationId` is included, loads that conversation's history as context and appends both turns back into it.

**Body:** `{ "agentId": "dummy" | "openai" | "gemini", "message": "string", "conversationId"?: "string" }`
- `dummy` requires no login and ignores `conversationId` unless you're logged in (echo-only, for plumbing tests).
- `openai` and `gemini` require login + a saved key for that provider (see `/api/keys/save`).
- Omitting `conversationId` = stateless one-off call (no history saved).

**Test (dummy, no auth needed):**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/chat" `
  -Method POST -ContentType "application/json" `
  -Body '{"agentId":"dummy","message":"hello world"}'
```
**Expected:** `{"success":true,"text":"Echo: hello world","error":null}`

**Test (gemini + conversation history, requires login + saved key):**
```powershell
$conv = Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/conversations/create" `
  -Method POST -WebSession $mySession

Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/chat" `
  -Method POST -ContentType "application/json" `
  -Body (@{ agentId = "gemini"; message = "Say hello in exactly 5 words."; conversationId = $conv.conversationId } | ConvertTo-Json) `
  -WebSession $mySession
```
**Expected:** `{"success":true,"text":"<real Gemini reply>","error":null,"conversationId":"..."}`

**Test (openai, requires login + saved key + OpenAI account billing):** same shape, with `"agentId":"openai"`. See note below.

#### Provider notes
- **Gemini** (`functions/_agents/geminiAgent.js`): uses model `gemini-3.6-flash`. Confirmed free for standard input/output as of this writing. **Always check https://ai.google.dev/gemini-api/docs/pricing#standard before changing the model** — free-tier status varies per model and changes over time.
- **OpenAI** (`functions/_agents/openaiAgent.js`): code is written and correct (model `gpt-4o-mini`), but OpenAI requires billing/credits on your OpenAI account to actually use the API — there is no standing free tier there, only a possible one-time trial credit that may or may not apply to new accounts. Get a key at https://platform.openai.com/api-keys and add credits at https://platform.openai.com/settings/organization/billing when ready.
- **Claude/Anthropic**: deferred — confirmed via https://claude.com/pricing#api that the API is pay-as-you-go from the first token, no free tier line item at all.

---

### `POST /api/conversations/create`
**Requires login.** Creates a new empty conversation owned by the logged-in user.

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/conversations/create" `
  -Method POST -WebSession $mySession
```
**Expected:** `{"success":true,"conversationId":"..."}`

---

### `GET /api/conversations/get?id={conversationId}`
**Requires login.** Returns the full message history for a conversation — only if it belongs to the logged-in user.

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/conversations/get?id=YOUR-CONVERSATION-ID" `
  -Method GET -WebSession $mySession
```
**Expected:** `{"success":true,"conversation":{"conversationId":"...","userId":"...","agentId":"...","messages":[...],"title":"...","createdAt":"..."}}`
**If not your conversation:** `{"success":false,"error":"Not your conversation"}` (403)
**If it doesn't exist:** `{"success":false,"error":"Conversation not found"}` (404)

---

### `GET /api/conversations/list?agentId={agentId}`
**Requires login.** Returns this user's conversations for one agent, most recently updated first. Conversations are single-agent (bound to the `agentId` given at creation) — the sidebar re-queries this per agent when you switch the dropdown.

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/conversations/list?agentId=gemini" `
  -Method GET -WebSession $mySession
```
**Expected:** `{"success":true,"conversations":[{"conversationId":"...","agentId":"gemini","title":"...","createdAt":"...","updatedAt":"..."}, ...]}`

---

### `POST /api/conversations/delete`
**Requires login.** Permanently deletes a conversation's full history from KV and its sidebar index entry. There is nothing to delete on the provider's (Gemini/OpenAI) side — adapters send full history as a stateless call each time and never create persistent state there (see `functions/_agents/*.js`), so this fully removes the conversation everywhere it ever existed.

**Body:** `{ "conversationId": "string" }`

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/conversations/delete" `
  -Method POST -ContentType "application/json" `
  -Body '{"conversationId":"YOUR-CONVERSATION-ID"}' `
  -WebSession $mySession
```
**Expected:** `{"success":true,"deleted":true}`

---

### `POST /api/auth/signup`
Creates a new user account. Stores only a password hash + salt (never plaintext). Logs the user in immediately (sets session cookie). **Username, not email** — see Auth row in tech stack table above for why.

**Body:** `{ "username": "string (3-32 chars, letters/numbers/underscore)", "password": "string (min 8 chars)" }`

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/auth/signup" `
  -Method POST -ContentType "application/json" `
  -Body '{"username":"testuser2","password":"testpassword123"}' `
  -SessionVariable mySession
```
**Expected:** `{"success":true,"userId":"...","username":"..."}` (201), `Set-Cookie: session=...`
**If username already taken:** `{"success":false,"error":"This username is already taken"}` (409)

---

### `POST /api/auth/login`
Verifies credentials, issues a fresh session cookie.

**Body:** `{ "username": "string", "password": "string" }`

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/auth/login" `
  -Method POST -ContentType "application/json" `
  -Body '{"username":"testuser2","password":"testpassword123"}' `
  -SessionVariable mySession
```
**Expected:** `{"success":true,"userId":"...","username":"..."}` (200)
**Wrong credentials:** `{"success":false,"error":"Invalid username or password"}` (401)

---

### `GET /api/auth/me`
Returns the currently logged-in user based on the session cookie. This is the pattern every protected route reuses.

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/auth/me" `
  -Method GET -WebSession $mySession
```
**Expected (logged in):** `{"success":true,"userId":"...","username":"..."}`
**Expected (not logged in / bad session):** `{"success":false,"error":"Not logged in"}` (401)

---

### `POST /api/auth/logout`
Clears the session cookie. Stateless — no KV changes (sessions aren't tracked server-side, just signed).

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/auth/logout" `
  -Method POST -WebSession $mySession
```
**Expected:** `{"success":true}`

---

### `POST /api/keys/save`
**Requires login.** Encrypts (AES-GCM) and stores an API key for a given provider under the logged-in user's KV record. Overwrites any existing key for that provider.

**Body:** `{ "provider": "openai" | "gemini" | "claude", "apiKey": "string" }`

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/keys/save" `
  -Method POST -ContentType "application/json" `
  -Body '{"provider":"openai","apiKey":"sk-..."}' `
  -WebSession $mySession
```
**Expected:** `{"success":true,"provider":"openai","saved":true}`

---

### `GET /api/keys/list`
**Requires login.** Returns which providers have a saved key — **never returns the decrypted key itself**. Used for rendering "connected" status in the UI.

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/keys/list" `
  -Method GET -WebSession $mySession
```
**Expected:** `{"success":true,"providers":["openai"]}`

---

### `POST /api/keys/delete`
**Requires login.** Removes a provider's stored key for the logged-in user.

**Body:** `{ "provider": "openai" | "gemini" | "claude" }`

**Test:**
```powershell
Invoke-RestMethod -Uri "https://ai-agent-hub-9fm.pages.dev/api/keys/delete" `
  -Method POST -ContentType "application/json" `
  -Body '{"provider":"openai"}' `
  -WebSession $mySession
```
**Expected:** `{"success":true,"provider":"openai","deleted":true}`

---

## Progress log

| Step | What | Status |
|---|---|---|
| 1 | Node.js + Wrangler CLI installed, authenticated | ✅ Done |
| 2 | First Cloudflare Pages deployment (static hello-world) | ✅ Done |
| 3 | First Pages Function (`/api/ping`) | ✅ Done |
| 4 | Agent-adapter registry pattern (`/api/chat` + dummy agent) | ✅ Done |
| 5 | KV namespace + `SESSION_SECRET`/`ENCRYPTION_KEY` secrets + `wrangler.toml` | ✅ Done |
| 6 | Password hashing + session token crypto helpers (isolated test route) | ✅ Done |
| 7 | Real `/api/auth/signup` + `/api/auth/login` | ✅ Done |
| 8 | `/api/auth/me` + `/api/auth/logout` | ✅ Done |
| 9 | Encrypted per-user API key storage (`/api/keys/save`, `list`, `delete`) | ✅ Done |
| 10 | Real OpenAI adapter (code done; needs OpenAI billing to actually call) + real Gemini adapter (genuinely free, tested working) | ✅ Done |
| 11 | KV-backed conversation history (tied to userId) | ✅ Done |
| 12 | Frontend: login/signup UI (username + password, dark/light theme) | ✅ Done |
| 13 | Frontend: chat UI (agent picker, message input, conversation display, per-agent conversation sidebar, delete) | ✅ Done |
| 14 | Frontend split into ES modules (state/auth/theme/settings/chat/main) | ✅ Done |
| 15 | Toast notifications, per-message copy buttons, sanitized markdown rendering | ✅ Done |
| 16 | "Forward output to another agent" (from original spec) | ⏳ Next |
| 17 | Third agent adapter (Claude) — deferred, no free tier (see note below) | Deferred |
| 18 | Phase 2: file/image support via R2 (needs Wrangler R2-scope re-auth) | Planned |

## Architecture decisions log
- **Single KV namespace, not split per data type (Aug 2026):** considered splitting `USERS_KV` into separate namespaces for users/keys/conversations. Confirmed Cloudflare's free-tier KV limits (100K reads/day, 1,000 writes/day, 1GB storage) are **per-account, not per-namespace** — splitting namespaces doesn't raise the write ceiling, since it's shared across all namespaces on the account. Kept a single namespace with prefixed keys (`users:`, `userkeys:`, `conversation:`, `userconversations:`) to avoid added complexity with no real capacity benefit. **Revisit if the app ever hits the 1,000 writes/day account-wide cap** — the real fix at that point is migrating high-write data (conversation messages, written every chat turn) to **D1**, whose free tier is far higher (100K writes/day, 5M reads/day), not adding more KV namespaces.

## Notes on external provider costs (not part of our Cloudflare free-stack promise)
- **Gemini**: genuinely free standard tier via Google AI Studio, no card required. Confirmed working in this project with `gemini-3.6-flash`.
- **OpenAI**: no standing free tier — real usage requires billing set up on your OpenAI account. This is OpenAI's policy, unrelated to our Cloudflare-free-stack goal.
- **Anthropic (Claude API)**: confirmed via https://claude.com/pricing#api — straight per-token pricing (e.g. Sonnet 5: $2/MTok in, $10/MTok out) with no free tier at all, unlike Gemini's page which explicitly lists a "Free Tier" column. Deferred until billing is set up.

## Known items to revisit
- `functions/api/test-crypto.js` is temporary — delete once we no longer need it as a debugging reference.
- Cloudflare's current OAuth token (from `wrangler login`) does **not** have R2 scope — re-run `wrangler login` or issue an R2-scoped token before starting Phase 2.