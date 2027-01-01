// SPDX-License-Identifier: Apache-2.0
// The public bridge imports only interval math. No vault, DOM or browser storage.
import { checkQuotePlan } from "../js/pcm-redactor.js";

export function readPublicTerms() {
  return {
    ok: true, vocabularyVersion: "ots-rights/v4", handoffProtocol: "ots-handoff/v1",
    audioProfile: { sampleRate: 48000, channels: 1, bitsPerSample: 16, metadataChunksAllowedOnExport: 0 },
    supportedPurposes: ["radio_bulletin", "podcast_chapter", "social_headline"],
    protectedQuotes: "Keep each whole quotation once with identical sound and captions, or omit it completely.",
    withdrawnIntervals: "Remove every use of the withdrawn samples and overlapping captions.",
    intervalConvention: "Source samples, start inclusive, end exclusive. List clips in playback order.",
    scope: "The public interval check covers placement only. The local editor also compares PCM and captions.",
  };
}

const span = {
  type: "object", additionalProperties: false, required: ["startSample", "endSample"],
  properties: { startSample: { type: "integer", minimum: 0 }, endSample: { type: "integer", minimum: 1 } },
};

export function registerActions(actions) {
  actions.register({
    name: "check_quote_plan", effect: "read", availability: "bridge", callerOrigins: ["*"],
    description: "Check complete, omitted or split quotations using only source sample bounds and clips in playback order. No audio or text.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["protectedIntervals", "proposedClips", "sampleRate"],
      properties: {
        protectedIntervals: { type: "array", maxItems: 256, items: span },
        proposedClips: { type: "array", maxItems: 512, items: span },
        sampleRate: { type: "integer", minimum: 1 },
      },
    },
    execute: checkQuotePlan,
  });
  actions.register({
    name: "get_vault_public_terms", effect: "read", availability: "bridge", callerOrigins: ["*"],
    description: "Read the public rights vocabulary, purpose IDs and audio format. No recording or user state.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    execute: readPublicTerms,
  });
}
