# Only These Seconds V4 — Shared Engineering & DOM Contract

This single-source contract guarantees Codex Pro (Track 2: JS/Audio/Agents/Origins B&C/Benchmarks/Tests) and Claude Code (Track 3: HTML/Editorial CSS/npm Docs) integrate with ZERO ID or contract mismatches.

## 1. Authoritative Audio Fixture (`site-a/media/school-vote-statement.wav`)
- Format: 48,000 Hz, mono, 16-bit PCM WAV (`384,000` samples = `8.000 s`), includes a source `LIST/INFO` chunk that `pcm-redactor.js` strips to `0` chunks on every export.
- Voice notice (honest): `"Fictional school vote · Synthetic demo voice · Local playback only (or drop your own recording)."`
- Exact sample offsets:
  - `cue-1` (**Protected whole sentence**): `startSample: 72000` (`1.500 s`), `endSample: 182156` (`3.795 s`), duration `2.295 s`, text: `"I do not support closing our school."`
    - Critical word **`"not"`** inside `cue-1`: `notStartSample: 89280` (`1.860 s`), `notEndSample: 99360` (`2.070 s`), `10,080` samples (`210 ms`).
  - `cue-2` (**Closing sentence**): `startSample: 312000` (`6.500 s`), `endSample: 371718` (`7.744 s`), duration `1.244 s`, text: `"Keep it open."`
- **Cutline numeric-only timing payload (ZERO words, ZERO audio bytes!):**
  ```json
  {
    "duration_seconds": 8.0,
    "lines": [
      { "start": 1.5, "end": 3.8 },
      { "start": 6.5, "end": 7.75 }
    ]
  }
  ```
  Cutline returns trims `[{start:0, end:1.5}, {start:3.95, end:6.35}]` (3.90s dead air removed → **4.10 s** intact radio cut!).

