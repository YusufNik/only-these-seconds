# Only These Seconds

**Federated Multi-Publisher Audio Consent, Browser-Local 48 kHz Redaction & Reload-Safe Cross-Origin Write Recovery (`oaw-write-witness`)**

> *"I gave them my story. I didn’t give them my brother’s."*

Built for the **Cognizant Open Agentic Web Challenge** (MVP Profile 0.3 · Apache-2.0 · £0.00 hosting · £0.00 publisher inference).

---

### Live Three-Origin Federated Deployment & Standalone Ecosystem Tooling

| Deliverable | Independent Host / Registry | Live Link |
|---|---|---|
| **Origin A — Narrator Vault** | Firebase Hosting (`web.app`, £0.00 Spark) | **https://only-these-seconds.web.app/** ([`manifest`](https://only-these-seconds.web.app/agent-manifest.json) · [`network`](https://only-these-seconds.web.app/narrator_vault.network.json) · [`agent-card`](https://only-these-seconds.web.app/.well-known/agent-card.json)) |
| **Origin B — Harborlight Radio Studio** | GitHub Pages (`github.io`, £0.00) | **https://yusufnik.github.io/only-these-seconds/** ([`manifest`](https://yusufnik.github.io/only-these-seconds/agent-manifest.json) · [`network`](https://yusufnik.github.io/only-these-seconds/harborlight_studio.network.json) · [`agent-card`](https://yusufnik.github.io/only-these-seconds/.well-known/agent-card.json)) |
| **Origin C — Northquay Podcast Syndicate** | Independent Firebase Site (`firebaseapp.com`, £0.00) | **https://northquay-podcast.firebaseapp.com/** ([`manifest`](https://northquay-podcast.firebaseapp.com/agent-manifest.json) · [`network`](https://northquay-podcast.firebaseapp.com/northquay_syndicate.network.json) · [`agent-card`](https://northquay-podcast.firebaseapp.com/.well-known/agent-card.json)) |
| **Standalone OAW Write Witness Lab** | Interactive Crash & Room-Booking Simulator | **https://only-these-seconds.web.app/witness-lab/** · [`packages/oaw-write-witness/`](packages/oaw-write-witness/README.md) (ES module · CLI · SARIF · GitHub Action) |
| **Empirical Evaluation Paper** | 10,000 EDL fuzz · 1,000 fault trials · 480-site survey | **[`docs/BENCHMARK_PAPER.md`](docs/BENCHMARK_PAPER.md)** · Raw artifacts in [`benchmarks/results/`](benchmarks/results/) |
| **Official Ecosystem Listings** | Cognizant Directory & NANDA Index | **Merged in [`cognizant-ai-labs/agentic-web/docs/agentic_websites.md`](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/agentic_websites.md)** · **NANDA Index Registered** |

---

## Verified Live Audit Scoreboard (All 3 Origins)

| Gate | Origin A (`only-these-seconds.web.app`) | Origin B (`yusufnik.github.io`) | Origin C (`northquay-podcast.firebaseapp.com`) |
|---|---|---|---|
| **Official Stage 1 (`conformance/check_site.mjs`)** | **PASS** (27/27, 0 WARN) | **PASS** (27/27, 0 WARN) | **PASS** (27/27, 0 WARN) |
| **AgentGuard (`--depth 1 --policy strict --min-score 95 --redteam`)** | **100 (A+) Effective · 6/6 Red-Team · ALLOW** | **100 (A+) Effective · 6/6 Red-Team · ALLOW** | **100 (A+) Effective · 6/6 Red-Team · ALLOW** |
| **Agent Customs `--strict`** | **CLEARED (16/16)** | **CLEARED (15/15)** | **CLEARED (15/15)** |
| **OAW Write Witness CLI `--strict`** | **CLEARED (8/8)** | **CLEARED (8/8)** | **CLEARED (8/8)** |
| **Automated Node 22/24 Suite** | **54 / 54 PASS** across `oaw-write-witness`, `site-a`, `site-b`, `site-c` | — | — |
| **Live Chrome Quota-Failure & Reload Regression (`check_recovery.py`)** | **PASS** (`0` orphaned receipts, withdrawal retained after F5, `0` leaked sensitive text, `0` HTTP requests in BYO mode) | **PASS** (atomic receipt + WAV commit) | **PASS** (exclusivity & stale Rev 2 refusal) |

---

## Why This Needs the Open Agentic Web

