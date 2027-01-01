// SPDX-License-Identifier: Apache-2.0
// Syndicate data facade combining pure public catalog snapshots with delivery review.
import { reviewPlan, checkSlot } from "./delivery.js";
import {
  TOTAL_SAMPLES,
  DEFAULT_REVISION,
  REVISIONS,
  SOURCE_CUES,
  SYNDICATE_CATALOG,
  REVISION_KEY,
  readLiveRevision,
  writeLiveRevision,
  withRevisionLock,
  durationOf,
  cutsForRevision,
  getSyndicatePlanSnapshot,
  getSyndicateTermsSnapshot,
} from "./syndicate-catalog.js";

export {
  TOTAL_SAMPLES,
  DEFAULT_REVISION,
  REVISIONS,
  SOURCE_CUES,
  SYNDICATE_CATALOG,
  REVISION_KEY,
  readLiveRevision,
  writeLiveRevision,
  withRevisionLock,
  durationOf,
  cutsForRevision,
  getSyndicatePlanSnapshot,
  getSyndicateTermsSnapshot,
};

export function evaluateClips(cut, clips) {
  return checkSlot(cut, clips, [SOURCE_CUES["cue-1"]]);
}

export function reviewDelivery({ publicPayload, liveRevision }) {
  return reviewPlan(publicPayload, SYNDICATE_CATALOG, liveRevision, cutsForRevision(liveRevision));
}
