// SPDX-License-Identifier: Apache-2.0
// Node 22 unit & integration tests for Site A (Only These Seconds — Narrator Vault).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { parsePcm16MonoWav, redactAllCuts, SAMPLE_RATE } from "../js/pcm-redactor.js";
import { runHeldOutBenchmark } from "../js/benchmark-suite.js";
import { INTERVIEW_FIXTURE } from "../js/interview-data.js";
import { VaultPage } from "../js/vault-page.js";
import { recordingCues, recordingPlans } from "../js/byo-audio.js";
import { registerActions } from "../site-actions.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_A = path.resolve(__dirname, "..");

test("real 48 kHz spoken WAV fixture parses cleanly and strips private LIST/INFO metadata on export", async () => {
  const wavBuf = fs.readFileSync(path.join(SITE_A, "media", "mill-street-interview.wav"));
  const master = parsePcm16MonoWav(wavBuf, { expectedSampleRate: SAMPLE_RATE });
  assert.equal(master.sampleRate, 48000);
  assert.equal(master.sampleCount, INTERVIEW_FIXTURE.totalSamples);
  assert.ok(master.strippedMetadataChunks.includes("LIST"), "Master WAV should carry private LIST metadata for stripping test");
  assert.ok(wavBuf.includes(Buffer.from("NR-4412")), "Master WAV should include private handle prior to redaction");

  const cue3 = INTERVIEW_FIXTURE.cues.find((c) => c.id === "cue-3");
  const res = await redactAllCuts({
    masterWav: master,
    masterCues: INTERVIEW_FIXTURE.cues,
    cutPlans: [
      {
        cutId: "radio_feature",
        title: "Documentary",
        purpose: "radio_documentary",
        sampleRate: 48000,
        revision: 4,
        minDurationSec: 16.0,
        maxDurationSec: 32.0,
        clips: [{ clipId: "doc", startSample: 0, endSample: master.sampleCount }],
      },
      {
        cutId: "promo_teaser",
        title: "Promo",
        purpose: "promo_teaser",
        sampleRate: 48000,
        revision: 4,
        minDurationSec: 8.5,
        maxDurationSec: 14.0,
        clips: [
          { clipId: "hook", startSample: cue3.startSample, endSample: cue3.endSample },
          { clipId: "close", startSample: 1048386, endSample: master.sampleCount },
        ],
      },
    ],
    withdrawnIntervals: [{ startSample: cue3.startSample, endSample: cue3.endSample, purposes: ["radio_documentary", "promo_teaser"] }],
    allowedPurposes: INTERVIEW_FIXTURE.allowedPurposes,
  });

  assert.equal(res.ok, true);
  assert.equal(res.summary.totalSurvivingForbiddenSamples, 0);
  assert.equal(res.summary.totalExcisedOccurrences, 2);
  assert.equal(res.summary.totalExcisedSamples, (cue3.endSample - cue3.startSample) * 2);
  assert.equal(res.summary.brokenDurationCuts.length, 1);
  assert.equal(res.summary.brokenDurationCuts[0].cutId, "promo_teaser");

  for (const cut of res.cuts) {
    assert.equal(cut.metadataChunksPresent, 0);
    assert.equal(Buffer.from(cut.wavBytes).includes(Buffer.from("NR-4412")), false);
    assert.equal(cut.vttText.includes("Tom"), false);
  }
});

test("12-case held-out redaction & fail-closed EDL benchmark passes 12/12", async () => {
  const bench = await runHeldOutBenchmark();
  assert.equal(bench.passedCases, 12);
  assert.equal(bench.totalCases, 12);
  assert.equal(bench.verifierForbiddenSurvived, 0);
  assert.equal(bench.verifierExcessCutSamples, 0);
  assert.equal(bench.unsafeEdlsBlocked, 5);
  assert.ok(bench.naiveForbiddenSurvived > 0, "Naive baseline must demonstrate real leakage on repeated clips");
});

