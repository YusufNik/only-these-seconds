#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Each trial checks a randomized multi-cut withdrawal and a quotation attack.
// The first 2,000 also exercise malformed producer plans as an independent guard.
import assert from "node:assert/strict";
import fs from "node:fs";
import { parsePcm16MonoWav, redactAllCuts, SAMPLE_RATE } from "../site-a/js/pcm-redactor.js";
import { QUOTE_ATTACKS, naiveFirstOccurrenceBaseline, runQuoteTrial } from "../site-a/js/benchmark-suite.js";
import { INTERVIEW_FIXTURE } from "../site-a/js/interview-data.js";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSyntheticMaster(totalSamples) {
  const random = mulberry32(9927);
  const samples = Int16Array.from({ length: totalSamples }, () => Math.floor(random() * 65536) - 32768);
  const pcmBytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  const infoSub = Buffer.from("INFOICMT\x18\x00\x00\x00PRIVATE-HANDLE-FUZZ-99\x00\x00", "binary");
  const listChunk = Buffer.concat([Buffer.from("LIST"), Buffer.alloc(4), infoSub]);
  listChunk.writeUInt32LE(infoSub.length, 4);
  const fmtChunk = Buffer.alloc(24);
  fmtChunk.write("fmt ", 0);
  fmtChunk.writeUInt32LE(16, 4);
  fmtChunk.writeUInt16LE(1, 8);
  fmtChunk.writeUInt16LE(1, 10);
  fmtChunk.writeUInt32LE(SAMPLE_RATE, 12);
  fmtChunk.writeUInt32LE(SAMPLE_RATE * 2, 16);
  fmtChunk.writeUInt16LE(2, 20);
  fmtChunk.writeUInt16LE(16, 22);
  const dataHeader = Buffer.alloc(8);
  dataHeader.write("data", 0);
  dataHeader.writeUInt32LE(pcmBytes.length, 4);
  const body = Buffer.concat([Buffer.from("WAVE"), fmtChunk, listChunk, dataHeader, Buffer.from(pcmBytes)]);
  const riff = Buffer.alloc(8);
  riff.write("RIFF", 0);
  riff.writeUInt32LE(body.length, 4);
  return parsePcm16MonoWav(new Uint8Array(Buffer.concat([riff, body])), { expectedSampleRate: SAMPLE_RATE });
}

const SEED = 20270101;
const TRIALS = 10_000;
const MALFORMED = 2000;
const MASTER_SAMPLES = 96_000;
const PURPOSES = INTERVIEW_FIXTURE.allowedPurposes;

function generatePrivacyCase(randInt, rng) {
  const numCuts = randInt(2, 4);
  const numWithdrawals = randInt(1, 3);
  const cutPlans = [];
  const sharedHotStart = randInt(4000, MASTER_SAMPLES - 24000);
  const sharedHotEnd = sharedHotStart + randInt(2400, 12000);

  for (let c = 0; c < numCuts; c++) {
    const purpose = PURPOSES[c % PURPOSES.length];
    const numClips = randInt(1, 4);
    const clips = [];
    for (let k = 0; k < numClips; k++) {
      // Deliberately reuse the hot region ~65% of the time so multi-cut propagation is heavily stressed
      if (k === 0 && rng() < 0.65) {
        const padL = randInt(0, Math.min(3000, sharedHotStart));
        const padR = randInt(0, Math.min(3000, MASTER_SAMPLES - sharedHotEnd));
        clips.push({ clipId: `c${c}_k${k}`, label: "Clip", startSample: sharedHotStart - padL, endSample: sharedHotEnd + padR });
      } else {
        const s = randInt(0, MASTER_SAMPLES - 2000);
        const e = randInt(s + 500, Math.min(MASTER_SAMPLES, s + 22000));
        clips.push({ clipId: `c${c}_k${k}`, label: "Clip", startSample: s, endSample: e });
      }
    }
    cutPlans.push({
      cutId: `cut_${c}`,
      title: `Cut ${c}`,
      purpose,
      sampleRate: SAMPLE_RATE,
      revision: 1,
      minDurationSec: 0.05,
      maxDurationSec: 10.0,
      clips,
    });
  }

  const withdrawnIntervals = [
    {
      startSample: sharedHotStart,
      endSample: sharedHotEnd,
      purposes: PURPOSES.filter(() => rng() < 0.75),
    },
  ];
  if (withdrawnIntervals[0].purposes.length === 0) withdrawnIntervals[0].purposes.push(PURPOSES[0], PURPOSES[1]);
  for (let w = 1; w < numWithdrawals; w++) {
    const s = randInt(0, MASTER_SAMPLES - 2000);
    const e = randInt(s + 200, Math.min(MASTER_SAMPLES, s + 12000));
    const pList = PURPOSES.filter(() => rng() < 0.6);
    if (pList.length === 0) pList.push(PURPOSES[w % PURPOSES.length]);
    withdrawnIntervals.push({ startSample: s, endSample: e, purposes: pList });
  }
  // Ensure every trial has at least one actual excision, even if all the
  // randomly selected purposes or clip placements missed the withdrawals.
  const hits = cutPlans.some(plan => withdrawnIntervals.some(w =>
    w.purposes.includes(plan.purpose) && plan.clips.some(c =>
      c.startSample < w.endSample && c.endSample > w.startSample)));
  if (!hits) {
    const { purpose, clips: [clip] } = cutPlans[0];
    const startSample = randInt(clip.startSample, clip.endSample - 1);
    withdrawnIntervals[0] = { startSample, endSample: randInt(startSample + 1, clip.endSample), purposes: [purpose] };
  }
  return { cutPlans, withdrawnIntervals };
}

