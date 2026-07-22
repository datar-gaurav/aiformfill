# AI Form Fill — Design Document

A Chrome extension (Manifest V3) that analyzes web forms, populates them intelligently
using a **local Ollama** model, and stores all user information **locally and encrypted**.
It can also **capture** what the user types into forms, let the user **review/edit** that
captured data, and reuse it later.

> **Handoff note:** This document is written so an implementer (Sonnet) can build the
> extension end-to-end without further clarification. Where a decision is left open, a
> **recommended default** is given. Follow the phased plan in §14.

---

## 1. Goals & Non-Goals

### Goals
- Detect and understand forms on arbitrary web pages.
- Fill forms using a stored **profile** of the user's information.
- Use **Ollama** (running locally) to map ambiguous form fields → profile values, and to
  parse free-form captured data into structured attributes.
- Let the user **capture** data they type into forms, then **review and edit** it before it
  is saved into their profile.
- Keep **all** user data local and **encrypted at rest**. No cloud, no telemetry, no
  network calls except to the user's own Ollama endpoint.
- Give the user full control: what's stored, what's sent to the model, per-site behavior.

### Non-Goals (v1)
- Cross-device sync (all data is local; see §13 for a future export/import path).
- Filling multi-page wizard flows automatically across navigations (v1 fills the current
  page; capture works across pages).
