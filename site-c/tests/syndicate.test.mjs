// SPDX-License-Identifier: Apache-2.0
// Node 22+ tests for Site C (Northquay Podcast Syndicate).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { registerActions as registerBridgeActions } from "../bridge/bridge-actions.js";
import {
  cutsForRevision,
  evaluateClips,
  evaluateWithdrawal,
  getSyndicatePlanSnapshot,
  getSyndicateTermsSnapshot,
  readLiveRevision,
  reviewDelivery,
  REVISION_KEY,
  SOURCE_CUES,
  SYNDICATE_CATALOG,
  writeLiveRevision,
} from "../js/syndicate-data.js";
import { SyndicatePage } from "../js/syndicate-page.js";
import { createOwnerLedger } from "../witness/owner-adapter.mjs";
import { domainHash } from "../witness/oaw-write-witness.mjs";

const SITE_C = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(SITE_C, name), "utf8"));

/** A browser environment: localStorage plus a document.cookie that keeps only name=value. */
function browser({ storage = new Map(), cookies = new Map() } = {}) {
  return {
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    cookieJar: {
      lastWrite: "",
      get cookie() { return [...cookies].map(([k, v]) => `${k}=${v}`).join("; "); },
      set cookie(text) {
        this.lastWrite = text;
        const [name, value] = text.split(";")[0].split("=");
        cookies.set(name, value);
      },
    },
    cookies,
  };
}

const ranges = (...ids) => ids.map((id) => SOURCE_CUES[id]);
const chapter = cutsForRevision(2)[0];

function delivery(overrides = {}) {
  const samples = ranges("cue-2", "cue-4", "cue-5").reduce((n, c) => n + c.endSample - c.startSample, 0);
  return {
    editionId: SYNDICATE_CATALOG.editionId,
    studioRevision: 2,
    termsVersion: SYNDICATE_CATALOG.termsVersion,
    cuts: [{ cutId: "podcast_chapter", keptSamples: samples, outputDurationMs: 13901 }],
    ...overrides,
  };
}

test("Revision 2 publishes only the podcast chapter and Revision 3 adds the social audiogram", () => {
  const rev2 = getSyndicatePlanSnapshot("all", { revision: 2, revisionSource: "published_default" });
  assert.deepEqual(rev2.cuts.map((c) => c.cutId), ["podcast_chapter"]);
  assert.deepEqual(rev2.cuts[0].clips.map((c) => [c.startSample, c.endSample]), [[304332, 503292], [511932, 797188], [805828, 1039746]]);
  assert.equal(rev2.cuts[0].durationSec, 14.961);
  assert.equal(getSyndicatePlanSnapshot("social_audiogram", { revision: 2 }).ok, false);

  const rev3 = getSyndicatePlanSnapshot("all", { revision: 3, revisionSource: "first_party_storage" });
  assert.deepEqual(rev3.cuts.map((c) => c.cutId), ["podcast_chapter", "social_audiogram"]);
  assert.equal(rev3.revision, 3);
  assert.ok(rev3.cuts.every((c) => c.revision === 3));
  assert.deepEqual(rev3.cuts[1].clips.map((c) => [c.startSample, c.endSample]), [[511932, 797188], [805828, 1039746]]);
  assert.equal(rev3.cuts[1].durationSec.toFixed(2), "10.82");
  assert.deepEqual(Object.keys(getSyndicateTermsSnapshot({ revision: 3 }).slotConstraints), ["podcast_chapter", "social_audiogram"]);
  assert.equal(JSON.stringify(rev3).includes("NR-4412"), false);
});

test("The live revision survives reload and reaches a bridge frame with partitioned storage", () => {
  const firstParty = browser();
  assert.deepEqual(readLiveRevision(firstParty), { revision: 2, revisionSource: "published_default" });
  assert.equal(new SyndicatePage({ environment: firstParty }).selectRevision(3).ok, true);
  assert.equal(new SyndicatePage({ environment: firstParty }).revision, 3);

  // A third-party frame gets empty localStorage but, where allowed, the same cookie.
  const frame = browser({ cookies: firstParty.cookies });
  assert.deepEqual(readLiveRevision(frame), { revision: 3, revisionSource: "shared_cookie" });
  assert.match(firstParty.cookieJar.lastWrite, /SameSite=None; Secure/);

  // Blocked storage, a damaged value and an unknown revision all fall back to the default.
  const blocked = { get storage() { return { getItem() { throw new Error("blocked"); } }; }, cookieJar: null };
  assert.equal(readLiveRevision(blocked).revision, 2);
  assert.equal(readLiveRevision(browser({ storage: new Map([[REVISION_KEY, "99"]]) })).revision, 2);
  assert.throws(() => writeLiveRevision(4, firstParty), RangeError);
});