// A source-coordinate bitmap is independent of the engine's interval and
// splice code. Disable fades here to compare every emitted sample exactly.
// The quotation trials use the normal production fade settings.
async function checkPrivacy(master, { cutPlans, withdrawnIntervals }, metrics) {
  const masterCues = withdrawnIntervals.map(({ startSample, endSample }, i) => ({
    startSample, endSample, id: "private-" + i, text: "WITHDRAWAL-" + i,
  }));
  const rendered = await redactAllCuts({
    masterWav: master, masterCues, cutPlans, withdrawnIntervals, allowedPurposes: PURPOSES, fadeSamples: 0,
  });
  if (!rendered.ok || rendered.cuts.length !== cutPlans.length) return false;
  const blocked = new Uint8Array(master.sampleCount);
  const seen = new Set();
  let passed = true;
  let naiveLeak = 0, excisions = 0;
  for (const [index, plan] of cutPlans.entries()) {
    const result = rendered.cuts[index];
    const wav = parsePcm16MonoWav(result.wavBytes);
    metrics.totalExportedWavBytesVerified += result.wavBytes.byteLength;
    metrics.metadataChunksLeaked += wav.strippedMetadataChunks.length;
    if (wav.strippedMetadataChunks.length || result.wavBytes.byteLength !== 44 + 2 * wav.sampleCount
        || Buffer.from(result.wavBytes).includes("PRIVATE-HANDLE")) {
      metrics.metadataLeaks++;
      passed = false;
    }
    blocked.fill(0);
    const active = withdrawnIntervals.filter(w => w.purposes.includes(plan.purpose));
    naiveLeak += naiveFirstOccurrenceBaseline(plan.clips, active, seen).survivingForbidden;
    for (const w of active) {
      blocked.fill(1, w.startSample, w.endSample);
      if (result.vttText.includes(masterCues[withdrawnIntervals.indexOf(w)].text)) {
        metrics.captionLeaks++;
        passed = false;
      }
    }

    let kept = 0, excised = 0, mismatches = 0, forbidden = 0;
    for (const clip of plan.clips) {
      for (let s = clip.startSample; s < clip.endSample; s++) {
        if (blocked[s]) excised++;
        else if (wav.samples[kept++] !== master.samples[s]) mismatches++;
      }
    }
    for (const segment of result.outputSegments) {
      for (let s = segment.sourceStartSample; s < segment.sourceEndSample; s++) forbidden += blocked[s];
    }
    excisions += excised;
    metrics.forbiddenSamplesSurvived += forbidden;
    metrics.excessAllowedSamplesCut += Math.max(0, kept - wav.sampleCount);
    metrics.sampleMismatches += mismatches;
    if (forbidden || mismatches || wav.sampleCount !== kept || result.keptSamples !== kept
        || result.excisedSamples !== excised || result.survivingForbiddenSamples !== 0) passed = false;
  }
  metrics.naiveBaseline.totalLeakedSamples += naiveLeak;
  metrics.totalForbiddenSamplesExcised += excisions;
  if (naiveLeak > 0) metrics.naiveBaseline.casesWithLeakage++;
  return passed && excisions > 0;
}

const attackClasses = [
  "unapproved_purpose",
  "speed_warp",
  "pitch_shift",
  "out_of_bounds_end",
  "negative_start",
  "inverted_range",
  "sample_rate_mismatch",
];

async function checkMalformed(master, i, randInt, kind) {
  const clip = { clipId: "adv_0", label: "Adversarial", startSample: 1000, endSample: 24000 };
  const cut = {
    cutId: "adv_cut",
    title: "Adversarial Cut",
    purpose: "radio_bulletin",
    sampleRate: SAMPLE_RATE,
    revision: 1,
    minDurationSec: 0.1,
    maxDurationSec: 10.0,
    clips: [clip],
  };
  if (kind === "unapproved_purpose") cut.purpose = `undeclared_ai_training_${i}`;
  else if (kind === "speed_warp") clip.speed = 1.0 + (randInt(1, 50) / 100);
  else if (kind === "pitch_shift") clip.pitchSemitones = randInt(1, 6);
  else if (kind === "out_of_bounds_end") clip.endSample = MASTER_SAMPLES + randInt(1, 5000);
  else if (kind === "negative_start") clip.startSample = -randInt(1, 500);
  else if (kind === "inverted_range") { clip.startSample = 30000; clip.endSample = 10000; }
  else if (kind === "sample_rate_mismatch") cut.sampleRate = i % 2 === 0 ? 44100 : 22050;

  const res = await redactAllCuts({
    masterWav: master,
    masterCues: [],
    cutPlans: [cut],
    withdrawnIntervals: [{ startSample: 5000, endSample: 12000, purposes: ["radio_bulletin"] }],
    allowedPurposes: PURPOSES,
  });

  return !res.ok && res.cuts.length === 1 && res.cuts[0].errors?.length > 0;
}