- CAPTCHA solving, login credential autofill (explicitly out of scope — do **not** store
  passwords; defer to the browser's password manager).
- Mobile / non-Chromium browsers (design is portable to Firefox MV3 later, but not a v1 target).

---

## 2. High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                             Chrome Browser                            │
│                                                                       │
│  ┌───────────────┐   messages    ┌──────────────────────────────┐    │
│  │ Content Script│◄─────────────►│   Service Worker (background) │    │
│  │  (per tab)    │               │                              │    │
│  │ - scan DOM    │               │  - crypto / key management   │    │
│  │ - detect      │               │  - encrypted storage layer   │    │
│  │   fields      │               │  - Ollama client             │    │
│  │ - fill fields │               │  - matching orchestration    │    │
│  │ - capture     │               │  - session lock state        │    │
│  └───────────────┘               └───────────┬──────────────────┘    │
│         ▲                                     │                       │
│         │                                     │ fetch (localhost)     │
│  ┌──────┴───────┐   ┌───────────────┐         ▼                       │
│  │  Popup UI    │   │  Options Page │   ┌──────────────┐              │
│  │ (quick fill) │   │ (profile mgmt)│   │  Ollama       │             │
│  └──────────────┘   └───────────────┘   │ localhost:11434             │
│                                          └──────────────┘             │
│  Storage: chrome.storage.local (small) + IndexedDB (records/blobs)   │
└─────────────────────────────────────────────────────────────────────┘
```

**Trust boundary:** The service worker is the only component that ever holds the decryption
key or plaintext profile in memory. Content scripts run in untrusted page context and
receive **only** the specific values needed to fill the current form, on demand. The popup
and options pages talk to the service worker via `chrome.runtime` messaging.

---

## 3. Technology Choices

| Concern            | Choice                                   | Rationale |
|--------------------|------------------------------------------|-----------|
| Manifest           | **Manifest V3**                          | Required for new Chrome extensions. |
| Background         | Service worker (ES module)               | MV3 standard. |
| UI framework       | **Preact + TypeScript** (or vanilla TS)  | Small bundle; popup/options are simple. Vanilla is acceptable to reduce deps. |
| Bundler            | **Vite** + `@crxjs/vite-plugin`          | Fast HMR for extension dev, handles manifest. |
| Language           | **TypeScript** throughout                | Type safety across the message protocol. |
| Crypto             | **Web Crypto API** (`crypto.subtle`)     | Native, audited, no third-party crypto libs. |
| Storage (metadata) | `chrome.storage.local`                   | Settings, encrypted profile blob, salt. |
| Storage (records)  | **IndexedDB**                            | Larger capture history, per-record encryption. |
| LLM                | **Ollama** HTTP API (`/api/chat`)        | Local, private, user-controlled. |
| Styling            | Plain CSS / CSS modules                  | Keep it light. |

> Vanilla-TS is a fine substitute for Preact if the implementer prefers zero UI deps; the
> UIs are small. Do **not** pull in a crypto library — use Web Crypto only.

---

## 4. File / Project Structure

```
aiformfill/
├── design.md
├── package.json
├── tsconfig.json
├── vite.config.ts
├── manifest.config.ts            # generates manifest.json via @crxjs
├── src/
│   ├── background/
│   │   ├── index.ts              # service worker entry; message router
│   │   ├── crypto.ts             # key derivation, encrypt/decrypt, lock state
│   │   ├── storage.ts            # encrypted storage abstraction (profile + records)
│   │   ├── ollama.ts             # Ollama client (chat, list models, health)
│   │   ├── matcher.ts            # field → value matching (heuristic + LLM)
│   │   └── session.ts            # in-memory unlocked key, auto-lock timer
│   ├── content/
│   │   ├── index.ts              # content script entry
│   │   ├── scanner.ts            # DOM form/field detection → FieldDescriptor[]
│   │   ├── filler.ts             # apply values, dispatch events, highlight
│   │   ├── capture.ts            # listen to user input, buffer per-form
│   │   └── overlay.ts            # in-page confirmation UI (shadow DOM)
│   ├── popup/
│   │   ├── index.html
│   │   ├── main.ts(x)
│   │   └── Popup.tsx
│   ├── options/
│   │   ├── index.html
│   │   ├── main.ts(x)
│   │   └── views/ (Profile, Records, Settings, Security)
│   ├── shared/
│   │   ├── messages.ts           # typed message contract (§9)
│   │   ├── types.ts              # Profile, Attribute, Record, FieldDescriptor…
│   │   └── constants.ts
│   └── assets/ (icons)
└── tests/
```

---

## 5. Data Model

All types live in `src/shared/types.ts`.

### 5.1 Profile & Attributes
The profile is a flat, extensible list of **attributes** organized by category. A flat
key-value model (rather than a rigid schema) lets the LLM and heuristics map freely and
lets users add arbitrary fields.

```ts
type AttributeCategory =
  | 'personal' | 'contact' | 'address' | 'employment'
  | 'identity' | 'payment' | 'preferences' | 'custom';

interface Attribute {
  id: string;                 // uuid
  category: AttributeCategory;
  key: string;                // canonical key, e.g. "email", "address.city"
  label: string;              // human label, e.g. "Primary email"
  value: string;              // the actual data (PLAINTEXT only in memory / encrypted at rest)
  sensitive: boolean;         // if true, requires extra confirm before fill & is masked in UI
  tags?: string[];            // freeform, aids matching (e.g. ["work","shipping"])
  updatedAt: number;
}

interface Profile {
  version: 1;
  attributes: Attribute[];
}
```

**Recommended seed categories/keys** (implementer should ship a starter template the user
can populate): `firstName, lastName, fullName, email, phone, address.line1, address.line2,
address.city, address.state, address.postalCode, address.country, company, jobTitle,
website, dateOfBirth`. Payment/identity attributes are `sensitive: true` by default.

> **Payment/SSN caution:** Storing card numbers/SSNs is supported but `sensitive` and
> gated. Consider shipping v1 with payment **disabled by default** and a clear warning.

### 5.2 Captured Records
When the user submits/fills a form and opts to capture, we store a record:

```ts
interface CapturedField {
  descriptorHash: string;     // stable-ish id for the field (see §7.3)
  label: string;
  name?: string;
  value: string;
  mappedAttributeKey?: string; // if the user linked it to a profile attribute
}

interface CapturedRecord {
  id: string;
  origin: string;             // e.g. "https://example.com"
  urlPath: string;            // pathname (no query, for privacy)
  title: string;              // page/form title guess
  fields: CapturedField[];
  createdAt: number;
  reviewed: boolean;          // user has confirmed/edited it
}
```

### 5.3 Per-site Settings
```ts
interface SiteSetting {
  origin: string;
  autofill: 'ask' | 'auto' | 'never';
  captureEnabled: boolean;
}
```

### 5.4 Global Settings
```ts
interface Settings {
  ollama: {
    endpoint: string;         // default "http://localhost:11434"
    model: string;            // e.g. "llama3.1:8b"
    enabled: boolean;         // allow disabling LLM entirely (heuristics only)
    timeoutMs: number;        // default 20000
  };
  security: {
    autoLockMinutes: number;  // default 15; 0 = never (discouraged)
    requireConfirmSensitive: boolean; // default true
  };
  defaults: { autofill: 'ask' | 'auto' | 'never'; captureEnabled: boolean };
}
```

---

## 6. Encryption & Key Management (§ critical)

### 6.1 Threat model
- Protect data at rest on disk (chrome.storage.local / IndexedDB files) against another
  process or person reading extension storage.
- **Not** in scope: a compromised browser process while unlocked, or a malicious page
  (mitigated by never exposing the full profile to page context).

### 6.2 Key derivation
- The user sets a **master passphrase** on first run.
- Derive a 256-bit AES key with **PBKDF2** (SHA-256, ≥ 210,000 iterations) using a random
  16-byte salt, **or WebCrypto-available Argon2id if a WASM lib is later added** (PBKDF2 is
  the v1 default since it needs no dependency).
- Salt is stored in plaintext in `chrome.storage.local` (salts are not secret).
- The derived key **never** touches disk. It lives only in the service worker's memory
  (`session.ts`) while unlocked.

```
masterKey = PBKDF2(passphrase, salt, iterations=210000, hash=SHA-256, len=256)
```

### 6.3 Encryption scheme
- **AES-GCM**, 256-bit, fresh random 12-byte IV per encryption operation.
- Encrypt the serialized `Profile` as one blob; encrypt each `CapturedRecord` individually
  (so records can be added/removed without rewriting everything).
- Stored envelope format (JSON, values base64):

```ts
interface Envelope {
  v: 1;
  iv: string;        // base64, 12 bytes
  ct: string;        // base64 ciphertext (includes GCM tag)
}
```

- A **verification token**: on setup, encrypt a known constant (`"AIFF_OK"`). On unlock,
  decrypt it to validate the passphrase (AES-GCM auth failure ⇒ wrong passphrase). Store as
  `vaultCheck` envelope in `chrome.storage.local`.

### 6.4 Lock / unlock lifecycle
- **Locked** = no key in memory. All read/write of profile/records requires unlock.
- **Unlock**: user enters passphrase in popup/options → service worker derives key →
  validates against `vaultCheck` → holds key in `session.ts`.
- **Auto-lock**: timer clears the in-memory key after `autoLockMinutes` of inactivity, and
  on browser/service-worker suspension. MV3 service workers are killed frequently, so the
  key is effectively lost on suspension → **user re-unlocks** as needed. This is a security
  feature, not a bug. Consider `chrome.alarms` for the lock timer.
- **Never** persist the key or passphrase. No "remember me" that stores the passphrase.

### 6.5 Changing / resetting passphrase
- Change: decrypt-all with old key, re-encrypt-all with new key derived from new passphrase
  + **new salt**. Update `vaultCheck`.
- Reset (forgotten passphrase): only option is **wipe all data** (irreversible). Make this
  explicit and double-confirmed.

---

## 7. Form Detection & Filling (content script)

### 7.1 Scanning (`scanner.ts`)
Produce a `FieldDescriptor[]` describing every fillable field on the page.

```ts
type FieldKind = 'text'|'email'|'tel'|'number'|'date'|'select'|'checkbox'|'radio'|'textarea'|'password';

interface FieldDescriptor {
  fieldId: string;            // ephemeral id we assign (data-aiff-id attr)
  kind: FieldKind;
  labelText?: string;         // resolved label (see below)
  name?: string;
  idAttr?: string;
  placeholder?: string;
  autocomplete?: string;      // the HTML autocomplete token — highest-signal hint
  ariaLabel?: string;
  options?: { value: string; label: string }[]; // for select/radio
  required?: boolean;
  surroundingText?: string;   // trimmed nearby text for context (bounded length)
  currentValue?: string;      // for capture; NOT sent to LLM unless capturing
}
```

**Label resolution order:** `<label for>` → wrapping `<label>` → `aria-label` →
`aria-labelledby` → `placeholder` → nearest preceding text node/heading. Never send raw
password field values anywhere.

**Detection scope:** query `input, select, textarea` inside and outside `<form>` (many
sites don't use `<form>`). Skip `type=hidden`, `type=submit/button`, disabled, and
non-visible fields (`offsetParent === null` / zero-size). Handle **Shadow DOM** by
recursing into open shadow roots. Handle dynamically added fields via a debounced
`MutationObserver` (re-scan on DOM changes).

### 7.2 Matching (`matcher.ts`, in service worker)
Two-tier strategy — **heuristics first, LLM for the remainder**:

**Tier 1 — Heuristic (no LLM, instant):**
- Map by `autocomplete` token (e.g. `email`, `given-name`, `postal-code`, `tel`,
  `street-address`) → canonical attribute keys. This is the strongest, standards-based
  signal; cover the full [WHATWG autocomplete token] set.
- Fallback regex/keyword matching over `name`/`id`/`label`/`placeholder`
  (e.g. `/e[-_]?mail/i` → email, `/zip|postal/i` → postalCode).
- Produce candidate `{fieldId → attributeKey, confidence}`.

**Tier 2 — LLM (Ollama) for unmatched/low-confidence fields:**
- Only invoked if `settings.ollama.enabled` and there are ambiguous fields.
- Send a **compact JSON** of the unmatched `FieldDescriptor`s (labels/names/options — NOT
  the user's values) plus the **list of available attribute keys+labels** (keys and labels
  only, not the sensitive values). Ask the model to return a strict JSON mapping.
- Use Ollama `format: "json"` + a schema-constrained prompt (see §8.2). Validate the
  returned mapping against known attribute keys; discard hallucinated keys.

**Result:** a `FillPlan`:
```ts
interface FillPlanItem { fieldId: string; attributeKey: string; value: string;
                         sensitive: boolean; confidence: number; source: 'heuristic'|'llm'; }
interface FillPlan { items: FillPlanItem[]; unmatched: string[]; }
```
The service worker resolves `attributeKey → value` from the decrypted profile **at this
point** and returns the plan (with values) to the content script only after any required
confirmation.

### 7.3 Filling (`filler.ts`)
For each `FillPlanItem`:
- Locate element by `data-aiff-id`.
- Set value appropriately per `kind`:
  - text/email/tel/number/textarea: set `.value`, then dispatch `input` + `change` events
    (and `keydown`/`keyup` if the site uses React controlled inputs — set value via the
    native setter to bypass React's value tracking: `Object.getOwnPropertyDescriptor(...)`).
  - select: match option by value or label (fuzzy).
  - checkbox/radio: set `.checked` + dispatch `click`/`change`.
  - date: normalize to the input's expected format.
- **Highlight** filled fields (subtle outline) so the user sees what changed.
- **Sensitive fields**: if `requireConfirmSensitive`, show the in-page overlay (§7.4)
  listing sensitive values before applying, or leave them unfilled with a "click to fill"
  affordance.
- Never auto-submit the form. Filling ≠ submitting.

`descriptorHash` (used by records) = stable hash of `origin + name + idAttr + labelText`
so the same field can be recognized on a later visit.

### 7.4 In-page overlay (`overlay.ts`)
Rendered in a **closed shadow DOM** to avoid page CSS/JS interference. Used for:
- "Fill this form?" confirmation with a summary + per-field toggle.
- Sensitive-value confirmation.
- Capture prompt ("Save what you entered?").
Keep it small, dismissible, keyboard-accessible.

---

## 8. Ollama Integration (`ollama.ts`)

### 8.1 Connectivity
- Endpoint default `http://localhost:11434`. All calls from the **service worker** via
  `fetch`.
- **CORS / origin:** Ollama restricts browser origins. The user must allow the extension
  origin. Document in setup:
  ```
  OLLAMA_ORIGINS="chrome-extension://*"   # or the specific extension id
  ```
  (Set as an env var / launchd/systemd config before starting Ollama.) Provide a
  **"Test connection"** button in Settings that calls `GET /api/tags` and reports success,
  the available models, and a clear remediation message on CORS failure.
- `host_permissions` in the manifest must include `http://localhost/*` and
  `http://127.0.0.1/*` (and allow the user to point at a custom endpoint → add optional
  host permission dynamically or document a manual edit).

### 8.2 Requests
- **List models:** `GET /api/tags` → populate the model dropdown in Settings.
- **Health:** same endpoint; treat non-200/timeout as "Ollama unavailable → heuristics only".
- **Chat (matching):** `POST /api/chat` with `stream:false`, `format:"json"`,
  `options:{temperature:0}`. Example payload:

```jsonc
{
  "model": "llama3.1:8b",
  "stream": false,
  "format": "json",
  "options": { "temperature": 0 },
  "messages": [
    { "role": "system", "content": "You map web form fields to a user's known data keys. Return ONLY JSON matching the schema. Never invent keys not in the provided list. If unsure, omit the field." },
    { "role": "user", "content": "<serialized fields + allowed attribute keys/labels + schema>" }
  ]
}
```

**Expected model output** (validated before use):
```json
{ "mappings": [ { "fieldId": "aiff-3", "attributeKey": "email", "confidence": 0.9 } ] }
```

- **Capture parsing (optional, Tier 2 of capture):** given raw captured field
  label/value pairs, ask the model to suggest canonical `attributeKey`s and normalize
  values (e.g. split full name, normalize phone). Same strict-JSON pattern.

### 8.3 Guardrails
- Hard timeout (`settings.ollama.timeoutMs`), abortable via `AbortController`.
- If the model returns invalid JSON, retry once with a "return valid JSON only" nudge, then
  fall back to heuristics.
- **Privacy:** only field metadata + attribute keys/labels are sent; **never** send stored
  attribute *values* to the model for the matching step. (Ollama is local, but minimize
  anyway.) The capture-parsing step *does* send values the user just typed — gate it behind
  a setting and make it explicit.

---

## 9. Message Protocol (`shared/messages.ts`)

Single typed, discriminated-union contract used by `chrome.runtime.sendMessage` /
`chrome.tabs.sendMessage`. All handlers return typed responses; errors are structured.

```ts
type Msg =
  // content → background
  | { type: 'SCAN_RESULT'; tabId: number; fields: FieldDescriptor[] }
  | { type: 'REQUEST_FILL_PLAN'; fields: FieldDescriptor[]; origin: string }
  | { type: 'CAPTURE_SUBMIT'; record: Omit<CapturedRecord,'id'|'createdAt'|'reviewed'> }
  // background → content
  | { type: 'DO_SCAN' }
  | { type: 'APPLY_FILL'; plan: FillPlan }
  | { type: 'SHOW_OVERLAY'; payload: OverlayPayload }
  // popup/options → background
  | { type: 'UNLOCK'; passphrase: string }
  | { type: 'LOCK' }
  | { type: 'GET_LOCK_STATE' }
  | { type: 'GET_PROFILE' } | { type: 'SAVE_PROFILE'; profile: Profile }
  | { type: 'LIST_RECORDS' } | { type: 'SAVE_RECORD'; record: CapturedRecord }
    | { type: 'DELETE_RECORD'; id: string } | { type: 'PROMOTE_RECORD'; id: string }
  | { type: 'GET_SETTINGS' } | { type: 'SAVE_SETTINGS'; settings: Settings }
  | { type: 'TEST_OLLAMA' } | { type: 'LIST_MODELS' }
  | { type: 'TRIGGER_FILL'; tabId: number };   // popup "Fill this page"

type Resp = { ok: true; data?: unknown } | { ok: false; error: string; code?: string };
```

**Locked-state rule:** any message requiring profile access returns
`{ ok:false, code:'LOCKED' }` when locked; UIs then prompt for unlock.

---

## 10. UI

### 10.1 Popup (toolbar) — quick actions
- Lock status indicator + **Unlock** field when locked.
- **"Fill this page"** button (triggers scan → match → confirm → fill).
- Toggle: autofill mode for current site (ask/auto/never).
- Toggle: capture on this site.
- Link to **Options** (manage profile / records / settings).
- If Ollama unavailable: small banner "Using heuristics only — Ollama not reachable".

### 10.2 Options page — full management
- **Profile** view: grouped list of attributes by category; add/edit/delete; mask
  `sensitive` values behind a reveal button; import a starter template.
- **Records** view: list captured records; open one to review/edit each field; **Promote**
  a record's fields into profile attributes (with LLM-suggested keys the user confirms);
  delete records.
- **Settings** view: Ollama endpoint/model/enabled/timeout, **Test connection**, model
  dropdown; default autofill/capture behavior; per-site settings table.
- **Security** view: set/change passphrase, auto-lock minutes, sensitive-confirm toggle,
  **wipe all data**, export/import (encrypted — see §13).

### 10.3 In-page overlay
See §7.4. Confirmation + capture prompts.

**Accessibility & polish:** keyboard navigable, ARIA labels, respects reduced-motion, works
in light/dark. Mask sensitive values by default everywhere.

---

## 11. Capture Flow (record & edit)

1. Content `capture.ts` attaches listeners (`input`/`change`, debounced) to detected fields,
   buffering `{descriptorHash, label, name, value}` per form **in page memory only**.
2. On submit **or** on user clicking "Save what I entered" in the overlay, the buffer is
   sent to the background as `CAPTURE_SUBMIT`.
3. Background creates a `CapturedRecord` (`reviewed:false`), encrypts it, stores in IndexedDB.
   **No values are silently merged into the profile.**
4. User later opens **Records**, reviews/edits values, optionally **Promotes** selected
   fields into profile attributes (LLM suggests canonical keys; user confirms). Promotion is
   the only path from capture → profile, keeping the user in control.
5. Capture respects per-site `captureEnabled` and never captures `type=password`.

---

## 12. Manifest (MV3) sketch

```jsonc
{
  "manifest_version": 3,
  "name": "AI Form Fill",
  "version": "0.1.0",
  "description": "Analyze and fill forms locally with Ollama. All data encrypted on-device.",
  "permissions": ["storage", "activeTab", "scripting", "alarms", "tabs"],
  "host_permissions": ["http://localhost/*", "http://127.0.0.1/*"],
  "optional_host_permissions": ["http://*/*", "https://*/*"],
  "background": { "service_worker": "src/background/index.ts", "type": "module" },
  "action": { "default_popup": "src/popup/index.html" },
  "options_page": "src/options/index.html",
  "icons": { "16": "...", "48": "...", "128": "..." }
}
```

**No static `content_scripts` entry.** Per the decision in §17.3, injection is dynamic:

- **Fill:** popup's "Fill this page" button calls `chrome.scripting.executeScript({ target:
  { tabId, allFrames: true }, files: ['src/content/index.js'] })` under `activeTab`, which
  grants host access for that tab for the duration of the user gesture only. No standing
  host permission is needed for fill.
- **Capture (opt-in per site):** when the user enables capture for an origin (§10.1 toggle),
  the background registers a scoped, persistent content script for that origin via
  `chrome.scripting.registerContentScripts({ id, matches: [originPattern], js: [...],
  runAt: 'document_idle' })`. This requires the corresponding entry to be present in
  `optional_host_permissions` and granted via `chrome.permissions.request({ origins:
  [originPattern] })` at the moment the user opts in — prompting Chrome's per-site
  permission UI. Disabling capture for that origin calls
  `chrome.scripting.unregisterContentScripts({ ids: [id] })` and
  `chrome.permissions.remove`.
- `allFrames: true` in both paths to reach forms inside iframes (same-origin; cross-origin
  frames each get their own injected script instance and message the background
  independently).
- `host_permissions` in the manifest stays limited to `http://localhost/*` and
  `http://127.0.0.1/*` for the Ollama connection — page-content host access is always
  either transient (`activeTab`) or explicitly user-granted per origin (capture).

