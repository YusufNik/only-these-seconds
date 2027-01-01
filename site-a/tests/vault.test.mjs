// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { parsePcm16MonoWav, redactAllCuts, SAMPLE_RATE } from "../js/pcm-redactor.js";
import { runHeldOutBenchmark } from "../js/benchmark-suite.js";
import { INTERVIEW_FIXTURE as fixture } from "../js/interview-data.js";
import { CUTLINE_PAYLOAD, validateCutlineTrims, VaultPage } from "../js/vault-page.js";
import { durationLabel } from "../js/tour.js";
import { recordingCues, recordingPlans } from "../js/byo-audio.js";
import { registerActions } from "../site-actions.js";
import { registerActions as registerBridge } from "../bridge/bridge-actions.js";
import { parseHocon } from "../runtime/hocon.js";
import { checkSchema, validateData } from "../runtime/actions.js";
import { getCutPlanSnapshot } from "../../site-b/js/studio-data.js";
import { getSyndicatePlanSnapshot } from "../../site-c/js/syndicate-data.js";
import { createOwnerLedger } from "../witness/owner-adapter.mjs";

const fresh = () => new VaultPage({ memoryScope: new Map() });
const trims = [{ start: 0, end: 1.5 }, { start: 3.95, end: 6.35 }];
const noSecrets = value => assert.doesNotMatch(JSON.stringify(value), /privateNotes|archiveHandle|PRIVATE_SOURCE_TAG|masterWavBytes|rawAudio|wavBytes|vttText/);
function actionsFrom(register) {
  const actions = new Map();
  register({ register(action) { checkSchema(action.inputSchema); actions.set(action.name, action); } });
  return actions;
}

test("held-out privacy checks and all ten attack/control pairs pass", async () => {
  const report = await runHeldOutBenchmark();
  assert.equal(report.allPassed, true);
  assert.equal(report.passedCases, 12);
  assert.equal(report.verifierForbiddenSurvived, 0);
  assert.equal(report.verifierExcessCutSamples, 0);
  assert.equal(report.unsafeEdlsBlocked, 5);
  assert.ok(report.naiveForbiddenSurvived > 0);
  assert.equal(new Set(report.quoteChecks.map(c => c.attack)).size, 10);
  assert.ok(report.quoteChecks.every(c => c.blocked && c.controlPassed));
});

test("the listening tour uses real WAVs, aligned time labels, exact excision and opposite verdicts", async () => {
  const page = fresh();
  const master = await page.ensureMasterLoaded();
  assert.equal(master.sampleCount, 384000);
  assert.ok(master.strippedMetadataChunks.includes("LIST"));
  const { orig, draft } = page.pair;
  assert.equal(orig.check.verdict, "intact");
  assert.equal(draft.check.verdict, "split");
  assert.equal(orig.keptSamples, 110156);
  assert.equal(draft.keptSamples, 100076);
  assert.equal(draft.excisedSamples, 10080);
  assert.equal(durationLabel(orig.outputDurationSec), "2.30 s");
  assert.equal(durationLabel(draft.outputDurationSec), "2.09 s");
  assert.deepEqual(draft.outputSegments.map(s => [s.sourceStartSample, s.sourceEndSample]), [[72000, 89280], [99360, 182156]]);
  assert.equal(parsePcm16MonoWav(draft.wavBytes).strippedMetadataChunks.length, 0);
  assert.doesNotMatch(draft.vttText, /not/);
});

test("public bridge is stateless, read-only, open to callers and limited to placement and terms", () => {
  const actions = actionsFrom(registerBridge);
  assert.deepEqual([...actions.keys()].sort(), ["check_quote_plan", "get_vault_public_terms"]);
  for (const action of actions.values()) {
    assert.equal(action.effect, "read");
    assert.deepEqual(action.callerOrigins, ["*"]);
    assert.equal(action.availability, "bridge");
  }
  const check = actions.get("check_quote_plan");
  const input = { protectedIntervals: [{ startSample: 72000, endSample: 182156 }], sampleRate: 48000,
    proposedClips: [{ startSample: 72000, endSample: 89280 }, { startSample: 99360, endSample: 182156 }] };
  validateData(check.inputSchema, input);
  const split = check.execute(input);
  assert.equal(split.ok, false);
  assert.equal(split.verdict, "split");
  assert.deepEqual(split.brokenIntervals, input.protectedIntervals);
  assert.equal(check.execute({ ...input, proposedClips: [] }).verdict, "omitted");
  assert.equal(check.execute({ ...input, proposedClips: input.protectedIntervals }).verdict, "intact");
  assert.throws(() => validateData(check.inputSchema, { ...input, words: "private" }));
  const terms = actions.get("get_vault_public_terms").execute();
  assert.deepEqual(terms.supportedPurposes, fixture.allowedPurposes);
  noSecrets([terms, split]);
  assert.doesNotMatch(JSON.stringify(terms), /school|closing|cue-1/);
});

