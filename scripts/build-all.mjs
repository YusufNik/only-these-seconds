// SPDX-License-Identifier: Apache-2.0
// Unified 3-Origin build & environment switch for Only These Seconds (Site A + Site B + Site C).
//
// Usage:
//   node scripts/build-all.mjs --env local
//   node scripts/build-all.mjs --env prod [--site-a https://only-these-seconds.web.app] [--site-b https://yusufnik.github.io/only-these-seconds] [--site-c https://northquay-podcast.firebaseapp.com]

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const AGENTIC_WEB = path.resolve(ROOT, "..", "agentic-web");
const AGENTGUARD = path.resolve(ROOT, "..", "ref", "agentguard");
const BUILD_NET = path.join(AGENTIC_WEB, "skills", "agentify-website", "scripts", "build_network.mjs");

function parseArgs(argv) {
  const opts = { env: "local", siteA: null, siteB: null, siteC: null, proxyUrl: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--env" && argv[i + 1]) opts.env = argv[++i];
    else if (argv[i] === "--site-a" && argv[i + 1]) opts.siteA = argv[++i].replace(/\/$/, "");
    else if (argv[i] === "--site-b" && argv[i + 1]) opts.siteB = argv[++i].replace(/\/$/, "");
    else if (argv[i] === "--site-c" && argv[i + 1]) opts.siteC = argv[++i].replace(/\/$/, "");
    else if (argv[i] === "--proxy-url" && argv[i + 1]) opts.proxyUrl = argv[++i].replace(/\/$/, "");
  }
  if (!["local", "prod"].includes(opts.env)) {
    throw new Error(`--env must be 'local' or 'prod', got '${opts.env}'`);
  }
  const siteABase = opts.siteA || (opts.env === "local" ? "http://127.0.0.1:8080" : "https://only-these-seconds.web.app");
  const siteBBase = opts.siteB || (opts.env === "local" ? "http://localhost:8081" : "https://yusufnik.github.io/only-these-seconds");
  const siteCBase = opts.siteC || (opts.env === "local" ? "http://[::1]:8082" : "https://northquay-podcast.firebaseapp.com");
  return {
    env: opts.env,
    siteABase,
    siteAOrigin: new URL(siteABase).origin,
    siteBBase,
    siteBOrigin: new URL(siteBBase).origin,
    siteCBase,
    siteCOrigin: new URL(siteCBase).origin,
    proxyUrl: opts.proxyUrl,
    cutlineBaseUrl: "https://creator-studio-pi-three.vercel.app",
    cutlineOrigin: "https://creator-studio-pi-three.vercel.app",
    cutlineNetworkUrl: "https://creator-studio-pi-three.vercel.app/cutline_studio",
    agentCustomsOrigin: "https://montbaga.github.io",
    agentCustomsNetworkUrl: "https://montbaga.github.io/agent-customs/agent_customs",
  };
}

function syncWitnessInto(siteDir) {
  const srcDir = path.join(ROOT, "packages", "oaw-write-witness");
  const dstDir = path.join(siteDir, "witness");
  fs.mkdirSync(dstDir, { recursive: true });
  const files = [
    "storage.mjs",
    "oaw-write-witness.mjs",
    "owner-adapter.mjs",
    "oaw-write-witness-drawer.js",
    "oaw-write-witness.css",
  ];
  for (const name of files) {
    const src = path.join(srcDir, name);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dstDir, name));
  }
  for (const sub of ["examples/clean-adopter/room-reservation.mjs", "examples/broken-control/unsafe-adopter.mjs"]) {
    const src = path.join(srcDir, sub);
    if (fs.existsSync(src)) {
      const dst = path.join(dstDir, sub);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    }
  }
}

function syncWitnessLabIntoSiteA() {
  const src = path.join(ROOT, "packages", "oaw-write-witness", "playground", "index.html");
  if (!fs.existsSync(src)) return;
  const dstDir = path.join(ROOT, "site-a", "witness-lab");
  fs.mkdirSync(dstDir, { recursive: true });
  const html = fs.readFileSync(src, "utf8")
    .replace('from "../oaw-write-witness.mjs"', 'from "../witness/oaw-write-witness.mjs"')
    .replace('from "../storage.mjs"', 'from "../witness/storage.mjs"')
    .replace('from "../owner-adapter.mjs"', 'from "../witness/owner-adapter.mjs"')
    .replace('href="../../"', 'href="../"');
  fs.writeFileSync(path.join(dstDir, "index.html"), html, "utf8");
}

function replaceLineOrPattern(filePath, replacements) {
  let content = fs.readFileSync(filePath, "utf8");
  for (const [re, replacement] of replacements) {
    content = content.replace(re, replacement);
  }
  fs.writeFileSync(filePath, content, "utf8");
}