---

## 13. Export / Import & Backup (v1-light)
- **Encrypted export:** produce a single file = the current `Envelope`s wrapped with a
  header, re-encrypted under a user-supplied export passphrase (or the master passphrase).
  Never export plaintext.
- **Import:** ask for the export passphrase, decrypt, merge (with conflict resolution:
  prefer newer `updatedAt`; let user resolve conflicts in UI).
- This is the sanctioned "sync" story for v1 (manual file move), keeping the local-only
  guarantee.

---

## 14. Implementation Phases

1. **Scaffold**: Vite + @crxjs + TS, manifest, empty SW/content/popup/options, message bus,
   shared types. Verify load-unpacked works.
2. **Crypto + storage**: passphrase setup, PBKDF2/AES-GCM, `vaultCheck`, lock/unlock,
   encrypted profile CRUD in `chrome.storage.local`. Unit-test crypto round-trips.
3. **Profile UI**: Options → Profile view (add/edit/delete/mask). Seed template.
4. **Scanner + heuristic matcher + filler**: scan page, autocomplete/keyword matching,
   fill with correct events (incl. React setter), highlight, confirmation overlay.
   **No LLM yet.** This alone should fill common forms.
5. **Ollama client**: settings UI, test connection, model list, JSON-mode chat; wire Tier-2
   matching for ambiguous fields with validation + fallback.
