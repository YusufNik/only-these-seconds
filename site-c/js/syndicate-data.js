// SPDX-License-Identifier: Apache-2.0
// Public syndication plans, policy and live revision state for
// Site C (Northquay Podcast Syndicate).
// Contains ZERO private narrator identity, ZERO master audio, and ZERO embargo rationales.

const SAMPLE_RATE = 48000;

/** Exact [start, end) ranges on the 1,282,736-sample Mill Street tape. */
export const SOURCE_CUES = Object.freeze({
  "cue-1": Object.freeze({ number: 1, startSample: 0, endSample: 295692 }),
  "cue-2": Object.freeze({ number: 2, startSample: 304332, endSample: 503292 }),
  "cue-3": Object.freeze({ number: 3, startSample: 511932, endSample: 797188 }),
  "cue-4": Object.freeze({ number: 4, startSample: 805828, endSample: 1039746 }),
  "cue-5": Object.freeze({ number: 5, startSample: 1048386, endSample: 1282736 }),
});

export const TOTAL_SAMPLES = 1282736;
export const DEFAULT_REVISION = 2;
export const REVISIONS = Object.freeze([2, 3]);

/** Any overlap with this range is refused, wherever the clip sits in the cut. */
export const EXCLUSIVITY_RULE = Object.freeze({
  clauseId: "NQ-POLICY-2026-v2",
  cueId: "cue-1",
  startSample: SOURCE_CUES["cue-1"].startSample,
  endSample: SOURCE_CUES["cue-1"].endSample,
  reservedBy: "Harborlight Community Radio Studio",
  reservedFor: "Harborlight Radio's primary Season 4 broadcast window",
  rule: "Northquay cannot syndicate Sentence 1, as an opening hook or anywhere else in a cut, because it is reserved for Harborlight Radio's primary Season 4 broadcast window.",
});

// Used only to recognise Sentence 1 in delivered captions when a delivery lists no sample ranges.
const RESERVED_CAPTION = "winter ninety eight the mill street bakery kept its ovens lit";

function clip(cueId, clipId, label) {
  const { startSample, endSample } = SOURCE_CUES[cueId];
  return Object.freeze({ clipId, cueId, label, startSample, endSample });
}

const PODCAST_CHAPTER = Object.freeze({
  cutId: "podcast_chapter",
  title: "Northquay Voices · Episode 12 Highlight",
  purpose: "podcast_chapter",
  sampleRate: SAMPLE_RATE,
  minDurationSec: 12.0,
  maxDurationSec: 22.0,
  feed: "Northquay Voices, main feed",
  repairCueIds: Object.freeze(["cue-5"]),
  clips: Object.freeze([
    clip("cue-2", "chapter_flour_steps", "Sentence 2 (flour sacks)"),
    clip("cue-3", "chapter_third_party", "Sentence 3 (sensitive third-party mention)"),
    clip("cue-4", "chapter_footbridge", "Sentence 4 (footbridge reopens)"),
  ]),
});

const SOCIAL_AUDIOGRAM = Object.freeze({
  cutId: "social_audiogram",
  title: "60-Second Civic Feed Clip",
  purpose: "social_audiogram",
  sampleRate: SAMPLE_RATE,
  minDurationSec: 7.5,
  maxDurationSec: 12.0,
  feed: "Civic social feed",
  repairCueIds: Object.freeze(["cue-5"]),
  clips: Object.freeze([
    clip("cue-3", "social_third_party", "Sentence 3 (sensitive third-party mention)"),
    clip("cue-4", "social_footbridge", "Sentence 4 (footbridge reopens)"),
  ]),
});

export const SYNDICATE_CATALOG = Object.freeze({
  studioName: "Northquay Podcast Syndicate",
  editionId: "northquay-voices-ep12-mill-street",
  series: "Northquay Voices · Episode 12",
  termsVersion: EXCLUSIVITY_RULE.clauseId,
  sampleRate: SAMPLE_RATE,
  channels: 1,
  bitsPerSample: 16,
  attributionRequired: "Maren (Mill Street Oral History Archive, 1998)",
  expiryDate: "2027-12-31",
  policySummary: Object.freeze([
    "Northquay publishes the exact 48 kHz source samples in every cut so narrators can check each use of their voice.",
    "A podcast chapter must run 12–22 seconds. A social audiogram must run 7.5–12 seconds.",
    EXCLUSIVITY_RULE.rule,
    "If Sentence 3 is withdrawn, the approved repair is to append Sentence 5 to each cut that falls below its minimum.",
    "An approval covers one revision. Publishing another revision makes it stale, and a delivery for a stale revision is refused.",
    "Northquay never asks for the master recording, narrator identity records or the reason for a withdrawal.",
  ]),
  cutsByRevision: Object.freeze({
    2: Object.freeze([PODCAST_CHAPTER]),
    3: Object.freeze([PODCAST_CHAPTER, SOCIAL_AUDIOGRAM]),
  }),
});