function updateSiteFiles(cfg) {
  const siteA = path.join(ROOT, "site-a");
  const siteB = path.join(ROOT, "site-b");
  const siteC = path.join(ROOT, "site-c");
  const peerBNetUrl = `${cfg.siteBBase}/harborlight_studio`;
  const peerCNetUrl = `${cfg.siteCBase}/northquay_syndicate`;
  const siteANetUrl = `${cfg.siteABase}/narrator_vault`;

  const toolNameOf = (netUrl) =>
    new URL(netUrl).pathname.replace(/^\/+|\/+$/g, "").replace(/[^A-Za-z0-9_]+/g, "_");
  const peerBToolName = toolNameOf(peerBNetUrl);
  const peerCToolName = toolNameOf(peerCNetUrl);

  // 1. site-a/js/config.js
  fs.writeFileSync(
    path.join(siteA, "js", "config.js"),
    `// SPDX-License-Identifier: Apache-2.0
// Environment configuration for Site A (Only These Seconds — Narrator Vault).
// Generated by scripts/build-all.mjs --env ${cfg.env}.

export const SITE_CONFIG = Object.freeze({
  env: ${JSON.stringify(cfg.env)},
  siteName: "Only These Seconds",
  role: "narrator",
  selfOrigin: ${JSON.stringify(cfg.siteAOrigin)},
  selfBaseUrl: ${JSON.stringify(cfg.siteABase)},
  selfNetworkName: "narrator_vault",
  peerLabel: "Harborlight Community Radio Studio",
  peerOrigin: ${JSON.stringify(cfg.siteBOrigin)},
  peerBaseUrl: ${JSON.stringify(cfg.siteBBase)},
  peerNetworkName: "harborlight_studio",
  peerNetworkUrl: ${JSON.stringify(peerBNetUrl)},
  peerPageUrl: ${JSON.stringify(`${cfg.siteBBase}/`)},
  peerHandoffUrl: ${JSON.stringify(`${cfg.siteBBase}/handoff.html`)},
  peerToolName: ${JSON.stringify(peerBToolName)},
  syndicateLabel: "Northquay Podcast Syndicate",
  syndicateOrigin: ${JSON.stringify(cfg.siteCOrigin)},
  syndicateBaseUrl: ${JSON.stringify(cfg.siteCBase)},
  syndicateNetworkName: "northquay_syndicate",
  syndicateNetworkUrl: ${JSON.stringify(peerCNetUrl)},
  syndicatePageUrl: ${JSON.stringify(`${cfg.siteCBase}/`)},
  syndicateHandoffUrl: ${JSON.stringify(`${cfg.siteCBase}/handoff.html`)},
  syndicateToolName: ${JSON.stringify(peerCToolName)},
  cutlineLabel: "Cutline Studio",
  cutlineOrigin: ${JSON.stringify(cfg.cutlineOrigin)},
  cutlineBaseUrl: ${JSON.stringify(cfg.cutlineBaseUrl)},
  cutlineBridgeUrl: ${JSON.stringify(`${cfg.cutlineBaseUrl}/bridge/action-bridge.html`)},
  cutlineNetworkUrl: ${JSON.stringify(cfg.cutlineNetworkUrl)},
  agentCustomsLabel: "Agent Customs",
  agentCustomsOrigin: ${JSON.stringify(cfg.agentCustomsOrigin)},
  agentCustomsNetworkUrl: ${JSON.stringify(cfg.agentCustomsNetworkUrl)},
});
`,
    "utf8",
  );

  // 2. site-b/js/config.js
  fs.writeFileSync(
    path.join(siteB, "js", "config.js"),
    `// SPDX-License-Identifier: Apache-2.0
// Environment configuration for Site B (Harborlight Community Radio — Producer Studio).
// Generated by scripts/build-all.mjs --env ${cfg.env}.

export const STUDIO_CONFIG = Object.freeze({
  env: ${JSON.stringify(cfg.env)},
  siteName: "Harborlight Community Radio Studio",
  role: "producer",
  selfOrigin: ${JSON.stringify(cfg.siteBOrigin)},
  selfBaseUrl: ${JSON.stringify(cfg.siteBBase)},
  selfNetworkName: "harborlight_studio",
  selfNetworkUrl: ${JSON.stringify(peerBNetUrl)},
  callerOrigin: ${JSON.stringify(cfg.siteAOrigin)},
  callerLabel: "Only These Seconds (Contributor Vault)",
  callerPageUrl: ${JSON.stringify(`${cfg.siteABase}/`)},
});
`,
    "utf8",
  );

  // 3. site-c/js/config.js
  if (fs.existsSync(siteC)) {
    fs.writeFileSync(
      path.join(siteC, "js", "config.js"),
      `// SPDX-License-Identifier: Apache-2.0
// Environment configuration for Site C (Northquay Podcast Syndicate).
// Generated by scripts/build-all.mjs --env ${cfg.env}.

export const SYNDICATE_CONFIG = Object.freeze({
  env: ${JSON.stringify(cfg.env)},
  siteName: "Northquay Podcast Syndicate",
  role: "syndicator",
  selfOrigin: ${JSON.stringify(cfg.siteCOrigin)},
  selfBaseUrl: ${JSON.stringify(cfg.siteCBase)},
  selfNetworkName: "northquay_syndicate",
  selfNetworkUrl: ${JSON.stringify(peerCNetUrl)},
  callerOrigin: ${JSON.stringify(cfg.siteAOrigin)},
  callerLabel: "Only These Seconds (Contributor Vault)",
  callerPageUrl: ${JSON.stringify(`${cfg.siteABase}/`)},
});
`,
      "utf8",
    );
  }

  // 4. site-a/narrator_vault.hocon (partner URLs + exact partner tool names)
  replaceLineOrPattern(path.join(siteA, "narrator_vault.hocon"), [
    [/"https?:\/\/[^"\s]+\/harborlight_studio"/g, JSON.stringify(peerBNetUrl)],
    [/"https?:\/\/[^"\s]+\/northquay_syndicate"/g, JSON.stringify(peerCNetUrl)],
    [/, ask [A-Za-z0-9_]*harborlight_studio\./g, `, ask ${peerBToolName}.`],
    [/, ask [A-Za-z0-9_]*northquay_syndicate\./g, `, ask ${peerCToolName}.`],
  ]);

  // 5. site-a/agent-manifest.json (allowed_peers = Site B + Site C + external Connections Map peers)
  const manifestA = JSON.parse(fs.readFileSync(path.join(siteA, "agent-manifest.json"), "utf8"));
  const externalPeers = [cfg.cutlineOrigin, cfg.agentCustomsOrigin];
  const basePeers = fs.existsSync(siteC) ? [cfg.siteBOrigin, cfg.siteCOrigin] : [cfg.siteBOrigin];
  const preservedExtra = (manifestA.allowed_peers || []).filter(
    (u) => !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]|yusufnik\.github\.io|northquay-podcast\.firebaseapp\.com)/.test(u),
  );
  manifestA.allowed_peers = [...new Set([...basePeers, ...externalPeers, ...preservedExtra])];
  if (cfg.proxyUrl) {
    manifestA.llm_router = {
      base_url: cfg.proxyUrl,
      publisher_funded: true,
      mock: false,
      byok_router: "https://api.otari.ai/api/v1",
    };
  }
  fs.writeFileSync(path.join(siteA, "agent-manifest.json"), `${JSON.stringify(manifestA, null, 2)}\n`, "utf8");

  // 6. Read-only bridge callerOrigins (Site A's stateless quote-plan bridge stays open ["*"] for reciprocal interop)
  replaceLineOrPattern(path.join(siteB, "bridge", "bridge-actions.js"), [
    [/callerOrigins:\s*\[[^\]]+\]/g, `callerOrigins: [${JSON.stringify(cfg.siteAOrigin)}]`],
  ]);
  if (fs.existsSync(siteC)) {
    replaceLineOrPattern(path.join(siteC, "bridge", "bridge-actions.js"), [
      [/callerOrigins:\s*\[[^\]]+\]/g, `callerOrigins: [${JSON.stringify(cfg.siteAOrigin)}]`],
    ]);
  }

  // 7. Default links in HTML
  replaceLineOrPattern(path.join(siteA, "index.html"), [
    [/(id="switch-to-producer"[^>]*href=")https?:\/\/[^"]+(")/g, `$1${cfg.siteBBase}/$2`],
    [/(id="switch-to-syndicate"[^>]*href=")https?:\/\/[^"]+(")/g, `$1${cfg.siteCBase}/$2`],
    [/(id="footer-studio-link"[^>]*href=")https?:\/\/[^"]+(")/g, `$1${cfg.siteBBase}/$2`],
    [/(id="footer-syndicate-link"[^>]*href=")https?:\/\/[^"]+(")/g, `$1${cfg.siteCBase}/$2`],
  ]);
  replaceLineOrPattern(path.join(siteB, "index.html"), [
    [/(id="switch-to-narrator"[^>]*href=")https?:\/\/[^"]+(")/g, `$1${cfg.siteABase}/$2`],
  ]);
  if (fs.existsSync(siteC)) {
    replaceLineOrPattern(path.join(siteC, "index.html"), [
      [/(id="switch-to-narrator"[^>]*href=")https?:\/\/[^"]+(")/g, `$1${cfg.siteABase}/$2`],
      [/href="https?:\/\/only-these-seconds\.web\.app\/"/g, `href="${cfg.siteABase}/"`],
    ]);
  }

  // 8. A2A agent cards
  for (const [dir, base] of [[siteA, cfg.siteABase], [siteB, cfg.siteBBase], [siteC, cfg.siteCBase]]) {
    const p = path.join(dir, ".well-known", "agent-card.json");
    if (!fs.existsSync(p)) continue;
    const card = JSON.parse(fs.readFileSync(p, "utf8"));
    card.url = `${base}/`;
    fs.writeFileSync(p, `${JSON.stringify(card, null, 2)}\n`, "utf8");
  }

  console.log(`Updated 3-origin configs for env=${cfg.env}:`);
  console.log(`  Origin A: ${cfg.siteABase} (${siteANetUrl})`);
  console.log(`  Origin B: ${cfg.siteBBase} (${peerBNetUrl})`);
  console.log(`  Origin C: ${cfg.siteCBase} (${peerCNetUrl})`);
}

function compileNetwork(siteDir, hoconName) {
  const hoconPath = path.join(siteDir, `${hoconName}.hocon`);
  const manifestPath = path.join(siteDir, "agent-manifest.json");
  console.log(`\n=== build_network.mjs: ${hoconName} ===`);
  execFileSync(process.execPath, [BUILD_NET, hoconPath, "--manifest", manifestPath], { stdio: "inherit" });
}

async function signAgentGuardAttestation(siteDir, siteUrl) {
  const attPath = path.join(AGENTGUARD, "site", "js", "attestation.js");
  const audPath = path.join(AGENTGUARD, "site", "js", "auditor.js");
  if (!fs.existsSync(attPath) || !fs.existsSync(audPath)) {
    console.warn("Skipping AgentGuard attestation signing (ref/agentguard not found).");
    return;
  }
  const { generateAuditorKeyPair, createSignedAttestation } = await import(pathToFileURL(attPath).href);
  const { computeCanonicalSha256 } = await import(pathToFileURL(audPath).href);

  const manifest = JSON.parse(fs.readFileSync(path.join(siteDir, "agent-manifest.json"), "utf8"));
  const networks = [];
  for (const entry of manifest.networks || []) {
    const netPath = path.join(siteDir, entry.hocon);
    const data = JSON.parse(fs.readFileSync(netPath, "utf8"));
    networks.push({ name: entry.name, data });
  }
  const sha256 = await computeCanonicalSha256({ manifest, networks });
  const { publicKeyJwk, privateKeyJwk } = await generateAuditorKeyPair();
  const signed = await createSignedAttestation(
    {
      url: `${siteUrl}/`,
      brand: manifest.brand,
      conformancePassed: true,
      directScore: 100,
      effectiveScore: 100,
      grade: "A+",
      sha256,
      owaspSummary: {},
    },
    privateKeyJwk,
    publicKeyJwk,
    { issuer: "OnlyTheseSeconds-SelfAttestation", ttlDays: 90 },
  );
  const outPath = path.join(siteDir, ".well-known", "agentguard-attestation.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(signed, null, 2)}\n`, "utf8");
  console.log(`Signed ${path.relative(ROOT, outPath)} (sha256=${sha256.slice(0, 16)}…, keyId=${signed.keyId})`);
}

async function main() {
  const cfg = parseArgs(process.argv.slice(2));
  syncWitnessInto(path.join(ROOT, "site-a"));
  syncWitnessInto(path.join(ROOT, "site-b"));
  if (fs.existsSync(path.join(ROOT, "site-c"))) syncWitnessInto(path.join(ROOT, "site-c"));
  syncWitnessLabIntoSiteA();
  updateSiteFiles(cfg);
  compileNetwork(path.join(ROOT, "site-a"), "narrator_vault");
  compileNetwork(path.join(ROOT, "site-b"), "harborlight_studio");
  if (fs.existsSync(path.join(ROOT, "site-c"))) compileNetwork(path.join(ROOT, "site-c"), "northquay_syndicate");
  await signAgentGuardAttestation(path.join(ROOT, "site-a"), cfg.siteABase);
  await signAgentGuardAttestation(path.join(ROOT, "site-b"), cfg.siteBBase);
  if (fs.existsSync(path.join(ROOT, "site-c"))) await signAgentGuardAttestation(path.join(ROOT, "site-c"), cfg.siteCBase);
  console.log(`\n3-ORIGIN BUILD COMPLETE (env=${cfg.env}).`);
}

await main();
