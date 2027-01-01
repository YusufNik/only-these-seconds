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
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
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

  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(44 + i * 2, samples[i], true);
  }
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
  if (!Array.isArray(cutPlan.clips) || cutPlan.clips.length === 0) {
    errors.push("Cut plan must list at least one clip placement.");
  } else {
    for (let i = 0; i < cutPlan.clips.length; i += 1) {
      const clip = cutPlan.clips[i];
      if (!clip || typeof clip !== "object") {
        errors.push(`Clip #${i + 1} is malformed.`);
        continue;
      }
      if (!Number.isInteger(clip.startSample) || !Number.isInteger(clip.endSample)) {
        errors.push(`Clip "${clip.clipId || i}" has non-integer sample bounds.`);
        continue;
      }
      if (clip.startSample < 0 || clip.endSample <= clip.startSample) {
        errors.push(`Clip "${clip.clipId || i}" has invalid interval [${clip.startSample}, ${clip.endSample}).`);
      }
      if (Number.isInteger(sourceSampleCount) && clip.endSample > sourceSampleCount) {
        errors.push(`Clip "${clip.clipId || i}" exceeds source length (${clip.endSample} > ${sourceSampleCount}).`);
      }
      if (clip.speed !== undefined && clip.speed !== 1) {
        errors.push(`Clip "${clip.clipId || i}" uses unsupported speed factor ${clip.speed}; only 1.0x is permitted.`);
      }
      if ((clip.pitchSemitones !== undefined && clip.pitchSemitones !== 0) ||
          (clip.pitchShift !== undefined && clip.pitchShift !== 0) ||
          (clip.pitch !== undefined && clip.pitch !== 0 && clip.pitch !== 1)) {
        errors.push(`Clip "${clip.clipId || i}" declares an unverified pitch shift; refused fail-closed.`);
      }
      if (clip.dsp !== undefined || clip.transform !== undefined) {
        errors.push(`Clip "${clip.clipId || i}" declares an unverified DSP transform; refused fail-closed.`);
      }
      if (Array.isArray(clip.effects) && clip.effects.length > 0) {
        errors.push(`Clip "${clip.clipId || i}" declares unverified DSP effects (${clip.effects.join(", ")}); refused fail-closed.`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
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

  for (const seg of outputSegments) {
    for (const cue of masterCues || []) {
      const ovStart = Math.max(seg.sourceStartSample, cue.startSample);
      const ovEnd = Math.min(seg.sourceEndSample, cue.endSample);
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
      if (hitsForbidden) {
        if (!droppedBoundaryCues.some((c) => c.id === cue.id)) {
          droppedBoundaryCues.push({
            id: cue.id,
            reason: "straddles_redaction_boundary_dropped_pending_review",
          });
        }
        continue;
      }

      const outStartSample = seg.outputStartSample + (ovStart - seg.sourceStartSample);
      const outEndSample = seg.outputStartSample + (ovEnd - seg.sourceStartSample);
      mappedCues.push({
        cueId: cue.id,
        clipId: seg.clipId,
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
    return w.purposes.includes(cutPlan.purpose) || w.purposes.includes("all");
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
    const slice = masterWav.samples.slice(seg.sourceStartSample, seg.sourceEndSample);
    applyMicroFade(slice, seg.fadeIn, seg.fadeOut || i < outputSegments.length - 1, fadeSamples);
    outSamples.set(slice, seg.outputStartSample);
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

  const originalDurationSec = Number((originalSamples / masterWav.sampleRate).toFixed(3));
  const outputDurationSec = Number((keptSamples / masterWav.sampleRate).toFixed(3));
  const minDur = typeof cutPlan.minDurationSec === "number" ? cutPlan.minDurationSec : 0;
  const maxDur = typeof cutPlan.maxDurationSec === "number" ? cutPlan.maxDurationSec : Infinity;
  const durationShortfallSec = outputDurationSec < minDur
    ? Number((minDur - outputDurationSec).toFixed(3))
    : 0;
  const durationOverflowSec = outputDurationSec > maxDur
    ? Number((outputDurationSec - maxDur).toFixed(3))
    : 0;

  return {
    ok: true,
    cutId: cutPlan.cutId,
    title: cutPlan.title || cutPlan.cutId,
    purpose: cutPlan.purpose,
    cutRevision: cutPlan.revision || 1,
    sampleRate: masterWav.sampleRate,
    originalSamples,
    keptSamples,
    excisedSamples,
    survivingForbiddenSamples,
    originalDurationSec,
    outputDurationSec,
    minDurationSec: minDur,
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
 * Redact ALL producer cuts at once and compute aggregate cross-cut proof metrics.
 */
export async function redactAllCuts({
  masterWav,
  masterCues,
  cutPlans,
  withdrawnIntervals,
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
