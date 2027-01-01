# Devpost Submission Kit — Only These Seconds + OAW Write Witness (V3 Championship Release)

**Challenge:** Cognizant Open Agentic Web Challenge (Deadline: Mon 11 Jan 2027 16:00 UTC)  
**License:** Apache-2.0 · £0.00 Hosting · £0.00 Publisher Inference  
**Live Origin A (Narrator Vault):** `https://only-these-seconds.web.app/`  
**Live Origin B (Harborlight Community Radio Studio):** `https://yusufnik.github.io/only-these-seconds/`  
**Live Origin C (Northquay Podcast Syndicate):** `https://northquay-podcast.firebaseapp.com/`  
**Standalone OAW Write Witness Crash & Booking Lab:** `https://only-these-seconds.web.app/witness-lab/`  
**GitHub Repository:** `https://github.com/YusufNik/only-these-seconds`  
**Empirical Evaluation Paper:** [`docs/BENCHMARK_PAPER.md`](BENCHMARK_PAPER.md) (10,000 EDL fuzz · 1,000 fault trials · 480-site read-only OAW directory survey)  
**Official Directory & Discovery:** Merged in `cognizant-ai-labs/agentic-web/docs/agentic_websites.md` · Registered on **NANDA Index** (`only-these-seconds-narrator-vault`, `harborlight-community-radio-studio`, `northquay-podcast-syndicate`)

> **Important Devpost Rules Reminder:**
> 1. **Human Narration Required:** Upload your final **1080p60** video with **your own human voice** to **public YouTube** (under 2 minutes). See [`docs/VOICEOVER_TELEPROMPTER.md`](VOICEOVER_TELEPROMPTER.md) for the exact 184-word script and 1-command `mix_my_voice.py` RTX 3050 mastering workflow.
> 2. **Entrant-Written Text:** Personalize the Devpost project description below in your own words before clicking Submit.

---

## 1. Key Facts & Highlights to Include in Your Own Words

- **Project Title:** Only These Seconds (+ OAW Write Witness)
- **Tagline (<= 100 chars):** Federated multi-publisher audio consent across 3 origins + reload-safe OAW write locks
- **Built With:** `open-agentic-web`, `neuro-san`, `cruse`, `mozilla-otari`, `web-audio-api`, `web-crypto`, `indexeddb`, `web-components`, `firebase-hosting`, `github-pages`, `github-actions`, `sarif`

### Core Story & Technical Proof Points
1. **Unforgettable Real-World Problem (Oral History Association Ethics):** *"I gave them my story. I didn't give them my brother's."* Original 48 kHz recordings and sensitive transcript passages never leave the narrator's browser (even agent tool calls mask sensitive text locally).
2. **Real Bring-Your-Own-Audio Utility (`0` HTTP requests):** Any visitor can import their own WAV/MP3/M4A/OGG/WebM recording (+ optional `.vtt`/`.srt`), drag-select any sensitive span directly on the waveform, verify zero uploads, and download clean metadata-stripped WAV + remapped WebVTT locally.
3. **True Three-Origin Federation Across 3 Distinct Domains (`web.app` ↔ `github.io` ↔ `firebaseapp.com`):**
   - **Origin A (`only-these-seconds.web.app`):** 2-agent Neuro SAN vault (`narrator_concierge` + `rights_conflict_specialist`).
   - **Origin B (`yusufnik.github.io/only-these-seconds`):** Harborlight Radio (Documentary `26.72 s → 20.78 s`, Promo Trailer `10.83 s → 4.88 s`, repaired to `11.04 s` with Sentence 1) + single-transaction atomic receipt & WAV commit (`QuotaExceededError` rolls back cleanly to `0` receipts, `0` mutations).
   - **Origin C (`northquay-podcast.firebaseapp.com`):** Northquay Podcast Syndicate (Podcast Chapter `14.96 s → 9.02 s`, **conflicting exclusivity rule `NQ-POLICY-2026-v2` forbidding Sentence 1**, requiring Sentence 5 `13.90 s` instead, plus **live Revision 2 → Revision 3 switch** refusing stale Rev 2 approvals with signed receipts).
4. **Standalone Reusable Ecosystem Package (`packages/oaw-write-witness/`):**
   - Browser ES module + `<oaw-write-witness>` Shadow DOM Web Component, Node 22+ CLI (`oaw-write-witness check --strict --sarif` + `deck`), GitHub Action (`action.yml`), and live standalone Room-Booking Crash Lab (`/witness-lab/`).
5. **Reproducible Empirical Proof (`docs/BENCHMARK_PAPER.md`):**
   - **10,000 / 10,000** randomized PCM/EDL fuzz cases passed (`952 MB` exported WAV verified, `0` leaked samples, `2,000/2,000` adversarial EDLs blocked vs. `71.81%` leakage on naive baseline).
   - **1,000 / 1,000** randomized WebCrypto ECDSA P-256 fault trials passed (`0` duplicate mutations, `0` orphaned receipts, `0` false unlocks vs. `16.3%` naive retry & `32.7%` client-only lock).
   - **480-site read-only public OAW directory survey:** `77.8%` (`252/324`) of write-capable public sites lack declared idempotency/versioning; `86.1%` lack signed receipts.
6. **Verified Live Security & Conformance Across All 3 Origins:**
   - Official Stage 1 Conformance (`check_site.mjs`): **PASS** on Origins A, B, and C (`check_partner.mjs` **OK** on A→B and A→C).
   - AgentGuard (`--depth 1 --policy strict --min-score 95 --redteam`): **100 (A+) Effective & 6/6 Red-Team & ALLOW** on all 3 live origins.
   - Agent Customs `--strict`: **CLEARED** (`16/16`, `15/15`, `15/15`) on all 3 live origins.
   - OAW Write Witness CLI `--strict`: **CLEARED (`8/8`)** on all 3 live origins + **11/11** fault deck + **54/54** Node tests.

---

## 2. Mozilla Otari Feedback Note (Observed Live on `only-these-seconds.web.app` — Required Devpost Field)

> Integrating Hosted Otari (`https://api.otari.ai/api/v1`, `alibaba/qwen3.8-flash`, and one-click **Connect with Otari** PKCE OAuth) into our static multi-origin Neuro SAN sites worked cleanly over CORS with zero backend proxy, respected our visitor-chosen `$1` budget cap, and executed live cross-origin tool calls plus CRUSE cards reliably. **Concrete improvement:** adding least-privilege OAuth `scope` narrowing (e.g. `scope=models:invoke`) so static browser-only sites do not have to request workspace-wide *"Run code in the sandbox"* and *"Call MCP tools"* permissions on the Otari consent screen — plus automatic US/EU region discovery so static pages need a single *"Connect with Otari"* button instead of two regional buttons — would materially strengthen visitor trust and zero-copy onboarding.
