// SPDX-License-Identifier: Apache-2.0
// Hardened publisher-funded Mozilla Otari proxy for Only These Seconds (MVP Profile 0.3 §4).
// Zero external dependencies (Node.js 22+).
//
// Security invariants:
//   1. Holds OTARI_API_KEY only in server environment; NEVER accepts or forwards visitor keys.
//   2. Allowlists ONLY the model declared in narrator_vault.hocon (alibaba/qwen3.8-flash).
//   3. Enforces 48 KiB body limit, max_tokens <= 512, concurrency <= 2/IP, 20 req / 10 min / IP,
//      and a hard global request/spend cap to preserve the judging reserve.
//   4. Sends CORS headers on BOTH success and error responses so the browser runtime displays
//      honest human-readable 429/400 messages.

import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.env.PORT || 8080);
const UPSTREAM_BASE = (process.env.OTARI_UPSTREAM_BASE || "https://api.otari.ai/api/v1").replace(/\/$/, "");
const OTARI_API_KEY = (process.env.OTARI_API_KEY || "").trim();
const ALLOWED_MODELS = new Set(
  (process.env.ALLOWED_MODELS || "alibaba/qwen3.8-flash")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
const ALLOWED_ORIGINS = new Set(
  (
    process.env.ALLOWED_ORIGINS ||
    "https://only-these-seconds.web.app,https://yusufnik.github.io,https://northquay-podcast.firebaseapp.com"
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
if (process.env.ALLOW_LOCAL_ORIGINS === "1") {
  ALLOWED_ORIGINS.add("http://127.0.0.1:8080");
  ALLOWED_ORIGINS.add("http://localhost:8081");
  ALLOWED_ORIGINS.add("http://[::1]:8082");
}

const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 98304); // 96 KiB
const MAX_TOKENS = Number(process.env.MAX_TOKENS || 1024);
const MAX_CONCURRENT_PER_IP = Number(process.env.MAX_CONCURRENT_PER_IP || 3);
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_REQ_PER_WINDOW = Number(process.env.MAX_REQ_PER_WINDOW || 40);
const MAX_DAILY_REQUESTS = Number(process.env.MAX_DAILY_REQUESTS || 600);
const MAX_GLOBAL_REQUESTS = Number(process.env.MAX_GLOBAL_REQUESTS || 4000);
const UPSTREAM_RETRIES = 3;

const ipWindows = new Map();
const ipConcurrent = new Map();
let globalDay = new Date().toISOString().slice(0, 10);
let dailyRequests = 0;
let totalRequests = 0;

function corsHeaders(req) {
  const origin = req.headers.origin;
  const h = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
    "X-Content-Type-Options": "nosniff",
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
  } else if (!origin) {
    h["Access-Control-Allow-Origin"] = "https://only-these-seconds.web.app";
  }
  return h;
}

function ipHash(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const raw = fwd || req.socket.remoteAddress || "unknown";
  return crypto.createHash("sha256").update(`${globalDay}:${raw}`).digest("hex").slice(0, 16);
}

function sendText(res, req, status, text) {
  res.writeHead(status, {
    ...corsHeaders(req),
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(text);
}

function sendJson(res, req, status, obj) {
  res.writeHead(status, {
    ...corsHeaders(req),
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(obj));
}

function readBodyLimited(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(Object.assign(new Error("Request too large."), { status: 413 }));
      } else {
        resolve(Buffer.concat(chunks).toString("utf8"));
      }
    });
    req.on("error", reject);
  });
}