6. **Capture + Records**: capture buffer, CAPTURE_SUBMIT, IndexedDB per-record encryption,
   Records review/edit/promote UI.
7. **Per-site settings, auto-lock (alarms), polish, a11y, dark mode.**
8. **Export/import, wipe, hardening.** Security review pass (§15).

Each phase should be independently testable and leave the extension in a working state.

---

## 15. Security & Privacy Checklist
- [ ] Key derived with PBKDF2 ≥210k iters; never persisted; wiped on lock/suspend.
- [ ] AES-GCM with unique IV per op; auth-tag verified (wrong-passphrase detection).
- [ ] Full profile never exposed to page/content context — only the specific fill values,
      on demand, after confirmation.
- [ ] Passwords never stored, captured, or sent to Ollama.
- [ ] LLM matching sends field metadata + attribute keys/labels only — never values.
- [ ] No network calls except the user's configured Ollama endpoint. No analytics.
- [ ] CSP: default MV3 (no remote code, no `eval`). Overlay in closed shadow DOM.
- [ ] Sensitive attributes masked in UI, gated behind confirm before fill.
- [ ] Never auto-submit forms.
- [ ] Wipe-all and passphrase-reset are explicit, double-confirmed, irreversible.
- [ ] Minimize host permissions; prefer activeTab/dynamic injection over `<all_urls>`.
- [ ] Validate/whitelist all LLM output against known keys; treat model output as untrusted.