test("VaultPage enforces expectedVersion, duration compliance, repair choices, and omits private vault secrets", async () => {
  const page = new VaultPage();
  await page.ensureMasterLoaded();

  const initial = page.getState();
  assert.doesNotMatch(JSON.stringify(page.getState()), /Tom|parish fund|rent money|NR-4412/);
  const sensitive = initial.cues.find(c => c.id === "cue-3");
  assert.equal(sensitive.text, "[Kept private in browser — not sent to AI]");
  assert.equal(sensitive.textRedacted, true);
  assert.deepEqual(sensitive.reusedInCuts, ["radio_feature", "promo_teaser"]);
  assert.equal(initial.ok, true);
  assert.equal(initial.version, 0);
  assert.equal(JSON.stringify(initial).includes("NR-4412"), false, "Private archive handle must never appear in agent tool state");
  assert.equal(JSON.stringify(initial).includes("embargoRationale"), false);

  // Preview does not mutate version
  const preview = await page.previewWithdrawal({ cueId: "cue-3", purposes: ["radio_documentary", "promo_teaser"] });
  assert.equal(preview.ok, true);
  assert.equal(preview.dryRun, true);
  assert.equal(page.version, 0);
  assert.equal(preview.recommendedRepairOptions.length, 3);

  // Withdraw cue-3 -> promo_teaser falls below 8.5s -> seal must refuse all_compliant_cuts until repaired
  const w = await page.setSentenceWithdrawal({ cueId: "cue-3", withdrawn: true, purposes: ["radio_documentary", "promo_teaser"] });
  assert.equal(w.ok, true);
  assert.equal(w.repairNeeded, true);
  assert.doesNotMatch(JSON.stringify([preview, w, page.getState()]), /Tom|parish fund|rent money|NR-4412/);
  assert.equal(page.version, 1);

  const refusedShort = await page.prepareReleasePackage({ expectedVersion: 1, releaseScope: "all_compliant_cuts" });
  assert.equal(refusedShort.ok, false);
  assert.match(refusedShort.reason, /below 8\.5s/);

  // Stale version always refused
  const refusedStale = await page.prepareReleasePackage({ expectedVersion: 99, releaseScope: "documentary_only" });
  assert.equal(refusedStale.ok, false);
  assert.match(refusedStale.reason, /Stale vault version/);

  // Apply insert_opening repair -> trailer rises to ~11.04s -> seal succeeds
  const repaired = await page.applyRepair("insert_opening");
  assert.equal(repaired.ok, true);
  assert.equal(page.version, 2);

  const sealed = await page.prepareReleasePackage({ expectedVersion: 2, releaseScope: "all_compliant_cuts" });
  assert.equal(sealed.ok, true);
  assert.equal(sealed.cutCount, 2);
  assert.equal(sealed.survivingForbiddenSamples, 0);
});

test("private public sentences are also masked in preview, withdrawal and state until restored", async () => {
  const page = new VaultPage();
  const args = { cueId: "cue-1", purposes: ["radio_documentary"] };
  const preview = await page.previewWithdrawal(args);
  assert.equal(preview.cue.textRedacted, true);
  assert.equal(page.getState().cues[0].textRedacted, false);
  const applied = await page.setSentenceWithdrawal({ ...args, withdrawn: true });
  assert.doesNotMatch(JSON.stringify([preview, applied, page.getState()]), /winter ninety-eight/i);
  assert.equal(page.getState().cues[0].textRedacted, true);
  await page.setSentenceWithdrawal({ ...args, withdrawn: false });
  assert.equal(page.getState().cues[0].text, INTERVIEW_FIXTURE.cues[0].text);
});

test("registered vault read masks sensitive words and exposes only cue metadata", async () => {
  const actions = new Map();
  registerActions({ register: action => actions.set(action.name, action) });
  const state = await actions.get("get_vault_state").execute();
  assert.doesNotMatch(JSON.stringify(state), /Tom|parish fund|rent money|NR-4412/);
  assert.deepEqual(Object.keys(state.cues[2]).sort(), [
    "durationSec", "endSec", "id", "reusedInCuts", "sensitivity", "startSec", "text", "textRedacted", "withdrawnPurposes",
  ]);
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

test("Site A manifest, network JSON, and read-only bridge contract stay in strict parity", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SITE_A, "agent-manifest.json"), "utf8"));
  const net = JSON.parse(fs.readFileSync(path.join(SITE_A, "narrator_vault.network.json"), "utf8"));
  assert.equal(manifest.networks[0].name, "narrator_vault");
  assert.equal(manifest.networks[0].front_man, "narrator_concierge");
  assert.equal(manifest.llm_router.mock, false);
  assert.equal(manifest.peer_policy.mode, "closed");
  assert.equal(net.tools[0].name, "narrator_concierge");
  assert.equal(net.tools[1].name, "rights_conflict_specialist");
  assert.deepEqual(net.tools[0].allow.to_downstream.sly_data, []);
  // Ensure irreversible action is isolated on specialist, NOT front agent (breaks Lethal Trifecta)
  assert.equal(net.tools[0].tools.includes("website_prepare_release_package"), false);
  assert.equal(net.tools[1].tools.includes("website_prepare_release_package"), true);
});
