# AI Form Fill

A Chrome extension that analyzes web forms and fills them using a **local Ollama** model,
backed by a profile of your information that's stored **encrypted, on-device only**. It can
also capture what you type into forms so you can review it and add it to your profile later.

No cloud, no telemetry, no accounts. The only network calls this extension ever makes are to
the Ollama endpoint you configure (default `http://localhost:11434`).

For the full design rationale and architecture, see [`design.md`](./design.md).

## Features

- **Form filling** — scans the current page for fillable fields (including inside iframes
  and open shadow roots) and matches them against your profile using HTML `autocomplete`
  hints, keyword heuristics, and — for anything ambiguous — a local Ollama model.
- **Encrypted local vault** — your profile is protected by a master passphrase (PBKDF2 →
  AES-GCM). The decryption key lives only in memory and is dropped on lock/auto-lock; it is
  never written to disk.
- **Capture & review** — optionally record what you type into forms on specific sites,
  review and edit it later, and selectively promote fields into your saved profile. Nothing
  captured is used to fill forms until you explicitly promote it.
- **Per-site control** — set autofill to `ask` / `auto` / `never` and capture on/off,
  per origin.
- **Sensitive field protection** — fields you mark sensitive are masked in the UI and
  (by default) require an explicit confirmation before they're filled.
- **Encrypted export/import** — back up or move your vault as a single file, itself
  encrypted under a passphrase you choose.
- **Minimal permissions** — the content script is injected dynamically only when you click
  "Fill this page" (`activeTab`), or persistently but scoped to a single origin if you
  explicitly opt that site into capture (via `chrome.permissions.request`). No standing
  `<all_urls>` access.

## How it works

```
Popup / Options (Preact)  <-- messages -->  Background service worker  <-- fetch -->  Ollama
                                                     |
                                              encrypted storage
                                          (chrome.storage.local + IndexedDB)
                                                     |
                                              chrome.scripting
                                                     |
                                            Content script (per tab)
                                        scans, fills, captures, shows
                                          an in-page confirm overlay
```

The background service worker is the only place the decryption key or plaintext profile
exist in memory. Content scripts run in untrusted page context and only ever receive the
specific values needed to fill the current form, after any required confirmation.

## Requirements

- **Node.js** 20+ and npm
- **Google Chrome** (or another Chromium browser with Manifest V3 support)
- **[Ollama](https://ollama.com)**, running locally, if you want LLM-assisted field
  matching. The extension works without it — it just falls back to heuristic-only matching.

## Setup

```bash
git clone https://github.com/datar-gaurav/aiformfill.git
cd aiformfill
npm install
npm run build
```

Then load it into Chrome:

1. Open `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked** and select the `dist/` folder produced by `npm run build`

### Development mode

```bash
npm run dev
```

Runs Vite with HMR for the popup/options UI. You'll still need to `Load unpacked` once
(pointing at `dist/`) and reload the extension from `chrome://extensions` after changes to
the background script or content script, since service workers and content scripts aren't
hot-reloadable the way page UI is.

### Connecting Ollama

By default, browsers block cross-origin requests from extension pages to `localhost`
servers like Ollama. Start Ollama with the extension origin allowed:

```bash
OLLAMA_ORIGINS="chrome-extension://*" ollama serve
```

(Or set `OLLAMA_ORIGINS` in your shell profile / the launchd/systemd unit that starts
Ollama, then restart it.) In the extension's **Settings** tab, use **Test connection** to
confirm it can reach Ollama and see which models are available. If Ollama isn't reachable,
the extension silently falls back to heuristic-only matching — filling still works, just
without LLM assistance on ambiguous fields.

## Usage

1. **First run**: click the extension icon (or open its Options page). You'll be asked to
   create a master passphrase — this encrypts everything stored locally. **It cannot be
   recovered if forgotten**; the only remedy is wiping all data and starting over.
2. **Build your profile**: in Options → Profile, add the fields you want available for
   filling (name, email, address, etc. — a starter template is offered for an empty
   profile). Mark anything sensitive (IDs, payment info) so it's masked and gated behind
   confirmation.
3. **Fill a form**: open the popup on any page with a form and click **Fill this page**.
   Depending on the site's autofill mode you'll either see an in-page confirmation overlay
   listing what will be filled, or it'll fill immediately (sensitive fields still prompt
   separately unless you've turned that off in Settings).
4. **Capture data** (optional): toggle "Capture what I type here" for a site in the popup.
   When you submit a form there, you'll be offered a chance to save what you entered. Review
   and edit captured records under Options → Records, then **Promote** individual fields
   (with a profile key) to fold them into your saved profile.
5. **Manage everything else** in Options: Ollama endpoint/model, auto-lock timing, per-site
   settings, changing your passphrase, encrypted export/import, and wiping all data.

## Project structure

```
src/
├── background/     service worker: crypto, storage, Ollama client, matcher, message router
├── content/        content-script.ts: DOM scanning, filling, capture, in-page overlay
├── popup/          toolbar popup (Preact)
├── options/        full management UI: Profile / Records / Settings / Security tabs
└── shared/         types, message contract, constants shared across all of the above
tests/              vitest unit tests (crypto round-trips, heuristic field matching)
```

## Testing

```bash
npm run typecheck   # tsc, no emit
npm run test         # vitest, one-shot
npm run test:watch   # vitest, watch mode
npm run build        # full production build (also type-checks)
```

## Security & privacy notes

- Master passphrase → PBKDF2 (SHA-256, 210k iterations) → AES-GCM 256. Unique IV per
  encryption. The vault auto-locks after a configurable idle period (default 15 minutes) and
  whenever the service worker is suspended, since the key is never persisted.
- LLM-assisted field matching sends only field metadata (labels, names, placeholders) and
  your attribute *keys/labels* to Ollama — never the stored attribute *values*.
- Passwords (`type="password"` fields) are never scanned into a fill plan, never captured,
  and never sent to Ollama.
- All of this is enforced in code, not just policy — see `src/background/crypto.ts`,
  `src/background/matcher.ts`, and `src/content/capture.ts`.

See [`design.md`](./design.md) §6 and §15 for the full threat model and a security
checklist.

## Known limitations

- If a form spans multiple iframes in the same tab, only the first frame to respond to a
  scan request is used — fields in other frames of that tab may be dropped from the fill
  plan.
- Vault export/import merges by "newest `updatedAt` wins" per field; there's no interactive
  conflict-resolution UI yet.
- No automated end-to-end/UI test coverage yet — `tests/` currently covers the crypto
  round-trip and heuristic matcher in isolation.
- Chrome/Chromium only; not tested against Firefox's MV3 implementation.
