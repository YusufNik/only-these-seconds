# Only These Seconds

**Federated Oral-History Consent, Sample-Accurate 48 kHz Multi-Cut Redaction & Reload-Safe Cross-Origin Write Reconciliation**

> *"I said yes to the interview. I never said yes to that sentence in the trailer."*

Built for the **Cognizant Open Agentic Web Challenge** (MVP Profile 0.3, Apache-2.0, £0.00 hosting, £0.00 publisher inference).

### Live Two-Origin Deployment, Demo Video & Ecosystem Links

| Deliverable | Host / Registry | Live Link |
|---|---|---|
| **Origin A — Narrator Vault** | Firebase Hosting (`web.app`, £0.00 Spark tier) | **https://only-these-seconds.web.app/** ([`manifest`](https://only-these-seconds.web.app/agent-manifest.json) · [`network`](https://only-these-seconds.web.app/narrator_vault.network.json) · [`agent-card`](https://only-these-seconds.web.app/.well-known/agent-card.json)) |
| **Origin B — Harborlight Studio** | GitHub Pages (`github.io`, £0.00) | **https://yusufnik.github.io/only-these-seconds/** ([`manifest`](https://yusufnik.github.io/only-these-seconds/agent-manifest.json) · [`network`](https://yusufnik.github.io/only-these-seconds/harborlight_studio.network.json) · [`agent-card`](https://yusufnik.github.io/only-these-seconds/.well-known/agent-card.json)) |
| **<2-Min Keynote Demo Video (1080p)** | GitHub Release `v2.0.0` + Captions + Embedded Site Tour | **[Watch / Download MP4 (1:54, 1080p)](https://github.com/YusufNik/only-these-seconds/releases/tag/v2.0.0)** · [SRT Captions](docs/demo/only-these-seconds-demo.srt) · Built-in **`▶ 2-min tour`** modal on both live sites |
| **Reusable Community Package** | Zero-dependency ES module + Web Component | [`packages/oaw-write-witness/`](packages/oaw-write-witness/README.md) (31/31 tests · 11/11 Safety Checks · Trusted Types & AgentGuard clean) |
| **Ecosystem Directory & Discovery** | `agentic-web` + NANDA Index | **[PR #526 (`docs/agentic_websites.md`)](https://github.com/cognizant-ai-labs/agentic-web/pull/526)** · **NANDA Index Registered** (`only-these-seconds-narrator-vault`, `harborlight-community-radio-studio`) |

[![Only These Seconds — Keynote Demo Video Cover](docs/demo/demo-thumbnail.png)](https://github.com/YusufNik/only-these-seconds/releases/tag/v2.0.0)

---

## Verified Live Audit Scoreboard

Every check below was executed against the live public HTTPS URLs (`https://only-these-seconds.web.app/` ↔ `https://yusufnik.github.io/only-these-seconds/`):

| Gate | Origin A (`only-these-seconds.web.app`) | Origin B (`yusufnik.github.io/only-these-seconds`) |
|---|---|---|
| **Cognizant Official Stage 1 (`conformance/check_site.mjs`, Chrome 159)** | **PASS** (27/27 PASS, 0 FAIL, 0 WARN) | **PASS** (27/27 PASS, 0 FAIL, 0 WARN) |
| **Cross-Origin Federation (`check_partner.mjs`)** | **OK** (`only_these_seconds_harborlight_studio`) | **OK** (read-only bridge with exact `callerOrigins`) |
| **Live Mozilla Otari + `alibaba/qwen3.8-flash` + CRUSE** | **Verified Live** (PKCE OAuth → `<140 char` partner consent → Agent Customs Lock 2 → CRUSE repair card → deterministic SHA-256 rebuild) | **Verified Live** (answered cross-origin `get_cut_plan` Rev 4 live from Origin B) |
| **Agent Customs `--strict`** | **CLEARED** (16/16 checks) | **CLEARED** (15/15 checks) |
| **AgentGuard (`--depth 1 --policy strict --min-score 95 --redteam`)** | **100 (A+) Direct · 100 (A+) Effective · 6/6 (100%) Red-Team · ALLOW** | **100 (A+) Direct · 100 (A+) Effective · 6/6 (100%) Red-Team · ALLOW** |
| **Node.js 22 & 24 Automated Suite** | **39/39 PASS** (31 `oaw-write-witness` + 4 Site A + 4 Site B) | — |
| **Live Two-Origin HTTPS Chrome E2E** | **10/10 PASS** · `0` console errors · `0` failed requests · `0 px` mobile overflow at 390px | **Verified** (`1` mutation · `1` edition · `0` duplicates · 2 playable cleared WAVs) |

---

## What It Proves in 60 Seconds

1. **Audible Sample-Exact Multi-Cut Redaction (Strictly Browser-Local):**
   A narrator holds a 48 kHz mono 16-bit PCM oral-history interview (`mill-street-interview.wav`, `26.72 s`, `1,282,736` samples, natural-voice synthetic spoken fixture owned by the entrant) strictly inside **Origin A (Narrator Vault)**.
   When the narrator withdraws one sensitive sentence (`Sentence 3` / `cue-3`, `10.67–16.61 s`, `285,256` samples), deterministic PCM code excises those exact source samples across **both** of **Origin B's (Harborlight Community Radio Studio)** derivative edits:
   - **Documentary Radio Feature:** `26.72 s → 20.78 s` (`285,256` samples removed, `0` surviving forbidden samples)
   - **Season 4 Promo Trailer** *(the cut the producer forgot still reused that clip!)*: `10.83 s → 4.88 s` (`285,256` samples removed, `0` surviving forbidden samples)
   - **Total:** **`570,512` forbidden samples (`11.89 s`) physically excised from exported WAV bytes**, **`0` RIFF/LIST metadata chunks** (`NR-4412-PRIVATE` stripped completely), and **remapped WebVTT captions** with zero residual text.
2. **Adaptive Repair Studio & CRUSE Proposals:**
   Excising Sentence 3 drops the Promo Trailer below Harborlight Studio's `8.50 s` broadcast slot minimum (`3.62 s` shortfall). The UI dynamically morphs into an **Adaptive Repair Studio** (and the Neuro SAN front agent emits CRUSE v1 choice cards) offering three verified repairs: **Open with the bakery** (`Sentence 1`, `11.04 s`), **Open with the footbridge** (`Sentence 4`, `9.76 s`), or **Hold the trailer** and release the documentary only (`20.78 s`).
3. **Real Two-Origin Multi-Agent Federation + Self-Hosted Agent Customs:**
   - **Origin A (`site-a/`):** 2-agent Neuro SAN network (`narrator_concierge` + `rights_conflict_specialist` isolating irreversible sealing) + self-hosted **Agent Customs** (`installCustomsGuard(..., { strict: true, locks: true })` + `guard.openPartner()` for zero-key cross-origin bridge reads). Raw master WAV, archive handle `NR-4412-PRIVATE`, and private embargo rationale stay strictly on-device (`allow.to_downstream.sly_data: []`).
   - **Origin B (`site-b/`):** 2-agent Neuro SAN leaf network (`producer_desk` + `edition_compliance_specialist`), strictly read-only action bridge (`get_cut_plan`, `get_release_terms` with literal exact `callerOrigins`), and a dedicated top-level **Sealed Handoff & Reconciliation Window** (`handoff.html` over authenticated `MessageChannel`).
4. **Reusable Community Package — [`packages/oaw-write-witness/`](packages/oaw-write-witness/README.md):**
   A standalone, zero-dependency ES module + `<oaw-write-witness>` Web Component solving **MVP Spec §3.1, §5, and §6**:
   - Conflict-scoped IndexedDB write locks surviving page reloads and competing tabs (`prepared → reviewed → dispatching → committed | refused | unknown`).
   - Deliberate **"Simulate Lost Acknowledgement"** toggle on Origin B commits durably ONCE into Origin B's first-party IndexedDB (signed with an origin-local ECDSA P-256 key), then drops the reply back to Origin A.
   - Reloading Origin A (`F5`) keeps **Send locked** (`UNKNOWN`), refuses blind retries, and provides read-only **Check Studio Status (Reconcile)** — resolving to **`1 dispatch · 1 saved edition · 0 duplicate writes`** with a domain-separated SHA-256 hash chain + 1-byte tamper verifier.
   - Includes a second minimal adopter (`examples/clean-adopter/room-reservation.mjs`) and a deliberately unsafe **Broken Control** (`examples/broken-control/unsafe-adopter.mjs`) that double-writes and visibly FAILS the witness audit.

---

## Visual Walkthrough

| Origin A — Narrator Vault (Editorial Hero & Dual-Track Preview) | Origin B — Harborlight Community Radio Studio (Cut Desk) |
|---|---|
| ![Origin A Hero](docs/screenshots/origin-a-hero.png) | ![Origin B Hero](docs/screenshots/origin-b-hero.png) |

| Sample-Exact Cut & Adaptive Trailer Repair (`11.04 s`) | Write Witness (11/11 Safety Checks) & Studio Ledger (`0` Duplicates) |
|---|---|
| ![Origin A Repaired Cuts](docs/screenshots/origin-a-vault-repaired.png) | ![Origin B Acceptance Ledger](docs/screenshots/origin-b-studio-ledger.png) |

---

## Architecture & Repository Layout

```text
only-these-seconds/
├── packages/oaw-write-witness/   # Standalone zero-dependency community package (31 unit tests)
│   ├── oaw-write-witness.mjs     # Canonical JSON, SHA-256 proof chain, IndexedDB conflict locks, fault deck
│   ├── owner-adapter.mjs         # First-party ECDSA P-256 idempotent ledger + lost-reply fault hook
│   ├── storage.mjs               # Atomic IndexedDB + shared memory test storage backend
│   ├── oaw-write-witness-drawer.js / .css   # Accessible Shadow DOM <oaw-write-witness> Web Component
│   └── examples/{clean-adopter,broken-control}/
├── site-a/                       # Origin A — Narrator Vault (https://only-these-seconds.web.app)
│   ├── narrator_vault.hocon      # 2-agent Neuro SAN network + CRUSE + link_labels
│   ├── js/{pcm-redactor,benchmark-suite,interview-data,vault-page,handoff-client,config}.js
│   ├── media/mill-street-interview.wav  # Original 48 kHz mono 16-bit PCM synthetic spoken fixture
│   ├── bridge/bridge-actions.js  # Read-only public rights vocabulary bridge (exact callerOrigins)
│   ├── customs/                  # Self-hosted Agent Customs v1.5.4 (zero third-party CDN scripts)
│   ├── runtime/                  # Unmodified official cognizant-ai-labs/agentic-web runtime
│   └── .well-known/{agent-card.json,agentguard-attestation.json,nsdeploy*.json}
├── site-b/                       # Origin B — Harborlight Studio (https://yusufnik.github.io/only-these-seconds)
│   ├── harborlight_studio.hocon  # 2-agent Neuro SAN leaf network
│   ├── handoff.html & js/handoff.js  # Top-level MessageChannel owner acceptance & status lookup
│   ├── bridge/bridge-actions.js  # Read-only get_cut_plan & get_release_terms (exact callerOrigins)
│   └── .well-known/{agent-card.json,agentguard-attestation.json,nsdeploy*.json}
├── firebase.json                 # Exact CORS/CSP/security headers for Origin A Firebase Hosting
├── .github/workflows/deploy-studio-pages.yml  # Automated Origin B deployment to GitHub Pages
├── docs/                         # Devpost kit, ecosystem registration payloads, clean screenshots
└── scripts/
    ├── generate-fixture-audio.py # Reproducible 48 kHz PCM fixture synthesis script
    ├── build-all.mjs             # Compiles HOCONs for --env local|prod, syncs witness, signs attestations
    ├── verify-all.mjs            # Runs build --check, 39 Node tests, Agent Customs strict, AgentGuard A+
    ├── deploy-firebase-hosting.mjs # Zero-dependency Firebase Hosting REST API deployer for site-a
    └── run-stage1-wsl.sh         # Runs official conformance/check_site.mjs locally or on live HTTPS URLs
```

---

## Verification & Reproducibility

Requires **Node.js 22+** and Chrome/Chromium (with `cognizant-ai-labs/agentic-web` cloned alongside as `../agentic-web`).

```bash
# 1. Verify production build (0 errors, 0 warnings, 39/39 tests, Agent Customs strict, AgentGuard 100/A+)
node scripts/verify-all.mjs

# 2. Verify live HTTPS origins with official Stage 1 check_site.mjs + check_partner.mjs
bash scripts/run-stage1-wsl.sh live https://only-these-seconds.web.app https://yusufnik.github.io/only-these-seconds

# 3. Or run locally on two distinct loopback origins (127.0.0.1:8080 <-> localhost:8081)
node scripts/build-all.mjs --env local
node ../agentic-web/skills/agentify-website/scripts/serve_site.mjs site-a --port 8080 --open-as 127.0.0.1
node ../agentic-web/skills/agentify-website/scripts/serve_site.mjs site-b --port 8081 --open-as localhost
```

### Benchmark Evaluation (12 Held-Out Edit Cases)

Running `runHeldOutBenchmark()` (`site-a/js/benchmark-suite.js`) compares a naïve single-occurrence baseline against our deterministic source-coordinate propagation verifier across 12 unseen adversarial edit decision lists (repeated clip placements, 1-sample boundary overlaps, purpose-scoped matrices, boundary-straddling VTT cues, speed warps, unverified DSP effects, out-of-bounds timestamps, and 44.1 kHz mismatches):

| Metric | Naive Single-Occurrence Baseline | Deterministic Verifier (`pcm-redactor.js`) |
|---|---:|---:|
| Held-out cases passed | — | **12 / 12** |
| Forbidden samples surviving | `336,000` (`7.00 s` leaked!) | **`0`** |
| Excess allowed samples cut | — | **`0`** |
| Malformed / adversarial EDLs blocked fail-closed | — | **`5 / 5`** |

---

## Linked Sites & Privacy Disclosure

- **Partner Network URL (Site A → Site B):** `https://yusufnik.github.io/only-these-seconds/harborlight_studio` (`only_these_seconds_harborlight_studio`).
- **Consent Card:** Before any cross-origin request (either in chat via the runtime consent card or in zero-key mode via `guard.openPartner()`), the visitor sees the exact destination origin, network URL, and request summary. Declining sends zero bytes.
- **Inference & BYOK:** Both sites run 100% statically with zero publisher-funded inference (`mock: false`, default router `https://api.otari.ai/api/v1` with `alibaba/qwen3.8-flash`, supporting **Connect with Otari (US/EU)**, **Connect with OpenRouter**, and BYOK). When using a visitor key in chat, ordinary chat messages and non-private tool results are sent only to the visitor's chosen LLM router — never to the peer site. After testing locally on loopback hosts, delete the saved setup under **Advanced settings** and close the tab.
- **Honest Limits:** Pre-release editorial redaction controls what crosses to Origin B during handoff; once cleared bytes are lawfully delivered, a later withdrawal blocks future exports and requests replacement rather than erasing external third-party copies. Production institutional identity and cross-device durability would require a server-backed owner store and CA-verified signing keys.

## License

Apache-2.0 — see [LICENSE](LICENSE). Includes unmodified Cognizant `agentify-website` browser runtime (Apache-2.0) and self-hosted [Agent Customs](https://github.com/montbaga/agent-customs) (Apache-2.0).
