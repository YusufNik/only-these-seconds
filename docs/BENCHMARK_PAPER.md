# Empirical Evaluation — Only These Seconds V4 & OAW Write Witness

**Date:** January 1, 2027 · **Seed:** `20270101` · **Zero API keys required to reproduce**

Every number below is produced by running the deterministic benchmark scripts in `benchmarks/` on Node.js 22+ and inspecting the raw JSON outputs in `benchmarks/results/`.

---

## Study 1 — 10,000-Trial Privacy Excision & Protected-Quote Adversarial Fuzzer (`benchmarks/fuzz-10k-edl.mjs`)

- **Raw artifact:** `benchmarks/results/fuzz-10k-summary.json`
- **Method:** Each of 10,000 randomized trials pairs (a) an unfaded, sample-by-sample multi-cut privacy withdrawal oracle against `redactCutPlan` and a naive single-cut baseline, with (b) one randomized protected-quote adversarial mutation + one valid control (`intact` or cleanly `omitted`) on the actual 48 kHz `school-vote-statement.wav` master using production splice fades. The first 2,000 trials additionally inject malformed/adversarial EDLs.

| Metric | Only These Seconds V4 | Naive Single-Cut Baseline |
|---|---:|---:|
| Randomized multi-cut privacy trials passed | **10,000 / 10,000 (100%)** | 2,678 / 10,000 (26.78%) |
| Exported WAV bytes verified bit-for-bit | **1,207,529,270 B (1.21 GB)** | — |
| Forbidden samples surviving in output | **0** (`169,134,226` excised) | `90,506,386` (`1,885.55 s` leaked · `73.22%` of trials) |
| Hidden RIFF metadata chunks surviving | **0** | — |
| Protected-quote attacks blocked (10 classes × 1,000) | **10,000 / 10,000 (100%)** | — |
| Clean intact/omitted quote controls passed | **10,000 / 10,000** (`5,045` intact · `4,955` omitted) | — |
| Malformed/adversarial EDLs rejected fail-closed | **2,000 / 2,000 (100%)** | — |

**All 10 Protected-Quote Attack Classes Blocked (`1,000 / 1,000` each):** `missing_not`, `one_sample_deletion`, `clipped_start`, `clipped_end`, `partial_repeat`, `reversed_halves`, `caption_tamper`, `caption_alignment`, `waveform_bit_flip`, `pitch_shift`.

---

## Study 2 — 1,000-Trial Real-Baseline Write Witness Fault Matrix (`benchmarks/fault-1k-witness.mjs`)

- **Raw artifact:** `benchmarks/results/fault-1k-summary.json`
- **Method (100% real executed implementations — zero modelled numbers):** All three strategies execute directly over transactional Node memory stores under six randomized failure regimes (`normal_commit`, `lost_ack_then_reload`, `storage_quota_fail_mid_save`, `concurrent_two_tabs`, `stale_revision_conflict`, `tampered_or_forged_receipt`):
  1. **Naive Retry:** unconditional send, retry pending write on reload, separate receipt and media writes.
  2. **Client-Only Lock:** per-tab lock and version preflight before send, same split store and reload retry policy.
  3. **OAW Write Witness:** single-transaction atomic owner ledger, shared reload-safe client DB, ECDSA P-256 signed receipts with pinned public key, and read-only status reconciliation.

| Strategy | Safe Trials / 1,000 | Duplicate Mutations | Stale Mutations | Orphaned Receipts | False Unlocks |
|---|---:|---:|---:|---:|---:|
| Naive Retry (executed) | 163 (16.3%) | 319 | 164 | 169 | 524 |
| Client-Only Lock (executed) | 327 (32.7%) | 149 | 0 | 169 | 355 |
| **OAW Write Witness (executed)** | **1,000 (100.0%)** | **0** | **0** | **0** | **0** |

---

## Study 3 — 480-Site Read-Only Public OAW Ecosystem Survey (`benchmarks/survey-485-oaw-sites.mjs`)

- **Raw artifact:** `benchmarks/results/survey-485-summary.json`
- **Findings:** Out of 467 reachable public manifests (`456` networks, `324` write-capable, `215` cross-origin):
  - **`77.8%` (`252 / 324`)** of write-capable public Open Agentic Websites lack declared idempotency keys or optimistic version guards.
  - **`86.1%` (`279 / 324`)** lack signed owner receipts to reconcile lost-reply (`unknown`) outcomes after reload.

## Honest Scope Notes
- Studies 1 and 2 run in Node.js memory stores rather than distributed network hosts; browser IndexedDB atomicity and `QuotaExceededError` rollback are additionally verified in real Chrome tests (`93 / 93` Node tests + live Chrome 3-origin verification).
- Study 3 reflects a point-in-time read-only snapshot of public entries listed in `cognizant-ai-labs/agentic-web/docs/agentic_websites.md`.
