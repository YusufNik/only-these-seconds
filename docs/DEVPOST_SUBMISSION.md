# Devpost Submission Kit — Only These Seconds

**Challenge:** Cognizant Open Agentic Web Challenge  
**License:** Apache-2.0  
**Live Origin A (Narrator Vault):** `https://only-these-seconds.web.app/`  
**Live Origin B (Harborlight Community Radio Studio):** `https://yusufnik.github.io/only-these-seconds/`  
**GitHub Repository:** `https://github.com/YusufNik/only-these-seconds`  
**Demo Video (1:54, 1080p MP4 + SRT + Thumbnail):** `https://github.com/YusufNik/only-these-seconds/releases/tag/v2.0.0` (also embedded via **`▶ 2-min tour`** on both live sites; local copy: `docs/demo/only-these-seconds-demo.mp4`)  
**Ecosystem Submissions:** `cognizant-ai-labs/agentic-web` [PR #526](https://github.com/cognizant-ai-labs/agentic-web/pull/526) · NANDA Index registered (`only-these-seconds-narrator-vault`, `harborlight-community-radio-studio`)  
**Target Judges:** Babak Hodjat (Cognizant AI Lab — Neuro SAN / CRUSE), Prof. Ramesh Raskar (MIT NANDA), Prof. Risto Miikkulainen (UT Austin / Cognizant AI Lab), Toto Bille (Mozilla.ai / Otari), Madisen Taylor (AI Commons — Social Good)

---

## 1. Devpost Form Copy (Ready to Paste)

- **Project Title:** Only These Seconds (+ `oaw-write-witness`)
- **Tagline (<= 100 chars):** Sample-exact 48 kHz oral-history redaction across two origins + reload-safe OAW write locks
- **Built With:** `open-agentic-web`, `neuro-san`, `cruse`, `mozilla-otari`, `agent-customs`, `agentguard`, `javascript`, `web-crypto`, `indexeddb`, `web-components`, `firebase-hosting`, `github-pages`

### Elevator Pitch
**Only These Seconds** lets an oral-history narrator withdraw a single sentence locally in their browser — deterministically excising its exact 48 kHz PCM samples across *every* derivative studio cut (including a promo trailer the producer forgot still reused it) — and delivers cleared WAVs to an independent studio origin behind reload-safe, ECDSA P-256 reconciled write locks (**`oaw-write-witness`**, shipped as a reusable zero-dependency community package).

---

## 2. <2-Minute Keynote Demo Video Storyboard (`v2.0.0`, 1:54)

> **Devpost Note:** Per challenge rules, review and personalize the Devpost description prose in your own words before submitting.

| Timestamp | Screen / Action | Story Beat |
|---|---|---|
| **0:00 – 0:16** | Real 48 kHz Maren Sentence 3 waveform (`10.67–16.61 s`) → smooth animated **Two-Origin Story Diagram** (`Narrator Vault` on Firebase Hosting ↔ `Harborlight Radio` on GitHub Pages showing Sentence 3 reused in both Documentary `26.7 s` and Promo Trailer `10.8 s`). | Sets up the human stakes and two-origin architecture in 16 seconds flat. |
| **0:16 – 0:33** | Live Origin A (`only-these-seconds.web.app`) dark-editorial hero → click **`1 · Ask Harborlight Radio`** → visitor consent dialog (`yusufnik.github.io`) → self-hosted **Agent Customs** clears the bridge live (`Live studio list · Rev 4`) → transcript reveals Sentence 3 in both edits. | Proves browser-local privacy + live cross-origin discovery behind explicit consent & Agent Customs. |
| **0:33 – 0:59** | Click **`2 · Pull Sentence 3`** → physically excises **`570,512` samples (`11.89 s`, `0` surviving, `0` hidden tags)** across both edits → Adaptive Repair opens (`3.62 s` short) → click **`Open with the bakery`** (`11.04 s`) → **live audible split-waveform splice proof** (`0.0 dB` bed silence as Maren's rebuilt 48 kHz WAV plays cleanly across the `8 ms` splice). | Audible, visceral proof that Tom's sentence is physically gone from the WAV bytes — not muted. |
| **0:59 – 1:25** | 4-step animated **Crash-Recovery Diagram** → live full-widescreen Origin B `handoff.html` (`Review the cleared audio`) → check **`Simulate lost reply`** → click **`Accept & save edition`** (saves once, drops reply) → **real `F5` reload on Origin A** → Send stays **LOCKED** → **`Check studio status`** reconciles signed P-256 receipt → Origin B Studio Ledger confirms **`1 Studio save · 1 Edition · 0 Duplicates`**. | Proves reload-safe at-most-once cross-origin delivery under a real dropped reply. |
| **1:25 – 1:55** | Live **Mozilla Otari + CRUSE** repair card showcase → live `<oaw-write-witness>` **`Run All 11 Safety Checks` (`11 passed · 0 failed`)** + **`Run 12-Case Accuracy Audit` (`12/12 PASS`, `0` leaked vs. `336,000` naïve)** → dark-editorial closing scoreboard (`Stage 1 PASS 27/27`, `AgentGuard 100 A+ & 6/6 Red-Team`, `Agent Customs CLEARED`, `Apache-2.0 · £0.00`). | Ties together live Otari/CRUSE, reusable community package impact, and verified live audit gates. |

---

## 3. Judge-by-Judge Verification Guide

- **Babak Hodjat (Neuro SAN / CRUSE):** Both origins run 2-agent Neuro SAN `.hocon` networks (`narrator_concierge` → `rights_conflict_specialist` on Origin A; `producer_desk` → `edition_compliance_specialist` on Origin B) with live CRUSE v1 repair choice cards in chat and an adaptive UI surface that morphs when redaction breaks a broadcast duration slot.
- **Prof. Ramesh Raskar (MIT NANDA):** Both origins publish `/.well-known/agent-card.json` (A2A), `/.well-known/nsdeploy.json`, `/.well-known/agentguard-attestation.json`, explicit versioned rights vocabulary (`ots-rights/v1`), and strictly read-only cross-origin bridges (`get_cut_plan`, `get_release_terms`, `get_vault_public_terms`) verified live across `web.app` ↔ `github.io`.
- **Prof. Risto Miikkulainen (UT Austin / Cognizant AI Lab):** Click **Run 12-Case Redaction Benchmark** on Origin A to execute 12 held-out adversarial EDLs live in-browser (`12/12 PASS`, `0` surviving forbidden samples, `0` excess samples cut, `5/5` unsafe EDLs blocked fail-closed vs. `336,000` leaked samples under a naïve single-occurrence baseline).
- **Toto Bille (Mozilla.ai / Otari):** Zero-key workbench works immediately; live 2-agent chat defaults to Hosted Otari (`https://api.otari.ai/api/v1`, `alibaba/qwen3.8-flash`, `mock: false`) with verified live **Connect with Otari (EU/US)** PKCE OAuth and **Connect with OpenRouter** — £0.00 publisher inference burn, identical safety invariants regardless of LLM provider.
- **Madisen Taylor (AI Commons — Social Good):** Centers oral-history narrator autonomy and dignity (aligned with Oral History Association ethics), keyboard-accessible controls and remapped WebVTT captions, zero third-party analytics, and a standalone Apache-2.0 [`packages/oaw-write-witness/`](../packages/oaw-write-witness/README.md) package any community publisher can adopt in minutes.

---

## 4. Mozilla Otari Feedback Note (Observed Live on `only-these-seconds.web.app` — Required Devpost Field)

> Integrating Hosted Otari (`https://api.otari.ai/api/v1`, `alibaba/qwen3.8-flash`, and one-click **Connect with Otari** PKCE OAuth) into our static two-origin Neuro SAN sites worked cleanly over CORS with zero backend proxy, respected our visitor-chosen `$1` budget cap, and executed live cross-origin tool calls plus CRUSE cards reliably. **Concrete improvement:** adding least-privilege OAuth `scope` narrowing (e.g. `scope=models:invoke`) so static browser-only sites do not have to request workspace-wide *"Run code in the sandbox"* and *"Call MCP tools"* permissions on the Otari consent screen — plus automatic US/EU region discovery so static pages need a single *"Connect with Otari"* button instead of two regional buttons — would materially strengthen visitor trust and zero-copy onboarding.
