// SPDX-License-Identifier: Apache-2.0
// Authoritative public studio cut plans and broadcast release terms for
// Site B (Harborlight Community Radio — Producer Cut Desk).
// Contains ZERO private narrator identity, ZERO master audio, and ZERO embargo rationales.

export const STUDIO_CATALOG = Object.freeze({
  studioName: "Harborlight Community Radio Studio",
  editionId: "season4-ep07-mill-street",
  broadcastSeries: "Harborlight Voices · Season 4",
  revision: 4,
  termsVersion: "HL-TERMS-2026-v4",
  sampleRate: 48000,
  channels: 1,
  bitsPerSample: 16,
  allowedPurposes: Object.freeze(["radio_documentary", "promo_teaser", "archive_reading_room"]),
  attributionRequired: "Maren (Mill Street Oral History Archive, 1998)",
  expiryDate: "2027-12-31",
  policySummary: [
    "Harborlight Studio publishes exact 48 kHz source-sample edit decision lists (EDLs) so narrators can verify every derivative placement before broadcast.",
    "Harborlight never requests or stores unredacted master recordings, narrator identity records, or private withdrawal rationales.",
    "Every accepted edition is verified by SHA-256 WAV and WebVTT digests and committed under an idempotent owner lock so lost replies never create duplicate editions.",
    "Promo teaser spots require 8.5–14.0 seconds runtime; if narrator redaction shortens a teaser below 8.5 seconds, Harborlight accepts either an approved replacement clip or a formal hold-for-recut decision.",
  ],
  cuts: Object.freeze([
    Object.freeze({
      cutId: "radio_feature",
      title: "Mill Street 1998 — Documentary Radio Feature",
      purpose: "radio_documentary",
      sampleRate: 48000,
      revision: 4,
      minDurationSec: 16.0,
      maxDurationSec: 32.0,
      broadcastSlot: "Sunday 19:00 Community Documentary",
      clips: Object.freeze([
        Object.freeze({
          clipId: "doc_full_interview",
          label: "Full Interview Master Span",
          startSample: 0,
          endSample: 1282736,
        }),
      ]),
    }),
    Object.freeze({
      cutId: "promo_teaser",
      title: "Season 4 Audio Trailer — Promo Spot",
      purpose: "promo_teaser",
      sampleRate: 48000,
      revision: 4,
      minDurationSec: 8.5,
      maxDurationSec: 14.0,
      broadcastSlot: "Weekday 08:30 & 17:30 On-Air Promo",
      producerNote: "Reuses source seconds 10.67–16.61 (samples 511,932–797,188) as the opening teaser hook, plus source seconds 21.84–26.72 as the closing beat.",
      clips: Object.freeze([
        Object.freeze({
          clipId: "teaser_hook_mid",
          label: "Trailer Hook (Reused Mid-Interview Clip)",
          startSample: 511932,
          endSample: 797188,
        }),
        Object.freeze({
          clipId: "teaser_close_loaves",
          label: "Trailer Closing Beat (Sourdough Loaves)",
          startSample: 1048386,
          endSample: 1282736,
        }),
      ]),
    }),
  ]),
});

/**
 * Pure helper to return a plain JSON copy of the requested cut plan(s) for bridge reads
 * and local agent actions.
 */
export function getCutPlanSnapshot(edition = "all") {
  const wanted = typeof edition === "string" ? edition.trim().toLowerCase() : "all";
  let cuts = STUDIO_CATALOG.cuts;
  if (wanted && wanted !== "all") {
    cuts = STUDIO_CATALOG.cuts.filter(
      (c) => c.cutId === wanted || c.purpose === wanted,
    );
    if (cuts.length === 0) {
      return {
        ok: false,
        reason: `Unknown cut edition "${edition}". Available cuts: radio_feature, promo_teaser, or all.`,
      };
    }
  }
  return {
    ok: true,
    source: "live_peer_bridge",
    studioName: STUDIO_CATALOG.studioName,
    editionId: STUDIO_CATALOG.editionId,
    revision: STUDIO_CATALOG.revision,
    termsVersion: STUDIO_CATALOG.termsVersion,
    sampleRate: STUDIO_CATALOG.sampleRate,
    attributionRequired: STUDIO_CATALOG.attributionRequired,
    expiryDate: STUDIO_CATALOG.expiryDate,
    cuts: cuts.map((c) => ({
      ...c,
      clips: c.clips.map((cl) => ({ ...cl })),
    })),
  };
}

/**
 * Pure helper to return Harborlight Studio's public broadcast release terms.
 */
export function getReleaseTermsSnapshot() {
  return {
    ok: true,
    studioName: STUDIO_CATALOG.studioName,
    broadcastSeries: STUDIO_CATALOG.broadcastSeries,
    editionId: STUDIO_CATALOG.editionId,
    revision: STUDIO_CATALOG.revision,
    termsVersion: STUDIO_CATALOG.termsVersion,
    sampleRate: STUDIO_CATALOG.sampleRate,
    channels: STUDIO_CATALOG.channels,
    bitsPerSample: STUDIO_CATALOG.bitsPerSample,
    allowedPurposes: [...STUDIO_CATALOG.allowedPurposes],
    attributionRequired: STUDIO_CATALOG.attributionRequired,
    expiryDate: STUDIO_CATALOG.expiryDate,
    slotConstraints: {
      radio_feature: { minDurationSec: 16.0, maxDurationSec: 32.0 },
      promo_teaser: { minDurationSec: 8.5, maxDurationSec: 14.0 },
    },
    policySummary: [...STUDIO_CATALOG.policySummary],
  };
}
