# Only These Seconds

**Federated Oral-History Consent, Sample-Accurate 48 kHz Multi-Cut Redaction & Reload-Safe Cross-Origin Write Reconciliation**

> *"I said yes to the interview. I never said yes to that sentence in the trailer."*

Built for the **Cognizant Open Agentic Web Challenge** (MVP Profile 0.3, Apache-2.0, £0.00 hosting, £0.00 publisher inference).

---

## What It Proves in 60 Seconds

1. **Audible Sample-Exact Multi-Cut Redaction (Browser-Local):**
   A narrator holds an original 48 kHz mono 16-bit PCM oral-history interview (`mill-street-interview.wav`, 28.04 s, 1,346,042 samples, synthetic spoken fixture owned by the entrant) strictly inside **Origin A (Narrator Vault)**.
   When the narrator withdraws one sensitive sentence (`cue-3`, 11.51–17.44 s, `284,703` samples), deterministic JavaScript PCM code excises those exact source samples across **both** of **Origin B's (Harborlight Community Radio Studio)** derivative edits:
   - **Documentary Radio Feature:** `28.04 s → 22.11 s` (`284,703` samples removed, `0` surviving forbidden samples)
   - **Season 4 Promo Trailer** *(the cut the producer forgot still reused that clip!)*: `11.12 s → 5.19 s` (`284,703` samples removed, `0` surviving forbidden samples)
   - **Total:** **`569,406` forbidden samples (`11.86 s`) physically excised from exported WAV bytes**, **`0` RIFF/LIST metadata chunks** (`NR-4412-PRIVATE` stripped completely), and **remapped WebVTT captions** with zero residual text.
2. **Adaptive Repair Studio & CRUSE Proposals:**
   Excising `cue-3` drops the Promo Trailer below Harborlight Studio's `8.50 s` broadcast slot minimum (`3.31 s` shortfall). The UI dynamically morphs into an **Adaptive Repair Studio** (and the Neuro SAN front agent proposes CRUSE choice cards) offering three verified repairs: replace hook with approved `cue-1` (`11.52 s`), replace hook with approved `cue-4` (`10.24 s`), or hold the trailer and release the documentary only.
3. **Real Two-Origin Multi-Agent Federation + Agent Customs:**
   - **Origin A (`site-a/` — Narrator Vault):** 2-agent Neuro SAN network (`narrator_concierge` + `rights_conflict_specialist` isolating irreversible sealing) + self-hosted **Agent Customs** (`installCustomsGuard(..., { strict: true })` + `guard.openPartner()` for zero-key cross-origin bridge reads). Raw master WAV, archive handle `NR-4412-PRIVATE`, and private embargo rationale stay strictly on-device (`allow.to_downstream.sly_data: []`).
   - **Origin B (`site-b/` — Harborlight Community Radio Studio):** 2-agent Neuro SAN leaf network (`producer_desk` + `edition_compliance_specialist`), strictly read-only action bridge (`get_cut_plan`, `get_release_terms` with exact `callerOrigins` → **AgentGuard 100/A+ strict**), and a dedicated top-level **Sealed Handoff & Reconciliation Window** (`handoff.html` over authenticated `MessageChannel`).
4. **Reusable Community Package — `packages/oaw-write-witness/`:**
   A standalone, zero-dependency ES module + `<oaw-write-witness>` custom element solving **MVP Spec §3.1, §5, and §6**:
   - Conflict-scoped IndexedDB write locks surviving page reloads and competing tabs (`prepared → reviewed → dispatching → committed | refused | unknown`).
   - Deliberate **"Simulate Lost Acknowledgement"** toggle on Origin B commits durably ONCE into Origin B's first-party IndexedDB (signed with an origin-local ECDSA P-256 key), then drops the reply back to Origin A.
   - Reloading Origin A (`F5`) keeps **Send locked** (`UNKNOWN`), refuses blind retries, and provides read-only **Check Studio Status (Reconcile)** — resolving to **`1 dispatch · 1 saved edition · 0 duplicate writes`** with a domain-separated SHA-256 hash chain + 1-byte tamper verifier.
   - Includes a second minimal adopter (`examples/clean-adopter/room-reservation.mjs`) and a deliberately unsafe **Broken Control** (`examples/broken-control/unsafe-adopter.mjs`) that double-writes and visibly FAILS the witness audit.

---

## Architecture & Repository Layout

