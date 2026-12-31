// SPDX-License-Identifier: Apache-2.0
// Registers Harborlight Community Radio Studio's local operations with the browser runtime.
// Wraps StudioApp.page so the Studio Assistant and the page's own controls share one
// authoritative set of rules.

import { StudioApp } from "./js/studio-page.js";

class StudioSiteActions {
  static registerActions(actions) {
    actions.register(StudioSiteActions.getCutPlanAction());
    actions.register(StudioSiteActions.getReleaseTermsAction());
    actions.register(StudioSiteActions.selectEditionDraftAction());
    actions.register(StudioSiteActions.recordStudioAcceptanceAction());
  }

  static getCutPlanAction() {
    return {
      name: "get_cut_plan",
      description: "Read Harborlight Studio's 48 kHz edit decision lists (EDLs) for radio_feature and promo_teaser, including exact sample ranges, durations, revision number, state version, and any studio compliance records. Call before answering about clips or revisions. Changes nothing.",
      effect: "read",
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
      execute: (args) => StudioApp.page.getCutPlan(args?.edition || "all"),
    };
  }

  static getReleaseTermsAction() {
    return {
      name: "get_release_terms",
      description: "Read Harborlight Studio's public broadcast release terms: allowed purposes, terms version, attribution rule, expiry date, slot duration limits, accepted editions count, and current state version. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
      execute: () => StudioApp.page.getReleaseTerms(),
    };
  }

  static selectEditionDraftAction() {
    return {
      name: "select_edition_draft",
      description: "Call only when the visitor asks to inspect or select a specific cut draft on the page. Highlights the selected cut (radio_feature or promo_teaser) and checks its broadcast slot duration limits. Returns updated state version.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["cutId"],
        properties: {
          cutId: {
            type: "string",
            enum: ["radio_feature", "promo_teaser"],
            description: "Cut id from website_get_cut_plan.",
          },
        },
      },
      execute: (args) => StudioApp.page.selectDraft(args.cutId),
    };
  }

  static recordStudioAcceptanceAction() {
    return {
      name: "record_studio_acceptance",
      description: "Record an irreversible studio broadcast compliance sign-off for edition season4-ep07-mill-street. In this turn, first call website_get_cut_plan to read the live state version and revision. The browser asks the producer to confirm before recording. Refuses a stale expectedVersion.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["editionId", "producerNote", "expectedVersion"],
        properties: {
          editionId: {
            type: "string",
            enum: ["season4-ep07-mill-street"],
            description: "The studio edition identifier from website_get_cut_plan.",
          },
          producerNote: {
            type: "string",
            minLength: 3,
            maxLength: 240,
            description: "Short non-sensitive broadcast compliance note from the producer.",
          },
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "Latest version from website_get_cut_plan in this turn.",
          },
        },
      },
      execute: (args) => StudioApp.page.recordCompliance(args),
    };
  }
}

export const registerActions = StudioSiteActions.registerActions;
