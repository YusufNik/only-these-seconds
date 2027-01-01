// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  checkQuotePlan, parsePcm16MonoWav, redactAllCuts, redactCutPlan, verifyProtectedQuotes,
} from "../js/pcm-redactor.js";
import {
  INTERVIEW_FIXTURE as fixture, FALLBACK_PRODUCER_CUTS as radio, FALLBACK_SYNDICATE_CUTS as podcast,
} from "../js/interview-data.js";
import { getCutPlanSnapshot } from "../../site-b/js/studio-data.js";
import { getSyndicatePlanSnapshot } from "../../site-c/js/syndicate-data.js";

const bytes = readFileSync(new URL("../media/school-vote-statement.wav", import.meta.url));
const masterWav = parsePcm16MonoWav(bytes);
const [quote, closing] = fixture.cues;
const source = {
  masterWav, masterCues: fixture.cues, protectedQuotes: [quote], allowedPurposes: fixture.allowedPurposes,
};
const { startSample: start, endSample: end, notStartSample, notEndSample } = quote;
const clip = (startSample, endSample) => ({ startSample, endSample });
const middle = (start + end) / 2;
const repair = [clip(72000, 189600), clip(304800, 384000)];
const render = (clips = repair, options = {}) => redactCutPlan({
  ...source, cutPlan: { ...radio.cuts[0], clips }, ...options,
});
const verify = (redactionResult, options = {}) => verifyProtectedQuotes({ ...source, redactionResult, ...options });
const check = (proposedClips, protectedIntervals = [quote]) =>
  checkQuotePlan({ protectedIntervals, proposedClips, sampleRate: 48000 });

test("V4 fixture and local previews match both owners' public plans and the real source", () => {
  assert.equal(masterWav.sampleCount, 384000);
  assert.equal(masterWav.sampleRate, 48000);
  assert.equal(masterWav.durationSec, 8);
  assert.deepEqual(masterWav.strippedMetadataChunks, ["LIST"]);
  assert.ok(bytes.includes(fixture.privateVault.archiveHandle));
  assert.deepEqual([start, notStartSample, notEndSample, end], [72000, 89280, 99360, 182156]);
  assert.equal(quote.defaultProtected, true);
  assert.equal(quote.text, "I do not support closing our school.");
  assert.deepEqual([closing.startSample, closing.endSample, closing.text], [312000, 371718, "Keep it open."]);
  const { revisionSource, ...chapter } = getSyndicatePlanSnapshot("all", { revision: 2 });
  for (const [local, live] of [[radio, getCutPlanSnapshot()], [podcast, chapter]]) {
    assert.notEqual(local.source, live.source);
    assert.deepEqual({ ...local, source: live.source }, live);
    assert.doesNotMatch(JSON.stringify(local), /privateNotes|archiveHandle|PRIVATE_SOURCE_TAG/);
  }
});

test("pause trims and chapter preserve every protected sample with aligned captions, zero metadata", async () => {
  const result = await redactAllCuts({
    ...source, cutPlans: [{ ...radio.cuts[0], clips: repair }, podcast.cuts[0]],
  });
  assert.deepEqual(result.cuts.map(c => c.keptSamples), [196800, 384000]);
  for (const [i, cut] of result.cuts.entries()) {
    assert.equal(verify(cut).verdict, "intact");
    const output = parsePcm16MonoWav(cut.wavBytes);
    assert.deepEqual(output.strippedMetadataChunks, []);
    assert.equal(Buffer.from(cut.wavBytes).includes(fixture.privateVault.archiveHandle), false);
    const offset = i === 0 ? 0 : start;
    assert.deepEqual(output.samples.subarray(offset, offset + end - start), masterWav.samples.subarray(start, end));
    assert.equal(cut.mappedCues[0].outputStartSample, offset);
    assert.equal(cut.mappedCues[0].outputEndSample, offset + end - start);
    assert.equal(cut.mappedCues[0].text, quote.text);
    assert.equal(cut.vttText.split(quote.text).length, 2);
  }
});

for (const [attack, clips] of [
  ["delete 'not'", radio.cuts[0].clips],
  ["delete one interior sample", [clip(start, middle), clip(middle + 1, end)]],
  ["clip the first sample", [clip(start + 1, end)]],
  ["clip the last sample", [clip(start, end - 1)]],
  ["partially repeat after a complete quotation", [quote, clip(start, middle)]],
  ["reverse the halves", [clip(middle, end), clip(start, middle)]],
  ["repeat the full quotation", [quote, quote]],
  ["insert unrelated audio", [clip(start, middle), closing, clip(middle, end)]],
]) {
  test("public interval and rendered audio checks refuse edits that " + attack, async () => {
    const result = await render(clips);
    assert.equal(result.ok, true);
    for (const verdict of [check(clips), verify(result)]) {
      assert.equal(verdict.ok, false);
      assert.equal(verdict.verdict, "split");
      assert.deepEqual(verdict.brokenIntervals, [clip(start, end)]);
    }
  });
}

