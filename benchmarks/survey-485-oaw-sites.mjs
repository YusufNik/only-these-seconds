#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// STRICTLY READ-ONLY Empirical Ecosystem Survey of all public websites listed in
// cognizant-ai-labs/agentic-web/docs/agentic_websites.md.
// Sends ZERO writes, ZERO mutations, ZERO model calls — ONLY bounded HTTPS GET requests
// for public agent-manifest.json and declared *.network.json files.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const DIR_FILE = path.resolve(REPO_ROOT, "..", "agentic-web", "docs", "agentic_websites.md");
const OUT_DIR = path.join(__dirname, "results");
fs.mkdirSync(OUT_DIR, { recursive: true });

const TIMEOUT_MS = 6500;
const CONCURRENCY = 16;

function parseDirectorySites(mdText) {
  const rows = [];
  const seen = new Set();
  for (const line of mdText.split(/\r?\n/)) {
    if (!line.startsWith("|https://")) continue;
    const cols = line.split("|").map((c) => c.trim());
    if (cols.length < 6) continue;
    const url = cols[1];
    const name = cols[2];
    const desc = cols[3];
    const author = cols[4];
    if (!url.startsWith("https://") || seen.has(url)) continue;
    seen.add(url);
    rows.push({ url, name, desc, author });
  }
  return rows;
}

async function fetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: ctrl.signal,
      headers: { Accept: "application/json, text/plain;q=0.9" },
    });
    if (!res.ok) return { ok: false, status: res.status };
    const text = await res.text();
    if (text.length > 1_500_000) return { ok: false, status: 413, reason: "too_large" };
    return { ok: true, status: res.status, json: JSON.parse(text), rawBytes: text.length };
  } catch (err) {
    return { ok: false, status: 0, reason: err?.name === "AbortError" ? "timeout" : "network_or_parse_error" };
  } finally {
    clearTimeout(timer);
  }
}

function resolveRelative(baseUrl, rel) {
  try {
    const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
    return new URL(rel, base).href;
  } catch {
    return null;
  }
}

async function auditSiteReadOnly(entry) {
  const base = entry.url.endsWith("/") ? entry.url : `${entry.url}/`;
  const manifestUrl = new URL("agent-manifest.json", base).href;
  const mf = await fetchJson(manifestUrl);
  if (!mf.ok || !mf.json || typeof mf.json !== "object") {
    return {
      url: entry.url,
      name: entry.name,
      reachable: false,
      manifestStatus: mf.status,
      reason: mf.reason || `http_${mf.status}`,
    };
  }

  const m = mf.json;
  const peers = Array.isArray(m.allowed_peers) ? m.allowed_peers : [];
  const networks = Array.isArray(m.networks) ? m.networks : [];
  const agentTools = Array.isArray(m.actions?.agentTools) ? m.actions.agentTools : [];
  const declaredToolNames = agentTools.map((t) => (typeof t === "string" ? t : t?.name || "")).filter(Boolean);

  // Inspect first declared network JSON (read-only) for instructions & write/recovery signals
  let netReachable = false;
  let agentCount = 0;
  let instructionCorpus = "";
  let partnerToolCount = 0;
  let hasSlyDataRules = false;
  let usesCruse = false;

  if (networks.length > 0) {
    const netPath = networks[0].path || (networks[0].name ? `${networks[0].name}.network.json` : null);
    const netUrl = netPath ? resolveRelative(base, netPath) : null;
    if (netUrl) {
      const nf = await fetchJson(netUrl);
      if (nf.ok && nf.json && Array.isArray(nf.json.tools)) {
        netReachable = true;
        agentCount = nf.json.tools.length;
        if (nf.json.commondefs) instructionCorpus += "\n" + JSON.stringify(nf.json.commondefs);
        for (const t of nf.json.tools) {
          if (typeof t.instructions === "string") instructionCorpus += "\n" + t.instructions;
          if (Array.isArray(t.tools)) {
            for (const dep of t.tools) {
              if (typeof dep === "string" && dep.startsWith("https://")) partnerToolCount++;
            }
          }
          if (t.allow && (t.allow.to_downstream || t.allow.to_upstream || t.allow.from_downstream)) {
            hasSlyDataRules = true;
          }
          if (t.display_as || (typeof t.instructions === "string" && /\bcruse\b|render_cruse/i.test(t.instructions))) {
            usesCruse = true;
          }
        }
      }
    }
  }

  // Classify public write/irreversible declarations conservatively from tool names & instructions
  const writePattern = /(place_order|submit|create_|book_|reserve|commit|record_|accept|publish|confirm_|checkout|pay|transfer|send_|delete_|cancel_|revoke|seal|prepare_release|save_|write_|update_|register_)/i;
  const writeTools = declaredToolNames.filter((n) => writePattern.test(n));
  const mentionsIrreversible = /\birreversible\b|cannot be undone|can't be undone|confirm before/i.test(instructionCorpus);
  const mentionsIdempotency = /\bidempoten|expectedVersion|expected_version|optimistic lock|stale version|duplicate/i.test(instructionCorpus);
  const mentionsUnknownOutcome = /\bunknown[- ]outcome|lost reply|lost acknowledgement|reconcil|blind retry|do not retry|never retry/i.test(instructionCorpus);
  const mentionsSignedReceipt = /\bECDSA|P-256|ES256|signed receipt|hash chain|tamper-evident/i.test(instructionCorpus + " " + entry.desc);

  return {
    url: entry.url,
    name: entry.name,
    reachable: true,
    netReachable,
    agentCount,
    allowedPeerCount: peers.length,
    partnerToolCount,
    declaredToolCount: declaredToolNames.length,
    likelyWriteToolCount: writeTools.length,
    likelyHasWrites: writeTools.length > 0 || mentionsIrreversible,
    mentionsIrreversible,
    mentionsIdempotency,
    mentionsUnknownOutcome,
    mentionsSignedReceipt,
    hasSlyDataRules,
    usesCruse,
    peerPolicyMode: m.peer_policy?.mode || "unspecified",
    mockFlag: Boolean(m.llm_router?.mock),
  };
}

