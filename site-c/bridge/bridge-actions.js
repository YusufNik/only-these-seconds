// SPDX-License-Identifier: Apache-2.0
// Read-only cross-origin action bridge for Site C (Northquay Podcast Syndicate).
// Exposes only public reads, to one exact caller origin. Saving an edition happens
// in the top-level handoff.html window, never here.

import { getSyndicatePlanSnapshot, getSyndicateTermsSnapshot } from "../js/syndicate-data.js";

class SyndicateBridgeActions {
  static registerActions(actions) {
    actions.register(SyndicateBridgeActions.getSyndicatePlanAction());
    actions.register(SyndicateBridgeActions.getSyndicateTermsAction());
  }

  static getSyndicatePlanAction() {
    return {
      name: "get_syndicate_plan",
      description: "Read Northquay Podcast Syndicate's live 48 kHz cut plan for Maren's Mill Street 1998 interview: revision number, exact source sample ranges, length limits, the exclusivity rule and the accepted repair if Sentence 3 is withdrawn. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: ["https://only-these-seconds.web.app"],
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          edition: {
            type: "string",
            enum: ["all", "podcast_chapter", "social_audiogram"],
            description: "Which cut to return (default 'all'). social_audiogram exists only in Revision 3.",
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
      description: "Read Northquay Podcast Syndicate's public syndication terms: live revision, allowed purposes, terms version, credit, expiry date, length limits and the exclusivity rule on Sentence 1. Changes nothing.",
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