1. **The Human Problem (Oral History Association Ethics):** A narrator keeps their 48 kHz original interview strictly in browser memory — never uploading it to any central server. Two independent publishers (**Harborlight Radio** on `github.io` and **Northquay Podcast Syndicate** on `firebaseapp.com`) publish exact 48 kHz edit lists. When the narrator withdraws one private sentence (*Sentence 3*), deterministic PCM code physically excises those exact source samples across **every derivative cut** (`0` surviving forbidden samples, `0` private RIFF metadata chunks, remapped WebVTT captions) while **masking sensitive transcript text out of all agent/LLM tool calls**.
2. **Bring Your Own Recording (Real Local Utility — Zero Server):** Drop **any WAV, MP3, M4A, OGG, or WebM recording** (plus optional `.vtt`/`.srt` captions) directly into Origin A. Drag-select any sensitive span on the waveform, verify zero HTTP requests, preview both redacted cuts live, and download clean metadata-stripped WAV + remapped WebVTT locally.
3. **Conflicting Multi-Publisher Federation & Live Revision Invalidation:**
   - **Harborlight Radio (Origin B):** Documentary (`26.72 s → 20.78 s`) + Season 4 Promo Trailer (`10.83 s → 4.88 s`, `3.62 s` short of its `8.5 s` minimum) → repaired with Sentence 1 (`11.04 s`) or Sentence 4 (`9.76 s`).
   - **Northquay Podcast Syndicate (Origin C):** Podcast Chapter (`14.96 s → 9.02 s`, short of its `12.0 s` minimum) with an **exclusivity clause (`NQ-POLICY-2026-v2`) forbidding Sentence 1**, requiring Sentence 5 (`13.90 s`) instead — plus a **live Revision 2 → Revision 3 switch** that adds a Social Audiogram and cryptographically refuses stale Rev 2 approvals.
4. **Reusable Community Building Block — [`packages/oaw-write-witness/`](packages/oaw-write-witness/README.md):**
   - **Single-Transaction Atomic Owner Ledger:** Receipt, version counter, mutation counter, and verified audio bytes commit or roll back atomically inside one IndexedDB transaction (eliminating orphaned receipts on `QuotaExceededError`).
   - **Reload-Safe Conflict Locks & ECDSA P-256 Reconciliation:** Survives `F5` reloads and competing tabs; blocks blind retries under `unknown` outcomes; resolves lost replies via read-only status verification (`1 sent · 1 saved · 0 duplicates`).
   - **Zero-Dependency CLI, SARIF Auditor, GitHub Action & Crash Lab:** Run `npx oaw-write-witness check <site> --strict --sarif`, `npx oaw-write-witness deck`, add `packages/oaw-write-witness/action.yml` to CI, or test the unrelated **Studio 3 Room Booking** failure simulator live at **[`/witness-lab/`](https://only-these-seconds.web.app/witness-lab/)**.

---

## Empirical Benchmarks (Reproducible in ~30 Seconds, Zero API Keys)

Full methodology, negative controls, and honest limitations in **[`docs/BENCHMARK_PAPER.md`](docs/BENCHMARK_PAPER.md)**:

| Benchmark | Command | Key Result |
|---|---|---|
| **10,000-Case PCM & Fail-Closed EDL Fuzzer** | `node benchmarks/fuzz-10k-edl.mjs` | **`10,000 / 10,000` PASS** (`952 MB` WAV verified, `0` leaked samples, `2,000/2,000` adversarial EDLs blocked vs. `71.81%` leakage on naive baseline) |
| **1,000-Trial Atomic Write Witness Fault Matrix** | `node benchmarks/fault-1k-witness.mjs` | **`1,000 / 1,000` safe** (`0` duplicates, `0` orphaned receipts, `0` false unlocks vs. `16.3%` naive retry & `32.7%` client-only lock) |
| **480-Site Read-Only OAW Ecosystem Survey** | `node benchmarks/survey-485-oaw-sites.mjs` | **`77.8%`** (`252/324`) of write-capable public OAW sites lack declared idempotency/versioning; **`86.1%`** lack signed receipts |

---

## Verification & Local Reproduction

Requires **Node.js 22+** and Chrome/Chromium (with `cognizant-ai-labs/agentic-web` cloned alongside as `../agentic-web`).

```bash
# 1. Verify all 3 origins (build --check, 54 tests, Agent Customs strict, AgentGuard 100/A+, Write Witness CLI strict + 11-check deck)
node scripts/verify-all.mjs

# 2. Reproduce all three empirical studies (zero API keys)
node benchmarks/fuzz-10k-edl.mjs
node benchmarks/fault-1k-witness.mjs
node benchmarks/survey-485-oaw-sites.mjs

# 3. Verify live HTTPS origins with official Stage 1 conformance/check_site.mjs
bash scripts/run-stage1-wsl.sh live https://only-these-seconds.web.app https://yusufnik.github.io/only-these-seconds
```

## License

Apache-2.0 — see [LICENSE](LICENSE). Includes unmodified Cognizant `agentify-website` browser runtime (Apache-2.0) and self-hosted [Agent Customs](https://github.com/montbaga/agent-customs) (Apache-2.0).
