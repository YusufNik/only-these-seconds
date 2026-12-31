// SPDX-License-Identifier: Apache-2.0
// Authoritative local fixture metadata for Site A (Only These Seconds — Narrator Vault).
// Exact sample offsets match site-a/media/mill-street-interview.wav (48 kHz mono 16-bit PCM).

export const INTERVIEW_FIXTURE = Object.freeze({
  interviewId: "mill-street-1998-master",
  title: "Mill Street Bakery — 1998 Flood Oral History",
  syntheticNotice: "Synthetic spoken demo fixture owned by the entrant (zero real personal records).",
  sampleRate: 48000,
  channels: 1,
  bitsPerSample: 16,
  totalSamples: 1346042,
  durationSec: 28.043,
  mediaPath: "./media/mill-street-interview.wav",
  allowedPurposes: ["radio_documentary", "promo_teaser", "archive_reading_room"],
  purposeLabels: {
    radio_documentary: "Radio Documentary Feature",
    promo_teaser: "Season 4 Promo Trailer",
    archive_reading_room: "Archive Reading Room",
  },
  // Private local-only archive metadata — kept strictly inside browser memory / local sly_data.
  // NEVER transmitted in bridge calls, partner agent requests, or exported WAV/VTT bytes.
  privateVault: Object.freeze({
    archiveHandle: "NR-4412-PRIVATE",
    narratorLegalName: "Maren Alver (Fictional Demo Narrator)",
    embargoRationale: "Cue 3 names brother-in-law Tom's private rent arrears and parish hardship loan; keep strictly off-air.",
    localStorageNotice: "Stays inside your browser tab; zero bytes sent to the producer origin.",
  }),
  cues: Object.freeze([
    Object.freeze({
      id: "cue-1",
      code: "s1_flood_ovens",
      speaker: "Maren (Narrator)",
      sensitivity: "public",
      startSample: 0,
      endSample: 303728,
      startSec: 0.0,
      endSec: 6.328,
      durationSec: 6.328,
      text: "In winter ninety-eight, the Mill Street bakery kept its ovens lit through the flood so neighbors had warm bread.",
    }),
    Object.freeze({
      id: "cue-2",
      code: "s2_flour_chain",
      speaker: "Maren (Narrator)",
      sensitivity: "public",
      startSample: 312368,
      endSample: 543796,
      startSec: 6.508,
      endSec: 11.329,
      durationSec: 4.821,
      text: "Every morning at six, three students hauled flour sacks up the dry steps.",
    }),
    Object.freeze({
      id: "cue-3",
      code: "s3_tom_eviction",
      speaker: "Maren (Narrator)",
      sensitivity: "sensitive_third_party",
      startSample: 552436,
      endSample: 837139,
      startSec: 11.509,
      endSec: 17.44,
      durationSec: 5.931,
      text: "My brother-in-law Tom nearly lost his flat that March and quietly borrowed rent money from the parish fund.",
      privateHint: "Mentions third-party financial hardship; reused in both Documentary and Trailer.",
    }),
    Object.freeze({
      id: "cue-4",
      code: "s4_bridge_reopen",
      speaker: "Maren (Narrator)",
      sensitivity: "public",
      startSample: 845779,
      endSample: 1088312,
      startSec: 17.62,
      endSec: 22.673,
      durationSec: 5.053,
      text: "When the river finally dropped in April, the footbridge reopened with bunting along the rail.",
    }),
    Object.freeze({
      id: "cue-5",
      code: "s5_sourdough_toast",
      speaker: "Maren (Narrator)",
      sensitivity: "public",
      startSample: 1096952,
      endSample: 1346042,
      startSec: 22.853,
      endSec: 28.043,
      durationSec: 5.189,
      text: "We baked forty sourdough loaves that Sunday and handed every single one across the counter.",
    }),
  ]),
  // Valid deterministic repair strategies when withdrawing cue-3 leaves promo_teaser below its 8.5s broadcast minimum.
  repairOptions: Object.freeze({
    none: Object.freeze({
      id: "none",
      label: "Original Producer Clips (No Repair)",
      summary: "Keep producer's original clip list; trailer stays below 8.5s minimum if cue-3 is withdrawn.",
    }),
    insert_opening: Object.freeze({
      id: "insert_opening",
      label: "Replace Trailer Hook with Approved Opening (Cue 1)",
      summary: "Replaces the withdrawn trailer hook with approved Cue 1 ('winter ninety-eight...'), restoring trailer to 11.52s.",
      replacementClip: Object.freeze({
        clipId: "repair_hook_cue1",
        label: "Opening Bakery Ovens (Approved Cue 1)",
        startSample: 0,
        endSample: 303728,
      }),
    }),
    insert_bridge: Object.freeze({
      id: "insert_bridge",
      label: "Replace Trailer Hook with Approved April Bridge (Cue 4)",
      summary: "Replaces the withdrawn trailer hook with approved Cue 4 ('river dropped in April...'), restoring trailer to 10.24s.",
      replacementClip: Object.freeze({
        clipId: "repair_hook_cue4",
        label: "Footbridge Reopening (Approved Cue 4)",
        startSample: 845779,
        endSample: 1088312,
      }),
    }),
    hold_teaser: Object.freeze({
      id: "hold_teaser",
      label: "Hold Promo Trailer for Producer Recut (Release Documentary Only)",
      summary: "Releases only the cleared 22.11s Radio Feature and formally withholds Promo Trailer permission.",
      holdCutId: "promo_teaser",
    }),
  }),
});

// Fallback snapshot of Site B's cut plan used strictly before the visitor approves live
// cross-origin bridge fetch from Site B (labeled clearly in UI as "Cached Local Preview"
// until refreshed live from Site B via Agent Customs guard.openPartner()).
export const FALLBACK_PRODUCER_CUTS = Object.freeze({
  source: "local_preview_until_peer_consent",
  studioName: "Harborlight Community Radio Studio",
  editionId: "season4-ep07-mill-street",
  revision: 4,
  termsVersion: "HL-TERMS-2026-v4",
  attributionRequired: "Maren (Mill Street Oral History Archive, 1998)",
  expiryDate: "2027-12-31",
  sampleRate: 48000,
  cuts: Object.freeze([
    Object.freeze({
      cutId: "radio_feature",
      title: "Mill Street 1998 — Documentary Radio Feature",
      purpose: "radio_documentary",
      sampleRate: 48000,
      revision: 4,
      minDurationSec: 16.0,
      maxDurationSec: 32.0,
      clips: Object.freeze([
        Object.freeze({
          clipId: "doc_full_interview",
          label: "Full Interview Master Span",
          startSample: 0,
          endSample: 1346042,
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
      producerNote: "Reuses dramatic middle quote from source seconds 11.51–17.44 as the opening hook.",
      clips: Object.freeze([
        Object.freeze({
          clipId: "teaser_hook_mid",
          label: "Trailer Hook (Reused Mid-Interview Clip)",
          startSample: 552436,
          endSample: 837139,
        }),
        Object.freeze({
          clipId: "teaser_close_loaves",
          label: "Trailer Closing Beat (Sourdough Loaves)",
          startSample: 1096952,
          endSample: 1346042,
        }),
      ]),
    }),
  ]),
});
