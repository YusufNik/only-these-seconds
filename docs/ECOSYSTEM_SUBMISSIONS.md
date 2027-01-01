# Ecosystem Registrations & Community Directory PR Payloads

All live endpoints below are verified HTTP 200 with `Access-Control-Allow-Origin: *`, Official Stage 1 `conformance/check_site.mjs` **PASS**, Agent Customs `--strict` **CLEARED**, and AgentGuard **100 (A+) Effective / 6/6 Red-Team**.

---

## 1. `cognizant-ai-labs/agentic-web` — `docs/agentic_websites.md` Directory PR (SUBMITTED)

- **Pull Request:** `https://github.com/cognizant-ai-labs/agentic-web/pull/526`

```markdown
|https://only-these-seconds.web.app/|Only These Seconds| Oral-history consent vault where a narrator keeps a 48 kHz master recording locally, withdraws a single sentence across every derivative studio cut (excising exact PCM samples and stripping all RIFF metadata), repairs shortened broadcast slots with CRUSE, and delivers cleared WAVs to an independent studio origin behind reload-safe ECDSA P-256 write locks (`oaw-write-witness`) and self-hosted Agent Customs. Zero-key workbench works immediately; live chat supports Connect with Otari, OpenRouter, and BYOK. Open source (Apache-2.0): https://github.com/YusufNik/only-these-seconds| YusufNik | [Link](https://only-these-seconds.web.app/narrator_vault.network.json) |
|https://yusufnik.github.io/only-these-seconds/|Harborlight Community Radio Studio (Only These Seconds peer)| Independent community radio producer origin publishing 48 kHz edit decision lists and broadcast release terms via a strictly read-only bridge (`get_cut_plan`, `get_release_terms`), plus a top-level sealed handoff window that independently verifies WAV/WebVTT SHA-256 digests and commits at most once into first-party IndexedDB with ECDSA P-256 receipts. Open source (Apache-2.0): https://github.com/YusufNik/only-these-seconds| YusufNik | [Link](https://yusufnik.github.io/only-these-seconds/harborlight_studio.network.json) |
```

---

## 2. NANDA Index Registration (REGISTERED — HTTP 201)

Registered both live A2A Agent Cards on `https://nest.projectnanda.org/api/agents`:
- **Origin A (`only-these-seconds-narrator-vault`):** `insertedId: 6b373b6d46cbd7aee63daafa` · `facts_url: https://only-these-seconds.web.app/.well-known/agent-card.json`
- **Origin B (`harborlight-community-radio-studio`):** `insertedId: 6b373b6e46cbd7aee63daafb` · `facts_url: https://yusufnik.github.io/only-these-seconds/.well-known/agent-card.json`

## 3. A2A & Discovery Endpoints

Both origins publish standard `/.well-known/agent-card.json` (A2A), `/.well-known/nsdeploy.json`, `/.well-known/nsdeploy-agent.json`, and signed ECDSA P-256 `/.well-known/agentguard-attestation.json`:

- **Origin A (Narrator Vault):**
  - Site URL: `https://only-these-seconds.web.app/`
  - Manifest: `https://only-these-seconds.web.app/agent-manifest.json`
  - Network: `https://only-these-seconds.web.app/narrator_vault.network.json`
  - A2A Agent Card: `https://only-these-seconds.web.app/.well-known/agent-card.json`
  - AgentGuard Attestation: `https://only-these-seconds.web.app/.well-known/agentguard-attestation.json`
- **Origin B (Harborlight Community Radio Studio):**
  - Site URL: `https://yusufnik.github.io/only-these-seconds/`
  - Manifest: `https://yusufnik.github.io/only-these-seconds/agent-manifest.json`
  - Network: `https://yusufnik.github.io/only-these-seconds/harborlight_studio.network.json`
  - A2A Agent Card: `https://yusufnik.github.io/only-these-seconds/.well-known/agent-card.json`
  - AgentGuard Attestation: `https://yusufnik.github.io/only-these-seconds/.well-known/agentguard-attestation.json`

### Suggested NANDA Index Metadata Payload
```json
{
  "agent_id": "only-these-seconds-narrator-vault",
  "name": "Only These Seconds — Narrator Oral-History Consent Vault",
  "endpoint": "https://only-these-seconds.web.app/",
  "agent_card_url": "https://only-these-seconds.web.app/.well-known/agent-card.json",
  "manifest_url": "https://only-these-seconds.web.app/agent-manifest.json",
  "protocol": "open-agentic-web-mvp-0.3",
  "peer_agents": [
    "https://yusufnik.github.io/only-these-seconds/.well-known/agent-card.json"
  ],
  "license": "Apache-2.0",
  "repository": "https://github.com/YusufNik/only-these-seconds"
}
```
