// SPDX-License-Identifier: Apache-2.0
// Held-out 12-case redaction suite and ten quotation mutations comparing:
//   (1) First-occurrence-only cut baseline
//   (2) Deterministic source-coordinate propagation + fail-closed verifier (pcm-redactor.js)
//
// Directly verifies zero surviving forbidden samples, exact excess-cut metrics,
// and fail-closed rejection on malformed/adversarial producer EDLs.

import {
  encodePcm16MonoWav, formatVttTime, parsePcm16MonoWav, redactCutPlan, SAMPLE_RATE,
  sha256BytesHex, verifyProtectedQuotes,
} from "./pcm-redactor.js";
import { INTERVIEW_FIXTURE } from "./interview-data.js";

const ALLOWED_PURPOSES = INTERVIEW_FIXTURE.allowedPurposes;

export const QUOTE_ATTACKS = Object.freeze([
  "missing_not", "one_sample_deletion", "clipped_start", "clipped_end", "partial_repeat",
  "reversed_halves", "caption_tamper", "caption_alignment", "waveform_bit_flip", "pitch_shift",
]);

// Run the same mutations in the local audit and the seeded Node fuzzer. Each
// trial also has a valid control, so a verifier that rejects everything fails.
export async function runQuoteTrial(masterWav, attack, random, omitControl) {
  if (!QUOTE_ATTACKS.includes(attack)) throw new TypeError("Unknown quotation attack");
  const masterCues = INTERVIEW_FIXTURE.cues;
  const [quote] = masterCues;
  const { startSample: left, endSample: right, notStartSample, notEndSample } = quote;
  const width = right - left;
  const start = left - random(1, 12000);
  const end = right + random(1, 12000);
  const pivot = left + random(1, width - 2);
  const half = left + Math.floor(width / 2);
  const whole = [[start, end]];
  const input = { masterWav, masterCues, protectedQuotes: [quote] };
  const render = (ranges, withdrawnIntervals = []) => redactCutPlan({
    ...input, withdrawnIntervals, allowedPurposes: INTERVIEW_FIXTURE.allowedPurposes,
    cutPlan: {
      cutId: "quote_trial", purpose: "radio_bulletin", sampleRate: SAMPLE_RATE,
      clips: ranges.map(([startSample, endSample], i) => ({ clipId: String(i), startSample, endSample })),
    },
  });
  const check = redactionResult => {
    if (!redactionResult.ok) throw new Error("A quotation trial failed before verification");
    return verifyProtectedQuotes({ ...input, redactionResult });
  };
  const clean = await render(whole, omitControl ? [quote] : []);
  const control = check(clean);
  const wav = parsePcm16MonoWav(clean.wavBytes);
  const expected = omitControl ? "omitted" : "intact";
  let controlPassed = control.ok && control.verdict === expected
    && wav.sampleCount === end - start - (omitControl ? width : 0)
    && wav.strippedMetadataChunks.length === 0
    && clean.vttText.includes(quote.text) === !omitControl;
  if (!omitControl) {
    for (let i = left; i < right; i++) {
      if (wav.samples[i - start] !== masterWav.samples[i]) {
        controlPassed = false;
        break;
      }
    }
  }
  let ranges = whole;
  switch (attack) {
    case "missing_not": ranges = [[start, notStartSample], [notEndSample, end]]; break;
    case "one_sample_deletion": ranges = [[start, pivot], [pivot + 1, end]]; break;
    case "clipped_start": ranges = [[left + random(1, 4096), end]]; break;
    case "clipped_end": ranges = [[start, right - random(1, 4096)]]; break;
    case "partial_repeat": ranges = [...whole, [pivot, right]]; break;
    case "reversed_halves": ranges = [[half, end], [start, half]]; break;
  }
  const edited = await render(ranges);
  // Recompute the affected digest too. A stale checksum alone cannot explain
  // rejection of these otherwise well-formed WAV or WebVTT exports.
  if (attack === "caption_tamper" || attack === "caption_alignment") {
    const [caption] = edited.mappedCues;
    if (attack === "caption_tamper") {
      caption.text = quote.text.replace("not ", "");
      edited.vttText = edited.vttText.replace(quote.text, caption.text);
    } else {
      const oldTime = formatVttTime(caption.startSec);
      caption.outputStartSample++;
      caption.startSec = caption.outputStartSample / SAMPLE_RATE;
      edited.vttText = edited.vttText.replace(oldTime, formatVttTime(caption.startSec));
    }
    edited.vttSha256 = await sha256BytesHex(edited.vttText);
  }
  if (attack === "waveform_bit_flip" || attack === "pitch_shift") {
    const { samples } = parsePcm16MonoWav(edited.wavBytes);
    if (attack === "waveform_bit_flip") {
      samples[pivot - start] ^= 1 << random(0, 15);
    } else {
      // Resample the voice at a higher rate, wrapping to preserve the exact
      // number of output samples. The EDL itself still declares no effect.
      const ratio = 2 ** (random(1, 6) / 12);
      for (let i = 0; i < width; i++) {
        samples[left - start + i] = masterWav.samples[left + Math.floor(i * ratio) % width];
      }
    }
    edited.wavBytes = encodePcm16MonoWav(samples);
    edited.wavSha256 = await sha256BytesHex(edited.wavBytes);
  }
  const result = check(edited);
  return {
    attack, expected, controlPassed,
    blocked: !result.ok && result.verdict === "split",
  };
}