test("adjacent placements count as one continuous interval with a single exact caption", async () => {
  const clips = [closing, clip(start, middle), clip(middle, end), clip(0, 200)];
  const result = await render(clips, { protectedQuotes: fixture.cues });
  assert.equal(check(clips, fixture.cues).verdict, "intact");
  assert.equal(verify(result, { protectedQuotes: fixture.cues }).verdict, "intact");
  assert.deepEqual(result.mappedCues.map(c => c.text), [closing.text, quote.text]);
  assert.equal(result.mappedCues[1].outputStartSample, closing.endSample - closing.startSample);
});

test("clean omission removes all placements and captions, even at touching half-open boundaries", async () => {
  const result = await render([clip(0, end), quote, clip(start, 384000)], {
    withdrawnIntervals: [{ ...quote, purposes: ["*"] }],
  });
  assert.equal(result.excisedSamples, 3 * (end - start));
  assert.equal(result.survivingForbiddenSamples, 0);
  assert.deepEqual(result.mappedCues.map(c => c.text), [closing.text]);
  assert.equal(result.vttText.includes(quote.text), false);
  assert.equal(verify(result).verdict, "omitted");
  assert.equal(check([clip(0, start), clip(end, 384000)]).verdict, "omitted");
  assert.equal(verify(await render([quote], { withdrawnIntervals: [quote] })).verdict, "omitted");
  result.vttText += quote.text;
  assert.equal(verify(result).ok, false);
});

test("data labelled as an omission cannot carry substituted speech or a hidden trailing byte", async () => {
  const result = await render([clip(end, 384000)]);
  assert.equal(verify(result).verdict, "omitted");
  const padded = new Uint8Array(result.wavBytes.length + 1);
  padded.set(result.wavBytes);
  assert.equal(verify({ ...result, wavBytes: padded }).ok, false);
  const intact = await render([quote]);
  result.wavBytes.set(intact.wavBytes.subarray(44), 44);
  assert.equal(verify(result).ok, false);
});

for (const [description, change] of [
  ["one-bit PCM flip", r => { r.wavBytes[44 + 2 * (notStartSample - start)] ^= 1; }],
  ["caption text mutation", r => { r.mappedCues[0].text = quote.text.replace("not ", ""); }],
  ["WebVTT-only mutation", r => { r.vttText = r.vttText.replace("not ", ""); }],
  ["one-sample caption drift", r => { r.mappedCues[0].outputEndSample--; }],
  ["output map drift", r => { r.outputSegments[0].outputStartSample++; }],
  ["wav sample-rate edit", r => { r.wavBytes[24] ^= 1; }],
]) {
  test("export verification rejects " + description + " despite unchanged digest fields", async () => {
    const result = await render();
    change(result);
    assert.equal(verify(result).ok, false);
  });
}

test("refuse pitch shifts, speed changes and unknown effects before rendering or previewing", async () => {
  for (const effect of [{ pitchSemitones: 1 }, { pitchShift: 1 }, { speed: 0.9 }, { effects: ["filter"] }]) {
    const clips = [{ ...quote, ...effect }];
    const rejected = await render(clips);
    assert.equal(check(clips).ok, false);
    assert.equal(rejected.ok, false);
    assert.equal(verify(rejected).ok, false);
  }
});

test("refuse invalid and imprecise coordinates and never reflect caller metadata", () => {
  for (const bad of [null, clip(start, start), clip(-1, start), clip(start, 1e18), clip(start, end + 0.1)]) {
    assert.equal(check([quote], [bad]).ok, false);
    assert.equal(check([bad]).ok, false);
  }
  assert.equal(checkQuotePlan(null).ok, false);
  assert.equal(verifyProtectedQuotes({}).ok, false);
  assert.doesNotMatch(JSON.stringify(check([clip(start, middle)], [
    { ...quote, privateNotes: "SECRET" },
  ])), /SECRET|privateNotes|support/);
});

test("a BYO span with no captions is protected, including the first sample after a splice", async () => {
  const options = { masterCues: [], protectedQuotes: [clip(start, end)] };
  const result = await render([closing, quote], options);
  assert.equal(verify(result, options).verdict, "intact");
  assert.equal(result.vttText, "WEBVTT\n");
  const partial = await render([quote], { ...options, withdrawnIntervals: [clip(middle, middle + 1)] });
  assert.equal(verify(partial, options).ok, false);
});

test("duration policy catches even a one-sample overrun or shortfall", async () => {
  for (const samples of [3 * 48000 - 1, 5 * 48000 + 1]) {
    const result = await render([clip(0, samples)]);
    assert.equal(result.durationConstraintMet, false);
  }
});
