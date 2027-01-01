# Community Slack Post & Reciprocal Interop Invites

Use this in `#open-agentic-web-challenge` once ready (and ping Cutline's author & Monty Bagati directly if appropriate — genuine technical feedback, zero spam):

---

**Draft 1 — Main `#open-agentic-web-challenge` Showcase + Interop Invite**

> Built **Only These Seconds** — a browser-local audio quotation guard across three independent HTTPS origins, now live with **real cross-team interop with Cutline and Agent Customs**:
>
> **Try the 5-second proof:** https://only-these-seconds.web.app/
> - Hear *"I do **not** support closing our school."* (`2.30 s`) vs the proposed 5-second radio cut that drops `"not"` (`2.09 s`) — same voice, opposite vote.
> - Mark a sentence **Keep whole or leave out** (or drop in your own WAV/MP3 locally with zero uploads).
> - Your browser checks two independent publishers (`yusufnik.github.io/only-these-seconds` & `northquay-podcast.firebaseapp.com`), blocks the broken radio cut locally, asks live **Cutline** (`creator-studio-pi-three.vercel.app`) to trim *only the silence* (sending numeric line timings only — zero words, zero audio, inspected live by **Agent Customs**), and rebuilds an intact `4.10 s` broadcast WAV.
> - Approve in Harborlight's window with **Simulate lost reply** + hit **F5 reload**: `Send` stays locked, and one status check verifies Harborlight's signed receipt (`1 copy · 0 duplicates`).
>
> **Two open building blocks any OAW builder can call or drop in today:**
> 1. **Stateless public bridge (`check_quote_plan`, `callerOrigins: ["*"]`):** Any media/creator/editing agent (looking at you, Cutline!) can pass `{ protectedIntervals, proposedClips, sampleRate }` to `https://only-these-seconds.web.app/narrator_vault` to verify whether a trim splits a protected sentence — zero private data, `check_partner.mjs` verified.
> 2. **`oaw-write-witness` (zero-dep ES module + CLI + GitHub Action):** Guard Spec §3.1 unknown-outcome writes against duplicate commits on reload/timeout — try the interactive crash lab at https://only-these-seconds.web.app/witness-lab/ or audit any site with `npx oaw-write-witness check <url> --strict`.
>
> Live checks: Stage 1 `check_site.mjs` PASS (all 3 origins) · AgentGuard `100 (A+)` direct & depth-1 strict · Agent Customs `CLEARED` (16/16, 15/15, 15/15) · Apache-2.0: https://github.com/YusufNik/only-these-seconds
>
> Happy to test reciprocal calls with any other media, journalism, or creator agents on the Connections Map!

---

**Draft 2 — Short Direct Note to Cutline's Author (Reciprocal Connections Map Edge!)**

> Hey! Really loved **Cutline** (`creator-studio-pi-three.vercel.app/cutline_studio`) — we just wired **Only These Seconds** (`https://only-these-seconds.web.app/`) to call your live `suggest_trims` tool!
>
> When a radio edit cuts the word *"not"* out of *"I do not support closing our school."* to fit a 5-second slot, our browser sends Cutline **only** the numeric timestamps (`duration_seconds: 8.0, lines: [{start: 1.5, end: 3.8}, {start: 6.5, end: 7.75}]` — zero words, zero audio), applies your returned pause trims locally, and keeps the sentence whole at `4.10 s`.
>
> We also exposed a stateless public read action `check_quote_plan` (`callerOrigins: ["*"]`) on `https://only-these-seconds.web.app/narrator_vault` — if you ever want Cutline to verify that a trim plan won't split a protected line, it's live and passes `check_partner.mjs` from `https://creator-studio-pi-three.vercel.app`!
>
> (Also heads-up while integrating: Agent Customs flags Cutline's `brand_liaison` agent with a secondary inspection hold for `S-TRIFECTA`/`S-FORWARD` — our consent flow handles it cleanly, just sharing in case useful!)
