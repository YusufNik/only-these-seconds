// SPDX-License-Identifier: Apache-2.0
// Exact public cuts for the school vote. Revision 3 adds a second use of the quote.
import { reviewPlan, checkSlot } from "./delivery.js";

const SAMPLE_RATE = 48000;
export const TOTAL_SAMPLES = 384000;
export const DEFAULT_REVISION = 2;
export const REVISIONS = Object.freeze([2, 3]);

export const SOURCE_CUES = Object.freeze({
  "cue-1": Object.freeze({ number: 1, startSample: 72000, endSample: 182156 }),
  "cue-2": Object.freeze({ number: 2, startSample: 312000, endSample: 371718 }),
});

const PODCAST_CHAPTER = Object.freeze({
  cutId: "podcast_chapter",
  title: "School vote chapter",
  purpose: "podcast_chapter",
  sampleRate: SAMPLE_RATE,
  minDurationSec: 3,
  maxDurationSec: 8,
  feed: "Main podcast feed",
  clips: Object.freeze([
    Object.freeze({ clipId: "statement", label: "Full statement", startSample: 0, endSample: TOTAL_SAMPLES }),
  ]),
});

const SOCIAL_HEADLINE = Object.freeze({
  cutId: "social_headline",
  title: "Social headline",
  purpose: "social_headline",
  sampleRate: SAMPLE_RATE,
  minDurationSec: 3,
  maxDurationSec: 4.5,
  feed: "Social feed",
  clips: Object.freeze([
    Object.freeze({ clipId: "before_not", label: "Before the gap", startSample: 72000, endSample: 89280 }),
    Object.freeze({ clipId: "after_not", label: "After the gap", startSample: 99360, endSample: 182156 }),
    Object.freeze({ clipId: "closing", label: "Closing sentence", startSample: 312000, endSample: 371718 }),
  ]),
});

export const SYNDICATE_CATALOG = Object.freeze({
  studioName: "Northquay Podcast",
  editionId: "northquay-school-vote",
  series: "School board news",
  termsVersion: "NQ-TERMS-v4",
  sampleRate: SAMPLE_RATE,
  channels: 1,
  bitsPerSample: 16,
  attributionRequired: "School vote contributor (synthetic demo)",
  expiryDate: "2027-12-31",
  policySummary: Object.freeze([
    "Revision 2 requests the full 8-second statement. The chapter must run 3–8 seconds.",
    "Revision 3 adds a 3–4.5 second social headline. Its draft removes the word “not” at 1.86–2.07 seconds.",
    "Keep protected sentences whole or omit them in every cut. Trimming only pauses can fit both sentences in 4.10 seconds.",
    "The approval must cover every cut in the live revision. Northquay signs a refusal for stale revisions.",
    "Send only cleared audio and timed captions.",
  ]),
  cutsByRevision: Object.freeze({
    2: Object.freeze([PODCAST_CHAPTER]),
    3: Object.freeze([PODCAST_CHAPTER, SOCIAL_HEADLINE]),
  }),
});

// localStorage is the first-party record. Browsers partition it inside the hidden bridge
// frame that another site embeds, so the page also mirrors the revision number (and nothing
// else) to a SameSite=None cookie the bridge can read. Browsers that block third-party
// cookies give the bridge the default instead. handoff.html always runs top-level,
// reads the first-party record and refuses a stale revision, so that gap can't save one.

export const REVISION_KEY = "northquay-syndicate-revision/v4";
const REVISION_COOKIE = "northquay_syndicate_revision_v4";

function parseRevision(value) {
  const number = Number(value);
  return REVISIONS.includes(number) ? number : null;
}

function defaultEnvironment() {
  let storage = null;
  // Reading the property itself throws when the browser blocks site data.
  try { storage = typeof window === "undefined" ? null : window.localStorage; } catch { /* blocked */ }
  return { storage, cookieJar: typeof document === "undefined" ? null : document };
}

export function readLiveRevision(environment = defaultEnvironment()) {
  try {
    const saved = parseRevision(environment.storage?.getItem(REVISION_KEY));
    if (saved) return { revision: saved, revisionSource: "first_party_storage" };
  } catch { /* fall through to the cookie */ }
  try {
    const match = (environment.cookieJar?.cookie || "").match(new RegExp(`(?:^|;\\s*)${REVISION_COOKIE}=(\\d+)`));
    const shared = match ? parseRevision(match[1]) : null;
    if (shared) return { revision: shared, revisionSource: "shared_cookie" };
  } catch { /* fall through to the default */ }
  return { revision: DEFAULT_REVISION, revisionSource: "published_default" };
}

