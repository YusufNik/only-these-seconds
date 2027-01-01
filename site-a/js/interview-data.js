// SPDX-License-Identifier: Apache-2.0
// Coordinates refer to the source PCM, never rounded caption timestamps.
const sampleRate = 48000;
const totalSamples = 384000;

function cue(id, startSample, endSample, text, extra = {}) {
  return Object.freeze({
    id, startSample, endSample, text, speaker: "Contributor", sensitivity: "public",
    startSec: startSample / sampleRate,
    endSec: endSample / sampleRate,
    durationSec: (endSample - startSample) / sampleRate,
    defaultProtected: false, ...extra,
  });
}

const statement = cue("cue-1", 72000, 182156, "I do not support closing our school.", {
  notStartSample: 89280, notEndSample: 99360, defaultProtected: true,
});
const closing = cue("cue-2", 312000, 371718, "Keep it open.");

export const INTERVIEW_FIXTURE = Object.freeze({
  interviewId: "school-vote-statement",
  title: "School vote statement",
  syntheticNotice: "Fictional school vote · Synthetic demo voice · Local playback only (or drop your own recording).",
  sampleRate, totalSamples, channels: 1, bitsPerSample: 16,
  durationSec: totalSamples / sampleRate,
  mediaPath: "./media/school-vote-statement.wav",
  allowedPurposes: Object.freeze(["radio_bulletin", "podcast_chapter", "social_headline"]),
  purposeLabels: Object.freeze({
    radio_bulletin: "Radio bulletin",
    podcast_chapter: "Podcast chapter",
    social_headline: "Social headline",
  }),
  // The export rebuilds the WAV header without the source LIST/INFO comment.
  privateVault: Object.freeze({
    archiveHandle: "PRIVATE_SOURCE_TAG_DO_NOT_SHIP",
    privateNotes: "Local school vote source. Never include source metadata in a delivery.",
  }),
  cues: Object.freeze([statement, closing]),
});

// Independent public snapshots for local preview before each live read is approved.
// Keep source labels distinct so a preview cannot masquerade as a live revision.
const preview = Object.freeze({
  ok: true, source: "local_preview_until_peer_consent", sampleRate,
  attributionRequired: "School vote contributor (synthetic demo)",
  expiryDate: "2027-12-31",
});

export const FALLBACK_PRODUCER_CUTS = Object.freeze({
  ...preview, studioName: "Harborlight Radio", editionId: "harborlight-school-vote",
  revision: 4, termsVersion: "HL-TERMS-v4",
  cuts: Object.freeze([Object.freeze({
    cutId: "radio_bulletin", title: "School vote bulletin", purpose: "radio_bulletin",
    sampleRate, revision: 4, minDurationSec: 3, maxDurationSec: 5,
    broadcastSlot: "School board news",
    producerNote: "This draft removes “not” at 1.86–2.07 s. Trim the pauses instead to keep the sentence whole.",
    clips: Object.freeze([
      Object.freeze({ clipId: "before_not", label: "Before the gap", startSample: statement.startSample, endSample: statement.notStartSample }),
      Object.freeze({ clipId: "after_not", label: "After the gap", startSample: statement.notEndSample, endSample: statement.endSample }),
      Object.freeze({ clipId: "closing", label: "Closing sentence", startSample: closing.startSample, endSample: closing.endSample }),
    ]),
  })]),
});

export const FALLBACK_SYNDICATE_CUTS = Object.freeze({
  ...preview, studioName: "Northquay Podcast", editionId: "northquay-school-vote",
  revision: 2, termsVersion: "NQ-TERMS-v4",
  cuts: Object.freeze([Object.freeze({
    cutId: "podcast_chapter", title: "School vote chapter", purpose: "podcast_chapter",
    sampleRate, revision: 2, minDurationSec: 3, maxDurationSec: 8,
    feed: "Main podcast feed", durationSec: totalSamples / sampleRate,
    clips: Object.freeze([Object.freeze({ clipId: "statement", label: "Full statement", startSample: 0, endSample: totalSamples })]),
  })]),
});
