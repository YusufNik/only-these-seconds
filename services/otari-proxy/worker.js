// SPDX-License-Identifier: Apache-2.0
// Hardened Cloudflare Worker publisher-funded Otari proxy for Only These Seconds (MVP Profile 0.3 §4).
// Zero external dependencies; free-tier safe (100,000 req/day, £0.00 card spend).

const ALLOWED_MODELS = new Set(["alibaba/qwen3.8-flash"]);
const ALLOWED_ORIGINS = new Set([
  "https://only-these-seconds.web.app",
  "https://yusufnik.github.io",
  "https://northquay-podcast.firebaseapp.com",
]);
const MAX_BODY_BYTES = 49152;
const MAX_TOKENS = 512;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_REQ_PER_WINDOW = 20;

const ipBuckets = new Map();
let dayKey = new Date().toISOString().slice(0, 10);
let dailyCount = 0;

function cors(req) {
  const origin = req.headers.get("Origin");
  const h = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
    "X-Content-Type-Options": "nosniff",
  };
  h["Access-Control-Allow-Origin"] =
    origin && ALLOWED_ORIGINS.has(origin) ? origin : "https://only-these-seconds.web.app";
  return h;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = cors(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (request.method === "GET" && (url.pathname === "/v1/health" || url.pathname === "/health")) {
      return new Response(
        JSON.stringify({
          ok: true,
          publisher_funded: true,
          models: [...ALLOWED_MODELS],
          keyConfigured: Boolean(env.OTARI_API_KEY),
        }),
        { status: 200, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } },
      );
    }

    if (request.method === "GET" && url.pathname === "/v1/models") {
      return new Response(
        JSON.stringify({
          object: "list",
          data: [...ALLOWED_MODELS].map((id) => ({ id, object: "model", owned_by: "otari" })),
        }),
        { status: 200, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } },
      );
    }

    if (request.method === "POST" && url.pathname === "/v1/chat/completions") {
      if (request.headers.get("Authorization")) {
        return new Response(
          "Do not send a personal API key to this site's free router. Personal keys go directly to your chosen provider.",
          { status: 400, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } },
        );
      }
      const origin = request.headers.get("Origin");
      if (origin && !ALLOWED_ORIGINS.has(origin)) {
        return new Response("Origin not permitted on this site's free model router.", {
          status: 403,
          headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
        });
      }
      if (!env.OTARI_API_KEY) {
        return new Response(
          "Free chat is temporarily unavailable. Add your own key in AI model settings or use the interactive page controls.",
          { status: 503, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } },
        );
      }

      const today = new Date().toISOString().slice(0, 10);
      if (today !== dayKey) {
        dayKey = today;
        dailyCount = 0;
        ipBuckets.clear();
      }
      const maxDaily = Number(env.MAX_DAILY_REQUESTS || 600);
      if (dailyCount >= maxDaily) {
        return new Response(
          "Today's free chat allowance on this site is used up. Add your own key in AI model settings to keep going.",
          { status: 429, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } },
        );
      }

      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const now = Date.now();
      const hits = (ipBuckets.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
      if (hits.length >= MAX_REQ_PER_WINDOW) {
        return new Response(
          "You reached the 10-minute free chat limit on this site. Wait a few minutes or add your own key in AI model settings.",
          { status: 429, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } },
        );
      }
      hits.push(now);
      ipBuckets.set(ip, hits);
      dailyCount += 1;

      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
        return new Response("Request body exceeds the 48 KiB free router limit.", {
          status: 413,
          headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
        });
      }

      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        return new Response("Invalid JSON request body.", {
          status: 400,
          headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
        });
      }

      const model = typeof payload?.model === "string" ? payload.model.trim() : "";
      if (!ALLOWED_MODELS.has(model) || !Array.isArray(payload?.messages)) {
        return new Response(`Model "${model}" is not allowed on this free router.`, {
          status: 400,
          headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
        });
      }

      const forwarded = {
        ...payload,
        model,
        max_tokens: Math.min(
          Number.isFinite(Number(payload.max_tokens)) && Number(payload.max_tokens) > 0
            ? Math.floor(Number(payload.max_tokens))
            : MAX_TOKENS,
          MAX_TOKENS,
        ),
      };

      const upstreamBase = (env.OTARI_UPSTREAM_BASE || "https://api.otari.ai/api/v1").replace(/\/$/, "");
      const upstream = await fetch(`${upstreamBase}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${env.OTARI_API_KEY}`,
        },
        body: JSON.stringify(forwarded),
      });

      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          ...headers,
          "Content-Type": upstream.headers.get("Content-Type") || "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    return new Response("Not found.", {
      status: 404,
      headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
    });
  },
};