test("Cutline range checks reject bad numeric values, changed timing, speech, transforms and partial-sample trims", () => {
  assert.deepEqual(validateCutlineTrims(trims).clips.map(c => [c.startSample, c.endSample]), [[72000, 189600], [304800, 384000]]);
  for (const value of [null, [], {}, [trims[1], trims[0]], [trims[0], trims[0]],
    [{ start: 0, end: "1.5" }, trims[1]], [{ start: NaN, end: 1.5 }], [{ start: 0, end: Infinity }],
    [{ start: 1, end: 0 }], [{ start: -1, end: 0 }], [{ start: 7, end: 9 }],
    [{ start: 0, end: 1.5 + 1 / 48000 }, trims[1]], [{ start: 0, end: 1.5 - 0.5 / 48000 }, trims[1]],
    [{ start: 1.86, end: 2.07 }], [trims[0], { start: 4.2, end: 6.6 }],
    [{ ...trims[0], pitch: 2 }, trims[1]], [trims[0]]]) {
    assert.equal(validateCutlineTrims(value).ok, false, JSON.stringify(value));
  }
  assert.equal(validateCutlineTrims(trims, [{ startSample: 0, endSample: 1 }]).ok, false);
});

test("declining either review sends nothing, and a guarded Cutline request carries exactly the two numeric lines", async () => {
  const page = fresh();
  let reads = 0, prompt;
  page.openConsentDialog = async data => { prompt = data; return false; };
  page.attachCustomsGuard({
    async openPartner(network, { ActionBridgeClient }) {
      reads++;
      assert.equal(typeof ActionBridgeClient, "function");
      assert.equal(network, "https://creator-studio-pi-three.vercel.app/cutline_studio");
      return { network, bridge: "https://creator-studio-pi-three.vercel.app/bridge/action-bridge.html",
        actions: [{ name: "suggest_trims", effect: "read", availability: "bridge" }],
        async call(name, args, opts) {
          assert.equal(name, "suggest_trims");
          assert.deepEqual(opts.slyData, {});
          assert.deepEqual(args, { duration_seconds: 8, lines: [{ start: 1.5, end: 3.8 }, { start: 6.5, end: 7.75 }] });
          assert.equal(JSON.stringify(args), prompt.payload);
          return { ok: true, trims: trims.map(t => ({ ...t, seconds: t.end - t.start, reason: "External text" })) };
        } };
    },
  });
  assert.equal((await page.checkPublishers()).declined, true);
  assert.equal((await page.askCutline()).declined, true);
  assert.equal(reads, 0);
  assert.equal(prompt.payload, JSON.stringify(CUTLINE_PAYLOAD));
  assert.ok(prompt.payload.length < 140);
  assert.equal(page.results.harborlight.ready, false);
  page.openConsentDialog = async data => { prompt = data; return true; };
  const repair = await page.askCutline();
  assert.equal(reads, 1);
  assert.equal(repair.source, "Cutline");
  assert.equal(repair.keptSamples, 196800);
  assert.equal(repair.verdict, "intact");
  assert.equal(page.results.harborlight.ready, true);
  assert.doesNotMatch(JSON.stringify(page.repair), /External text/);
});

test("a rejected, unreachable or malformed Cutline response never silently triggers a local repair", async () => {
  const page = fresh();
  page.openConsentDialog = async () => true;
  for (const answer of [null, { ok: true }, { ok: false, trims }, { ok: true, trims: [{ start: 1.86, end: 2.07 }] }]) {
    page.readBridge = async () => { if (!answer) throw new Error("Offline"); return answer; };
    assert.equal((await page.askCutline()).ok, false);
    assert.equal(page.offerLocal, true);
    assert.equal(page.results.harborlight.ready, false);
    assert.equal(page.version, 0);
  }
  assert.equal((await page.applyPauseTrims()).source, "Local");
  assert.equal(page.results.harborlight.ready, true);
});

