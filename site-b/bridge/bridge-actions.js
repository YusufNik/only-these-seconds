// SPDX-License-Identifier: Apache-2.0
// Read-only cross-origin action bridge for Site B (Harborlight Community Radio Studio).
// Strictly exposes ONLY public, stateless read actions with exact callerOrigins so:
//   - Narrator Vault (Site A) can fetch exact 48 kHz clip placements and broadcast terms
//     after explicit consent and Agent Customs inspection.
//   - Zero cross-origin write actions are exposed on the bridge (AgentGuard BRIDGE-01..05 clean).
//   - All cross-origin edition commits occur in Site B's dedicated top-level handoff.html window.

import { getCutPlanSnapshot, getReleaseTermsSnapshot } from "../js/studio-data.js";

class StudioBridgeActions {
  static registerActions(actions) {
    actions.register(StudioBridgeActions.getCutPlanAction());
    actions.register(StudioBridgeActions.getReleaseTermsAction());
  }

  static getCutPlanAction() {
    return {
      name: "get_cut_plan",
      description: "Read Harborlight Community Radio's current 48 kHz edit decision lists (EDLs) for the Mill Street 1998 documentary feature and Season 4 promo teaser, including exact source sample ranges, purpose IDs, revision number, and broadcast duration limits. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: ["https://only-these-seconds.web.app"],
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          edition: {
            type: "string",
            enum: ["all", "radio_feature", "promo_teaser"],
            description: "Which cut plan to return (default 'all').",
          },
        },
      },
      execute: StudioBridgeActions.readCutPlan,
    };
  }

  static readCutPlan(args = {}) {
    return getCutPlanSnapshot(args?.edition || "all");
  }

  static getReleaseTermsAction() {
    return {
      name: "get_release_terms",
      description: "Read Harborlight Studio's public broadcast release terms: allowed purposes, terms version, required attribution, expiry date, slot duration rules, and privacy guarantees. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: ["https://only-these-seconds.web.app"],
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
      execute: StudioBridgeActions.readReleaseTerms,
    };
  }

  static readReleaseTerms() {
    return getReleaseTermsSnapshot();
  }
}

export const registerActions = StudioBridgeActions.registerActions;
