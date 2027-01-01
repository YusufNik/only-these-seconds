# Publisher-Funded Otari Proxy (`services/otari-proxy`)

Zero-dependency Node.js 22 HTTP proxy implementing Open Agentic Web MVP Profile 0.3 §4 ("Paying for visitors' model calls") so judges and visitors can run real live agent chats with zero API key, while personal BYOK keys continue going straight from the browser to `https://api.otari.ai/api/v1` (never touching this service).

## Guardrails
- Refuses any request carrying a visitor `Authorization` header (`400`).
- Allowlists only `alibaba/qwen3.8-flash`.
- Caps request body at `48 KiB`, output at `512` tokens, concurrency at `2` per IP, rate at `20` req / 10 min per IP, and hard daily/total request limits to protect the judging reserve.
- Sends strict CORS headers on both success and error responses.

## Deploy to Google Cloud Run (Always-Free Tier) + Firebase Hosting Rewrite
```bash
gcloud run deploy ots-otari-proxy \
  --source services/otari-proxy \
  --project only-these-seconds \
  --region us-central1 \
  --allow-unauthenticated \
  --max-instances 1 \
  --set-env-vars "OTARI_API_KEY=<YOUR_CAPPED_OTARI_KEY>,MAX_DAILY_REQUESTS=600,MAX_GLOBAL_REQUESTS=4000"
```
Then wire `/v1/**` in `firebase.json` to `run.serviceId: "ots-otari-proxy"`, and set `llm_router` in `site-a/agent-manifest.json`:
```json
"llm_router": {
  "base_url": "https://only-these-seconds.web.app/v1",
  "publisher_funded": true,
  "mock": false,
  "byok_router": "https://api.otari.ai/api/v1"
}
```
