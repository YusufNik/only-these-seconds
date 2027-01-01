// SPDX-License-Identifier: Apache-2.0
// The proposed radio edit fits its slot but breaks the first quotation.
import { reviewPlan } from "./delivery.js";

const bulletin = Object.freeze({
  cutId: "radio_bulletin",
  title: "School vote bulletin",
  purpose: "radio_bulletin",
  sampleRate: 48000,
  revision: 4,
  minDurationSec: 3,
  maxDurationSec: 5,
  broadcastSlot: "School board news",
  producerNote: 'This draft removes “not” at 1.86–2.07 s. Trim the pauses instead to keep the sentence whole.',
  clips: Object.freeze([
    Object.freeze({ clipId: "before_not", label: "Before the gap", startSample: 72000, endSample: 89280 }),
    Object.freeze({ clipId: "after_not", label: "After the gap", startSample: 99360, endSample: 182156 }),
    Object.freeze({ clipId: "closing", label: "Closing sentence", startSample: 312000, endSample: 371718 }),
  ]),
});

export const STUDIO_CATALOG = Object.freeze({
  studioName: "Harborlight Radio",
  editionId: "harborlight-school-vote",
  broadcastSeries: "School board news",
  revision: bulletin.revision,
  termsVersion: "HL-TERMS-v4",
  sampleRate: bulletin.sampleRate,
  channels: 1,
  bitsPerSample: 16,
  allowedPurposes: Object.freeze([bulletin.purpose]),
  attributionRequired: "School vote contributor (synthetic demo)",
  expiryDate: "2027-12-31",
  policySummary: Object.freeze([
    "The school vote bulletin must run 3–5 seconds. Its proposed edit drops the word “not”.",
    "Keep each protected sentence whole or omit it. A pause-only trim fits in 4.10 seconds.",
    "Send only cleared audio and timed captions. Harborlight verifies both files and saves them with a signed receipt.",
  ]),
  cuts: Object.freeze([bulletin]),
});

export function getCutPlanSnapshot(edition = "all") {
  const wanted = typeof edition === "string" ? edition.trim().toLowerCase() : "";
  if (wanted !== "all" && wanted !== bulletin.cutId) {
    return { ok: false, field: "edition", reason: "Choose radio_bulletin or all." };
  }
  const { studioName, editionId, revision, termsVersion, sampleRate, attributionRequired, expiryDate } = STUDIO_CATALOG;
  return {
    ok: true, source: "live_peer_bridge", studioName, editionId, revision, termsVersion, sampleRate,
    attributionRequired, expiryDate, cuts: structuredClone(STUDIO_CATALOG.cuts),
  };
}

export function getReleaseTermsSnapshot() {
  const { cuts, ...terms } = STUDIO_CATALOG;
  const { minDurationSec, maxDurationSec } = cuts[0];
  return { ok: true, ...structuredClone(terms), slotConstraints: { radio_bulletin: { minDurationSec, maxDurationSec } } };
}

export function reviewDelivery({ publicPayload }) {
  return reviewPlan(publicPayload, STUDIO_CATALOG, STUDIO_CATALOG.revision, STUDIO_CATALOG.cuts);
}