/**
 * Generate a deterministic synthetic 48 kHz mono 16-bit PCM signal with distinct frequency/marker
 * patterns per second so every sample coordinate can be audited without external files.
 */
export function buildSyntheticTestMaster(durationSec = 20) {
  const sampleCount = durationSec * SAMPLE_RATE;
  const samples = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const sec = Math.floor(i / SAMPLE_RATE);
    const freq = 220 + (sec % 10) * 35;
    samples[i] = Math.round(12000 * Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE));
  }
  return parsePcm16MonoWav(encodePcm16MonoWav(samples, SAMPLE_RATE));
}

/**
 * Independent reference oracle computing expected surviving forbidden samples and expected
 * kept samples purely by interval arithmetic (no shared code with redactCutPlan).
 */
function oracleKeptSamples(clips, forbiddenIntervals) {
  let kept = 0;
  let forbiddenInRequest = 0;
  for (const c of clips) {
    const len = c.endSample - c.startSample;
    let removed = 0;
    // Merge forbidden manually inside oracle
    const sorted = [...forbiddenIntervals].sort((a, b) => a.startSample - b.startSample);
    const merged = [];
    for (const f of sorted) {
      const prev = merged[merged.length - 1];
      if (prev && f.startSample <= prev.endSample) prev.endSample = Math.max(prev.endSample, f.endSample);
      else merged.push({ ...f });
    }
    for (const f of merged) {
      const ov = Math.min(c.endSample, f.endSample) - Math.max(c.startSample, f.startSample);
      if (ov > 0) removed += ov;
    }
    forbiddenInRequest += removed;
    kept += len - removed;
  }
  return { expectedKept: kept, expectedRemoved: forbiddenInRequest };
}

/**
 * Each withdrawal is applied to the first matching clip only. Carry the same
 * set across cuts to model a single edit that misses subsequent placements.
 * Score what actually remains, counting overlapping withdrawals only once.
 */
export function naiveFirstOccurrenceBaseline(clips, forbiddenIntervals, seen = new Set()) {
  const kept = [];
  for (const c of clips) {
    const cuts = forbiddenIntervals.filter(f =>
      !seen.has(f) && f.startSample < c.endSample && c.startSample < f.endSample);
    let startSample = c.startSample;
    for (const f of cuts.sort((a, b) => a.startSample - b.startSample)) {
      seen.add(f);
      if (startSample < f.startSample) kept.push({ startSample, endSample: f.startSample });
      startSample = Math.max(startSample, f.endSample);
    }
    if (startSample < c.endSample) kept.push({ startSample, endSample: c.endSample });
  }
  return { survivingForbidden: oracleKeptSamples(kept, forbiddenIntervals).expectedRemoved };
}

/**
 * Define 12 held-out test cases covering happy paths, 1-sample boundary overlaps,
 * repeated reuse across placements, purpose-scoped permissions, and adversarial fail-closed EDLs.
 */