test("Withdrawing Sentence 3 is repaired with Sentence 5, never the reserved Sentence 1", () => {
  const { unrepaired, repairs } = evaluateWithdrawal(chapter, "cue-3");
  assert.equal(unrepaired.code, "BELOW_MINIMUM");
  assert.equal(unrepaired.durationSec, 9.018);
  assert.equal(unrepaired.shortfallSec, 2.982);

  const byCue = Object.fromEntries(repairs.map((r) => [r.cueId, r]));
  assert.equal(byCue["cue-5"].ok, true);
  assert.equal(byCue["cue-5"].durationSec.toFixed(2), "13.90");
  assert.equal(byCue["cue-1"].ok, false);
  assert.equal(byCue["cue-1"].code, "EXCLUSIVITY_CONFLICT");
  // Sentence 1 would fit the length limit, so exclusivity alone is what refuses it.
  assert.ok(byCue["cue-1"].durationSec >= chapter.minDurationSec && byCue["cue-1"].durationSec <= chapter.maxDurationSec);

  for (const order of [["cue-1", "cue-2", "cue-4"], ["cue-2", "cue-4", "cue-1"]]) {
    assert.equal(evaluateClips(chapter, ranges(...order)).code, "EXCLUSIVITY_CONFLICT");
  }
  const oneReservedSample = [{ startSample: 295691, endSample: 295693 }, ...ranges("cue-2", "cue-4", "cue-5")];
  assert.equal(evaluateClips(chapter, oneReservedSample).code, "EXCLUSIVITY_CONFLICT");

  const social = evaluateWithdrawal(cutsForRevision(3)[1], "cue-3");
  assert.deepEqual(social.repairs.filter((r) => r.ok).map((r) => r.cueId), ["cue-5"]);
});

test("A delivery for a stale revision or with reserved audio is refused", () => {
  const review = (publicPayload, liveRevision = 2, vttText = "WEBVTT") =>
    reviewDelivery({ publicPayload, liveRevision, mediaCuts: [{ cutId: "podcast_chapter", vttText }] });

  assert.equal(review(delivery()).ok, true);
  assert.equal(review(delivery(), 3).code, "STALE_REVISION");
  assert.equal(review(delivery({ studioRevision: 3 }), 3).ok, true);
  assert.equal(review(delivery({ studioRevision: undefined })).code, "STALE_REVISION");
  assert.equal(review(delivery({ termsVersion: "HL-TERMS-2026-v4" })).code, "STALE_TERMS");
  assert.equal(review(delivery({ editionId: "season4-ep07-mill-street" })).code, "WRONG_EDITION");
  assert.equal(review(delivery({ cuts: [{ cutId: "social_audiogram", keptSamples: 480000 }] })).code, "UNKNOWN_CUT");
  assert.equal(review(delivery({ cuts: [{ cutId: "podcast_chapter", keptSamples: 432878 }] })).code, "DURATION_OUT_OF_RANGE");

  const sentenceOne = "WEBVTT\n\n00:00.000 --> 00:06.160\nIn winter ninety-eight, the Mill Street bakery\nkept its ovens lit through the flood";
  assert.equal(review(delivery(), 2, sentenceOne).code, "EXCLUSIVITY_CONFLICT");
  const declared = delivery({ cuts: [{ cutId: "podcast_chapter", keptSamples: 728570, clips: ranges("cue-1", "cue-2", "cue-4") }] });
  assert.equal(review(declared).code, "EXCLUSIVITY_CONFLICT");
});

