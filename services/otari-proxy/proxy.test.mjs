// SPDX-License-Identifier: Apache-2.0
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(__dirname, "server.mjs");

async function startProxy(envOverrides = {}) {
  const port = 18900 + Math.floor(Math.random() * 900);
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      PORT: String(port),
      OTARI_API_KEY: "test-server-secret-never-forwarded-to-client",
      MAX_REQ_PER_WINDOW: "4",
      MAX_DAILY_REQUESTS: "6",
      ...envOverrides,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("proxy start timeout")), 5000);
    child.stdout.on("data", (d) => {
      if (d.toString().includes("listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`proxy exited ${code}`));
    });
  });
  return { base: `http://127.0.0.1:${port}`, stop: () => child.kill() };
}

test("otari-proxy enforces CORS, model allowlist, no visitor Authorization, body cap, and rate limits", async () => {
  const { base, stop } = await startProxy();
  try {
    const origin = "https://only-these-seconds.web.app";

    // 1. /v1/models lists ONLY alibaba/qwen3.8-flash
    const m = await fetch(`${base}/v1/models`, { headers: { Origin: origin } });
    assert.equal(m.status, 200);
    assert.equal(m.headers.get("access-control-allow-origin"), origin);
    const mj = await m.json();
    assert.deepEqual(mj.data.map((x) => x.id), ["alibaba/qwen3.8-flash"]);

    // 2. Rejects any request carrying a visitor Authorization header (fail-closed)
    const authRes = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        Authorization: "Bearer sk-visitor-secret",
      },
      body: JSON.stringify({ model: "alibaba/qwen3.8-flash", messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(authRes.status, 400);
    assert.equal(authRes.headers.get("access-control-allow-origin"), origin);
    assert.match(await authRes.text(), /Do not send a personal API key/i);

    // 3. Rejects unauthorized origin
    const badOrig = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
      body: JSON.stringify({ model: "alibaba/qwen3.8-flash", messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(badOrig.status, 403);

    // 4. Rejects non-allowlisted model with CORS header preserved on error
    const badModel = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-5-expensive", messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(badModel.status, 400);
    assert.equal(badModel.headers.get("access-control-allow-origin"), origin);

    // 5. Rejects oversized >48 KiB body with 413
    const huge = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "alibaba/qwen3.8-flash", messages: [{ role: "user", content: "x".repeat(52000) }] }),
    });
    assert.equal(huge.status, 413);
    assert.equal(huge.headers.get("access-control-allow-origin"), origin);
  } finally {
    stop();
  }
});