// ---------------------------------------------------------------------------
// Live revision state
// ---------------------------------------------------------------------------
// localStorage is the first-party record. Browsers partition it inside the hidden bridge
// frame that another site embeds, so the page also mirrors the revision number (and nothing
// else) to a SameSite=None cookie the bridge can read. Browsers that block third-party
// cookies give the bridge the default instead. handoff.html always runs top-level,
// reads the first-party record and refuses a stale revision, so that gap can't save one.

export const REVISION_KEY = "northquay-syndicate-revision/v1";
const REVISION_COOKIE = "northquay_syndicate_revision";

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
  return saved;
}

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------

export function durationOf(clips) {
  const samples = clips.reduce((sum, c) => sum + (c.endSample - c.startSample), 0);
  return samples / SAMPLE_RATE;
}

export function cutsForRevision(revision) {
  return SYNDICATE_CATALOG.cutsByRevision[revision] || [];
}

/** Applies exclusivity first, then the length limits. */
export function evaluateClips(cut, clips) {
  const validRanges = Array.isArray(clips) && clips.length > 0 && clips.every((c) => c
    && Number.isInteger(c.startSample) && Number.isInteger(c.endSample)
    && c.startSample >= 0 && c.endSample > c.startSample && c.endSample <= TOTAL_SAMPLES);
  if (!validRanges) {
    return { ok: false, code: "INVALID_CLIPS", reason: "Each clip needs a valid sample range on the source tape." };
  }
  const durationSec = Number(durationOf(clips).toFixed(3));
  const reserved = clips.some((c) => c.startSample < EXCLUSIVITY_RULE.endSample && c.endSample > EXCLUSIVITY_RULE.startSample);
  if (reserved) {
    return { ok: false, code: "EXCLUSIVITY_CONFLICT", durationSec, clauseId: EXCLUSIVITY_RULE.clauseId, reason: EXCLUSIVITY_RULE.rule };
  }
  if (durationSec < cut.minDurationSec) {
    return {
      ok: false,
      code: "BELOW_MINIMUM",
      durationSec,
      shortfallSec: Number((cut.minDurationSec - durationSec).toFixed(3)),
      reason: `${cut.title} runs ${durationSec.toFixed(2)} s. The minimum is ${cut.minDurationSec} s.`,
    };
  }
  if (durationSec > cut.maxDurationSec) {
    return { ok: false, code: "ABOVE_MAXIMUM", durationSec, reason: `${cut.title} runs ${durationSec.toFixed(2)} s. The maximum is ${cut.maxDurationSec} s.` };
  }
  return { ok: true, code: "CLEARED", durationSec, reason: `${durationSec.toFixed(2)} s fits the ${cut.minDurationSec}–${cut.maxDurationSec} s limit.` };
}

/** Removes a cue, then tries appending each unused cue as a repair. */
export function evaluateWithdrawal(cut, withdrawnCueId = "cue-3") {
  const remaining = cut.clips.filter((c) => c.cueId !== withdrawnCueId);
  const used = new Set(cut.clips.map((c) => c.cueId));
  const repairs = Object.keys(SOURCE_CUES)
    .filter((cueId) => cueId !== withdrawnCueId && !used.has(cueId))
    .map((cueId) => {
      const result = evaluateClips(cut, [...remaining, clip(cueId, `repair_${cueId}`, `Sentence ${SOURCE_CUES[cueId].number}`)]);
      if (result.ok && !cut.repairCueIds.includes(cueId)) {
        return { cueId, ...result, ok: false, code: "NOT_PREAPPROVED", reason: `${result.reason} Northquay has only approved Sentence 5 as a repair.` };
      }
      return { cueId, ...result };
    });
  return { cutId: cut.cutId, withdrawnCueId, unrepaired: evaluateClips(cut, remaining), repairs };
}