```text
only-these-seconds/
├── packages/oaw-write-witness/   # Standalone zero-dependency community package (31 unit tests)
│   ├── oaw-write-witness.mjs     # Canonical JSON, SHA-256 proof chain, IndexedDB conflict locks, fault deck
│   ├── owner-adapter.mjs         # First-party ECDSA P-256 idempotent ledger + lost-reply fault hook
│   ├── oaw-write-witness-drawer.js / .css   # Accessible <oaw-write-witness> Web Component
│   └── examples/{clean-adopter,broken-control}/
├── site-a/                       # Origin A — Narrator Vault (Cloudflare Pages / 127.0.0.1:8080)
│   ├── narrator_vault.hocon      # 2-agent Neuro SAN network + CRUSE + link_labels
│   ├── js/{pcm-redactor,benchmark-suite,interview-data,vault-page,handoff-client,config}.js
│   ├── media/mill-street-interview.wav  # Original 48 kHz mono 16-bit PCM synthetic spoken fixture
│   ├── bridge/bridge-actions.js  # Read-only public rights vocabulary bridge (exact callerOrigins)
│   ├── customs/                  # Self-hosted Agent Customs v1.5.4 (zero third-party CDN scripts)
│   ├── runtime/                  # Unmodified official cognizant-ai-labs/agentic-web runtime
│   └── .well-known/{agent-card.json,agentguard-attestation.json,nsdeploy*.json}
├── site-b/                       # Origin B — Harborlight Studio (GitHub Pages / localhost:8081)
│   ├── harborlight_studio.hocon  # 2-agent Neuro SAN leaf network
│   ├── handoff.html & js/handoff.js  # Top-level MessageChannel owner acceptance & status lookup
│   ├── bridge/bridge-actions.js  # Read-only get_cut_plan & get_release_terms (exact callerOrigins)
│   └── .well-known/{agent-card.json,agentguard-attestation.json,nsdeploy*.json}
└── scripts/
    ├── generate-fixture-audio.py # Reproducible 48 kHz PCM fixture synthesis script
    ├── build-all.mjs             # Compiles HOCONs for --env local|prod, syncs witness, signs attestations
    ├── verify-all.mjs            # Runs build --check, Node tests, Agent Customs strict, AgentGuard A+
    └── run-stage1-wsl.sh         # Runs official conformance/check_site.mjs (Chrome 159) locally or live
```

---

## Verification & Reproducibility

Requires **Node.js 22+** and Chrome/Chromium (with `cognizant-ai-labs/agentic-web` cloned alongside as `../agentic-web`).

```bash
# 1. Build both sites for local two-origin testing (127.0.0.1:8080 <-> localhost:8081)
node scripts/build-all.mjs --env local

# 2. Run all verification gates (build --check, 39 Node tests, Agent Customs strict, AgentGuard A+)
node scripts/verify-all.mjs

# 3. Serve both origins on distinct loopback hostnames (prevents loopback key-cookie crossover)
node ../agentic-web/skills/agentify-website/scripts/serve_site.mjs site-a --port 8080 --open-as 127.0.0.1
node ../agentic-web/skills/agentify-website/scripts/serve_site.mjs site-b --port 8081 --open-as localhost

# 4. Run official Stage 1 conformance check + cross-origin partner checks
bash scripts/run-stage1-wsl.sh local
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

- **Partner Network URL (Site A → Site B):** `harborlight_studio` on Origin B.
- **Consent Card:** Before any cross-origin request (either in chat via the runtime consent card or in zero-key mode via `guard.openPartner()`), the visitor sees the exact destination origin, network URL, and request summary. Declining sends zero bytes.
- **Inference & BYOK:** Both sites run 100% statically with zero publisher-funded inference (`mock: false`, default router `https://api.otari.ai/api/v1` with `alibaba/qwen3.8-flash`, supporting **Connect with Otari (US/EU)**, **Connect with OpenRouter**, and BYOK). When using a visitor key in chat, ordinary chat messages and non-private tool results are sent only to the visitor's chosen LLM router — never to the peer site. After testing locally on loopback hosts, delete the saved setup under **Advanced settings** and close the tab.
- **Honest Limits:** Pre-release editorial redaction controls what crosses to Origin B during handoff; once cleared bytes are lawfully delivered, a later withdrawal blocks future exports and requests replacement rather than erasing external third-party copies. Production institutional identity and cross-device durability would require a server-backed owner store and CA-verified signing keys.

## License

Apache-2.0 — see [LICENSE](LICENSE). Includes unmodified Cognizant `agentify-website` browser runtime (Apache-2.0) and self-hosted [Agent Customs](https://github.com/montbaga/agent-customs) (Apache-2.0).
