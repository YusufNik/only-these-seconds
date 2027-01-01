// SPDX-License-Identifier: Apache-2.0
// Deterministic 48 kHz mono 16-bit PCM WAV + WebVTT sample-accurate redaction engine.
// Runs identically in browsers (zero dependencies) and Node.js 22+ tests.
//
// Core invariant:
//   When a narrator withdraws a source interval [startSample, endSample), EVERY clip
//   placement across EVERY derivative edit decision list (EDL) has its requested source
//   range intersected with the complement of the withheld intervals BEFORE concatenation.
//   The rebuilt WAV contains ONLY approved PCM samples and a clean 44-byte RIFF/WAVE
//   header (zero residual INFO/bext/LIST metadata chunks, zero muted-over forbidden samples).

export const SAMPLE_RATE = 48000;
export const CHANNELS = 1;
export const BITS_PER_SAMPLE = 16;
export const DEFAULT_FADE_SAMPLES = 384; // 8 ms raised-cosine fade to prevent splice clicks

/**
 * Parse a standard PCM 16-bit mono WAV ArrayBuffer / Uint8Array.
 * Rejects non-RIFF, non-PCM, non-mono, wrong sample rate, or truncated buffers.
 */
export function parsePcm16MonoWav(buffer, { expectedSampleRate = SAMPLE_RATE } = {}) {
  const bytes = buffer instanceof Uint8Array
    ? buffer
    : new Uint8Array(buffer instanceof ArrayBuffer ? buffer : buffer.buffer, buffer.byteOffset || 0, buffer.byteLength);
  if (bytes.byteLength < 44) {
    throw new Error("WAV buffer too short (< 44 bytes).");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset) =>
    String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);

  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") {
    throw new Error("Invalid WAV header: expected RIFF/WAVE.");
  }

  let audioFormat = null;
  let numChannels = null;
  let sampleRate = null;
  let bitsPerSample = null;
  let dataOffset = null;
  let dataSize = null;
  const extraChunks = [];

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = tag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;
    if (bodyStart + chunkSize > bytes.byteLength) {
      throw new Error(`Truncated WAV chunk "${chunkId}".`);
    }
    if (chunkId === "fmt ") {
      if (chunkSize < 16) throw new Error("Invalid fmt chunk.");
      audioFormat = view.getUint16(bodyStart, true);
      numChannels = view.getUint16(bodyStart + 2, true);
      sampleRate = view.getUint32(bodyStart + 4, true);
      bitsPerSample = view.getUint16(bodyStart + 14, true);
    } else if (chunkId === "data") {
      dataOffset = bodyStart;
      dataSize = chunkSize;
    } else {
      extraChunks.push(chunkId);
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1) throw new Error(`Unsupported WAV format ${audioFormat}; expected PCM (1).`);
  if (numChannels !== CHANNELS) throw new Error(`Unsupported channel count ${numChannels}; expected mono (1).`);
  if (bitsPerSample !== BITS_PER_SAMPLE) throw new Error(`Unsupported bit depth ${bitsPerSample}; expected 16-bit.`);
  if (expectedSampleRate && sampleRate !== expectedSampleRate) {
    throw new Error(`Unexpected sample rate ${sampleRate}; expected ${expectedSampleRate} Hz.`);
  }
  if (dataOffset === null || dataSize === null) {
    throw new Error("WAV missing data chunk.");
  }
  if (dataSize % 2 !== 0) {
    throw new Error("WAV data chunk length is not aligned to 16-bit samples.");
  }

  const sampleCount = dataSize / 2;
  const samples = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = view.getInt16(dataOffset + i * 2, true);
  }

  return {
    sampleRate,
    channels: numChannels,
    bitsPerSample,
    sampleCount,
    durationSec: sampleCount / sampleRate,
    samples,
    strippedMetadataChunks: extraChunks,
  };
}

/**
 * Encode an Int16Array of mono PCM samples into a clean 44-byte-header RIFF/WAVE Uint8Array.
 * Zero extra metadata chunks (INFO/LIST/bext/id3) are emitted.
 */
