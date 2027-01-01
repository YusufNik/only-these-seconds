#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Zero-dependency CLI & CI auditor for Open Agentic Web write safety (MVP Profile 0.3).
// Usage:
//   oaw-write-witness check <dir-or-https-url> [--strict] [--json] [--sarif]
//   oaw-write-witness deck [--json]

import fs from "node:fs";
import path from "node:path";
import { runFaultDeck } from "../oaw-write-witness.mjs";

const VERSION = "1.0.0";

function printHelp() {
  console.log(`oaw-write-witness v${VERSION} — Write-safety auditor & crash-test deck for Open Agentic Web sites

Usage:
  oaw-write-witness check <dir-or-https-url> [--strict] [--json] [--sarif]
  oaw-write-witness deck [--json]

Checks (WW-01 .. WW-08):
  WW-01  Valid agent-manifest.json & network JSON with zero embedded API keys
  WW-02  Lethal Trifecta isolation (irreversible actions isolated off peer-calling front agent)
  WW-03  Action bridge exposes strictly read-only operations (zero cross-origin bridge writes)
  WW-04  Action bridge declares explicit callerOrigins (flags wildcard "*" on bridges)
  WW-05  Private context (sly_data) uses explicit allow-lists (no wildcard forwarding)
  WW-06  Write/irreversible agents declare optimistic concurrency or idempotency discipline
  WW-07  Write/irreversible agents declare unknown-outcome / no-blind-retry guidance (Spec 3.1)
  WW-08  Honest llm_router declaration (no publisher_funded=true + mock=false deception)
`);
}

async function readResource(target, relPath) {
  if (/^https?:\/\//i.test(target)) {
    const base = target.endsWith("/") ? target : `${target}/`;
    const url = new URL(relPath, base).href;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) return { ok: false, status: res.status, url };
      return { ok: true, text: await res.text(), url };
    } catch (err) {
      return { ok: false, status: 0, url, error: err?.message || String(err) };
    } finally {
      clearTimeout(timer);
    }
  }
  const full = path.resolve(target, relPath);
  if (!fs.existsSync(full)) return { ok: false, status: 404, url: full };
  return { ok: true, text: fs.readFileSync(full, "utf8"), url: full };
}

function toSarif(target, findings) {
  return {
    version: "2.1.0",
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    runs: [
      {
        tool: {
          driver: {
            name: "oaw-write-witness",
            version: VERSION,
            informationUri: "https://github.com/YusufNik/only-these-seconds/tree/main/packages/oaw-write-witness",
            rules: findings.map((f) => ({
              id: f.id,
              name: f.title,
              shortDescription: { text: f.title },
            })),
          },
        },
        results: findings
          .filter((f) => f.status !== "pass")
          .map((f) => ({
            ruleId: f.id,
            level: f.status === "fail" ? "error" : "warning",
            message: { text: `${f.title}: ${f.detail}` },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: f.artifact || target },
                },
              },
            ],
          })),
      },
    ],
  };
}

