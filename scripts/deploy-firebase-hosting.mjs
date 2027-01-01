// SPDX-License-Identifier: Apache-2.0
// Zero-dependency Firebase Hosting REST API v1beta1 deployer for Site A (Only These Seconds).
// Uses an OAuth2 access token from env FIREBASE_ACCESS_TOKEN (e.g., `gcloud auth print-access-token`).
//
// Usage:
//   FIREBASE_ACCESS_TOKEN=$(gcloud auth print-access-token) node scripts/deploy-firebase-hosting.mjs [--site only-these-seconds] [--dir site-a]

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = { site: "only-these-seconds", project: "only-these-seconds", dir: path.join(ROOT, "site-a") };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--site" && argv[i + 1]) opts.site = argv[++i];
    else if (argv[i] === "--project" && argv[i + 1]) opts.project = argv[++i];
    else if (argv[i] === "--dir" && argv[i + 1]) opts.dir = path.resolve(argv[++i]);
  }
  return opts;
}

function walkFiles(baseDir, currentDir = baseDir, acc = []) {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, entry.name);
    const rel = path.relative(baseDir, full).replace(/\\/g, "/");
    if (rel === "tests" || rel.startsWith("tests/")) continue;
    if (entry.name === ".DS_Store" || entry.name === "_headers") continue;
    if (entry.isDirectory()) {
      walkFiles(baseDir, full, acc);
    } else if (entry.isFile()) {
      acc.push({ full, urlPath: `/${rel}` });
    }
  }
  return acc;
}

async function apiJson(url, token, project, { method = "GET", body = null } = {}) {
  const headers = {
    Authorization: `Bearer ${token}`,
    "x-goog-user-project": project,
  };
  if (body !== null) headers["Content-Type"] = "application/json";
  const res = await fetch(url, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Firebase Hosting API ${method} ${url} failed (${res.status}): ${text}`);
  }
  return text ? JSON.parse(text) : {};
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const token = process.env.FIREBASE_ACCESS_TOKEN?.trim();
  if (!token) {
    throw new Error("Set FIREBASE_ACCESS_TOKEN (e.g., from `gcloud auth print-access-token`).");
  }

  const fbConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "firebase.json"), "utf8"));
  const hostingEntry = Array.isArray(fbConfig.hosting)
    ? fbConfig.hosting.find((h) => h.site === opts.site) || fbConfig.hosting[0]
    : fbConfig.hosting;
  const hostingHeaders = (hostingEntry?.headers || []).map((rule) => ({
    glob: rule.source,
    headers: Object.fromEntries((rule.headers || []).map((h) => [h.key, h.value])),
  }));

  const files = walkFiles(opts.dir);
  console.log(`Packing ${files.length} static files from ${opts.dir} for Firebase site "${opts.site}"...`);

  const hashToGzip = new Map();
  const pathToHash = {};
  for (const f of files) {
    const raw = fs.readFileSync(f.full);
    const gz = zlib.gzipSync(raw, { level: 9 });
    const sha256 = crypto.createHash("sha256").update(gz).digest("hex");
    pathToHash[f.urlPath] = sha256;
    hashToGzip.set(sha256, gz);
  }

  // 1. Create new Hosting version with exact custom CORS/CSP/security headers
  const version = await apiJson(
    `https://firebasehosting.googleapis.com/v1beta1/sites/${opts.site}/versions`,
    token,
    opts.project,
    {
      method: "POST",
      body: {
        config: {
          headers: hostingHeaders,
        },
      },
    },
  );
  const versionName = version.name;
  console.log(`Created version: ${versionName}`);

  // 2. Populate files manifest
  const populated = await apiJson(
    `https://firebasehosting.googleapis.com/v1beta1/${versionName}:populateFiles`,
    token,
    opts.project,
    {
      method: "POST",
      body: { files: pathToHash },
    },
  );

  const required = populated.uploadRequiredHashes || [];
  const uploadUrl = populated.uploadUrl;
  console.log(`Uploading ${required.length} changed gzipped blobs...`);

  for (const hash of required) {
    const gz = hashToGzip.get(hash);
    const upRes = await fetch(`${uploadUrl}/${hash}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
      },
      body: gz,
    });
    if (!upRes.ok) {
      throw new Error(`Upload failed for ${hash} (${upRes.status}): ${await upRes.text()}`);
    }
  }

  // 3. Finalize version
  await apiJson(
    `https://firebasehosting.googleapis.com/v1beta1/${versionName}?update_mask=status`,
    token,
    opts.project,
    {
      method: "PATCH",
      body: { status: "FINALIZED" },
    },
  );
  console.log("Finalized version.");

  // 4. Release to live channel
  const release = await apiJson(
    `https://firebasehosting.googleapis.com/v1beta1/sites/${opts.site}/releases?versionName=${encodeURIComponent(versionName)}`,
    token,
    opts.project,
    {
      method: "POST",
      body: { message: "Deploy Only These Seconds (Narrator Vault — Origin A)" },
    },
  );
  console.log(`RELEASED LIVE: https://${opts.site}.web.app/ (release=${release.name})`);
}

await main();