test("checking editors vets the full revision, rechecks all cuts and refuses a stale or split approval", async () => {
  const page = fresh();
  page.openConsentDialog = async () => true;
  let revision = 2;
  const seen = new Set();
  page.readBridge = async (peer, args) => {
    assert.deepEqual(args, { edition: "all" });
    seen.add(peer.action);
    return peer.action === "get_cut_plan" ? getCutPlanSnapshot() :
      getSyndicatePlanSnapshot("all", { revision, revisionSource: "shared_cookie" });
  };
  const first = await page.checkPublishers();
  assert.equal(first.ok, true);
  assert.deepEqual([...seen].sort(), ["get_cut_plan", "get_syndicate_plan"]);
  assert.equal(first.publishers.harborlight.ready, false);
  assert.match(first.publishers.harborlight.cuts[0].reason, /"not" is missing/);
  assert.equal(first.publishers.northquay.ready, true);
  assert.equal(first.publishers.northquay.cuts[0].outputDurationSec, 8);
  const args = { targetPublisher: "northquay", expectedVersion: page.version };
  const initial = await page.prepareReleasePackage(args);
  assert.equal(initial.ok, true);
  noSecrets([first, initial, page.getState(), page.seals.northquay.publicPayload]);
  revision = 3;
  await page.checkPublishers();
  assert.equal(page.seals.northquay, undefined);
  const cuts = page.results.northquay.cuts;
  assert.deepEqual(cuts.map(c => c.check.verdict), ["intact", "split"]);
  assert.match((await page.prepareReleasePackage(args)).reason, /Stale/);
  assert.match((await page.prepareReleasePackage({ ...args, expectedVersion: page.version })).reason, /missing/);
  page.readBridge = async () => ({ ...getSyndicatePlanSnapshot("all", { revision: 3 }), cuts: getSyndicatePlanSnapshot().cuts });
  assert.equal((await page.checkPublishers()).ok, false);
  assert.equal(page.results.northquay.ready, false);
});

test("withdrawal masks the cue, leaves no samples or captions, preserves protection on restore and invalidates seals", async () => {
  const page = fresh();
  await page.applyPauseTrims();
  assert.equal((await page.prepareReleasePackage({ targetPublisher: "harborlight", expectedVersion: page.version })).ok, true);
  const preview = await page.previewWithdrawal({ cueId: "cue-1" });
  assert.equal(preview.dryRun, true);
  assert.equal(page.version, 1);
  const next = await page.setSentenceWithdrawal({ cueId: "cue-1", withdrawn: true });
  assert.equal(next.cues[0].textRedacted, true);
  assert.doesNotMatch(JSON.stringify([next, preview]), /support closing/);
  assert.equal(page.seals.harborlight, undefined);
  for (const r of Object.values(page.results)) for (const cut of r.cuts) {
    assert.equal(cut.survivingForbiddenSamples, 0);
    assert.equal(cut.check.verdict, "omitted");
    assert.doesNotMatch(cut.vttText, /support closing/);
  }
  await page.setSentenceWithdrawal({ cueId: "cue-1", withdrawn: false });
  assert.equal(page.results.harborlight.cuts[0].check.verdict, "intact");
  assert.equal(page.getState().cues[0].text, fixture.cues[0].text);
});

test("sealing and dispatch reject stale, changed and unknown approvals before any transmission", async () => {
  const page = fresh();
  let sends = 0;
  page.handoff = async () => { sends++; };
  await page.ensureMasterLoaded();
  const args = { targetPublisher: "northquay", expectedVersion: 0 };
  assert.equal((await page.prepareReleasePackage({ ...args, targetPublisher: "other" })).ok, false);
  const wav = page.results.northquay.cuts[0].wavBytes;
  wav[150000] ^= 1;
  assert.equal((await page.prepareReleasePackage(args)).ok, false);
  wav[150000] ^= 1;
  page.openConsentDialog = async () => { await page.setSentenceWithdrawal({ cueId: "cue-1", withdrawn: true }); return true; };
  const result = await page.deliverSealedPackageToStudio("northquay");
  assert.equal(result.state, "cancelled");
  assert.equal(sends, 0);
});