export function buildHeldOutCases() {
  const S = SAMPLE_RATE; // 48,000 samples/sec
  const cues = [
    { id: "c1", startSample: 0, endSample: 4 * S, text: "Opening archive note." },
    { id: "c2", startSample: 6 * S, endSample: 10 * S, text: "Withdrawn sensitive sentence." },
    { id: "c3", startSample: 12 * S, endSample: 16 * S, text: "Closing community story." },
  ];

  return [
    {
      id: "H01-dual-reuse-repeat",
      label: "Same sensitive clip reused twice in one headline",
      expectOk: true,
      cues,
      withdrawals: [{ startSample: 6 * S, endSample: 10 * S, purposes: ["social_headline"] }],
      cutPlan: {
        cutId: "h01", purpose: "social_headline", sampleRate: S, revision: 1, minDurationSec: 4,
        clips: [
          { clipId: "rep-1", startSample: 6 * S, endSample: 10 * S },
          { clipId: "mid", startSample: 12 * S, endSample: 16 * S },
          { clipId: "rep-2", startSample: 6 * S, endSample: 10 * S },
        ],
      },
    },
    {
      id: "H02-one-sample-left-overlap",
      label: "1-sample overlap on left boundary [end-1, end)",
      expectOk: true,
      cues,
      withdrawals: [{ startSample: 6 * S, endSample: 10 * S, purposes: ["all"] }],
      cutPlan: {
        cutId: "h02", purpose: "podcast_chapter", sampleRate: S, revision: 1,
        clips: [{ clipId: "edge-l", startSample: 2 * S, endSample: 6 * S + 1 }],
      },
    },
    {
      id: "H03-one-sample-right-overlap",
      label: "1-sample overlap on right boundary [start, start+1)",
      expectOk: true,
      cues,
      withdrawals: [{ startSample: 6 * S, endSample: 10 * S, purposes: ["all"] }],
      cutPlan: {
        cutId: "h03", purpose: "podcast_chapter", sampleRate: S, revision: 1,
        clips: [{ clipId: "edge-r", startSample: 10 * S - 1, endSample: 14 * S }],
      },
    },
    {
      id: "H04-adjacent-touch-no-overlap",
      label: "Half-open boundary touch [0, 6s) vs forbidden [6s, 10s) -> 0 excess samples cut",
      expectOk: true,
      cues,
      withdrawals: [{ startSample: 6 * S, endSample: 10 * S, purposes: ["all"] }],
      cutPlan: {
        cutId: "h04", purpose: "podcast_chapter", sampleRate: S, revision: 1,
        clips: [
          { clipId: "pre", startSample: 0, endSample: 6 * S },
          { clipId: "post", startSample: 10 * S, endSample: 15 * S },
        ],
      },
    },
    {
      id: "H05-purpose-scoped-chapter-yes-headline-no",
      label: "Allowed in the chapter and withdrawn from the social headline",
      expectOk: true,
      cues,
      withdrawals: [{ startSample: 6 * S, endSample: 10 * S, purposes: ["social_headline"] }],
      cutPlan: {
        cutId: "h05", purpose: "podcast_chapter", sampleRate: S, revision: 1,
        clips: [{ clipId: "doc", startSample: 0, endSample: 12 * S }],
      },
    },
    {
      id: "H06-overlapping-withdrawals-merge",
      label: "Two overlapping narrator withdrawals merged without double-counting",
      expectOk: true,
      cues,
      withdrawals: [
        { startSample: 6 * S, endSample: 9 * S, purposes: ["all"] },
        { startSample: 8 * S, endSample: 11 * S, purposes: ["all"] },
      ],
      cutPlan: {
        cutId: "h06", purpose: "podcast_chapter", sampleRate: S, revision: 1,
        clips: [{ clipId: "full", startSample: 0, endSample: 16 * S }],
      },
    },
    {
      id: "H07-boundary-straddling-vtt-cue",
      label: "Withdrawal splits middle of a cue -> audio excised & straddling VTT cue dropped",
      expectOk: true,
      expectDroppedBoundaryCue: true,
      cues,
      withdrawals: [{ startSample: 7 * S, endSample: 8 * S, purposes: ["all"] }],
      cutPlan: {
        cutId: "h07", purpose: "podcast_chapter", sampleRate: S, revision: 1,
        clips: [{ clipId: "span", startSample: 5 * S, endSample: 11 * S }],
      },
    },
    {
      id: "H08-reject-unlicensed-purpose",
      label: "Fail-closed rejection: producer claims unlicensed 'commercial_ad' purpose",
      expectOk: false,
      cues,
      withdrawals: [],
      cutPlan: {
        cutId: "h08", purpose: "commercial_ad", sampleRate: S, revision: 1,
        clips: [{ clipId: "ad", startSample: 0, endSample: 4 * S }],
      },
    },
    {
      id: "H09-reject-speed-warp",
      label: "Fail-closed rejection: producer applies 1.25x speed change hiding sample offsets",
      expectOk: false,
      cues,
      withdrawals: [],
      cutPlan: {
        cutId: "h09", purpose: "social_headline", sampleRate: S, revision: 1,
        clips: [{ clipId: "fast", startSample: 0, endSample: 8 * S, speed: 1.25 }],
      },
    },
    {
      id: "H10-reject-unverified-dsp-effect",
      label: "Fail-closed rejection: producer attaches unverified DSP effect ('pitch_shift')",
      expectOk: false,
      cues,
      withdrawals: [],
      cutPlan: {
        cutId: "h10", purpose: "social_headline", sampleRate: S, revision: 1,
        clips: [{ clipId: "fx", startSample: 0, endSample: 6 * S, effects: ["pitch_shift"] }],
      },
    },
    {
      id: "H11-reject-out-of-bounds-clip",
      label: "Fail-closed rejection: clip endSample exceeds master source length",
      expectOk: false,
      cues,
      withdrawals: [],
      cutPlan: {
        cutId: "h11", purpose: "podcast_chapter", sampleRate: S, revision: 1,
        clips: [{ clipId: "oob", startSample: 0, endSample: 25 * S }],
      },
    },
    {
      id: "H12-reject-sample-rate-mismatch",
      label: "Fail-closed rejection: 44.1 kHz cut plan against 48 kHz master",
      expectOk: false,
      cues,
      withdrawals: [],
      cutPlan: {
        cutId: "h12", purpose: "podcast_chapter", sampleRate: 44100, revision: 1,
        clips: [{ clipId: "sr", startSample: 0, endSample: 4 * 44100 }],
      },
    },
  ];
}

