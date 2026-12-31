# Ecosystem Registrations & Community Directory PR Payloads

All live endpoints below are verified HTTP 200 with `Access-Control-Allow-Origin: *`, Official Stage 1 `conformance/check_site.mjs` **PASS**, Agent Customs `--strict` **CLEARED**, and AgentGuard **100 (A+) Effective / 6/6 Red-Team**.

---

## 1. `cognizant-ai-labs/agentic-web` — `docs/agentic_websites.md` Row Proposal

Ready to append to `docs/agentic_websites.md` in a PR to `cognizant-ai-labs/agentic-web`:

```markdown
| [Only These Seconds (Narrator Vault)](https://only-these-seconds.web.app/) | Oral-history narrator vault keeping 48 kHz master audio locally, excising withdrawn sentences across every studio cut, repairing shortened trailers with CRUSE, and reconciling cross-origin handoffs via `oaw-write-witness` + self-hosted Agent Customs. | [Harborlight Studio](https://yusufnik.github.io/only-these-seconds/) | [YusufNik/only-these-seconds](https://github.com/YusufNik/only-these-seconds) |
| [Harborlight Community Radio Studio](https://yusufnik.github.io/only-these-seconds/) | Independent community radio cut desk exposing read-only 48 kHz EDLs and release terms (`get_cut_plan`, `get_release_terms`) plus top-level SHA-256 verification & idempotent ECDSA P-256 IndexedDB acceptance. | — | [YusufNik/only-these-seconds](https://github.com/YusufNik/only-these-seconds) |
```

---

## 2. A2A & NANDA Index Discovery URLs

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
