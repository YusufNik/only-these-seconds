# Empirical Evaluation & Methodology — Only These Seconds + OAW Write Witness

**Date:** 1 January 2027  
**Repository:** `https://github.com/YusufNik/only-these-seconds` (Apache-2.0)  
**Reproducibility:** Every figure below is deterministically reproduced with zero API keys on Node.js 22+ from the scripts in `benchmarks/` and raw JSON artifacts in `benchmarks/results/`.

---

## Executive Summary

We evaluate two core claims independently:
1. **Deterministic Audio Consent Propagation (`site-a/js/pcm-redactor.js`):** Source-coordinate PCM redaction achieves **`10,000 / 10,000` (`100.0%`)** exact pass across `8,000` randomized multi-cut edit decision lists (`952.1 MB` of exported 48 kHz WAV audio verified sample-for-sample, `0` forbidden samples surviving, `0` excess allowed samples cut, `0` RIFF metadata chunks leaked) and **`2,000 / 2,000` (`100.0%`)** fail-closed rejections across 7 adversarial EDL attack classes — versus a naïve first-occurrence redactor leaking private audio in **`71.81%`** of multi-cut cases (`1,531.17 s` leaked).
2. **Reload-Safe Atomic Cross-Origin Write Recovery (`packages/oaw-write-witness/`):** Across **`1,000`** randomized WebCrypto ECDSA P-256 fault-injection trials spanning normal commits, dropped replies with browser reloads, mid-transaction storage failures (`QuotaExceededError` / clone errors), concurrent competing tabs, stale revision conflicts, and forged receipts, `oaw-write-witness` achieves **`1,000 / 1,000` (`100.0%`)** safe outcomes with **`0` duplicate mutations, `0` orphaned receipts without media, and `0` false unlocks** — versus `16.3%` safe for naive retry (`483` duplicates, `169` orphaned receipts) and `32.7%` safe for client-only locking (`319` duplicates, `169` orphaned receipts).
3. **Read-Only Public Open Agentic Web Directory Survey (`480` listed HTTPS sites):** While `85.5%` (`277/324`) of write-capable public sites carry prompt template text advising the LLM not to retry on `"unknown"`, **`77.8%` (`252/324`) declare no idempotency or optimistic version (`expectedVersion`) discipline**, and **`86.1%` (`279/324`) declare no cryptographic signed receipts**.

---

## Experiment 1 — 10,000-Case Randomized PCM Redaction & Fail-Closed EDL Fuzz Benchmark

- **Script:** `node benchmarks/fuzz-10k-edl.mjs` (seed `20270101`, `mulberry32` deterministic PRNG)
- **Raw artifact:** `benchmarks/results/fuzz-10k-results.json`
- **Setup:** Synthesizes a 48 kHz mono 16-bit PCM master WAV carrying an embedded private RIFF `LIST/INFO` chunk (`PRIVATE-HANDLE-FUZZ-99`). Generates `8,000` valid multi-cut EDLs (`2–4` derivative cuts per case, `1–4` clips per cut, overlapping and repeated source placements, `1–3` purpose-scoped withdrawal intervals) plus `2,000` adversarial EDLs spanning 7 attack classes (`unapproved_purpose`, `speed_warp`, `pitch_shift`, `out_of_bounds_end`, `negative_start`, `inverted_range`, `sample_rate_mismatch`). Every exported WAV buffer is independently re-parsed from raw bytes and checked sample-count-for-sample-count against merged ground-truth intervals.

| Metric | Naive Single-Occurrence Baseline | `pcm-redactor.js` (Deterministic Verifier) |
|---|---:|---:|
| Valid multi-cut EDLs tested | `8,000` | `8,000` |
| Valid cases passed (exact byte & sample match) | `2,255` (`28.19%`) | **`8,000` (`100.00%`)** |
| Cases leaking forbidden audio | `5,745` (`71.81%`) | **`0` (`0.00%`)** |
| Forbidden samples surviving in exported WAVs | `73,495,923` (`1,531.17 s`) | **`0` (`0.00 s`)** |
| Excess allowed samples mistakenly cut | — | **`0`** |
| Private RIFF `LIST/INFO` chunks leaked | — | **`0`** |
| Exported WAV bytes verified independently | — | **`952,144,704` bytes (~952 MB)** |
| Adversarial malformed EDLs blocked fail-closed | — | **`2,000 / 2,000` (`100.00%`)** |
| Total wall-clock runtime (Node.js 24) | — | **`24.88 s`** (`402 cases/sec`) |

**Honest disclosure (real bug caught by this fuzzer):** On our initial run before publication, `clip.pitchSemitones` slipped past `validateCutPlan()` (`0/286` blocked) because only `clip.speed` and `clip.effects` were checked. We patched `site-a/js/pcm-redactor.js` to reject `pitchSemitones`, `pitchShift`, `pitch`, `dsp`, and `transform` fail-closed, bringing adversarial blocking to `2,000 / 2,000`.

---

## Experiment 2 — 1,000-Trial Atomic Write Witness Fault-Injection Matrix

