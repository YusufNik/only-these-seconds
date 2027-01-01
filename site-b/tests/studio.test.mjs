// SPDX-License-Identifier: Apache-2.0
// Node 22 unit & integration tests for Site B (Harborlight Community Radio Studio).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { getCutPlanSnapshot, getReleaseTermsSnapshot, STUDIO_CATALOG } from "../js/studio-data.js";
import { StudioPage } from "../js/studio-page.js";
import { auditEditions, playableWav } from "../js/edition-audit.js";
import { registerActions as registerBridgeActions } from "../bridge/bridge-actions.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_B = path.resolve(__dirname, "..");

test("ledger counts duplicate keys or operations once per extra row and flags missing audio independently", () => {
  const wavBytes = Buffer.from("524946462600000057415645666d7420100000000100010080bb0000007701000200100064617461020000000000", "hex");
  const record = { resource: "episode", payloadDigest: "digest", keyCommitment: "key",
    payload: { cuts: [{ cutId: "doc", keptSamples: 1 }] },
    attachment: { cuts: [{ cutId: "doc", wavBytes }] } };
  assert.equal(playableWav(wavBytes), true);
  assert.equal(playableWav(wavBytes.slice(0, 44)), false);
  assert.equal(playableWav(new Uint8Array(46)), false);
  const same = auditEditions({ records: [record, structuredClone(record)], mutationCount: 2 });
  assert.equal(same.duplicates, 1);
  assert.equal(same.countMismatch, false);
  assert.equal(same.missingAudio.size, 0);
  const missing = { ...record, keyCommitment: "another key", attachment: undefined };
  const invalid = { ...record, payloadDigest: "different", attachment: { cuts: [] } };
  const audit = auditEditions({ records: [record, missing, invalid], mutationCount: 4 });
  assert.equal(audit.duplicates, 2);
  assert.equal(audit.countMismatch, true);
  assert.deepEqual([...audit.missingAudio], [missing, invalid]);
});

test("Studio EDL catalog exposes exact 48 kHz clip ranges for both cuts without narrator private data", () => {
  const plan = getCutPlanSnapshot("all");
  assert.equal(plan.ok, true);
  assert.equal(plan.sampleRate, 48000);
  assert.equal(plan.cuts.length, 2);
  const teaser = plan.cuts.find((c) => c.cutId === "promo_teaser");
  assert.equal(teaser.clips[0].startSample, 511932);
  assert.equal(teaser.clips[0].endSample, 797188);
  assert.equal(JSON.stringify(plan).includes("NR-4412"), false);

  const terms = getReleaseTermsSnapshot();
  assert.equal(terms.ok, true);
  assert.equal(terms.termsVersion, "HL-TERMS-2026-v4");
  assert.ok(terms.allowedPurposes.includes("promo_teaser"));
});

test("Site B action bridge exposes ONLY read-only actions with exact callerOrigins (zero BRIDGE-01 penalties)", () => {
  const registered = [];
  registerBridgeActions({ register: (def) => registered.push(def) });
  assert.equal(registered.length, 2);
  for (const def of registered) {
    assert.equal(def.effect, "read");
    assert.equal(def.availability, "bridge");
    assert.ok(Array.isArray(def.callerOrigins) && def.callerOrigins.length === 1);
    assert.notEqual(def.callerOrigins[0], "*");
  }
});

test("StudioPage enforces expectedVersion and validation on compliance sign-off", () => {
  const page = new StudioPage();
  const sel = page.selectDraft("promo_teaser");
  assert.equal(sel.ok, true);
  assert.equal(sel.stateVersion, 1);

  const badVer = page.recordCompliance({
    editionId: STUDIO_CATALOG.editionId,
    producerNote: "Checked broadcast slot.",
    expectedVersion: 0,
  });
  assert.equal(badVer.ok, false);
  assert.match(badVer.reason, /Stale state version/);

  const shortNote = page.recordCompliance({
    editionId: STUDIO_CATALOG.editionId,
    producerNote: "ok",
    expectedVersion: 1,
  });
  assert.equal(shortNote.ok, false);

  const okRec = page.recordCompliance({
    editionId: STUDIO_CATALOG.editionId,
    producerNote: "Broadcast slot verified for Season 4 Sunday airing.",
    expectedVersion: 1,
  });
  assert.equal(okRec.ok, true);
  assert.equal(okRec.stateVersion, 2);
  assert.equal(okRec.signOffId, "HL-SIGNOFF-001");
});

test("Site B manifest and network JSON isolate irreversible compliance sign-off on specialist", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SITE_B, "agent-manifest.json"), "utf8"));
  const net = JSON.parse(fs.readFileSync(path.join(SITE_B, "harborlight_studio.network.json"), "utf8"));
  assert.equal(manifest.networks[0].name, "harborlight_studio");
  assert.equal(manifest.networks[0].front_man, "producer_desk");
  assert.equal(manifest.llm_router.mock, false);
  assert.deepEqual(manifest.allowed_peers, []);
  assert.equal(net.tools[0].tools.includes("website_record_studio_acceptance"), false);
  assert.equal(net.tools[1].tools.includes("website_record_studio_acceptance"), true);
});