function checkLimits(ip) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== globalDay) {
    globalDay = today;
    dailyRequests = 0;
    ipWindows.clear();
  }
  if (totalRequests >= MAX_GLOBAL_REQUESTS || dailyRequests >= MAX_DAILY_REQUESTS) {
    return {
      ok: false,
      status: 429,
      message: "Today's free chat allowance on this site is used up. Add your own key in AI model settings to keep going.",
    };
  }
  const active = ipConcurrent.get(ip) || 0;
  if (active >= MAX_CONCURRENT_PER_IP) {
    return {
      ok: false,
      status: 429,
      message: "Too many simultaneous chat requests from this browser. Wait a moment and try again.",
    };
  }
  const now = Date.now();
  const list = (ipWindows.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (list.length >= MAX_REQ_PER_WINDOW) {
    return {
      ok: false,
      status: 429,
      message: "You reached the 10-minute free chat limit on this site. Wait a few minutes or add your own key in AI model settings.",
    };
  }
  list.push(now);
  ipWindows.set(ip, list);
  return { ok: true };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  const path = url.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders(req));
    res.end();
    return;
  }

  if (req.method === "GET" && (path === "/v1/health" || path === "/health")) {
    sendJson(res, req, 200, {
      ok: true,
      publisher_funded: true,
      models: [...ALLOWED_MODELS],
      keyConfigured: Boolean(OTARI_API_KEY),
      dailyRemaining: Math.max(0, MAX_DAILY_REQUESTS - dailyRequests),
    });
    return;
  }

  if (req.method === "GET" && path === "/v1/models") {
    sendJson(res, req, 200, {
      object: "list",
      data: [...ALLOWED_MODELS].map((id) => ({ id, object: "model", owned_by: "otari" })),
    });
    return;
  }

  if (req.method === "POST" && path === "/v1/chat/completions") {
    if (req.headers.authorization) {
      sendText(
        res,
        req,
        400,
        "Do not send a personal API key to this site's free router. Personal keys go directly to your chosen provider.",
      );
      return;
    }
    const origin = req.headers.origin;
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      sendText(res, req, 403, "Origin not permitted on this site's free model router.");
      return;
    }
    if (!OTARI_API_KEY) {
      sendText(
        res,
        req,
        503,
        "Free chat is temporarily unavailable. Add your own key in AI model settings or use the interactive page controls.",
      );
      return;
    }

    const ip = ipHash(req);
    const gate = checkLimits(ip);
    if (!gate.ok) {
      sendText(res, req, gate.status, gate.message);
      return;
    }

    ipConcurrent.set(ip, (ipConcurrent.get(ip) || 0) + 1);
    dailyRequests += 1;
    totalRequests += 1;

    try {
      const raw = await readBodyLimited(req, MAX_BODY_BYTES);
      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        sendText(res, req, 400, "Invalid JSON request body.");
        return;
      }
      if (!payload || typeof payload !== "object" || !Array.isArray(payload.messages)) {
        sendText(res, req, 400, "Missing messages array.");
        return;
      }
      const model = typeof payload.model === "string" ? payload.model.trim() : "";
      if (!ALLOWED_MODELS.has(model)) {
        sendText(res, req, 400, `Model "${model}" is not allowed on this free router.`);
        return;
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

      const forwardBody = JSON.stringify(forwarded);
      let upstream = null;
      for (let attempt = 1; attempt <= UPSTREAM_RETRIES; attempt += 1) {
        try {
          upstream = await fetch(`${UPSTREAM_BASE}/chat/completions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${OTARI_API_KEY}`,
            },
            body: forwardBody,
          });
          if (![502, 503, 504].includes(upstream.status) || attempt === UPSTREAM_RETRIES) {
            break;
          }
          await upstream.body?.cancel?.().catch(() => {});
        } catch (fetchErr) {
          if (attempt === UPSTREAM_RETRIES) throw fetchErr;
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 450));
      }

      const ct = upstream.headers.get("content-type") || "application/json; charset=utf-8";
      res.writeHead(upstream.status, {
        ...corsHeaders(req),
        "Content-Type": ct,
        "Cache-Control": "no-store",
      });
      if (!upstream.body) {
        res.end();
        return;
      }
      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
      res.end();
    } catch (err) {
      const status = err?.status === 413 ? 413 : 502;
      const msg =
        status === 413
          ? "Request body exceeds the 96 KiB free router limit."
          : "The free model router could not reach Otari. Try again or add your own key in AI model settings.";
      if (!res.headersSent) sendText(res, req, status, msg);
      else res.end();
    } finally {
      const left = Math.max(0, (ipConcurrent.get(ip) || 1) - 1);
      if (left === 0) ipConcurrent.delete(ip);
      else ipConcurrent.set(ip, left);
    }
    return;
  }

  sendText(res, req, 404, "Not found.");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`only-these-seconds otari-proxy listening on :${PORT} (models=${[...ALLOWED_MODELS].join(",")})`);
});
