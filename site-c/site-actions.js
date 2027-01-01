// SPDX-License-Identifier: Apache-2.0
// Registers Northquay Podcast Syndicate's local operations with the browser runtime.
// The assistant and the page's own controls share SyndicateApp.page and its rules.

import { SyndicateApp } from "./js/syndicate-page.js";

class SyndicateSiteActions {
  static registerActions(actions) {
    actions.register(SyndicateSiteActions.getSyndicatePlanAction());
    actions.register(SyndicateSiteActions.getSyndicateTermsAction());
    actions.register(SyndicateSiteActions.selectSyndicateRevisionAction());
    actions.register(SyndicateSiteActions.recordSyndicateClearanceAction());
  }

  static getSyndicatePlanAction() {
    return {
      name: "get_syndicate_plan",
      description: "Read Northquay's live cut plan: revision, state version, exact 48 kHz sample ranges, lengths, the social headline's missing word in Revision 3, and whether the latest clearance is still current. Call before answering about cuts, repairs or revisions. Changes nothing.",
      effect: "read",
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
      execute: (args) => SyndicateApp.page.getPlan(args?.edition || "all"),
    };
  }

  static getSyndicateTermsAction() {
    return {
      name: "get_syndicate_terms",
      description: "Read Northquay's public syndication terms: allowed purposes, terms version, credit, expiry date, length limits, protected sentence rule, saved editions count and state version. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
      execute: () => SyndicateApp.page.getTerms(),
    };
  }

  static selectSyndicateRevisionAction() {
    return {
      name: "select_syndicate_revision",
      description: "Call only when the visitor asks to publish or switch the live revision. Revision 2 has the podcast chapter only. Revision 3 adds the social headline that omits “not”. Switching makes earlier clearances stale. Returns the new revision and state version.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["revision"],
        properties: {
          revision: {
            type: "integer",
            enum: [2, 3],
            description: "The revision to make live.",
          },
        },
      },
      execute: (args) => SyndicateApp.page.publishRevision(args.revision),
    };
  }

  static recordSyndicateClearanceAction() {
    return {
      name: "record_syndicate_clearance",
      description: "Record an irreversible editor clearance for the live revision of northquay-school-vote. In this turn, first call website_get_syndicate_plan to read the live revision and version. The browser asks the editor to confirm before recording. Refuses a stale expectedVersion.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["editionId", "editorNote", "expectedVersion"],
        properties: {
          editionId: {
            type: "string",
            enum: ["northquay-school-vote"],
            description: "The edition identifier from website_get_syndicate_plan.",
          },
          editorNote: {
            type: "string",
            minLength: 3,
            maxLength: 240,
            description: "Short non-sensitive note from the editor.",
          },
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "Latest version from website_get_syndicate_plan in this turn.",
          },
        },
      },
      execute: (args) => SyndicateApp.page.recordClearance(args),
    };
  }
}

export const registerActions = SyndicateSiteActions.registerActions;
