# AI Conflux

**Chat with OpenAI, Gemini, and Claude — using your own keys, in one place.**

AI Conflux is a multi-agent AI chat web app. Pick an AI provider, chat with it, keep separate conversation histories per provider, and forward any answer from one model straight into a conversation with another. Every user brings their own API keys (BYOK) — as many as they like per provider — stored encrypted on the server and never sent back to the browser.

The whole app is designed to run on a free-tier host — it is built entirely on Cloudflare's free plan (Pages, Pages Functions, Workers KV) and deploys automatically from this GitHub repository. It works on desktop and phones.

**Live:** https://ai-conflux.pages.dev
**Terms of Service:** https://ai-conflux.pages.dev/terms
**API reference & test commands:** [`API.md`](./API.md)
**Automated tests:** `node --test "tests/**/*.test.mjs"` — see [Testing](#testing)
**License:** MIT — see [`LICENSE`](../LICENSE)

Built by **Daniel Reuben** and **Roy Gal** as the final group project for *Introduction to Artificial Intelligence* (BSc Information Systems, summer semester 2026).

---

## Features

| Feature | What it does |
|---|---|
| **Multiple AI agents** | Gemini, OpenAI and Claude behind one chat UI, chosen from a dropdown (plus a `dummy` echo agent for testing). |
| **Usage limits per key** | Under each key in Settings (and as the key dropdown's tooltip): requests/tokens left and when they refill, from the provider's own data on every reply (OpenAI, Claude). Gemini reports nothing live; if a Gemini limit is hit, the app shows which one (per-minute or daily) and when it resets (daily quotas reset at midnight Pacific time). Stored only in the browser, so it costs no KV writes. Limits belong to the provider account/project, so keys from the same account show the same numbers. |
| **Bring your own keys — several per provider, isolated** | Settings → **+ Add new provider**: pick the provider, name the key, paste it (plus a Workspace ID for multi-workspace Claude keys). Each key has its **own** conversations: the chat header's key dropdown switches the sidebar to that key's list, and a conversation is only ever sent with its own key — keys may belong to different provider accounts, and the full history goes out with every message. Content moves between keys only via Forward. Keys are AES-GCM encrypted at rest and never shown again. |
| **Key removal** | Removing a key asks whether to delete its conversations or keep them read-only (listed under "Archived", readable/forwardable/deletable, not continuable). |
| **Per-agent conversations** | Each conversation belongs to one agent. The sidebar lists the current agent's conversations (most recent first), titled from the first message; conversations can be deleted permanently. Each reply is labelled with the agent and key that produced it ("Gemini · Work"). |
| **Rich-text composer** | Multi-line input with a formatting toolbar (bold, italic, inline code, code blocks, bulleted/numbered lists) and Ctrl/Cmd+B / I. Pasted formatted text keeps its basic formatting. Sent as Markdown. Desktop: Enter sends, Shift+Enter = new line, Enter in a list = new item, Ctrl/Cmd+Enter always sends. Phones: Enter = new line, use the Send button. |
| **Forward between agents** | Every message has a **Forward** button: pick a target agent, then a new or existing conversation. The text appears in the composer fully formatted (lists, tables, code) so you can edit before sending. |
| **Non-blocking replies** | While one conversation waits for a reply (thinking indicator, ⏳ in the sidebar), only *that* conversation is locked — every other conversation and agent stays usable. If a request fails, your message is put back in the composer. |
| **Readable output** | Both your messages and replies are rendered as Markdown (`marked`) and sanitized (`DOMPurify`); every message has a Copy button. |
| **Accounts** | Username + password signup/login (no email — see Design decisions), 7-day session cookie, logout. Signup requires accepting the Terms of Service. **Delete account** (Settings → Account, password-confirmed) erases all of the user's data. |
| **Responsive UI** | Dark (default) / light theme. On phones: a slide-in conversation drawer (☰), a two-row header, bottom-sheet modals, larger touch targets, and 16px form text (no iOS zoom-on-focus). Toasts, About modal, hub-and-spoke brand mark. |

---

## How it works

```
Browser (public/)                Cloudflare Pages Functions (functions/)          Providers
─────────────────                ───────────────────────────────────────          ─────────
ES modules, no framework  ──►    /api/auth/*  /api/keys/*  /api/conversations/*
                                 /api/chat ──► _agents/index.js (registry) ──►   Gemini API
                                    │            ├─ geminiAgent.js               OpenAI API
                                    │            ├─ openaiAgent.js               Anthropic API
                                    │            ├─ claudeAgent.js
                                    │            └─ dummyAgent.js
                                    └──► _keys/keystore.js (pick + decrypt the user's key)
                                        │
                                        ▼
                                 Workers KV (binding USERS_KV)
                                 users:  userkeys:  conversation:  userconversations:
```

- **The browser never talks to an AI provider directly.** It calls our `/api/*` functions; the server decrypts the chosen key and makes the provider call, so keys never reach client-side JavaScript.
- **No monolith.** `/api/chat` doesn't know how any provider works. It looks up an adapter in the registry (`functions/_agents/index.js`) and calls its `sendMessage()`. Every adapter has the same contract: `sendMessage({ message, conversationHistory, apiKey, workspaceId }) → { success, text, error }`.
- **One home for key storage.** Every route that reads or writes keys goes through `functions/_keys/keystore.js`, which also transparently upgrades the old one-key-per-provider format.
- **Stateless provider calls.** Each request sends the full conversation history; nothing persistent is created on the provider's side by AI Conflux, so deleting a conversation in KV removes it everywhere AI Conflux stored it.

### Adding a new agent

1. Create `functions/_agents/<name>Agent.js` exporting `sendMessage()` with the contract above (copy `dummyAgent.js` as a starting point).
2. Import it in `functions/_agents/index.js` and add one line to the `agents` object.
3. Add the id to the lists that are still hardcoded: `PROVIDERS` / `PROVIDER_LABELS` in `functions/_keys/keystore.js`; `PROVIDER_META` in `public/js/keys.js`; `AGENT_LABELS` in `public/js/chat.js`; and the `<option>`s of `#agent-select` and the Add-provider `<select name="provider">` in `public/index.html`.

---

## Security model

| What | How |
|---|---|
| Passwords | PBKDF2-SHA256, 100,000 iterations, 16-byte random salt per user. Only the hash + salt are stored. |
| Sessions | Stateless token = base64(payload) + HMAC-SHA256 signature with `SESSION_SECRET`, sent as an `HttpOnly; Secure; SameSite=Lax` cookie for 7 days. `requireAuth` also checks the account still exists (one KV read), so cookies of a deleted account — or of a username later re-registered — stop working immediately. |
| API keys | Encrypted with AES-256-GCM (random 96-bit IV per encryption) using `ENCRYPTION_KEY`. `/api/keys/list` returns names and ids only, never keys. |
| Destructive actions | Account deletion requires re-entering the password. Key and conversation deletion ask for confirmation in the UI. |
| Data ownership | Every conversation read/write/delete checks `conversation.userId === session.userId` (403 otherwise); keys are looked up only inside the logged-in user's own record. |
| Model output & pasted input | Rendered/inserted through DOMPurify — raw HTML is never trusted. The composer keeps only basic formatting tags when pasting or forwarding. |
| Secrets | `SESSION_SECRET` and `ENCRYPTION_KEY` live only in Cloudflare's encrypted project secrets, never in the repo. |

All crypto uses the Web Crypto API built into the Workers runtime — no external packages.

> ⚠️ Never regenerate `SESSION_SECRET` or `ENCRYPTION_KEY` on an existing deployment: a new `ENCRYPTION_KEY` makes every stored API key undecryptable, and a new `SESSION_SECRET` logs everyone out. Generate them fresh only for a brand-new Cloudflare account/project.

---

## Tech stack

| Layer | Technology |
|---|---|
| Hosting | Cloudflare Pages (free plan) |
| Backend | Cloudflare Pages Functions (JavaScript, file-based routing under `functions/`) |
| Database | Cloudflare Workers KV, one namespace bound as `USERS_KV`, prefixed keys |
| Deployment | **Cloudflare Pages Git integration** — every push to the production branch of this GitHub repo builds and deploys automatically; other branches get preview deployments. No Wrangler CLI needed to deploy. |
| Auth & crypto | Custom, Web Crypto API (PBKDF2, HMAC-SHA256, AES-GCM) |
| Frontend | Plain HTML/CSS + vanilla JS ES modules, no framework, no build step |
| Frontend libs (free CDNs) | `marked` 12.0.2 and `DOMPurify` 3.1.5 from cdnjs; `turndown` 7.2.4 + `turndown-plugin-gfm` 1.0.2 (HTML → Markdown for the composer, MIT) from jsDelivr |
| AI providers | Gemini (`gemini-3.6-flash`), OpenAI (`gpt-4o-mini`), Anthropic (`claude-sonnet-5`) — via each user's own keys |
| Editor | PyCharm |

---

## Project structure

```
AI_Conflux/
├── LICENSE                         # MIT
├── .gitignore                      # ignores wrangler.toml, .dev.vars, .wrangler/, .env*, .idea/ ...
└── ai-conflux/                     # ← Cloudflare Pages "root directory"
    ├── README.md                   # this file
    ├── API.md                      # endpoint reference + PowerShell test commands
    ├── .node-version               # pins Node 22 for Cloudflare's build (runs the tests)
    ├── tests/                      # automated tests (node --test) - NOT deployed
    │   ├── helpers.mjs             # fake KV, fake AI providers, request client
    │   ├── unit/                   # crypto, limits, keystore
    │   └── api/                    # auth, keys, conversations, chat endpoints
    ├── public/                     # ← build output directory (served as static files)
    │   ├── index.html              # auth screen, chat screen, Settings + About modals
    │   ├── terms.html              # Terms of Service page (served at /terms)
    │   ├── styles.css              # design system, components, motion; "Mobile & touch" block at the end
    │   └── js/
    │       ├── main.js             # entry point — wires the modules together
    │       ├── state.js            # shared state (current agent/conversation, pending conversations)
    │       ├── auth.js             # login / signup (with terms consent) / logout / session check
    │       ├── chat.js             # sidebar + mobile drawer, messages, key picker, forward, pending state
    │       ├── editor.js           # rich-text composer (contenteditable → Markdown via Turndown)
    │       ├── keys.js             # client cache of saved keys, provider info, selected key per provider
    │       ├── limits.js           # stores/formats the last known usage limits per key (browser only)
    │       ├── settings.js         # Settings: key list, Add new provider, edit/remove keys, delete account
    │       ├── about.js            # About modal
    │       ├── theme.js            # dark/light toggle (localStorage)
    │       └── toast.js            # toast notifications
    └── functions/
        ├── api/
        │   ├── ping.js             # GET  /api/ping
        │   ├── chat.js             # POST /api/chat
        │   ├── auth/               # signup.js, login.js, me.js, logout.js, delete-account.js
        │   ├── keys/               # save.js, list.js, delete.js
        │   └── conversations/      # create.js, get.js, list.js, delete.js
        ├── _agents/                # index.js (registry) + gemini/openai/claude/dummy adapters
        │                           #   + limits.js (provider rate-limit headers / 429s → one shape)
        ├── _keys/                  # keystore.js — key storage format, migration, conversation→key resolution
        └── _auth/                  # crypto.js, session.js, encryption.js, cookies.js, requireAuth.js
```

Folders starting with `_` under `functions/` are not exposed as routes — they're shared modules.

### KV data layout

| Key | Value |
|---|---|
| `users:{username}` | `{ userId, username, passwordHash, passwordSalt, createdAt, termsVersion, termsAcceptedAt }` |
| `userkeys:{userId}` | `{ "v": 2, "keys": [{ id, provider, label, secret: "<iv>:<ciphertext>", hasWorkspaceId, createdAt }] }` — each secret decrypts to `{ apiKey, workspaceId }`. The older format `{ "<provider>": "<iv>:<ciphertext>" }` is still read (as keys with id `legacy-<provider>`) and rewritten as v2 on the next save. |
| `conversation:{conversationId}` | `{ conversationId, userId, agentId, keyId, messages: [{ role, content, timestamp, keyId? }], title, createdAt }` — `keyId` = the ONE saved key this conversation belongs to (key isolation; `null` for `dummy`); assistant turns record their `keyId`. If that key was removed and the conversation kept, it's read-only. |
| `userconversations:{userId}` | `[{ conversationId, agentId, keyId, title, createdAt, updatedAt }]` — sidebar index; `keyId` lets the sidebar list one key's conversations and key removal find them without reading each one. |

Older conversations are mapped automatically by `resolveConversationKey()` in `functions/_keys/keystore.js` (no key info → the provider's `legacy-<provider>` key; a `keyIds` list from the short multi-key period → the most recent of those keys that still exists) and rewritten with a plain `keyId` the next time they're saved. Users created before the Terms of Service have no `termsVersion`; they are not blocked.

---

## Deployment

Deployment is fully automated: **commit and push to GitHub → Cloudflare runs the automated tests → if they all pass, it deploys.** If any test fails, the build fails and the previous version stays live.

```powershell
git add .
git status          # check nothing secret is staged
git commit -m "Describe the change"
node --test "tests/**/*.test.mjs"   # optional: run the tests locally first (~2 s)
git push            # production branch → live site; other branches → preview URL
```

Watch the build in the Cloudflare dashboard → **Workers & Pages → ai-conflux → Deployments**. A failed build (for example, a failing test) leaves the previous deployment live; open the failed deployment's build log to see which test failed.

### One-time project setup (for reference, or for a new account)

In **Workers & Pages → Create → Pages → Connect to Git**, select this repo. Expected settings (verify against the dashboard):

| Setting | Value |
|---|---|
| Production branch | `master` |
| Framework preset | None |
| Build command | `node --test "tests/**/*.test.mjs"` (runs the automated tests; a failure blocks the deploy) |
| Build output directory | `public` |
| Root directory | `ai-conflux` |

Then in the project's **Settings**:

- **Bindings → KV namespace:** variable name `USERS_KV` → your KV namespace (for both Production and Preview).
- **Variables and Secrets** (type *Secret*): `SESSION_SECRET` and `ENCRYPTION_KEY`, each 32 random bytes as 64 hex characters, e.g. generated with:
  ```powershell
  -join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
  ```

`wrangler.toml` is git-ignored, so bindings and secrets are managed in the dashboard. If a `wrangler.toml` is ever committed, Cloudflare treats it as the source of truth for bindings instead.

### Free-plan limits worth knowing

- **Pages builds:** 500 per month, one at a time, 20-minute timeout ([docs](https://developers.cloudflare.com/pages/platform/limits/)).
- **Workers KV:** 100K reads, 1,000 writes, 1,000 deletes and 1,000 lists per day, 1 GB storage — **per account**, shared by all namespaces; at most 1,000 KV operations per request.
  - A chat turn = 2 writes (conversation + index). Every logged-in request = 1 extra read (account-exists check).
  - Removing a key with its conversations = 1 delete per conversation. Deleting an account = 1 delete per conversation + 3.

### Local development (optional)

Not required for deploying. To run locally, `npx wrangler pages dev public` from `ai-conflux/` with a local `wrangler.toml` and a `.dev.vars` file holding `SESSION_SECRET` / `ENCRYPTION_KEY` — both are git-ignored.

---

## Testing

Automated tests use **Node.js's built-in test runner** (`node --test`) — no npm packages, nothing to install beyond Node 22+.

```powershell
cd ai-conflux
node --test "tests/**/*.test.mjs"                                # all tests (~2 s)
node --test "tests/api/chat.test.mjs"                            # one file
node --test --experimental-test-coverage "tests/**/*.test.mjs"   # with a coverage report
```

| Folder | What it covers |
|---|---|
| `tests/unit/` | Pure functions: password hashing, session signing/tampering, AES-GCM encryption (`crypto.test.mjs`); provider rate-limit parsing incl. Pacific-midnight resets (`limits.test.mjs`); key storage, migration and **key isolation** rules (`keystore.test.mjs`). |
| `tests/api/` | The real `functions/api/*` handlers, called exactly as Cloudflare calls them, against a **fake in-memory KV** and **stubbed AI providers** (any real network call fails the test): auth incl. Terms consent and account deletion; keys; conversations incl. ownership (403); chat incl. key isolation, read-only conversations (409), titles and usage limits. |

- **No real data, keys or quota are touched** — each test gets a fresh fake database.
- **Deploy gate:** Cloudflare's build command runs these tests on every push; a failing test fails the build, so broken code never reaches the live site. `.node-version` pins Node 22 for that build.
- **Adding a test:** create `tests/<unit|api>/<name>.test.mjs`, import `describe`/`it` from `node:test` and helpers from `tests/helpers.mjs` (`createEnv`, `createClient`, `stubProviders`, `signupAndLogin`). Any file matching `*.test.mjs` under `tests/` runs automatically.
- **Not covered:** UI flows in a real browser (would need a downloaded browser — too heavy for the build). The manual PowerShell checks in `API.md` remain useful against the live site.

---

## AI providers and models

| Agent | Model (hardcoded in the adapter) | Key needed | Notes |
|---|---|---|---|
| `gemini` | `gemini-3.6-flash` | Google AI Studio key | Free tier available, no card required. |
| `openai` | `gpt-4o-mini` | OpenAI Platform key | Requires billing on the OpenAI account. |
| `claude` | `claude-sonnet-5` (max 1,024 output tokens) | Anthropic Console key | Requires billing. Optional `anthropic-workspace-id` for multi-workspace keys. |
| `dummy` | — | none | Echoes `Echo: <message>`; works without login. |

Model names are hardcoded in `functions/_agents/*Agent.js`, and providers retire and rename models often. Before changing a model, check the provider's current docs — for Gemini, always confirm free-tier status at https://ai.google.dev/gemini-api/docs/pricing#standard.

---

## Design decisions

- **Username instead of email.** Cloudflare has no free way to send verification/reset emails to arbitrary addresses (native Email Sending needs the Workers Paid plan; the free MailChannels relay shut down Aug 2024). Consequence: lost passwords can't be recovered (stated in the Terms).
- **One KV namespace with prefixes.** Free KV limits are per account, not per namespace. If the app ever hits 1,000 writes/day, the fix is moving conversation messages to **D1** (much higher free write quota), not more namespaces.
- **Single-agent conversations, flexible keys.** A conversation is bound to one provider, but not to one key: switching the key dropdown just changes which of your keys answers next. Forward covers cross-model use.
- **Key isolation.** The app can't tell whether two keys of a provider belong to the same account, so every key is treated as its own space: a conversation belongs to one key, is only sent with that key (enforced server-side), and never moves to another key — not even when its key is removed (it becomes read-only instead).
- **Markdown as the message format.** The composer is WYSIWYG for the user but sends Markdown — what models read best and what the chat already renders. Turndown's backslash-escaping is turned off so prompts reach the model exactly as typed (`my_var`, not `my\_var`).
- **Static Terms page.** `/terms` is plain HTML so it's readable without login; acceptance is enforced on the server and versioned on the user record.
- **No file/image uploads (for now).** Cloudflare R2 would be the natural store, but enabling it requires a payment method on file, which breaks the project's free-services-only rule. May be revisited later with a different free service.

---

## Progress

| #     | Milestone | Status |
|-------|---|---|
| 1–3   | Tooling, first Pages deployment, first Function (`/api/ping`) | ✅ |
| 4     | Agent-adapter registry + dummy agent | ✅ |
| 5–6   | KV namespace, secrets, crypto helpers (+ self-test route) | ✅ |
| 7–8   | Signup / login / me / logout | ✅ |
| 9     | Encrypted per-user API keys (save / list / delete) | ✅ |
| 10    | Gemini + OpenAI adapters | ✅ |
| 11    | KV-backed conversation history | ✅ |
| 12–14 | Frontend: auth UI, chat UI with per-agent sidebar, split into ES modules | ✅ |
| 15    | Toasts, copy buttons, sanitized Markdown | ✅ |
| 16    | Forward output to another agent (new or existing conversation) | ✅ |
| 17    | Claude adapter (incl. workspace-id support) | ✅ (needs a billed Anthropic key to use) |
| 18    | Per-conversation pending state | ✅ |
| 19    | Design pass: brand mark, theme tokens, motion, About modal | ✅ |
| 20    | Automated deployment via Cloudflare Pages Git integration | ✅ |
| 21    | Terms of Service page + required consent at signup | ✅ |
| 22    | Mobile: working conversation drawer, responsive header, bottom-sheet modals, touch sizing | ✅ |
| 23    | Rich-text multi-line composer; formatted forwarding; Markdown user messages | ✅ |
| 24    | Multiple API keys per provider, key picker, "Add new provider", delete-key-with-conversations | ✅ |
| 25    | Provider usage limits + reset times shown per key | ✅ |
| 26    | Account deletion (all user data) + session invalidation | ✅ |
| 27    | MIT license | ✅ |
| 28    | Key isolation: per-key conversations, read-only archive on key removal | ✅ |
| 29    | Automated tests (node --test, 70 tests) gating every deploy; removed the public test-crypto route | ✅ |

---

## Known issues and next steps

- **Hardcoded model names and provider lists** (see above) — candidates for a single config source, e.g. letting users pick the model per key.
- **Very large accounts:** deleting an account with ~990+ conversations exceeds the 1,000-KV-operations-per-request limit and would fail part-way (the account itself is deleted last, so it stays usable; batching isn't implemented).
- **Composer:** pasted images are dropped (text only). Typing Markdown syntax by hand also works, since it's sent as-is.
- **Next:** D1 migration if KV write limits are reached; more free-tier providers (verify free status first); file/image support only if a genuinely free storage option is found.

---

## License

[MIT](../LICENSE) © 2026 Daniel Reuben, Roy Gal. The CDN-loaded libraries keep their own licenses (marked: MIT, DOMPurify: Apache-2.0/MPL-2.0, Turndown: MIT).
