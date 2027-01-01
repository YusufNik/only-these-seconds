# Only These Seconds

**One word flips *my vote*.**

> *Underline the words that must stay together, and every participating editor gets the whole quote — or none of it.*

Built for the [Cognizant Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/) on **MVP Profile 0.3** (Apache-2.0 · zero third-party trackers · works with or without an API key).

---

## The problem in five seconds

A parent records an 8-second statement before a school-board vote:

> **What she said:** *"I do **not** support closing our school. ... Keep it open."*  
> **Proposed 5-second radio edit:** *"I do **[CUT]** support closing our school."*

Same voice. Same recording. Removing **210 milliseconds** (`10,080` samples) flips her vote completely.

Ordinary audio tools edit for the publisher, not the speaker. **Only These Seconds** puts the boundary in the speaker's own browser before a single audio byte leaves her device:

1. **What I said (stays local):** Underline any sentence to **Keep whole** (must appear as one complete, sample-identical interval or be omitted entirely) or **Cut out** (physically excised from exported WAV bytes with `0` leftover hidden tags). Works on the demo recording or **any local WAV/MP3/M4A/OGG/WebM you drop in (`0` uploads)**.
2. **Who wants to use it? (three independent websites + live Cutline interop):**
   - **Harborlight Community Radio** (`yusufnik.github.io/only-these-seconds`, 5-second slot) proposes an edit that cuts `"not"` → **Blocked locally in code**.
   - **Northquay Podcast Syndicate** (`northquay-podcast.firebaseapp.com`, 8-second chapter) fits intact at Revision 2 — and if it publishes **Revision 3** (adding a 4.5-second headline clip that splits the quote), stale Revision 2 approvals are cryptographically refused.
   - **Live external partner — [Cutline](https://creator-studio-pi-three.vercel.app/) (Connections Map):** With your consent, your browser sends **only numeric line timings** (`{duration_seconds: 8.0, lines: [{start: 1.5, end: 3.8}, {start: 6.5, end: 7.75}]}` — zero words, zero audio) to Cutline's `suggest_trims` bridge. Cutline trims `3.90 s` of silence, your browser rebuilds the **4.10-second** radio clip locally, re-verifies every PCM sample of `"I do not support closing our school."` bit-for-bit, and Harborlight flips to **Ready**.
3. **What did they actually receive? (Write Witness crash recovery):**
   - Approve and send cleared clips in each publisher's own top-level window.
   - Turn on **"Simulate lost reply"** and press **F5** to reload. Send stays locked so nothing can save twice; one read-only status check verifies the publisher's ECDSA P-256 signed receipt (**1 copy saved · 0 duplicates · exact approved audio**).

---

## Live sites & community building blocks

| Site / Package | Independent Host | Live Links |
|---|---|---|
| **Contributor Vault (main entry)** | Firebase Hosting (`web.app`) | **https://only-these-seconds.web.app/** · [`agent-manifest.json`](https://only-these-seconds.web.app/agent-manifest.json) · [`narrator_vault.network.json`](https://only-these-seconds.web.app/narrator_vault.network.json) · [`agent-card.json`](https://only-these-seconds.web.app/.well-known/agent-card.json) |
| **Harborlight Community Radio (partner)** | GitHub Pages (`github.io`) | **https://yusufnik.github.io/only-these-seconds/** · [`agent-manifest.json`](https://yusufnik.github.io/only-these-seconds/agent-manifest.json) · [`harborlight_studio.network.json`](https://yusufnik.github.io/only-these-seconds/harborlight_studio.network.json) |
| **Northquay Podcast Syndicate (partner)** | Independent Firebase site (`firebaseapp.com`) | **https://northquay-podcast.firebaseapp.com/** · [`agent-manifest.json`](https://northquay-podcast.firebaseapp.com/agent-manifest.json) · [`northquay_syndicate.network.json`](https://northquay-podcast.firebaseapp.com/northquay_syndicate.network.json) |
| **Live external Connections Map peers** | Cross-team open web | Calls **[Cutline](https://creator-studio-pi-three.vercel.app/)** (`suggest_trims`, timings only) and **[Agent Customs](https://montbaga.github.io/agent-customs/)** (pre-flight inspection) after consent |
| **Reciprocal public bridge (`callerOrigins: ["*"]`)** | Open to any agentic site | `check_quote_plan` (stateless interval check: `intact` / `omitted` / `split`) & `get_vault_public_terms` — zero private audio |
| **Reusable community package (`oaw-write-witness`)** | ES Module · CLI · SARIF · GitHub Action | [`packages/oaw-write-witness/`](packages/oaw-write-witness/README.md) · Live standalone Crash Lab: **https://only-these-seconds.web.app/witness-lab/** |
| **Ecosystem discovery** | Directory & NANDA Index | NANDA Index registered (3 origins) · Directory listing PR [`cognizant-ai-labs/agentic-web#526`](https://github.com/cognizant-ai-labs/agentic-web/pull/526) |

---

## Try it in 60 seconds (no API key needed)

1. Open **https://only-these-seconds.web.app/** and click **▶ Hear both · 5 seconds** to hear *"I do **not** support closing our school."* vs. the 210 ms cut *"I do support closing our school."*
2. Scroll to **2. Who wants to use it?**, click **Check both editors**, and approve the consent card to read live cut plans from Harborlight Radio and Northquay Podcast.
3. Click **Trim the pauses with Cutline** and approve sending **only the two numeric line timings** (zero words, zero audio). Listen to the repaired **4.10 s** radio clip with your sentence intact.
4. Scroll to **3. What did they actually receive?**, send to Harborlight Radio (or Northquay Podcast), tick **Simulate lost reply**, reload the page (**F5**), and click **Check what Harborlight saved** to verify the signed receipt (`1 saved · 0 duplicates`).
5. Expand **Use your own recording** to test any local WAV/MP3/M4A/OGG/WebM with `0` uploads, or open **AI Assistant** to chat with the 2-agent Neuro SAN network (supports free capped site chat when enabled, Connect with Otari, OpenRouter, or BYOK).

---

## Verified benchmarks & test suite

All benchmarks run locally with **Node.js 22+ and zero API keys** ([`docs/BENCHMARK_PAPER.md`](docs/BENCHMARK_PAPER.md), raw artifacts in [`benchmarks/results/`](benchmarks/results/)):

| Verification | Command | Result |
|---|---|---|
| **Automated Node 22/24 test suite** | `node --test "site-a/tests/*.test.mjs" "site-b/tests/*.test.mjs" "site-c/tests/*.test.mjs" "packages/oaw-write-witness/tests/*.test.mjs" "services/otari-proxy/proxy.test.mjs"` | **93 / 93 PASS** (`0` failures, `0` skips) |
| **10,000-trial PCM & Protected-Quote Fuzzer** | `node benchmarks/fuzz-10k-edl.mjs` | **10,000 / 10,000** privacy trials (`1.21 GB` WAV verified, `0` leaked samples vs. `73.22%` naive leakage) · **10,000 / 10,000** quote attacks blocked across 10 classes (`missing_not`, 1-sample cut, edge clip, repeat, reversal, caption tamper/drift, 1-bit PCM flip, pitch shift) · **2,000 / 2,000** malformed plans rejected |
| **1,000-trial Real-Baseline Fault Matrix** | `node benchmarks/fault-1k-witness.mjs` | Real executed baselines against drop/reload/quota/concurrency/stale/tamper faults: Naive retry **163 / 1,000** safe (`319` duplicates, `169` orphans) · Client-only lock **327 / 1,000** safe (`149` duplicates, `169` orphans) · **OAW Write Witness: 1,000 / 1,000 safe (`0` duplicates, `0` orphans, `0` false unlocks)** |
| **480-site Read-Only OAW Ecosystem Survey** | `node benchmarks/survey-485-oaw-sites.mjs` | **`77.8%`** (`252/324`) of write-capable public OAW sites lack declared idempotency/versioning; **`86.1%`** (`279/324`) lack signed receipts |
| **Write Witness CLI `--strict` & Fault Deck** | `node packages/oaw-write-witness/bin/oaw-write-witness.mjs check site-a --strict` | **CLEARED `8/8`** on all 3 origins + **`11/11`** fault deck |

---

## Honest limits

1. **Participating workflows only:** Only These Seconds checks edits before a speaker approves delivery to participating websites. It cannot erase recordings already broadcast, prevent a recipient from editing a file after download, or evaluate surrounding editorial framing.
2. **Fictional demo scenario & synthetic fixture voice:** The Oakridge school-board statement, Harborlight Radio, and Northquay Podcast are fictional demos. The default voice clip is synthetic (48 kHz mono PCM); visitors can drop in their own real audio locally with zero uploads.
3. **Browser-local storage scope:** Publisher receipts and atomic commits are stored in each publisher origin's first-party IndexedDB (no backend database). Atomicity applies within each publisher's own storage transaction, not as a distributed cross-domain two-phase commit.
4. **External partner availability:** Calling live **Cutline** depends on `https://creator-studio-pi-three.vercel.app/` being reachable; if unavailable, the page says so honestly and offers a clearly labelled local pause-trim option instead of silently substituting it.
5. **AI assistant privacy note:** Page editing and waveform controls never leave the browser. When you chat with the **AI Assistant**, your chat messages and tool results go to the LLM router you select (either this site's capped free Otari proxy or your own BYOK provider). Sensitive/withdrawn sentences and raw audio bytes are never sent to AI tools.

---

## Local development & reproduction

Requires **Node.js 22+** (and a sibling clone of `https://github.com/cognizant-ai-labs/agentic-web` at `../agentic-web` for `build_network.mjs` / `serve_site.mjs` / `check_site.mjs`):

```bash
# Build all 3 origins for local loopback testing (127.0.0.1:8080, localhost:8081, [::1]:8082)
node scripts/build-all.mjs --env local

# Serve the three distinct local origins
node ../agentic-web/skills/agentify-website/scripts/serve_site.mjs site-a --port 8080 --open-as 127.0.0.1
node ../agentic-web/skills/agentify-website/scripts/serve_site.mjs site-b --port 8081 --open-as localhost
node ../agentic-web/skills/agentify-website/scripts/serve_site.mjs site-c --port 8082 --open-as [::1]

# Run all 93 automated tests
node --test "site-a/tests/*.test.mjs" "site-b/tests/*.test.mjs" "site-c/tests/*.test.mjs" "packages/oaw-write-witness/tests/*.test.mjs" "services/otari-proxy/proxy.test.mjs"

# Run official Stage 1 conformance check on the live HTTPS origins
node ../agentic-web/conformance/check_site.mjs https://only-these-seconds.web.app/
node ../agentic-web/conformance/check_site.mjs https://yusufnik.github.io/only-these-seconds/
node ../agentic-web/conformance/check_site.mjs https://northquay-podcast.firebaseapp.com/
```

## License

Apache-2.0 — see [`LICENSE`](LICENSE). Includes unmodified Cognizant `agentify-website` browser runtime (Apache-2.0) and self-hosted [Agent Customs](https://github.com/montbaga/agent-customs) (Apache-2.0).