---

## 16. Edge Cases & Notes
- **MV3 SW lifecycle:** the worker is killed often → design all state as recoverable; the
  in-memory key loss on suspend simply forces re-unlock (acceptable). Use `chrome.alarms`,
  not `setTimeout`, for the lock timer.
- **React/Vue controlled inputs:** must set value via the native property setter and
  dispatch `input` to update framework state; plain `.value=` is ignored.
- **Multi-step forms:** v1 fills current page; capture buffers across steps by
  `descriptorHash`. Document as a known limitation.
- **Iframes / shadow DOM:** recurse open shadow roots; per-frame content scripts for iframes.
- **Ambiguous selects/radios:** fuzzy-match option labels; if none, leave unfilled and mark
  as unmatched in the overlay.
- **Ollama slow/large models:** enforce timeout; show progress; always degrade to heuristics.
- **Localization:** field labels may be non-English — the LLM tier helps here; heuristics
  should include common non-English tokens where feasible (future work).

---

## 17. Decisions (confirmed)
1. **UI framework: Preact + TypeScript.**
2. **Payment attributes: disabled by default**, behind a warning.
3. **Content-script injection: dynamic** (`activeTab` + `scripting.executeScript` on user
   click, no broad host permissions). Capture requires per-site opt-in via a scoped content
   script registered for that origin (`chrome.scripting.registerContentScripts`), not a
   static `<all_urls>` entry in the manifest.
4. **Key derivation: PBKDF2** for v1 (no deps); revisit Argon2id (WASM) for v2.
5. **Package manager: npm.**
6. **Build scope for first pass: full 8-phase build** (§14), implemented end-to-end in this effort.
```