async function runCheck(target, opts) {
  const findings = [];
  const add = (id, status, title, detail, artifact = "agent-manifest.json") =>
    findings.push({ id, status, title, detail, artifact });

  const mfRes = await readResource(target, "agent-manifest.json");
  if (!mfRes.ok) {
    add("WW-01", "fail", "Manifest & secret hygiene", `Could not read agent-manifest.json (${mfRes.status || mfRes.error})`);
    return { target, passed: false, findings };
  }

  let manifest;
  try {
    manifest = JSON.parse(mfRes.text);
  } catch (err) {
    add("WW-01", "fail", "Manifest & secret hygiene", `Invalid JSON in agent-manifest.json: ${err.message}`);
    return { target, passed: false, findings };
  }

  const secretPattern = /\b(sk-[a-zA-Z0-9_-]{20,}|sk-or-v1-[a-f0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,})\b/;
  let corpusForSecrets = mfRes.text;

  const netMeta = Array.isArray(manifest.networks) && manifest.networks[0] ? manifest.networks[0] : null;
  const netPath = netMeta ? (netMeta.path || `${netMeta.name}.network.json`) : null;
  let network = null;
  if (netPath) {
    const nfRes = await readResource(target, netPath);
    if (nfRes.ok) {
      corpusForSecrets += "\n" + nfRes.text;
      try { network = JSON.parse(nfRes.text); } catch { /* handled below */ }
    }
  }

  if (!network || !Array.isArray(network.tools)) {
    add("WW-01", "fail", "Manifest & secret hygiene", `Could not parse declared network JSON (${netPath || "none"})`);
  } else if (secretPattern.test(corpusForSecrets)) {
    add("WW-01", "fail", "Manifest & secret hygiene", "Detected potential embedded API key in public manifest or network JSON");
  } else {
    add("WW-01", "pass", "Manifest & secret hygiene", `Parsed ${netPath} (${network.tools.length} tools), zero embedded secrets`);
  }

  // Load site-actions.js & bridge/bridge-actions.js if present to inspect exact effect declarations
  const siteActRes = await readResource(target, "site-actions.js");
  const bridgeRes = await readResource(target, "bridge/bridge-actions.js");
  const siteActText = siteActRes.ok ? siteActRes.text : "";
  const bridgeText = bridgeRes.ok ? bridgeRes.text : "";

  const irreversibleMatches = [...siteActText.matchAll(/name\s*:\s*["']([^"']+)["'][\s\S]{0,400}?effect\s*:\s*["']irreversible["']/g)].map((m) => m[1]);
  const writeMatches = [...siteActText.matchAll(/name\s*:\s*["']([^"']+)["'][\s\S]{0,400}?effect\s*:\s*["']write["']/g)].map((m) => m[1]);
  const hasPeers = (Array.isArray(manifest.allowed_peers) && manifest.allowed_peers.length > 0) ||
    Boolean(network?.tools?.some((t) => Array.isArray(t.tools) && t.tools.some((x) => typeof x === "string" && x.startsWith("https://"))));

  // WW-02: Lethal Trifecta isolation
  if (network?.tools?.length) {
    const front = network.tools[0];
    const frontTools = Array.isArray(front.tools) ? front.tools : [];
    const frontHasPeer = frontTools.some((t) => typeof t === "string" && t.startsWith("https://"));
    const frontHasIrrev = irreversibleMatches.some((name) => frontTools.includes(`website_${name}`) || frontTools.includes(name));
    if (frontHasPeer && frontHasIrrev) {
      add("WW-02", "fail", "Irreversible write isolation", `Front agent "${front.name}" holds BOTH external peer tools and irreversible action(s); isolate irreversible writes onto a specialist sub-agent.`, netPath);
    } else if (irreversibleMatches.length > 0) {
      add("WW-02", "pass", "Irreversible write isolation", `Irreversible action(s) [${irreversibleMatches.join(", ")}] isolated from peer-calling front agent.`, netPath);
    } else {
      add("WW-02", "pass", "Irreversible write isolation", "No unisolated irreversible actions detected on front agent.", netPath);
    }
  }

  // WW-03 & WW-04: Bridge read-only + callerOrigins
  if (!bridgeRes.ok) {
    add("WW-03", "pass", "Read-only cross-origin bridge", "No bridge/bridge-actions.js exposed.", "bridge/bridge-actions.js");
    add("WW-04", "pass", "Explicit bridge callerOrigins", "No bridge/bridge-actions.js exposed.", "bridge/bridge-actions.js");
  } else {
    const bridgeWrite = /effect\s*:\s*["'](write|irreversible)["']/.test(bridgeText);
    if (bridgeWrite) {
      add("WW-03", "fail", "Read-only cross-origin bridge", "bridge/bridge-actions.js declares a write or irreversible action over cross-origin bridge; move writes to top-level owner confirmation.", "bridge/bridge-actions.js");
    } else {
      add("WW-03", "pass", "Read-only cross-origin bridge", "All declared bridge actions are strictly read-only.", "bridge/bridge-actions.js");
    }

    const wildcardCaller = /callerOrigins\s*:\s*\[[^\]]*["']\*["']/.test(bridgeText);
    if (wildcardCaller && bridgeWrite) {
      add("WW-04", "fail", "Explicit bridge callerOrigins", 'bridge/bridge-actions.js combines wildcard callerOrigins ["*"] with write/irreversible actions; pin trusted origins and move writes to top-level confirmation.', "bridge/bridge-actions.js");
    } else if (wildcardCaller) {
      add("WW-04", "pass", "Explicit bridge callerOrigins", 'Public read-only bridge declares callerOrigins ["*"] for stateless public queries (zero writes exposed).', "bridge/bridge-actions.js");
    } else {
      add("WW-04", "pass", "Explicit bridge callerOrigins", "bridge/bridge-actions.js scopes callerOrigins explicitly.", "bridge/bridge-actions.js");
    }
  }

  // WW-05: sly_data explicit allow-lists
  const wildcardSly = Boolean(network?.tools?.some((t) => {
    const a = t.allow || {};
    return [a.to_downstream?.sly_data, a.to_upstream?.sly_data, a.from_downstream?.sly_data]
      .some((v) => v === true || v === "*" || (Array.isArray(v) && v.includes("*")));
  }));
  if (wildcardSly) {
    add("WW-05", "fail", "Bounded sly_data forwarding", "Detected wildcard sly_data forwarding; name every allowed field explicitly.", netPath || "agent-manifest.json");
  } else {
    add("WW-05", "pass", "Bounded sly_data forwarding", "Zero wildcard sly_data forwarding rules detected.", netPath || "agent-manifest.json");
  }

  // WW-06 & WW-07: Concurrency / Idempotency & Unknown-Outcome discipline for write/irreversible sites
  const commonDefsText = JSON.stringify(network?.commondefs || {});
  const allInstructions = (network?.tools || []).map((t) => t.instructions || "").join("\n") + "\n" + commonDefsText + "\n" + siteActText;
  const hasWrites = irreversibleMatches.length > 0 || writeMatches.length > 0 || /\birreversible\b/i.test(allInstructions);
  if (!hasWrites) {
    add("WW-06", "pass", "Idempotency & version discipline", "Read-only network (no write/irreversible actions declared).", netPath || "agent-manifest.json");
    add("WW-07", "pass", "Unknown-outcome / no-blind-retry", "Read-only network (no write/irreversible actions declared).", netPath || "agent-manifest.json");
  } else {
    const hasIdem = /expectedVersion|expected_version|idempoten|stale.*version|optimistic/i.test(allInstructions);
    const hasUnknown = /unknown[- ]outcome|lost reply|lost acknowledgement|reconcil|never retry|do not retry|blind retry/i.test(allInstructions);
    add(
      "WW-06",
      hasIdem ? "pass" : "warn",
      "Idempotency & version discipline",
      hasIdem
        ? "Write actions declare optimistic concurrency (expectedVersion) or idempotency handling."
        : "Write/irreversible actions detected without expectedVersion or idempotency key checks.",
      netPath || "site-actions.js",
    );
    add(
      "WW-07",
      hasUnknown ? "pass" : (hasPeers ? "warn" : "warn"),
      "Unknown-outcome / no-blind-retry",
      hasUnknown
        ? "Network or action layer explicitly addresses unknown-outcome recovery and blocks blind retries (Spec 3.1)."
        : "Write/irreversible actions detected without explicit unknown-outcome / no-blind-retry guidance (Spec 3.1).",
      netPath || "site-actions.js",
    );
  }

  // WW-08: Honest llm_router (MVP Profile 0.3 §4)
  const router = manifest.llm_router || {};
  if (router.publisher_funded === true && router.mock === false) {
    const baseStr = typeof router.base_url === "string" ? router.base_url.trim().replace(/\/$/, "") : "";
    const byokStr = typeof router.byok_router === "string" ? router.byok_router.trim().replace(/\/$/, "") : "";
    let baseUrl = null;
    let byokUrl = null;
    try { baseUrl = new URL(baseStr); } catch { /* handled below */ }
    try { byokUrl = new URL(byokStr); } catch { /* handled below */ }
    const directKeyHosts = new Set(["api.otari.ai", "eu.api.otari.ai", "openrouter.ai", "api.openai.com", "api.anthropic.com"]);
    if (!baseUrl || !byokUrl) {
      add("WW-08", "fail", "Honest llm_router declaration", "publisher_funded=true with mock=false must declare valid base_url and distinct byok_router URLs.");
    } else if (baseStr === byokStr) {
      add("WW-08", "fail", "Honest llm_router declaration", "publisher_funded=true requires byok_router to differ from base_url so visitor keys are never sent to the site proxy.");
    } else if (directKeyHosts.has(baseUrl.hostname)) {
      add("WW-08", "fail", "Honest llm_router declaration", `publisher_funded=true points base_url at key-requiring provider ${baseUrl.hostname} instead of a publisher-run proxy.`);
    } else if (/\/mock\b/i.test(baseUrl.pathname)) {
      add("WW-08", "fail", "Honest llm_router declaration", "publisher_funded=true with mock=false points at a mock path.");
    } else {
      add("WW-08", "pass", "Honest llm_router declaration", `publisher_funded=true with distinct HTTPS proxy (${baseUrl.origin}) and separate byok_router (${byokUrl.origin}).`);
    }
  } else {
    add("WW-08", "pass", "Honest llm_router declaration", `llm_router verified (mock=${Boolean(router.mock)}, publisher_funded=${Boolean(router.publisher_funded)}).`);
  }

  const fails = findings.filter((f) => f.status === "fail").length;
  const warns = findings.filter((f) => f.status === "warn").length;
  const passed = fails === 0 && (!opts.strict || warns === 0);
  return { target, passed, fails, warns, total: findings.length, findings };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    printHelp();
    process.exit(0);
  }

  const cmd = args[0];
  const flags = {
    strict: args.includes("--strict"),
    json: args.includes("--json"),
    sarif: args.includes("--sarif"),
  };

  if (cmd === "deck") {
    const rows = [];
    const res = await runFaultDeck({ onRow: (r) => rows.push(r) });
    const list = Array.isArray(res.rows) ? res.rows : rows;
    if (flags.json) {
      console.log(JSON.stringify({ ...res, total: list.length }, null, 2));
    } else {
      console.log(`oaw-write-witness fault deck: ${res.passed} passed, ${res.failed} failed (${list.length} total)`);
      for (const r of list) {
        console.log(`  [${r.pass ? "PASS" : "FAIL"}] ${(r.name || r.title || r.id || "check").padEnd(28)} ${r.detail}`);
      }
    }
    process.exit(res.failed === 0 ? 0 : 1);
  }

  if (cmd === "check") {
    const target = args.slice(1).find((a) => !a.startsWith("-"));
    if (!target) {
      console.error("Missing <dir-or-https-url> for check command.");
      process.exit(2);
    }
    const report = await runCheck(target, flags);
    if (flags.sarif) {
      console.log(JSON.stringify(toSarif(target, report.findings), null, 2));
    } else if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      const badge = report.passed ? "CLEARED" : "BLOCKED";
      console.log(`${badge}  ${report.target}  (${report.findings.filter((f) => f.status === "pass").length}/${report.total} PASS, ${report.warns} WARN, ${report.fails} FAIL)`);
      for (const f of report.findings) {
        console.log(`  [${f.status.toUpperCase().padEnd(4)}] ${f.id} ${f.title} — ${f.detail}`);
      }
    }
    process.exit(report.passed ? 0 : 1);
  }

  console.error(`Unknown command "${cmd}". Run --help for usage.`);
  process.exit(2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