async function main() {
  const md = fs.readFileSync(DIR_FILE, "utf8");
  const sites = parseDirectorySites(md);
  console.log(`Parsed ${sites.length} unique HTTPS sites from docs/agentic_websites.md. Running strictly read-only survey...`);

  const t0 = performance.now();
  const results = new Array(sites.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= sites.length) break;
      results[idx] = await auditSiteReadOnly(sites[idx]);
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  const elapsedSec = Number(((performance.now() - t0) / 1000).toFixed(1));

  const reachable = results.filter((r) => r.reachable);
  const netReachable = reachable.filter((r) => r.netReachable);
  const withPeers = reachable.filter((r) => r.allowedPeerCount > 0 || r.partnerToolCount > 0);
  const withWrites = netReachable.filter((r) => r.likelyHasWrites);
  const withWritesAndIdem = withWrites.filter((r) => r.mentionsIdempotency);
  const withWritesAndUnknown = withWrites.filter((r) => r.mentionsUnknownOutcome);
  const withWritesAndBoth = withWrites.filter((r) => r.mentionsIdempotency && r.mentionsUnknownOutcome);
  const withWritesAndReceipt = withWrites.filter((r) => r.mentionsSignedReceipt);
  const withCrossOriginWrites = withWrites.filter((r) => r.allowedPeerCount > 0 || r.partnerToolCount > 0);
  const withCrossOriginWritesAndBoth = withCrossOriginWrites.filter((r) => r.mentionsIdempotency && r.mentionsUnknownOutcome);

  const summary = {
    survey: "oaw-public-directory-readonly-write-safety-survey/v1",
    generatedAt: new Date().toISOString(),
    sourceDirectory: "cognizant-ai-labs/agentic-web/docs/agentic_websites.md",
    methodology: "Strictly read-only GET of public agent-manifest.json and first declared network JSON (zero writes, zero model calls). Heuristic classification of declared write/irreversible actions and recovery language in public agent instructions; public manifests alone cannot certify runtime transactional atomicity.",
    elapsedSec,
    counts: {
      totalListedHttpsSites: sites.length,
      manifestReachable: reachable.length,
      manifestUnreachableOrNonStandard: sites.length - reachable.length,
      networkJsonReachable: netReachable.length,
      sitesWithCrossOriginPeers: withPeers.length,
      sitesWithDeclaredWritesOrIrreversible: withWrites.length,
      writeSitesMentioningIdempotencyOrVersion: withWritesAndIdem.length,
      writeSitesMentioningUnknownOutcomeOrNoBlindRetry: withWritesAndUnknown.length,
      writeSitesMentioningBothIdempotencyAndUnknownOutcome: withWritesAndBoth.length,
      writeSitesMentioningSignedReceipts: withWritesAndReceipt.length,
      crossOriginWriteSites: withCrossOriginWrites.length,
      crossOriginWriteSitesMentioningBothControls: withCrossOriginWritesAndBoth.length,
    },
    percentagesOfWriteSites: withWrites.length > 0 ? {
      idempotencyMentionedPct: Number(((withWritesAndIdem.length / withWrites.length) * 100).toFixed(1)),
      unknownOutcomeMentionedPct: Number(((withWritesAndUnknown.length / withWrites.length) * 100).toFixed(1)),
      bothControlsMentionedPct: Number(((withWritesAndBoth.length / withWrites.length) * 100).toFixed(1)),
      missingUnknownOutcomeGuidancePct: Number((((withWrites.length - withWritesAndUnknown.length) / withWrites.length) * 100).toFixed(1)),
    } : {},
    sitesMentioningBothControls: withWritesAndBoth.map((r) => ({ name: r.name, url: r.url })),
  };

  fs.writeFileSync(path.join(OUT_DIR, "oaw-ecosystem-survey-summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");
  fs.writeFileSync(path.join(OUT_DIR, "oaw-ecosystem-survey-raw.json"), JSON.stringify(results, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