function repairPolicy(cut) {
  const { unrepaired, repairs } = evaluateWithdrawal(cut);
  return {
    ifWithdrawn: "cue-3",
    remainingDurationSec: unrepaired.durationSec,
    shortfallSec: unrepaired.shortfallSec ?? 0,
    options: repairs.map(({ cueId, ok, code, durationSec, reason }) => ({
      appendCueId: cueId,
      startSample: SOURCE_CUES[cueId].startSample,
      endSample: SOURCE_CUES[cueId].endSample,
      accepted: ok,
      code,
      durationSec,
      reason,
    })),
  };
}

/**
 * Checks a delivery against the live revision before an editor can save it.
 * publicPayload has already been matched to its SHA-256 commitment by handoff.js.
 */
export function reviewDelivery({ publicPayload, mediaCuts = [], liveRevision }) {
  const refuse = (code, reason) => ({ ok: false, code, reason });
  if (!publicPayload || typeof publicPayload !== "object") {
    return refuse("INVALID_DELIVERY", "The delivery has no details.");
  }
  if (publicPayload.editionId !== SYNDICATE_CATALOG.editionId) {
    return refuse("WRONG_EDITION", "This delivery is for a different edition.");
  }
  if (publicPayload.studioRevision !== liveRevision) {
    return refuse(
      "STALE_REVISION",
      `This approval covers Revision ${publicPayload.studioRevision ?? "unknown"}, but Revision ${liveRevision} is live. Read the current plan and approve it again.`,
    );
  }
  if (publicPayload.termsVersion !== SYNDICATE_CATALOG.termsVersion) {
    return refuse("STALE_TERMS", `This approval does not use the current terms, ${SYNDICATE_CATALOG.termsVersion}.`);
  }
  const delivered = Array.isArray(publicPayload.cuts) ? publicPayload.cuts : [];
  if (!delivered.length) return refuse("NO_CUTS", "The delivery contains no cuts.");
  const seen = new Set();
  for (const item of delivered) {
    const cut = cutsForRevision(liveRevision).find((c) => c.cutId === item?.cutId);
    if (!cut) return refuse("UNKNOWN_CUT", `Revision ${liveRevision} has no cut called "${item?.cutId}".`);
    if (seen.has(cut.cutId)) return refuse("DUPLICATE_CUT", `${cut.title} appears more than once.`);
    seen.add(cut.cutId);

    if (item.clips !== undefined) {
      const clips = evaluateClips(cut, item.clips);
      if (!clips.ok) return refuse(clips.code, clips.reason);
    }
    const media = mediaCuts.find((m) => m?.cutId === cut.cutId);
    const captions = String(media?.vttText || "").toLowerCase().replace(/[^a-z0-9]+/g, " ");
    if (captions.includes(RESERVED_CAPTION)) return refuse("EXCLUSIVITY_CONFLICT", EXCLUSIVITY_RULE.rule);

    // handoff.js has matched keptSamples to the WAV itself, so prefer it to the stated duration.
    const seconds = Number.isInteger(item.keptSamples) ? item.keptSamples / SAMPLE_RATE : item.outputDurationMs / 1000;
    if (!Number.isFinite(seconds) || seconds < cut.minDurationSec || seconds > cut.maxDurationSec) {
      return refuse("DURATION_OUT_OF_RANGE", `${cut.title} must run ${cut.minDurationSec}–${cut.maxDurationSec} s.`);
    }
  }
  return { ok: true, revision: liveRevision };
}

// ---------------------------------------------------------------------------
// Plain JSON snapshots for the bridge and the page's own assistant
// ---------------------------------------------------------------------------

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
    exclusivity: { ...EXCLUSIVITY_RULE },
    cuts: cuts.map(({ repairCueIds, clips, ...cut }) => ({
      ...cut,
      revision: live.revision,
      durationSec: Number(durationOf(clips).toFixed(3)),
      clips: clips.map((c) => ({ ...c })),
      approvedRepairCueIds: [...repairCueIds],
      repairPolicy: repairPolicy({ ...cut, repairCueIds, clips }),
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
    exclusivity: { ...EXCLUSIVITY_RULE },
    policySummary: [...SYNDICATE_CATALOG.policySummary],
  };
}