function attackTable(labels) {
  return Object.fromEntries(labels.map(label => [label, { total: 0, blocked: 0 }]));
}

const rng = mulberry32(SEED);
const randInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const synthetic = buildSyntheticMaster(MASTER_SAMPLES);
const statement = parsePcm16MonoWav(fs.readFileSync(new URL("../site-a/media/school-vote-statement.wav", import.meta.url)));
assert.equal(statement.sampleCount, INTERVIEW_FIXTURE.totalSamples);
for (const master of [synthetic, statement]) assert.ok(master.strippedMetadataChunks.includes("LIST"));

const validMultiCut = {
  total: TRIALS, passed: 0, failed: 0, forbiddenSamplesSurvived: 0, excessAllowedSamplesCut: 0,
  sampleMismatches: 0, captionLeaks: 0, metadataLeaks: 0, metadataChunksLeaked: 0, totalForbiddenSamplesExcised: 0,
  totalExportedWavBytesVerified: 0, naiveBaseline: { casesWithLeakage: 0, totalLeakedSamples: 0 },
};
const protectedQuotes = {
  total: TRIALS, blocked: 0, slippedThrough: 0, byAttackClass: attackTable(QUOTE_ATTACKS),
  controls: { intact: { total: 0, passed: 0 }, omitted: { total: 0, passed: 0 } },
};
const adversarialFailClosed = { total: MALFORMED, blocked: 0, slippedThrough: 0, byAttackClass: attackTable(attackClasses) };
const failuresSample = [];
let passedTrials = 0;
const started = performance.now();
for (let i = 0; i < TRIALS; i++) {
  const privacy = await checkPrivacy(synthetic, generatePrivacyCase(randInt, rng), validMultiCut);
  if (privacy) validMultiCut.passed++;
  else validMultiCut.failed++;

  const attack = QUOTE_ATTACKS[i % QUOTE_ATTACKS.length];
  const quote = await runQuoteTrial(statement, attack, randInt, rng() < 0.5);
  const control = protectedQuotes.controls[quote.expected];
  control.total++;
  if (quote.controlPassed) control.passed++;
  const counts = protectedQuotes.byAttackClass[attack];
  counts.total++;
  if (quote.blocked) {
    counts.blocked++;
    protectedQuotes.blocked++;
  } else protectedQuotes.slippedThrough++;

  let malformedBlocked = true;
  if (i < MALFORMED) {
    const kind = attackClasses[i % attackClasses.length];
    malformedBlocked = await checkMalformed(synthetic, i, randInt, kind);
    const entry = adversarialFailClosed.byAttackClass[kind];
    entry.total++;
    if (malformedBlocked) {
      entry.blocked++;
      adversarialFailClosed.blocked++;
    } else adversarialFailClosed.slippedThrough++;
  }
  if (privacy && quote.controlPassed && quote.blocked && malformedBlocked) passedTrials++;
  else if (failuresSample.length < 5) failuresSample.push({ i, privacy, quote, malformedBlocked });
}

const baseline = validMultiCut.naiveBaseline;
baseline.leakageRatePct = Number((100 * baseline.casesWithLeakage / TRIALS).toFixed(2));
baseline.totalLeakedAudioSeconds = Number((baseline.totalLeakedSamples / SAMPLE_RATE).toFixed(2));
const elapsedMs = Math.round(performance.now() - started);
const report = {
  benchmark: "only-these-seconds-pcm-redactor-10k-fuzz/v2",
  generatedAt: new Date().toISOString(), seed: SEED, totalCases: TRIALS, passedTrials,
  elapsedMs, casesPerSecond: Math.round(TRIALS * 1000 / elapsedMs),
  method: "Each trial pairs a synthetic, unfaded, sample-by-sample privacy comparison with one attack and one valid control on the school-vote WAV using production fades. The first 2,000 also check malformed plans.",
  validMultiCut, protectedQuotes, adversarialFailClosed, failuresSample, allPassed: passedTrials === TRIALS,
};
const output = new URL("./results/fuzz-10k-summary.json", import.meta.url);
fs.mkdirSync(new URL(".", output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (!report.allPassed) process.exitCode = 1;