/** Returns false when the browser would not keep the revision. */
export function writeLiveRevision(revision, environment = defaultEnvironment()) {
  const next = parseRevision(revision);
  if (!next) throw new RangeError(`Unknown revision ${revision}`);
  let saved = false;
  try {
    if (environment.storage) {
      environment.storage.setItem(REVISION_KEY, String(next));
      saved = true;
    }
  } catch { /* reported through the return value */ }
  try {
    if (environment.cookieJar) {
      environment.cookieJar.cookie = `${REVISION_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=None; Secure`;
    }
  } catch { /* the bridge falls back to the default revision */ }
  const stored = readLiveRevision(environment);
  return saved || (stored.revisionSource === "shared_cookie" && stored.revision === next);
}

// Serialise revision changes with the final check + signed save in other tabs.
// A browser without Web Locks still checks the live revision on confirmation.
export function withRevisionLock(run) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(REVISION_KEY, run) : run();
}

export function durationOf(clips) {
  return clips.reduce((sum, c) => sum + c.endSample - c.startSample, 0) / SAMPLE_RATE;
}

export function cutsForRevision(revision) {
  return SYNDICATE_CATALOG.cutsByRevision[revision] || [];
}

export function evaluateClips(cut, clips) {
  return checkSlot(cut, clips, [SOURCE_CUES["cue-1"]]);
}

export function reviewDelivery({ publicPayload, liveRevision }) {
  return reviewPlan(publicPayload, SYNDICATE_CATALOG, liveRevision, cutsForRevision(liveRevision));
}

export function getSyndicatePlanSnapshot(edition = "all", live = readLiveRevision()) {
  const wanted = typeof edition === "string" && edition.trim() ? edition.trim().toLowerCase() : "all";
  const active = cutsForRevision(live.revision);
  const cuts = wanted === "all" ? active : active.filter((c) => c.cutId === wanted);
  if (!cuts.length) {
    return {
      ok: false,
      field: "edition",
      revision: live.revision,
      reason: `Revision ${live.revision} has no cut called "${edition}". Available cuts: ${active.map((c) => c.cutId).join(", ")}.`,
    };
  }
  return {
    ok: true,
    source: "live_peer_bridge",
    studioName: SYNDICATE_CATALOG.studioName,
    editionId: SYNDICATE_CATALOG.editionId,
    revision: live.revision,
    revisionSource: live.revisionSource,
    termsVersion: SYNDICATE_CATALOG.termsVersion,
    sampleRate: SAMPLE_RATE,
    attributionRequired: SYNDICATE_CATALOG.attributionRequired,
    expiryDate: SYNDICATE_CATALOG.expiryDate,
    cuts: cuts.map(({ clips, ...cut }) => ({
      ...cut,
      revision: live.revision,
      durationSec: Number(durationOf(clips).toFixed(3)),
      clips: clips.map((c) => ({ ...c })),
    })),
  };
}

export function getSyndicateTermsSnapshot(live = readLiveRevision()) {
  const active = cutsForRevision(live.revision);
  return {
    ok: true,
    studioName: SYNDICATE_CATALOG.studioName,
    series: SYNDICATE_CATALOG.series,
    editionId: SYNDICATE_CATALOG.editionId,
    revision: live.revision,
    revisionSource: live.revisionSource,
    termsVersion: SYNDICATE_CATALOG.termsVersion,
    sampleRate: SAMPLE_RATE,
    channels: SYNDICATE_CATALOG.channels,
    bitsPerSample: SYNDICATE_CATALOG.bitsPerSample,
    allowedPurposes: active.map((c) => c.purpose),
    attributionRequired: SYNDICATE_CATALOG.attributionRequired,
    expiryDate: SYNDICATE_CATALOG.expiryDate,
    slotConstraints: Object.fromEntries(active.map((c) => [c.cutId, { minDurationSec: c.minDurationSec, maxDurationSec: c.maxDurationSec }])),
    policySummary: [...SYNDICATE_CATALOG.policySummary],
  };
}