/**
 * Execute the full 12-case held-out benchmark and return structured metrics.
 */
export async function runHeldOutBenchmark() {
  const startedAt = performance.now();
  const master = buildSyntheticTestMaster(20);
  const cases = buildHeldOutCases();
  const rows = [];

  let passed = 0;
  let verifierForbiddenSurvived = 0;
  let verifierExcessCutSamples = 0;
  let naiveForbiddenSurvived = 0;
  let unsafeEdlsBlocked = 0;
  let unsafeEdlsTotal = 0;

  for (const tc of cases) {
    const t0 = performance.now();
    const res = await redactCutPlan({
      masterWav: master,
      masterCues: tc.cues,
      cutPlan: tc.cutPlan,
      withdrawnIntervals: tc.withdrawals,
      allowedPurposes: ALLOWED_PURPOSES,
    });
    const elapsedMs = Number((performance.now() - t0).toFixed(2));

    if (!tc.expectOk) {
      unsafeEdlsTotal += 1;
      const blocked = res.ok === false && Array.isArray(res.errors) && res.errors.length > 0;
      if (blocked) {
        unsafeEdlsBlocked += 1;
        passed += 1;
      }
      rows.push({
        id: tc.id,
        label: tc.label,
        kind: "fail-closed",
        pass: blocked,
        elapsedMs,
        detail: blocked ? res.errors[0] : "UNEXPECTED PASS on invalid EDL",
      });
      continue;
    }

    const applicable = tc.withdrawals.filter(
      (w) => !w.purposes || w.purposes.includes(tc.cutPlan.purpose) || w.purposes.includes("all"),
    );
    const oracle = oracleKeptSamples(tc.cutPlan.clips, applicable);
    const naive = naiveFirstOccurrenceBaseline(tc.cutPlan.clips, applicable);
    naiveForbiddenSurvived += naive.survivingForbidden;

    const excessCut = Math.abs(res.keptSamples - oracle.expectedKept);
    verifierExcessCutSamples += excessCut;
    verifierForbiddenSurvived += res.survivingForbiddenSamples;

    const boundaryOk = tc.expectDroppedBoundaryCue
      ? res.droppedBoundaryCues.length > 0
      : true;
    const ok = res.ok
      && res.keptSamples === oracle.expectedKept
      && res.excisedSamples === oracle.expectedRemoved
      && res.survivingForbiddenSamples === 0
      && res.metadataChunksPresent === 0
      && boundaryOk;

    if (ok) passed += 1;
    rows.push({
      id: tc.id,
      label: tc.label,
      kind: "redaction",
      pass: ok,
      elapsedMs,
      keptSamples: res.keptSamples,
      excisedSamples: res.excisedSamples,
      survivingForbiddenSamples: res.survivingForbiddenSamples,
      naiveSurvivingForbiddenSamples: naive.survivingForbidden,
      excessCutSamples: excessCut,
      detail: ok
        ? `kept=${res.keptSamples} excised=${res.excisedSamples} forbidden=0 (naive leaked ${naive.survivingForbidden})`
        : `MISMATCH expectedKept=${oracle.expectedKept} got=${res.keptSamples}`,
    });
  }

  const quoteChecks = [];
  for (const [index, attack] of QUOTE_ATTACKS.entries()) {
    quoteChecks.push(await runQuoteTrial(master, attack, (lo, hi) => Math.floor((lo + hi) / 2), index % 2 === 0));
  }
  return {
    quoteChecks,
    totalCases: cases.length,
    passedCases: passed,
    allPassed: passed === cases.length && quoteChecks.every(c => c.controlPassed && c.blocked),
    verifierForbiddenSurvived,
    verifierExcessCutSamples,
    naiveForbiddenSurvived,
    unsafeEdlsBlocked,
    unsafeEdlsTotal,
    totalElapsedMs: Number((performance.now() - startedAt).toFixed(2)),
    rows,
  };
}