- **Script:** `node benchmarks/fault-1k-witness.mjs` (seed `20270101`, real WebCrypto ECDSA P-256 signing & verification on every trial)
- **Raw artifact:** `benchmarks/results/fault-1k-results.json`
- **Setup:** Executes `1,000` randomized trials across 6 real-world failure modes comparing Naive Auto-Retry, Client-Only In-Memory Lock (with split receipt/media storage), and full `oaw-write-witness` (`createWitness` + atomic single-transaction `createOwnerLedger` with media `attachment`).

| Implementation | Safe Trials (`/ 1,000`) | Duplicate Mutations | Orphaned Receipts (No Audio) | False Unlocks |
|---|---:|---:|---:|---:|
| **Naive Auto-Retry Client** | `163` (`16.3%`) | `483` | `169` | `668` |
| **Client-Only Lock + Split Media DB** | `327` (`32.7%`) | `319` | `169` | `504` |
| **OAW Write Witness (Atomic Ledger + P-256 Reconcile)** | **`1,000` (`100.0%`)** | **`0`** | **`0`** | **`0`** |

### Breakdown by Failure Scenario (`oaw-write-witness`)

| Failure Scenario | Trials | Write Witness Safe | Naive Safe | Client-Only Safe |
|---|---:|---:|---:|---:|
| `normal_commit` (with verified media attachment) | 163 | **163 / 163** | 163 / 163 | 163 / 163 |
| `lost_ack_then_reload` (dropped reply + full page reload) | 170 | **170 / 170** | 0 / 170 | 0 / 170 |
| `storage_quota_fail_mid_save` (atomic rollback proof) | 169 | **169 / 169** | 0 / 169 | 0 / 169 |
| `concurrent_two_tabs` (competing browser tabs) | 149 | **149 / 149** | 0 / 149 | 0 / 149 |
| `stale_revision_conflict` (`expectedVersion` mismatch) | 164 | **164 / 164** | 0 / 164 | 164 / 164 |
| `tampered_or_forged_receipt` (invalid P-256 signature) | 185 | **185 / 185** | 0 / 185 | 0 / 185 |

**Honest disclosure (real P0 bug caught during pre-release red-teaming):** In v2.0.0, Origin B committed the owner receipt in one IndexedDB database and saved WAV audio bytes in a second database; injecting a `QuotaExceededError` produced a signed `committed` receipt with `0` playable WAV files. In v3.0.0, `owner-adapter.mjs` commits `attempts`, `meta`, `versions`, and `records` (including WAV/VTT `attachment`) inside a single atomic IndexedDB transaction — verified both in this 1,000-trial matrix and in live Chrome quota-injection tests (`site-a/tests/check_recovery.py`).

---

## Experiment 3 — Strictly Read-Only Survey of 480 Public Open Agentic Web Sites

- **Script:** `node benchmarks/survey-485-oaw-sites.mjs`
- **Raw artifacts:** `benchmarks/results/oaw-ecosystem-survey-summary.json` and `oaw-ecosystem-survey-raw.json`
- **Ethics & Safety Protocol:** Strictly read-only HTTP `GET` of `agent-manifest.json` and the first declared `.network.json` listed in `cognizant-ai-labs/agentic-web/docs/agentic_websites.md` (`6.5 s` timeout, bounded concurrency `16`). Zero writes, zero actions invoked, zero LLM calls fired at any external site.

| Ecosystem Measurement (1 Jan 2027) | Count | Share |
|---|---:|---:|
| Unique public HTTPS sites listed in `docs/agentic_websites.md` | `480` | `100.0%` |
| Reachable `agent-manifest.json` (`HTTP 200`, valid JSON) | `467` | `97.3%` |
| Reachable `.network.json` (including `commondefs` expansion) | `456` | `95.0%` |
| Sites declaring cross-origin peers (`allowed_peers` / partner URLs) | `285` | `61.0%` of reachable |
| Sites declaring write or irreversible actions | `324` | `71.1%` of networks |
| Cross-origin sites declaring write or irreversible actions | `215` | `47.1%` of networks |
| Write sites containing unknown-outcome / no-retry prompt text | `277` | `85.5%` of write sites |
| Write sites declaring idempotency or version (`expectedVersion`) discipline | `72` | **`22.2%`** of write sites (**`77.8%` lack it**) |
| Write sites declaring cryptographic signed receipts | `45` | **`13.9%`** of write sites (**`86.1%` lack it**) |

### Explicit Limitations
1. **Static manifest heuristics cannot certify runtime transactional safety:** A site mentioning `"do not retry"` in its prompt template may still leave its UI Send button unlocked after an `F5` reload or commit receipts separately from domain state; conversely, a site could enforce server-side idempotency without naming it in its `.network.json`.
2. **Browser storage boundaries:** `oaw-write-witness` guarantees atomic persistence within one origin's IndexedDB partition. Cross-device durability and institutional non-repudiation require a server-backed owner store and CA-bound public keys.
3. **Simulated Red-Team vs. Live Model Checks:** Automated CI AgentGuard Red-Team runs in deterministic no-key simulation; live LLM execution on Mozilla Otari (`alibaba/qwen3.8-flash`) was separately verified interactively.
