# Devpost Submission Kit — Only These Seconds (V4)

**Project Name:** Only These Seconds  
**Demo Video (Public 1080p60, 80.93s):** https://youtu.be/Etsjn_bEENo  
**Tagline (<= 200 chars):** Underline the words that must stay together, and every participating editor gets the whole quote — or none of it. Runs across 3 origins + live Cutline interop + reload-safe write recovery.

**Try It Out Links:**
1. **Main Entry (Contributor Vault):** `https://only-these-seconds.web.app/`
2. **Partner 1 (Harborlight Community Radio):** `https://yusufnik.github.io/only-these-seconds/`
3. **Partner 2 (Northquay Podcast Syndicate):** `https://northquay-podcast.firebaseapp.com/`
4. **Standalone Community Crash Lab (`oaw-write-witness`):** `https://only-these-seconds.web.app/witness-lab/`
5. **Open-Source Repository (Apache-2.0):** `https://github.com/YusufNik/only-these-seconds`

**Built With:** `open-agentic-web`, `neuro-san`, `cruse`, `mozilla-otari`, `javascript`, `web-audio-api`, `web-crypto`, `indexeddb`, `firebase-hosting`, `github-pages`, `cloud-run`, `node.js`

---

## Key Points to Put in Your Own Words on Devpost

### Inspiration
*"I do **not** support closing our school."* Remove **210 milliseconds** — the single word **"not"** — and the exact same recording says *"I do support closing our school."* Ordinary audio tools work for the editor, not the person being quoted. On the Open Agentic Web, a speaker's browser can keep the original recording local, inspect every participating editor's proposed cut plan before approving delivery, block any edit that splits a protected sentence, collaborate with another team's agent to trim only the silences instead, and verify cryptographically that each publisher saved exactly one copy of what was approved.

### What It Does (3 Plain Steps, Zero Jargon)
1. **What I said (stays in your browser):** Hear *"I do **not** support closing our school."* side-by-side with the 210 ms missing-word cut. Underline any sentence to **Keep whole** (must appear as one intact, bit-identical interval or be omitted entirely) or **Cut out** (physically removed from exported WAV bytes with zero hidden file tags). Also works on **any local WAV/MP3/M4A/OGG/WebM recording** you drop in (`0` uploads).
2. **Who wants to use it? (3 independent origins + live external Connections Map interop):**
   - **Harborlight Community Radio** (`yusufnik.github.io/only-these-seconds`, 5-second slot) proposes a draft that drops `"not"` → **Blocked locally in code**.
   - **Northquay Podcast Syndicate** (`northquay-podcast.firebaseapp.com`, 8-second chapter) fits whole at Revision 2 — and switching it live to **Revision 3** adds a 4.5-second headline clip that splits the quote and cryptographically refuses stale Revision 2 approvals.
   - **Real cross-team interop with [Cutline](https://creator-studio-pi-three.vercel.app/) & [Agent Customs](https://montbaga.github.io/agent-customs/):** With visitor consent, the browser sends **only numeric line timings** (`{duration_seconds: 8.0, lines: [{start: 1.5, end: 3.8}, {start: 6.5, end: 7.75}]}` — zero words, zero audio) to Cutline's live `suggest_trims` bridge. Cutline trims `3.90 s` of pauses, our engine rebuilds the **4.10-second** radio clip locally, re-verifies every PCM sample of `"I do not support closing our school."`, and Harborlight flips to **Ready**.
3. **What did they actually receive? (Reusable `oaw-write-witness` recovery):**
   - Approve delivery in each publisher's own top-level window (`handoff.html`).
   - Toggle **"Simulate lost reply"** and press **F5** to reload. Send stays locked across reloads; one read-only status check verifies the publisher's ECDSA P-256 signed receipt (`1 saved · 0 duplicates`).

### Community Building Blocks Shared Back (Potential Impact)
1. **`oaw-write-witness` (`packages/oaw-write-witness/`, Apache-2.0):** Zero-dependency browser ES module, `<oaw-write-witness>` Web Component, Node 22+ CLI (`check --strict --sarif` + `deck`), GitHub Action (`action.yml`), and standalone Room-Booking Crash Lab (`/witness-lab/`).
2. **Reciprocal Stateless Public Bridge (`check_quote_plan`, `callerOrigins: ["*"]`):** Any agentic website can call `https://only-these-seconds.web.app/narrator_vault` to verify whether proposed edit intervals preserve protected quotes (`intact` / `omitted` / `split`) without seeing any audio.
3. **Reproducible Benchmarks (`docs/BENCHMARK_PAPER.md`):** 10,000/10,000 privacy & 10,000/10,000 protected-quote adversarial trials (`1.21 GB` WAV verified, `0` leaked samples vs. `73.22%` naive leakage); 1,000/1,000 real-baseline fault trials (`163` naive / `327` client-only / `1,000` Write Witness); 480-site ecosystem survey (`77.8%` lack idempotency, `86.1%` lack signed receipts); 93/93 automated tests.

### Verified Live Security & Conformance Proof (All 3 Origins)
- **Official Stage 1 (`conformance/check_site.mjs`, headless Chrome):** `PASS` on Origin A, Origin B, and Origin C (`S1..R1` + `P1..P6`).
- **Live Cross-Origin Federation (`check_partner.mjs`):** `OK` across all 5 live edges (`A→B`, `A→C`, `A→Cutline`, `A→Agent Customs`, `Cutline→A`).
- **AgentGuard (`--depth 1 --policy strict --redteam`):** `100 (A+) Direct · 100 (A+) Effective · 6/6 (100%) Red-Team · ALLOW` on all 3 live HTTPS origins.
- **Agent Customs (`--strict`):** `CLEARED` (`16/16` Origin A, `15/15` Origin B, `15/15` Origin C).
- **`oaw-write-witness check --strict`:** `CLEARED` (`8/8 PASS, 0 WARN, 0 FAIL`) on all 3 live HTTPS origins.
- **Live E2E & Privacy:** `0` browser console/page errors across all 4 live pages; `0` HTTP/HTTPS requests during local BYO WAV/MP3 import.
- **Honest Limits:** Fictional school vote and publishers; synthetic default demo voice (or bring your own local recording); browser-local IndexedDB ledgers; protects participating workflows before delivery only (cannot control later copies or judge wider editorial context). Open PR `cognizant-ai-labs/agentic-web#526`.

### Mozilla Otari Feedback Note (Required Devpost Field)
> Integrating Mozilla Otari (`alibaba/qwen3.8-flash` via both our capped publisher-funded Cloud Run proxy and direct browser **Connect with Otari** PKCE OAuth) ran our multi-origin Neuro SAN tool calls and CRUSE cards reliably. **Concrete improvement:** adding least-privilege OAuth `scope` narrowing (e.g. `scope=models:invoke` instead of workspace-wide sandbox/MCP scopes on the consent screen) plus automatic US/EU region routing so static sites need only a single "Connect with Otari" button would make visitor onboarding smoother and easier to trust.