test("A signed policy refusal closes the attempt but never hides an earlier save", async () => {
  const ledger = createOwnerLedger(`northquay-test-${crypto.randomUUID()}`);
  const payload = delivery();
  const request = { resource: payload.editionId, expectedVersion: 0, payload, payloadDigest: await domainHash("args/v1", [payload]) };

  const late = { intentId: "intent-late", idempotencyKey: "key-late" };
  const refusal = await ledger.closeAttempt({ ...late, reason: "STALE_REVISION: Revision 3 is live." });
  assert.equal(refusal.status, "refused");
  assert.ok(refusal.receipt.signature);
  assert.equal((await ledger.accept({ ...late, ...request })).status, "refused");
  assert.equal((await ledger.getStats()).mutationCount, 0);

  const saved = { intentId: "intent-saved", idempotencyKey: "key-saved" };
  assert.equal((await ledger.accept({ ...saved, ...request })).status, "committed");
  assert.equal((await ledger.closeAttempt({ ...saved, reason: "STALE_REVISION" })).status, "committed");
  assert.equal((await ledger.getStats()).mutationCount, 1);
});

test("Clearances enforce expectedVersion and go stale when the revision changes", () => {
  const environment = browser();
  const page = new SyndicatePage({ environment });
  const clear = (fields) => page.recordClearance({
    editionId: SYNDICATE_CATALOG.editionId, editorNote: "Length and credit checked.", expectedVersion: page.stateVersion, ...fields,
  });

  const first = clear();
  assert.equal(first.ok, true);
  assert.equal(first.clearanceId, "NQ-CLEARANCE-001");
  assert.equal(first.revision, 2);
  assert.equal(page.getPlan().latestClearance.current, true);

  assert.equal(clear({ expectedVersion: 0 }).field, "expectedVersion");
  assert.equal(clear({ expectedVersion: undefined }).field, "expectedVersion");
  assert.equal(clear({ editorNote: "ok" }).field, "editorNote");
  assert.equal(clear({ editionId: "season4-ep07-mill-street" }).field, "editionId");

  const versionBeforeSwitch = page.stateVersion;
  const switched = page.selectRevision(3);
  assert.equal(switched.staleClearances, 1);
  assert.equal(page.getPlan().latestClearance.current, false);
  assert.equal(clear({ expectedVersion: versionBeforeSwitch }).field, "expectedVersion");
  assert.equal(page.selectRevision(3).changed, false);
  assert.equal(page.selectRevision(9).ok, false);

  // Another tab publishes Revision 2 after this tab read its version.
  const versionRead = page.getPlan().version;
  writeLiveRevision(2, environment);
  assert.equal(clear({ expectedVersion: versionRead }).field, "expectedVersion");
  assert.equal(page.revision, 2);
  assert.equal(page.clearanceRecords.length, 1);
});

test("The bridge exposes two reads to one exact caller origin", () => {
  const registered = [];
  registerBridgeActions({ register: (definition) => registered.push(definition) });
  assert.deepEqual(registered.map((d) => d.name), ["get_syndicate_plan", "get_syndicate_terms"]);
  for (const definition of registered) {
    assert.equal(definition.effect, "read");
    assert.equal(definition.availability, "bridge");
    assert.deepEqual(definition.callerOrigins, ["https://only-these-seconds.web.app"]);
    assert.equal(definition.execute({}).ok, true);
  }
});

test("Only the clearance specialist can record an irreversible clearance", () => {
  const manifest = readJson("agent-manifest.json");
  const network = readJson("northquay_syndicate.network.json");
  const agent = (name) => network.tools.find((t) => t.name === name);
  assert.equal(manifest.networks[0].front_man, "syndicate_editor");
  assert.equal(manifest.llm_router.mock, false);
  assert.equal(manifest.llm_router.publisher_funded, false);
  assert.equal(manifest.llm_router.base_url, "https://api.otari.ai/api/v1");
  assert.deepEqual(manifest.allowed_peers, []);
  assert.equal(manifest.peer_policy.mode, "closed");

  const write = "website_record_syndicate_clearance";
  assert.equal(agent("syndicate_editor").tools.includes(write), false);
  assert.equal(agent("syndicate_clearance_specialist").tools.includes(write), true);
  assert.deepEqual(agent("syndicate_editor").allow, {
    to_upstream: { sly_data: [] }, to_downstream: { sly_data: [] }, from_downstream: { sly_data: [] },
  });
});
