// SPDX-License-Identifier: Apache-2.0
// Read-only cross-origin action bridge for Site C (Northquay Podcast Syndicate).
// Exposes only public reads, to one exact caller origin. Saving an edition happens
// in the top-level handoff.html window, never here.

import { getSyndicatePlanSnapshot, getSyndicateTermsSnapshot } from "../js/syndicate-catalog.js";

class SyndicateBridgeActions {
  static registerActions(actions) {
    actions.register(SyndicateBridgeActions.getSyndicatePlanAction());
    actions.register(SyndicateBridgeActions.getSyndicateTermsAction());
  }

  static getSyndicatePlanAction() {
    return {
      name: "get_syndicate_plan",
      description: "Read Northquay Podcast Syndicate's live 48 kHz cut plan for the school board vote: revision number, exact source sample ranges, length limits, and the new headline that drops “not” in Revision 3. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: ["https://only-these-seconds.web.app"],
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          edition: {
            type: "string",
            enum: ["all", "podcast_chapter", "social_headline"],
            description: "Which cut to return (default 'all'). social_headline exists only in Revision 3.",
          },
        },
      },
      execute: SyndicateBridgeActions.readPlan,
    };
  }

  static readPlan(args = {}) {
    return getSyndicatePlanSnapshot(args?.edition || "all");
  }

  static getSyndicateTermsAction() {
    return {
      name: "get_syndicate_terms",
      description: "Read Northquay Podcast Syndicate's public syndication terms: live revision, allowed purposes, terms version, credit, expiry date, length limits and the protected sentence rule. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: ["https://only-these-seconds.web.app"],
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
      execute: SyndicateBridgeActions.readTerms,
    };
  }

  static readTerms() {
    return getSyndicateTermsSnapshot();
  }
}

export const registerActions = SyndicateBridgeActions.registerActions;
