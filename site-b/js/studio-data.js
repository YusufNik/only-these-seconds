// SPDX-License-Identifier: Apache-2.0
// Studio data facade combining pure public catalog snapshots with delivery review.
import { reviewPlan } from "./delivery.js";
import { STUDIO_CATALOG, getCutPlanSnapshot, getReleaseTermsSnapshot } from "./studio-catalog.js";

export { STUDIO_CATALOG, getCutPlanSnapshot, getReleaseTermsSnapshot };

export function reviewDelivery({ publicPayload }) {
  return reviewPlan(publicPayload, STUDIO_CATALOG, STUDIO_CATALOG.revision, STUDIO_CATALOG.cuts);
}
