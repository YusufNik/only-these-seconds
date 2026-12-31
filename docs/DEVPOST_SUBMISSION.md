# Devpost Submission Kit — Only These Seconds

**Challenge:** Cognizant Open Agentic Web Challenge  
**License:** Apache-2.0  
**Target Judges:** Babak Hodjat (Cognizant AI Lab — Neuro SAN / CRUSE), Prof. Ramesh Raskar (MIT NANDA), Prof. Risto Miikkulainen (UT Austin / Cognizant AI Lab), Toto Bille (Mozilla.ai / Otari), Madisen Taylor (AI Commons — Social Good)

---

## 1. Elevator Pitch (One Sentence)

**Only These Seconds** lets an oral-history narrator withdraw a single sentence locally in their browser — deterministically excising its exact 48 kHz PCM samples across *every* derivative studio cut (including a promo trailer the producer forgot still reused it) — and delivers cleared WAVs to an independent studio origin behind reload-safe, ECDSA P-256 reconciled write locks (`oaw-write-witness`).

---

## 2. 110-Second Entrant-Narrated Demo Video Script (< 2 Minutes)

| Timestamp | Screen / Action | Narration (Plain, Concrete, Unforgettable) |
|---|---|---|
| **0:00 – 0:12** | Open **Origin A (`only-these-seconds.pages.dev`)**. Click **Play** on Cue 3 (`11.51–17.44 s`) in the master waveform. Point to both studio cuts below. | *"I said yes to the oral-history interview — I never said yes to that sentence about my brother-in-law Tom going into the radio trailer. Right now, my 48 kHz master audio stays strictly inside my browser."* |
| **0:12 – 0:28** | Click **Step 1: Fetch Studio Cuts (Origin B)**. Show the explicit consent card naming Origin B (`yusufnik.github.io`) and self-hosted **Agent Customs** clearing the read-only bridge (`get_cut_plan`, `get_release_terms`). | *"Before anything leaves Origin A, I approve a read-only Agent Customs call to Harborlight Studio on a second origin. Its published edit list proves Cue 3 was reused in both the documentary AND the Season 4 promo trailer."* |
| **0:28 – 0:48** | Click **Step 2: Withdraw Cue 3**. Watch both waveforms redraw, **569,406 forbidden samples excised (0 surviving, 0 metadata chunks)**, and the **Adaptive Repair Studio** open automatically because the trailer dropped from `11.12 s` to `5.19 s`. Click **Replace Trailer Hook with Cue 1 (`11.52 s`)** and play 3 seconds of the rebuilt trailer WAV. | *"One click physically slices 569,406 samples out of both exported WAVs — not muted, actually gone from the bytes, with zero private RIFF metadata. Removing it made the trailer too short, so the page and CRUSE offer valid repairs. I swap in my approved opening — listen: Tom's sentence is gone."* |
| **0:48 – 1:10** | Click **Step 3: Deliver to Studio (Origin B)**. Approve handoff → Origin B's top-level `handoff.html` opens on a second origin, verifies WAV/VTT SHA-256 hashes independently. Check **"Simulate Lost Acknowledgement"** and click **Accept & Save Verified Edition**. | *"Now I hand off only the cleared WAVs and WebVTT captions to Harborlight Studio's top-level confirmation window — zero raw master audio, zero archive ID, zero rationale. Here's the hard distributed-systems test: I'll deliberately drop the reply AFTER Origin B commits to its first-party IndexedDB."* |
| **1:10 – 1:32** | Return to Origin A. Hit **F5 Reload**. Show `#handoff-section` and `<oaw-write-witness>` still **LOCKED (`UNKNOWN — blind retry blocked`)**. Click **Check Studio Status (Reconcile)** → Origin B returns its ECDSA P-256 signed receipt → **`1 dispatch · 1 saved edition · 0 duplicate writes`**. Switch to **Producer Studio (Origin B)** tab and play the saved cut. | *"Even after reloading Origin A, our drop-in `oaw-write-witness` keeps Send locked so nobody can double-commit. One read-only status check reconciles Origin B's signed P-256 receipt: one dispatch, one saved cut, zero duplicates."* |
| **1:32 – 1:50** | Inside `<oaw-write-witness>`, click **Run Full Proof Deck** (showing Clean Adopter PASS vs. Broken Control `2 mutations — CAUGHT!`), and click **Run 12-Case Redaction Benchmark** (`12/12 PASS`, `0` leaked samples vs. `336,000` leaked by naïve baseline). Flash Otari + BYOK chat panel and `check_site.mjs PASS` + `AgentGuard 100/A+`. | *"Any `agentify-website` builder can drop in `oaw-write-witness` in two lines to catch double-writes and prove Spec §3.1/§6 stops. Both origins pass Stage 1 conformance, Agent Customs strict, and AgentGuard 100/A+, running on Otari or OpenRouter with zero publisher burn."* |

---

## 3. Judge-by-Judge Verification Guide

- **Babak Hodjat (Neuro SAN / CRUSE):** Both origins run 2-agent Neuro SAN `.hocon` networks (`narrator_concierge` → `rights_conflict_specialist` on Origin A; `producer_desk` → `edition_compliance_specialist` on Origin B) with CRUSE v1 repair proposals and an adaptive UI surface that morphs when redaction breaks a broadcast duration slot.
- **Prof. Ramesh Raskar (MIT NANDA):** Both origins publish `/.well-known/agent-card.json` (A2A), `/.well-known/nsdeploy.json`, `/.well-known/agentguard-attestation.json`, explicit versioned rights vocabulary (`ots-rights/v1`), and clean read-only bridges usable by any third-party publisher.
- **Prof. Risto Miikkulainen (UT Austin / Cognizant AI Lab):** Click **Run 12-Case Redaction Benchmark** on Origin A to execute 12 held-out adversarial EDLs live in-browser (`12/12 PASS`, `0` surviving forbidden samples, `0` excess samples cut, `5/5` unsafe EDLs blocked vs. `336,000` leaked samples under a naïve baseline).
- **Toto Bille (Mozilla.ai / Otari):** Zero-key workbench works immediately; live 2-agent chat defaults to Hosted Otari (`https://api.otari.ai/api/v1`, `alibaba/qwen3.8-flash`, `mock: false`) with one-click **Connect with Otari (US/EU)** and **Connect with OpenRouter** — £0.00 publisher inference burn, identical safety invariants regardless of LLM provider.
- **Madisen Taylor (AI Commons — Social Good):** Centers narrator autonomy and dignity (oral-history ethics aligned with OHA guidelines), full keyboard navigation and WebVTT captions, zero third-party tracking, and a standalone Apache-2.0 `packages/oaw-write-witness/` package ready for any community builder.

---

## 4. Mozilla Otari Feedback Note (Required Devpost Field When Using Otari)

> Integrating Hosted Otari (`https://api.otari.ai/api/v1` with `alibaba/qwen3.8-flash` and OAuth **Connect with Otari US/EU**) into our static 2-origin Neuro SAN browser bundle worked directly via CORS with zero server proxy and let visitors cap spend cleanly on Otari's consent screen. **Concrete improvement:** having the hosted gateway automatically apply a safe default output `max_tokens` (rather than returning HTTP 400 context-overflow errors on models like `alibaba/qwen3-14b` when static browser clients omit `max_tokens`), and surfacing the full project subpath on the OAuth consent screen for multi-tenant static hosts like `*.github.io`, would make zero-backend agentic web onboarding seamless.