## 2. Exact 3-Origin Scenarios & External Connections Map Peers
- **Origin A (`only-these-seconds.web.app`, `narrator_vault`):** Contributor Vault.
  - Protects `cue-1` (`"I do not support closing our school."`) with **Keep whole or leave out** (`protectedQuotes`) AND supports **Cut out completely** (`withdrawnIntervals`) + **Bring Your Own Recording** (`0` HTTP requests).
  - External live Connections Map peers in `allowed_peers` & `narrator_vault.hocon`:
    1. `https://yusufnik.github.io/only-these-seconds/harborlight_studio` (Origin B — Harborlight Community Radio, max `5.0 s` slot)
    2. `https://northquay-podcast.firebaseapp.com/northquay_syndicate` (Origin C — Northquay Podcast Syndicate, `8.0 s` Rev 2 / adds `4.5 s` social headline clip in Rev 3)
    3. `https://creator-studio-pi-three.vercel.app/cutline_studio` (**Cutline** — real external Connections Map partner; `suggest_trims` receives ONLY numeric line timings)
    4. `https://montbaga.github.io/agent-customs/agent_customs` (**Agent Customs** — real external #1 Connections Map hub for live partner inspection!)
  - Reciprocal stateless public bridge on `site-a/bridge/bridge-actions.js`:
    - `check_quote_plan` (`callerOrigins: ["*"]`, read-only, zero private data): accepts `{ protectedIntervals, proposedClips, sampleRate }` and returns `{ ok, verdict: "intact"|"omitted"|"split", brokenIntervals, reason }`.
    - `get_vault_public_terms` (`callerOrigins: ["*"]`, read-only, public vocabulary only).
- **Origin B (`yusufnik.github.io/only-these-seconds/`, `harborlight_studio`):**
  - Publishes `radio_bulletin` (`maxDurationSec: 5.0 s`, `minDurationSec: 3.0 s`, revision `4`).
  - Default proposed edit drops `"not"` (`[72000..89280)` + `[99360..182156)` + `[312000..371718)` = `3.33 s`, or with pauses `4.79 s`) → **BLOCKED** by `verifyProtectedQuotes()`.
  - Once Cutline trims pauses (`[72000..189600)` + `[304800..384000)` = `4.10 s`), Harborlight's card flips to **🟢 Ready (4.10 s · Sentence intact)** and commits at most once via atomic IndexedDB Write Witness (`handoff.html`, with `"Simulate lost reply"` toggle!).
- **Origin C (`northquay-podcast.firebaseapp.com/`, `northquay_syndicate`):**
  - Revision `2` (default): `podcast_chapter` (`maxDurationSec: 8.0 s`, `minDurationSec: 3.0 s`, clips `[0..384000)`) → **🟢 Ready (8.00 s · Sentence intact)**.
  - Revision `3` (live toggle): adds `social_headline` (`maxDurationSec: 4.5 s`, clips dropping `"not"`) → **🔴 Blocked** until repaired/trimmed, AND refuses stale Rev 2 approvals with a signed receipt!
  - Fully integrated into Origin A Stage 2 & Stage 3 delivery + reconciliation (genuine A→B AND A→C handoff & independent receipts!).

## 3. Exact DOM Element IDs Contract for `site-a/index.html` (Used by `vault-page.js` & `site.js`)
### Header & Navigation
- `#switch-to-producer` (link to Origin B), `#switch-to-syndicate` (link to Origin C)
- `#vault-origin-pill`

### Hero — 5-Second "One word flips my vote." Stage (`#hero-studio`)
- `#hero-heading` (`One word flips <em>my vote.</em>`)
- `#hero-master-card` (Original strip: `"I do <mark>not</mark> support closing our school."`)
  - `#hero-play-orig-btn` (round ▶ button), `#hero-orig-wave` (`<canvas width="1800" height="86">`), `#hero-orig-cursor` (`.cursor`), `#hero-orig-time` (`2.30 s`)
- `#hero-draft-card` (Proposed radio strip: toggles class `.kept` when intact vs `.blocked` when `"not"` is cut! Contains `"I do <mark>not</mark> support closing our school."` where CSS renders `CUT` stamp over `<mark>` when not `.kept`!)
  - `#hero-draft-flag` (`Word removed` / `Sentence intact`)
  - `#hero-play-draft-btn` (round ▶ button), `#hero-draft-wave` (`<canvas width="1800" height="86">`), `#hero-draft-cursor` (`.cursor`), `#hero-draft-time` (`2.09 s` / `4.10 s`)
- Dark ink status bar (`.hero-tools`):
  - `#hero-status-title` (`Blocked. The word "not" is missing.`)
  - `#hero-status-reason` (`Use the whole sentence or leave it out.`)
  - `#hero-keep-whole-btn` (`Keep my sentence whole` — toggles protection / scrolls smoothly to Stage 2 Cutline repair!)
- Below hero card:
  - `#hero-compare-btn` (`▶ Hear both · 5 seconds` — plays original then broken radio cut sequentially with animated playhead cursors!)
  - `#hero-proof-detail` (inside `<details><summary>How the check works</summary>`)

### Stage 1 — What I said (`#stage-what-i-said`)
- `#vault-version-pill`, `#reset-vault-btn`, `#draft-warning`
- `#master-wave-status`, `#master-waveform` (`<canvas width="1120" height="96">`), `#master-audio-player` (`<audio controls>`), `#master-meta-badge`
- `#cue-list` (interactive sentence rows where each cue has two plain toggles: **🔒 Keep whole** and **✂ Cut out**, plus **▶ Play**)
- Collapsible BYO Recording (`<details id="byo-details">`):
  - `#byo-bar`, `#byo-status`, `#byo-audio-input`, `#byo-vtt-input`, `#byo-return-btn`, `#byo-selection`, `#byo-selection-time`, `#byo-protect-btn` (`Protect selected span`), `#byo-mark-btn` (`Cut out selected span`)

### Stage 2 — Who wants to use it? (`#stage-publishers`)
- `#ask-publishers-btn` (`Check both editors` — shows consent review then fetches live plans from Harborlight Radio + Northquay Podcast)
- `#peer-source-pill`
- Two publisher cards (`#publishers-grid`):
  - **Harborlight Radio card (`#pub-card-radio`):**
    - `#radio-status-badge` (`🔴 Blocked` / `🟢 Ready`)
    - `#radio-limit-label` (`Maximum 5 seconds`), `#radio-verdict-text`, `#radio-duration-text`
    - `#radio-wave` (`<canvas>`), `#radio-audio` (`<audio controls>`), `#radio-download-wav`, `#radio-download-vtt`
    - `#ask-cutline-btn` (`Trim the pauses with Cutline` — shows consent card with numeric-only timings, calls live Cutline bridge, rebuilds 4.10s intact WAV locally!)
    - `#cutline-status-note`
  - **Northquay Podcast card (`#pub-card-podcast`):**
    - `#podcast-status-badge` (`🟢 Ready` / `🔴 Blocked` on Rev 3)
    - `#podcast-limit-label` (`Maximum 8 seconds · Rev 2`), `#podcast-verdict-text`, `#podcast-duration-text`
    - `#podcast-wave` (`<canvas>`), `#podcast-audio` (`<audio controls>`), `#podcast-download-wav`, `#podcast-download-vtt`
    - `#podcast-refresh-btn` (`Refresh live revision`)
- `#vault-feedback` (`role="status" aria-live="polite"`)

### Stage 3 — What did they actually receive? (`#stage-delivery`)
- `#handoff-section` (adds class `.locked` when an unconfirmed write is in flight!)
- `#handoff-summary-line`, `#customs-guard-pill`
- Radio delivery controls:
  - `#send-radio-btn` (`Approve & send to Harborlight Radio ↗`)
  - `#reconcile-radio-btn` (`Check what Harborlight saved`, `hidden` until locked!)
  - `#radio-receipt-pill`
- Podcast delivery controls:
  - `#send-podcast-btn` (`Approve & send to Northquay Podcast ↗`)
  - `#reconcile-podcast-btn` (`Check what Northquay saved`, `hidden` until locked!)
  - `#podcast-receipt-pill`
- Collapsible technical receipts drawer (`<details id="receipts-details">`):
  - `<oaw-write-witness id="vault-witness-drawer"></oaw-write-witness>`

### AI Assistant (`#assistant`)
- Standard official runtime mount `#agent-app` with `data-ns-slot="header"`, `"chat"`, `"agents"`, `"settings"` + `#assistant-status`
- Crisp starter chips (`.starters button`):
  1. `Can both editors use this without cutting my sentence?`
  2. `Ask Cutline to trim only the pauses so the 5-second radio slot keeps my quote whole.`
  3. `Check Northquay Podcast's current revision and tell me if my quote fits.`
  4. `Approve and prepare my cleared clip for Harborlight Radio.`

### Quiet Footer (For Technical Judges & Developers)
- Clean 1-line links: `Crash Recovery Lab (/witness-lab/)` · `Write Witness npm package` · `Benchmarks & Security Proofs` · `Agent Manifest` · `Harborlight Radio` · `Northquay Podcast` · `Apache-2.0 on GitHub`.
- Honest disclosure note: `"Fictional school vote and publishers · Synthetic demo voice (or drop your own local recording) · Protects participating workflows before delivery; cannot control later copies or judge wider editorial context."`