export function encodePcm16MonoWav(samples, sampleRate = SAMPLE_RATE) {
  if (!(samples instanceof Int16Array)) {
    throw new TypeError("encodePcm16MonoWav expects an Int16Array.");
  }
  const out = new Uint8Array(44 + samples.length * 2);
  out.set(pcmHeader(samples.length, sampleRate));
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(44 + i * 2, samples[i], true);
  }
  return out;
}

function pcmHeader(sampleCount, sampleRate) {
  const dataBytes = sampleCount * 2;
  const out = new Uint8Array(44);
  const view = new DataView(out.buffer);
  const writeAscii = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) out[offset + i] = str.charCodeAt(i);
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  return out;
}

/**
 * Normalize and merge half-open integer intervals [startSample, endSample).
 */
export function normalizeIntervals(intervals, maxSample) {
  const clean = [];
  for (const raw of intervals || []) {
    if (!raw || typeof raw !== "object") throw new Error("Invalid interval object.");
    const start = raw.startSample;
    const end = raw.endSample;
    if (!Number.isInteger(start) || !Number.isInteger(end)) {
      throw new Error(`Interval bounds must be integers: [${start}, ${end}).`);
    }
    if (start < 0 || end < start || (Number.isInteger(maxSample) && end > maxSample)) {
      throw new Error(`Interval out of source bounds [0, ${maxSample}]: [${start}, ${end}).`);
    }
    if (end > start) clean.push({ startSample: start, endSample: end });
  }
  clean.sort((a, b) => a.startSample - b.startSample || a.endSample - b.endSample);
  const merged = [];
  for (const cur of clean) {
    const prev = merged[merged.length - 1];
    if (prev && cur.startSample <= prev.endSample) {
      prev.endSample = Math.max(prev.endSample, cur.endSample);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

/**
 * Compute set difference: [startSample, endSample) minus sorted disjoint forbidden intervals.
 * Returns { keptSpans: [{startSample, endSample}], excisedSpans: [{startSample, endSample}] }.
 */
export function subtractForbiddenIntervals(clipStart, clipEnd, mergedForbidden) {
  const keptSpans = [];
  const excisedSpans = [];
  let cursor = clipStart;

  for (const forbid of mergedForbidden) {
    if (forbid.endSample <= cursor) continue;
    if (forbid.startSample >= clipEnd) break;
    const overlapStart = Math.max(cursor, forbid.startSample);
    const overlapEnd = Math.min(clipEnd, forbid.endSample);
    if (overlapStart > cursor) {
      keptSpans.push({ startSample: cursor, endSample: overlapStart });
    }
    if (overlapEnd > overlapStart) {
      excisedSpans.push({ startSample: overlapStart, endSample: overlapEnd });
    }
    cursor = overlapEnd;
  }

  if (cursor < clipEnd) {
    keptSpans.push({ startSample: cursor, endSample: clipEnd });
  }
  return { keptSpans, excisedSpans };
}

function unsupportedTransform(edit) {
  if (edit.speed !== undefined && edit.speed !== 1) return "unsupported speed";
  if ((edit.pitchSemitones !== undefined && edit.pitchSemitones !== 0) ||
      (edit.pitchShift !== undefined && edit.pitchShift !== 0) ||
      (edit.pitch !== undefined && edit.pitch !== 0 && edit.pitch !== 1)) {
    return "unverified pitch shift";
  }
  if (edit.dsp !== undefined || edit.transform !== undefined ||
      (edit.effects !== undefined && (!Array.isArray(edit.effects) || edit.effects.length))) {
    return "unverified DSP effects";
  }
  return null;
}

/**
 * Validate a producer's cut plan strictly before redacting.
 * Rejects unrecognised effects, non-1x speed changes, unknown purposes, bad sample rate,
 * or invalid clip timestamps (fail-closed per MVP Spec §5).
 */
export function validateCutPlan(cutPlan, {
  sourceSampleCount,
  sourceSampleRate = SAMPLE_RATE,
  allowedPurposes,
} = {}) {
  const errors = [];
  if (!cutPlan || typeof cutPlan !== "object") {
    return { ok: false, errors: ["Cut plan must be an object."] };
  }
  if (!cutPlan.cutId || typeof cutPlan.cutId !== "string") {
    errors.push("Cut plan missing string cutId.");
  }
  if (!cutPlan.purpose || typeof cutPlan.purpose !== "string") {
    errors.push("Cut plan missing purpose.");
  } else if (Array.isArray(allowedPurposes) && !allowedPurposes.includes(cutPlan.purpose)) {
    errors.push(`Unrecognised or unlicensed purpose "${cutPlan.purpose}".`);
  }
  if (cutPlan.sampleRate !== sourceSampleRate) {
    errors.push(`Sample rate mismatch: cut expects ${cutPlan.sampleRate} Hz, master is ${sourceSampleRate} Hz.`);
  }
  const planTransform = unsupportedTransform(cutPlan);
  if (planTransform) errors.push(`Cut plan declares ${planTransform}.`);
  if (!Array.isArray(cutPlan.clips) || cutPlan.clips.length === 0) {
    errors.push("Cut plan must list at least one clip placement.");
  } else {
    for (let i = 0; i < cutPlan.clips.length; i += 1) {
      const clip = cutPlan.clips[i];
      if (!clip || typeof clip !== "object") {
        errors.push(`Clip #${i + 1} is malformed.`);
        continue;
      }
      if (!Number.isSafeInteger(clip.startSample) || !Number.isSafeInteger(clip.endSample)) {
        errors.push(`Clip "${clip.clipId || i}" has non-integer sample bounds.`);
        continue;
      }
      if (clip.startSample < 0 || clip.endSample <= clip.startSample) {
        errors.push(`Clip "${clip.clipId || i}" has invalid interval [${clip.startSample}, ${clip.endSample}).`);
      }
      if (Number.isInteger(sourceSampleCount) && clip.endSample > sourceSampleCount) {
        errors.push(`Clip "${clip.clipId || i}" exceeds source length (${clip.endSample} > ${sourceSampleCount}).`);
      }
      if (clip.sampleRate !== undefined && clip.sampleRate !== sourceSampleRate) {
        errors.push(`Clip "${clip.clipId || i}" does not match the source sample rate.`);
      }
      const transform = unsupportedTransform(clip);
      if (transform) errors.push(`Clip "${clip.clipId || i}" declares ${transform}.`);
    }
  }
  return { ok: errors.length === 0, errors };
}

const boundsOnly = ({ startSample, endSample }) => ({ startSample, endSample });
const validRange = (span) => Number.isSafeInteger(span?.startSample) && span.startSample >= 0
  && Number.isSafeInteger(span.endSample) && span.endSample > span.startSample;
const overlaps = (a, b) => a.startSample < b.endSample && b.startSample < a.endSample;
const broken = (reason, intervals = []) => ({
  ok: false, verdict: "split", brokenIntervals: intervals.map(boundsOnly), reason,
});

// Preserve playback order and multiplicity. Sorting or unioning EDL placements
// would turn reversed halves and repeated excerpts into false positives.
function playbackRuns(clips) {
  const runs = [];
  let offset = 0;
  for (const { startSample, endSample, clipId, outputStartSample = offset } of clips) {
    const previous = runs.at(-1);
    if (previous?.endSample === startSample && outputStartSample === offset) previous.endSample = endSample;
    else runs.push({ startSample, endSample, clipId, outputStartSample });
    offset = outputStartSample + (endSample - startSample);
  }
  return runs;
}

/** Public, timing-only check. The result contains no caller-supplied text or IDs. */
export function checkQuotePlan(input = {}) {
  const { protectedIntervals, proposedClips, sampleRate } = input ?? {};
  if (!Number.isSafeInteger(sampleRate) || sampleRate <= 0 ||
      !Array.isArray(protectedIntervals) || !Array.isArray(proposedClips)) {
    return broken("Provide a positive integer sample rate and two lists of sample intervals.");
  }
  for (const quote of protectedIntervals) {
    if (!validRange(quote) || (quote.sampleRate !== undefined && quote.sampleRate !== sampleRate)) {
      return broken("Invalid protected sample interval.");
    }
  }
  let samples = 0;
  for (const clip of proposedClips) {
    if (!validRange(clip) || (clip.sampleRate !== undefined && clip.sampleRate !== sampleRate)
        || unsupportedTransform(clip)) {
      return broken("Use valid sample intervals at the source rate without effects.", protectedIntervals);
    }
    if (clip.outputStartSample !== undefined && clip.outputStartSample !== samples) {
      return broken("Proposed output positions must be consecutive.", protectedIntervals);
    }
    samples += clip.endSample - clip.startSample;
    if (clip.outputEndSample !== undefined && clip.outputEndSample !== samples) {
      return broken("Output and source lengths must match.", protectedIntervals);
    }
    if (!Number.isSafeInteger(samples)) return broken("Output exceeds exact sample indexing.");
  }
  const runs = playbackRuns(proposedClips);
  const failures = [];
  let anyUsed = false;
  for (const quote of protectedIntervals) {
    let used = false;
    for (const run of runs) {
      if (!overlaps(run, quote)) continue;
      if (used || run.startSample > quote.startSample || run.endSample < quote.endSample) {
        failures.push(quote);
        break;
      }
      used = true;
      anyUsed = true;
    }
  }
  if (failures.length) return broken("Use each protected quotation once in full, or leave it out.", failures);
  const omitted = protectedIntervals.length > 0 && !anyUsed;
  return {
    ok: true, verdict: omitted ? "omitted" : "intact", brokenIntervals: [],
    reason: omitted ? "All protected quotations are absent." : "Every quotation used is contiguous and complete.",
  };
}

function sourcePlacement(segment) {
  return {
    startSample: segment.sourceStartSample,
    endSample: segment.sourceEndSample,
    clipId: segment.clipId,
    outputStartSample: segment.outputStartSample,
  };
}

/**
 * Format seconds into WebVTT timestamp HH:MM:SS.mmm.
 */
export function formatVttTime(seconds) {
  const clamped = Math.max(0, seconds);
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

/**
 * Remap master transcript cues onto the kept output spans of a redacted cut.
 * - Cues wholly inside a kept span are remapped cleanly to their new output timeline.
 * - Cues wholly inside a withheld interval are dropped (removed from VTT).
 * - Cues straddling a withdrawal boundary are dropped and flagged in `droppedBoundaryCues`
 *   so no half-redacted sentence leaks into captions.
 */
export function buildRemappedVtt(masterCues, outputSegments, mergedForbidden, sampleRate = SAMPLE_RATE) {
  const mappedCues = [];
  const droppedForbiddenCues = [];
  const droppedBoundaryCues = [];

  // Adjacent source slices can carry a single caption across their shared edge.
  // Never attach a whole sentence's text to a partial excerpt of its audio.
  for (const seg of playbackRuns(outputSegments.map(sourcePlacement))) {
    for (const cue of masterCues || []) {
      const ovStart = Math.max(seg.startSample, cue.startSample);
      const ovEnd = Math.min(seg.endSample, cue.endSample);
      if (ovEnd <= ovStart) continue;

      // Check whether this cue overlaps ANY forbidden interval at all.
      const hitsForbidden = mergedForbidden.some(
        (f) => Math.max(cue.startSample, f.startSample) < Math.min(cue.endSample, f.endSample),
      );
      const whollyForbidden = mergedForbidden.some(
        (f) => f.startSample <= cue.startSample && f.endSample >= cue.endSample,
      );

      if (whollyForbidden) {
        if (!droppedForbiddenCues.some((c) => c.id === cue.id)) {
          droppedForbiddenCues.push({ id: cue.id, reason: "withdrawn_by_narrator" });
        }
        continue;
      }
      if (hitsForbidden || ovStart !== cue.startSample || ovEnd !== cue.endSample) {
        if (!droppedBoundaryCues.some((c) => c.id === cue.id)) {
          droppedBoundaryCues.push({
            id: cue.id,
            reason: "straddles_redaction_boundary_dropped_pending_review",
          });
        }
        continue;
      }

      const outStartSample = seg.outputStartSample + (ovStart - seg.startSample);
      const outEndSample = seg.outputStartSample + (ovEnd - seg.startSample);
      // Attribute an across-clip caption to the placement where it begins.
      const origin = outputSegments.find(s => s.outputStartSample <= outStartSample && outStartSample < s.outputEndSample);
      mappedCues.push({
        cueId: cue.id,
        clipId: origin?.clipId ?? seg.clipId,
        sourceStartSample: ovStart,
        sourceEndSample: ovEnd,
        outputStartSample: outStartSample,
        outputEndSample: outEndSample,
        startSec: outStartSample / sampleRate,
        endSec: outEndSample / sampleRate,
        speaker: cue.speaker || "Narrator",
        text: cue.text,
      });
    }
  }

  const lines = ["WEBVTT", ""];
  for (let i = 0; i < mappedCues.length; i += 1) {
    const c = mappedCues[i];
    lines.push(`${i + 1}`);
    lines.push(`${formatVttTime(c.startSec)} --> ${formatVttTime(c.endSec)}`);
    lines.push(c.text);
    lines.push("");
  }

  return {
    vttText: lines.join("\n"),
    mappedCues,
    droppedForbiddenCues,
    droppedBoundaryCues,
  };
}

/**
 * Compute SHA-256 hex digest over Uint8Array or string using Web Crypto.
 */
export async function sha256BytesHex(data) {
  const bytes = typeof data === "string"
    ? new TextEncoder().encode(data)
    : (data instanceof Uint8Array ? data : new Uint8Array(data));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Apply raised-cosine micro-fade at splice edges inside a copied Int16 segment so excised
 * transitions sound smooth without introducing any forbidden source sample.
 */
function applyMicroFade(segmentSamples, fadeIn, fadeOut, fadeLen = DEFAULT_FADE_SAMPLES) {
  const n = segmentSamples.length;
  const eff = Math.min(fadeLen, Math.floor(n / 4));
  if (eff <= 1) return segmentSamples;
  if (fadeIn) {
    for (let i = 0; i < eff; i += 1) {
      const gain = 0.5 * (1 - Math.cos((Math.PI * i) / eff));
      segmentSamples[i] = Math.round(segmentSamples[i] * gain);
    }
  }
  if (fadeOut) {
    for (let i = 0; i < eff; i += 1) {
      const gain = 0.5 * (1 - Math.cos((Math.PI * i) / eff));
      const idx = n - 1 - i;
      segmentSamples[idx] = Math.round(segmentSamples[idx] * gain);
    }
  }
  return segmentSamples;
}

/**
 * Redact ONE derivative cut plan against the narrator's purpose-scoped withdrawals.
 *
 * Returns a complete deterministic proof object including:
 *   - clean rebuilt WAV bytes (Uint8Array) + SHA-256 digest
 *   - remapped WebVTT text + SHA-256 digest
 *   - exact sample counts: originalSamples, keptSamples, excisedSamples, survivingForbiddenSamples (always 0)
 *   - duration constraint check against cutPlan.minDurationSec / maxDurationSec
 *   - provenance segments (no raw forbidden audio or private rationale included)
 */
export async function redactCutPlan({
  masterWav,
  masterCues = [],
  cutPlan,
  withdrawnIntervals = [],
  protectedQuotes = masterCues.filter(cue => cue.defaultProtected),
  allowedPurposes,
  fadeSamples = DEFAULT_FADE_SAMPLES,
}) {
  const validation = validateCutPlan(cutPlan, {
    sourceSampleCount: masterWav.sampleCount,
    sourceSampleRate: masterWav.sampleRate,
    allowedPurposes,
  });
  if (!validation.ok) {
    return {
      ok: false,
      cutId: cutPlan?.cutId || "unknown",
      errors: validation.errors,
    };
  }

  // Filter withdrawals applicable to this cut's purpose (or global "*" withdrawals).
  const applicableWithdrawals = (withdrawnIntervals || []).filter((w) => {
    if (!w.purposes || w.purposes.length === 0) return true;
    return w.purposes.includes(cutPlan.purpose) || w.purposes.includes("all") || w.purposes.includes("*");
  });
  const mergedForbidden = normalizeIntervals(applicableWithdrawals, masterWav.sampleCount);

  const outputSegments = [];
  const excisedOccurrences = [];
  let originalSamples = 0;
  let keptSamples = 0;
  let excisedSamples = 0;

  for (const clip of cutPlan.clips) {
    originalSamples += clip.endSample - clip.startSample;
    const { keptSpans, excisedSpans } = subtractForbiddenIntervals(
      clip.startSample,
      clip.endSample,
      mergedForbidden,
    );

    for (const ex of excisedSpans) {
      excisedSamples += ex.endSample - ex.startSample;
      excisedOccurrences.push({
        clipId: clip.clipId,
        sourceStartSample: ex.startSample,
        sourceEndSample: ex.endSample,
        removedSamples: ex.endSample - ex.startSample,
        removedSec: Number(((ex.endSample - ex.startSample) / masterWav.sampleRate).toFixed(3)),
      });
    }

    for (let idx = 0; idx < keptSpans.length; idx += 1) {
      const span = keptSpans[idx];
      const len = span.endSample - span.startSample;
      const touchesStartCut = span.startSample > clip.startSample;
      const touchesEndCut = span.endSample < clip.endSample;
      outputSegments.push({
        clipId: clip.clipId,
        sourceStartSample: span.startSample,
        sourceEndSample: span.endSample,
        outputStartSample: keptSamples,
        outputEndSample: keptSamples + len,
        lengthSamples: len,
        fadeIn: touchesStartCut || outputSegments.length > 0,
        fadeOut: touchesEndCut,
      });
      keptSamples += len;
    }
  }

  // Assemble clean Int16 output buffer strictly from approved source coordinates.
  const outSamples = new Int16Array(keptSamples);
  for (let i = 0; i < outputSegments.length; i += 1) {
    const seg = outputSegments[i];
    // A smooth splice is optional. Exact source PCM within a protected span
    // is mandatory, including when the first/last sample sits on the join.
    const { sourceStartSample: start, sourceEndSample: end } = seg;
    const edge = Math.min(fadeSamples, Math.floor(seg.lengthSamples / 4));
    const fadeAllowed = (startSample, endSample) =>
      edge > 1 && !protectedQuotes.some(quote => overlaps(quote, { startSample, endSample }));
    seg.fadeIn = seg.fadeIn && start !== outputSegments[i - 1]?.sourceEndSample &&
      fadeAllowed(start, start + edge);
    seg.fadeOut = (seg.fadeOut || i < outputSegments.length - 1) &&
      end !== outputSegments[i + 1]?.sourceStartSample && fadeAllowed(end - edge, end);
    const slice = outSamples.subarray(seg.outputStartSample, seg.outputEndSample);
    slice.set(masterWav.samples.subarray(start, end));
    applyMicroFade(slice, seg.fadeIn, seg.fadeOut, fadeSamples);
  }

  // Independent invariant check: verify zero output segment overlaps any forbidden interval.
  let survivingForbiddenSamples = 0;
  for (const seg of outputSegments) {
    for (const forbid of mergedForbidden) {
      const ov = Math.min(seg.sourceEndSample, forbid.endSample) - Math.max(seg.sourceStartSample, forbid.startSample);
      if (ov > 0) survivingForbiddenSamples += ov;
    }
  }
  if (survivingForbiddenSamples !== 0) {
    throw new Error(`INVARIANT VIOLATION: ${survivingForbiddenSamples} forbidden samples survived!`);
  }

  const wavBytes = encodePcm16MonoWav(outSamples, masterWav.sampleRate);
  const wavSha256 = await sha256BytesHex(wavBytes);
  const vtt = buildRemappedVtt(masterCues, outputSegments, mergedForbidden, masterWav.sampleRate);
  const vttSha256 = await sha256BytesHex(vtt.vttText);

  // Formatting is a display concern. Never round an extra sample into a slot.
  const originalDurationSec = originalSamples / masterWav.sampleRate;
  const outputDurationSec = keptSamples / masterWav.sampleRate;
  const minDur = typeof cutPlan.minDurationSec === "number" ? cutPlan.minDurationSec : 0;
  const maxDur = typeof cutPlan.maxDurationSec === "number" ? cutPlan.maxDurationSec : Infinity;
  const durationShortfallSec = Math.max(0, minDur - outputDurationSec);
  const durationOverflowSec = Math.max(0, outputDurationSec - maxDur);

  return {
    ok: true,
    cutId: cutPlan.cutId,
    title: cutPlan.title || cutPlan.cutId,
    purpose: cutPlan.purpose,
    cutRevision: cutPlan.revision || 1,
    sampleRate: masterWav.sampleRate,
    fadeSamples,
    originalSamples,
    keptSamples,
    excisedSamples,
    survivingForbiddenSamples,
    originalDurationSec,
    outputDurationSec,
    minDurationSec: minDur,
    maxDurationSec: maxDur,
    durationShortfallSec,
    durationOverflowSec,
    durationConstraintMet: durationShortfallSec === 0 && durationOverflowSec === 0,
    excisedOccurrences,
    outputSegments,
    wavBytes,
    wavSha256,
    vttText: vtt.vttText,
    vttSha256,
    mappedCues: vtt.mappedCues,
    droppedForbiddenCues: vtt.droppedForbiddenCues,
    droppedBoundaryCues: vtt.droppedBoundaryCues,
    metadataChunksPresent: 0,
  };
}

/**
 * Verify the actual export, independently of its reported hashes or duration.
 * A source map alone cannot detect substituted PCM, an unaccounted tail or a
 * caption changed after rendering. A substring search alone cannot distinguish
 * repeated words or silence at different source coordinates.
 */
export function verifyProtectedQuotes(input = {}) {
  const { masterWav, masterCues = [], protectedQuotes, redactionResult: result } = input ?? {};
  if (!(masterWav?.samples instanceof Int16Array) || masterWav.sampleCount !== masterWav.samples.length ||
      !Array.isArray(masterCues) || !Array.isArray(protectedQuotes) || result?.ok !== true ||
      result.sampleRate !== masterWav.sampleRate || !Array.isArray(result.outputSegments) ||
      !Array.isArray(result.mappedCues) || !(result.wavBytes instanceof Uint8Array) ||
      !Number.isSafeInteger(result.fadeSamples) || result.fadeSamples < 0 ||
      result.survivingForbiddenSamples !== 0 || unsupportedTransform(result)) {
    return broken("Missing or invalid source, audio or caption evidence.");
  }
  const { sampleCount, sampleRate, samples } = masterWav;
  const { outputSegments, keptSamples, wavBytes, mappedCues, fadeSamples } = result;
  for (const cue of masterCues) {
    if (!validRange(cue) || cue.endSample > sampleCount || typeof cue.text !== "string") {
      return broken("Invalid source caption.");
    }
  }
  for (const quote of protectedQuotes) {
    if (!validRange(quote) || quote.endSample > sampleCount) return broken("Invalid protected interval.");
    // Local waveform selections need no transcript. A supplied caption,
    // however, must be anchored to exactly those samples in the source.
    if (quote.text !== undefined && !masterCues.some(cue =>
      cue.startSample === quote.startSample && cue.endSample === quote.endSample && cue.text === quote.text)) {
      return broken("The protected text does not match the source caption.", [quote]);
    }
  }

  let next = 0;
  const clips = [];
  for (const seg of outputSegments) {
    if (!Number.isSafeInteger(seg?.sourceStartSample) || !Number.isSafeInteger(seg.sourceEndSample)) {
      return broken("Expected integer source coordinates.", protectedQuotes);
    }
    const length = seg.sourceEndSample - seg.sourceStartSample;
    if (seg.sourceEndSample > sampleCount ||
        seg.outputStartSample !== next || seg.outputEndSample !== next + length ||
        seg.lengthSamples !== length || unsupportedTransform(seg)) {
      return broken("The output timeline has gaps, overlaps or invalid source coordinates.", protectedQuotes);
    }
    next += length;
    clips.push(sourcePlacement(seg));
  }
  const plan = checkQuotePlan({ protectedIntervals: protectedQuotes, proposedClips: clips, sampleRate });
  if (!plan.ok) return plan;
  if (next !== keptSamples || wavBytes.length !== 44 + 2 * next ||
      pcmHeader(next, sampleRate).some((byte, i) => byte !== wavBytes[i])) {
    return broken("The WAV does not match the clean, sample-accurate timeline.", protectedQuotes);
  }

  // Check *all* delivered samples. In particular an omitted quote cannot
  // hide behind a relabelled non-quote segment. Replay only declared edge
  // fades, and always compare protected samples against the untouched master.
  const pcm = new DataView(wavBytes.buffer, wavBytes.byteOffset + 44, 2 * next);
  for (const seg of outputSegments) {
    const source = samples.subarray(seg.sourceStartSample, seg.sourceEndSample);
    const expected = seg.fadeIn || seg.fadeOut
      ? applyMicroFade(source.slice(), seg.fadeIn, seg.fadeOut, fadeSamples)
      : source;
    for (let i = 0; i < source.length; i += 1) {
      const sample = pcm.getInt16(2 * (seg.outputStartSample + i), true);
      const index = seg.sourceStartSample + i;
      if (sample !== expected[i] || (sample !== source[i] && protectedQuotes.some(
        quote => quote.startSample <= index && index < quote.endSample,
      ))) {
        return broken("The waveform differs from the source samples.", protectedQuotes);
      }
    }
  }

  // Re-derive every cue from the verified spans. Comparing both formats
  // catches even a one-sample drift that rounds to the same WebVTT millisecond.
  const captions = buildRemappedVtt(masterCues, outputSegments, [], sampleRate);
  if (captions.vttText !== result.vttText || captions.mappedCues.length !== mappedCues.length ||
      captions.mappedCues.some((cue, i) => Object.keys(cue).some(key => cue[key] !== mappedCues[i]?.[key]))) {
    return broken("Caption text or sample alignment changed.", protectedQuotes);
  }
  return plan;
}

/**
 * Redact ALL producer cuts at once and compute aggregate cross-cut proof metrics.
 */
export async function redactAllCuts({
  masterWav,
  masterCues,
  cutPlans,
  withdrawnIntervals,
  protectedQuotes,
  fadeSamples,
  allowedPurposes,
}) {
  const results = [];
  let totalExcisedSamples = 0;
  let totalSurvivingForbiddenSamples = 0;
  let totalExcisedOccurrences = 0;
  const brokenDurationCuts = [];

  for (const plan of cutPlans) {
    const res = await redactCutPlan({
      masterWav,
      masterCues,
      cutPlan: plan,
      withdrawnIntervals,
      protectedQuotes,
      fadeSamples,
      allowedPurposes,
    });
    results.push(res);
    if (res.ok) {
      totalExcisedSamples += res.excisedSamples;
      totalSurvivingForbiddenSamples += res.survivingForbiddenSamples;
      totalExcisedOccurrences += res.excisedOccurrences.length;
      if (!res.durationConstraintMet) {
        brokenDurationCuts.push({
          cutId: res.cutId,
          title: res.title,
          outputDurationSec: res.outputDurationSec,
          minDurationSec: res.minDurationSec,
          durationShortfallSec: res.durationShortfallSec,
        });
      }
    }
  }

  return {
    ok: results.every((r) => r.ok),
    cuts: results,
    summary: {
      cutCount: results.length,
      totalExcisedSamples,
      totalExcisedSec: Number((totalExcisedSamples / masterWav.sampleRate).toFixed(3)),
      totalExcisedOccurrences,
      totalSurvivingForbiddenSamples,
      brokenDurationCuts,
    },
  };
}

/**
 * Compute downsampled peak envelope buckets for rendering a crisp waveform Canvas without
 * touching Web Audio decodeAudioData (works instantaneously on raw Int16 PCM).
 */
export function computeWaveformPeaks(samples, bucketCount = 240) {
  const peaks = new Float32Array(bucketCount);
  if (!samples || samples.length === 0) return peaks;
  const step = samples.length / bucketCount;
  for (let b = 0; b < bucketCount; b += 1) {
    const start = Math.floor(b * step);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((b + 1) * step)));
    let maxAbs = 0;
    for (let i = start; i < end; i += 1) {
      const v = Math.abs(samples[i]);
      if (v > maxAbs) maxAbs = v;
    }
    peaks[b] = maxAbs / 32768;
  }
  return peaks;
}
