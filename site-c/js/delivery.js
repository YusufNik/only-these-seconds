// SPDX-License-Identifier: Apache-2.0
// Shared by the two independently hosted publisher bundles.
// Only the vault holds the original PCM. The publisher can check the declared
// source intervals, the clean WAV shape and the actual file commitments.
import { playableWav } from "./edition-audit.js";
import { domainHash } from "../witness/oaw-write-witness.mjs";

const refuse = (code, reason) => ({ ok: false, code, reason });
const inSource = c => c && Number.isInteger(c.startSample) && Number.isInteger(c.endSample)
  && c.startSample >= 0 && c.startSample < c.endSample && c.endSample <= 384000;

export function checkSlot(cut, clips, protectedQuotes) {
  if (!Array.isArray(clips) || !clips.length || !clips.every(inSource)) {
    return refuse("INVALID_CLIPS", "Each cut needs valid source sample ranges.");
  }
  if (!Array.isArray(protectedQuotes) || !protectedQuotes.every(inSource)) {
    return refuse("INVALID_QUOTES", "The protected ranges are missing or invalid.");
  }
  const samples = clips.reduce((n, c) => n + c.endSample - c.startSample, 0);
  const durationSec = samples / cut.sampleRate;
  const runs = [];
  for (const { startSample, endSample } of clips) {
    const last = runs.at(-1);
    if (last?.endSample === startSample) last.endSample = endSample;
    else runs.push({ startSample, endSample });
  }
  for (const quote of protectedQuotes) {
    const overlaps = runs.filter(c => c.startSample < quote.endSample && c.endSample > quote.startSample);
    if (overlaps.length && (overlaps.length !== 1 || overlaps[0].startSample > quote.startSample
        || overlaps[0].endSample < quote.endSample)) {
      return { ...refuse("SPLIT_QUOTE", "Keep each protected sentence whole or omit it."), durationSec };
    }
  }
  if (durationSec < cut.minDurationSec || durationSec > cut.maxDurationSec) {
    return { ...refuse("DURATION_OUT_OF_RANGE", `${cut.title} must run ${cut.minDurationSec}–${cut.maxDurationSec} seconds.`), durationSec };
  }
  return { ok: true, code: "CLEARED", samples, durationSec };
}

export function reviewPlan(payload, catalog, liveRevision, requiredCuts) {
  if (payload?.editionId !== catalog.editionId) {
    return refuse("WRONG_EDITION", "This approval is for a different edition.");
  }
  if (!requiredCuts.length || payload.studioRevision !== liveRevision) {
    return refuse("STALE_REVISION", `Revision ${liveRevision} is live. Refresh the cut plan and approve it again.`);
  }
  if (payload.termsVersion !== catalog.termsVersion) {
    return refuse("STALE_TERMS", "The release terms have changed.");
  }
  if ((payload.survivingForbiddenSamples ?? 0) !== 0 || (payload.metadataChunksPresent ?? 0) !== 0) {
    return refuse("PRIVACY_VIOLATION", "The vault reports withdrawn audio or source metadata.");
  }
  if (payload.attribution !== catalog.attributionRequired) {
    return refuse("MISSING_CREDIT", "This edition needs the current credit.");
  }
  if (!Array.isArray(payload.cuts) || payload.cuts.length !== requiredCuts.length) {
    return refuse("INCOMPLETE_EDITION", "Approve every cut in the current revision.");
  }
  for (const cut of requiredCuts) {
    const meta = payload.cuts.find(c => c?.cutId === cut.cutId);
    if (!meta || meta.purpose !== cut.purpose) {
      return refuse("WRONG_PURPOSE", `The approval must cover ${cut.title} for the agreed purpose.`);
    }
    const result = checkSlot(cut, meta.clips, payload.protectedQuotes);
    if (!result.ok) return result;
    if (result.samples !== meta.keptSamples) {
      return refuse("LENGTH_MISMATCH", "The declared ranges and WAV length disagree.");
    }
  }
  return { ok: true, revision: liveRevision };
}

async function sha256(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyMedia({ publicPayload, mediaCuts, resource, payloadDigest }) {
  if (!publicPayload || resource !== publicPayload.editionId ||
      await domainHash("args/v1", [publicPayload]) !== payloadDigest) {
    return refuse("PAYLOAD_MISMATCH", "The delivery details changed in transit.");
  }
  const cuts = publicPayload.cuts;
  if (!Array.isArray(cuts) || !cuts.length || new Set(cuts.map(c => c?.cutId)).size !== cuts.length ||
      !Array.isArray(mediaCuts) || mediaCuts.length !== cuts.length) {
    return refuse("MISSING_MEDIA", "The delivery needs a distinct audio file for each cut.");
  }
  const verifiedMedia = [];
  for (const meta of cuts) {
    const media = mediaCuts.find(m => m?.cutId === meta?.cutId);
    const wavBytes = media?.wavBytes instanceof ArrayBuffer ? new Uint8Array(media.wavBytes) : media?.wavBytes;
    if (!Number.isSafeInteger(meta?.keptSamples) || !playableWav(wavBytes, meta.keptSamples) ||
        typeof media.vttText !== "string" || !/^WEBVTT(?:\r?\n|$)/.test(media.vttText)) {
      return refuse("MISSING_MEDIA", "Audio or captions are missing or damaged.");
    }
    const [wavSha256, vttSha256] = await Promise.all([sha256(wavBytes), sha256(media.vttText)]);
    if (wavSha256 !== meta.wavSha256 || vttSha256 !== meta.vttSha256) {
      return refuse("MEDIA_HASH_MISMATCH", "The audio or captions changed in transit.");
    }
    verifiedMedia.push({
      cutId: meta.cutId, title: meta.title, purpose: meta.purpose,
      outputDurationSec: Number((meta.keptSamples / 48000).toFixed(2)),
      wavSha256, vttSha256, wavBytes, vttText: media.vttText,
    });
  }
  return { ok: true, verifiedMedia };
}