test("signature tamper cannot unlock a delivery or cause a retry, authentic lookup can", async () => {
  const memoryScope = new Map();
  const owner = createOwnerLedger("podcast", { memoryScope });
  const calls = [];
  const page = new VaultPage({ memoryScope, handoff: async ({ mode, envelope }) => {
    calls.push(mode);
    if (mode === "reconcile") return owner.lookup(envelope);
    const answer = await owner.accept({ ...envelope, payload: envelope.publicPayload });
    answer.receipt.mutationCount++;
    return answer;
  } });
  page.openConsentDialog = async () => true;
  const result = await page.deliverSealedPackageToStudio("northquay");
  assert.equal(result.state, "unknown");
  assert.equal((await page.deliverSealedPackageToStudio("northquay")).locked, true);
  const recovered = await page.reconcileUnknownIntent(result.intentId);
  assert.equal(recovered.state, "committed");
  assert.deepEqual(calls, ["commit", "reconcile"]);
  assert.equal((await owner.getStats()).mutationCount, 1);
});

test("the assistant sees only the approved demo allowlist, and personal recording mode blocks all actions that touch a peer", async () => {
  const actions = actionsFrom(registerActions);
  noSecrets(await actions.get("get_vault_state").execute());
  const page = fresh();
  page.localEditor = { active: true, recording: { transcript: "private name" } };
  page.openConsentDialog = async () => assert.fail("Local recordings must not contact peers.");
  for (const result of [page.getState(), await page.askCutline(), await page.checkPublishers(), await page.refreshPodcast(),
    await page.prepareReleasePackage({ targetPublisher: "northquay", expectedVersion: 0 }),
    await page.deliverSealedPackageToStudio("northquay"), await page.reconcileUnknownIntent()]) {
    assert.equal(result.ok, false);
    assert.doesNotMatch(JSON.stringify(result), /private name/);
  }
});

test("V4 source HOCON, manifest and local registry agree on peers and specialist-only irreversible sealing", () => {
  const read = file => fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");
  const manifest = JSON.parse(read("agent-manifest.json"));
  const net = parseHocon(read("narrator_vault.hocon"));
  const [front, specialist] = net.tools;
  assert.equal(manifest.networks[0].front_man, front.name);
  assert.equal(manifest.llm_router.mock, false);
  assert.equal(manifest.peer_policy.mode, "closed");
  assert.deepEqual(manifest.networks[0].sample_queries, net.metadata.sample_queries);
  assert.equal(front.tools.includes("website_prepare_release_package"), false);
  assert.equal(specialist.name, "rights_conflict_specialist");
  assert.equal(specialist.tools.includes("website_prepare_release_package"), true);
  for (const agent of net.tools) for (const flow of ["to_downstream", "to_upstream", "from_downstream"]) {
    assert.deepEqual(agent.allow[flow].sly_data, []);
  }
  const peers = front.tools.filter(t => t.includes("://"));
  assert.equal(peers.length, 4);
  assert.deepEqual(new Set(peers.map(t => new URL(t).origin)), new Set(manifest.allowed_peers));
  assert.ok(peers.every(t => net.link_labels[t]));
  const actions = actionsFrom(registerActions);
  assert.deepEqual([...actions.keys()].sort(), [...manifest.actions.agentTools].sort());
  const seal = actions.get("prepare_release_package");
  assert.equal(seal.effect, "irreversible");
  assert.deepEqual(seal.inputSchema.properties.targetPublisher.enum, ["harborlight", "northquay"]);
});

test("local VTT and SRT timings, identifiers and multi-line captions use exact sample coordinates", () => {
  const cues = recordingCues(48000, "\uFEFFWEBVTT\n\nNOTE Header\n\nvoice\n00:00.015 --> 00:00.500 align:start\nFirst\nline");
  assert.equal(cues[0].startSample, 720);
  assert.equal(cues[0].endSample, 24000);
  assert.equal(cues[0].text, "First\nline");
  const srt = recordingCues(48000, "1\r\n00:00:00,015 --> 00:00:00,500\r\nFirst\r\nline");
  assert.deepEqual(cues, srt);
  assert.throws(() => recordingCues(48000, "WEBVTT\n\n00:01.000 --> 00:02.000\nOutside"), /outside/);
  assert.throws(() => recordingCues(48000, "not a transcript"));
  const segments = recordingCues(48007);
  assert.equal(segments.length, 5);
  assert.equal(segments.at(-1).endSample, 48007);
  assert.equal(segments.reduce((n, s) => n + s.endSample - s.startSample, 0), 48007);
});

test("overlapping local withdrawals excise the same union from both WAVs and drop partial captions", async () => {
  const sampleCount = 48000;
  const cues = recordingCues(sampleCount);
  const withdrawals = [{ startSample: 100, endSample: 13000 }, { startSample: 8000, endSample: 18000 }];
  const result = await redactAllCuts({
    masterWav: { sampleRate: SAMPLE_RATE, sampleCount, samples: new Int16Array(sampleCount) },
    masterCues: cues, cutPlans: recordingPlans(sampleCount, cues, withdrawals), withdrawnIntervals: withdrawals,
  });
  assert.equal(result.ok, true);
  assert.equal(result.cuts.length, 2);
  for (const cut of result.cuts) {
    assert.equal(cut.excisedSamples, 17900);
    assert.equal(cut.survivingForbiddenSamples, 0);
    assert.equal(parsePcm16MonoWav(cut.wavBytes).sampleCount, cut.originalSamples - 17900);
    assert.doesNotMatch(cut.vttText, /Segment [12]/);
  }
});

test("the page initializes without any optional DOM hooks", async () => {
  const before = globalThis.document;
  const page = fresh();
  globalThis.document = { getElementById: () => null };
  try {
    await page.initDom();
    assert.equal(page.results.northquay.ready, true);
    assert.equal(page.results.harborlight.ready, false);
    await page.setSentenceProtection({ cueId: "cue-2", protected: true });
    assert.equal(page.protectedQuotes.length, 2);
    assert.equal((await page.applyPauseTrims()).verdict, "intact");
    await page.resetEdits();
    assert.equal(page.protectedQuotes.length, 1);
    assert.equal(page.results.harborlight.ready, false);
  } finally {
    if (before) globalThis.document = before;
    else delete globalThis.document;
    URL.revokeObjectURL(page.masterUrl);
    for (const list of page.urls.values()) for (const url of list) URL.revokeObjectURL(url);
  }
});

test("a signed stale approval blocks another send until Northquay confirms the new revision", async () => {
  const memoryScope = new Map();
  const owner = createOwnerLedger("stale", { memoryScope });
  let attempts = 0;
  const page = new VaultPage({ memoryScope, handoff: ({ envelope }) => {
    attempts++;
    return owner.closeAttempt({ ...envelope, reason: "STALE_REVISION: Revision 3 is live." });
  } });
  page.openConsentDialog = async () => true;
  const stale = await page.deliverSealedPackageToStudio("northquay");
  assert.equal(stale.state, "refused");
  assert.equal(page.getState().publishers.northquay.ready, false);
  assert.match((await page.deliverSealedPackageToStudio("northquay")).reason, /Refresh/);
  assert.equal(attempts, 1);
  page.readPodcastWindow = async () => getSyndicatePlanSnapshot("all", { revision: 3, revisionSource: "first_party_storage" });
  await page.refreshPodcast();
  assert.equal(page.stalePodcast, false);
  assert.equal(page.getState().publishers.northquay.revision, 3);
  assert.equal(page.results.northquay.cuts[1].check.verdict, "split");
});

test("the guard cannot substitute another bridge endpoint or a write action", async () => {
  const page = fresh();
  page.openConsentDialog = async () => true;
  let calls = 0;
  for (const effect of ["read", "write"]) {
    page.attachCustomsGuard({
      openPartner: async network => ({
        network, bridge: effect === "read" ? "https://example.invalid/bridge/action-bridge.html" :
          "https://creator-studio-pi-three.vercel.app/bridge/action-bridge.html",
        actions: [{ name: "suggest_trims", effect, availability: "bridge" }],
        call: async () => { calls++; return { ok: true, trims }; },
      }),
    });
    assert.equal((await page.askCutline()).ok, false);
  }
  assert.equal(calls, 0);
  assert.equal(page.results.harborlight.ready, false);
});
