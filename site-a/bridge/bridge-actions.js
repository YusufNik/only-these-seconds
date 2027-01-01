// SPDX-License-Identifier: Apache-2.0
// Read-only cross-origin action bridge for Site A (Only These Seconds — Narrator Vault).
// Shares ONLY public rights vocabulary and audio redaction profile with authorized studios.
// NEVER exposes narrator audio, raw transcripts, identity handles, or embargo rationales.

class VaultBridgeActions {
  static registerActions(actions) {
    actions.register(VaultBridgeActions.publicTermsAction());
  }

  static publicTermsAction() {
    return {
      name: "get_vault_public_terms",
      description: "Read Only These Seconds' public oral-history rights vocabulary: supported purpose IDs, 48 kHz mono 16-bit PCM redaction invariants, metadata stripping rule, and sealed handoff protocol version. Contains zero private narrator data.",
      effect: "read",
      availability: "bridge",
      callerOrigins: ["https://yusufnik.github.io", "https://northquay-podcast.firebaseapp.com"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: VaultBridgeActions.readPublicTerms,
    };
  }

  static readPublicTerms() {
    return {
      ok: true,
      vaultName: "Only These Seconds — Narrator Vault",
      vocabularyVersion: "ots-rights/v1",
      handoffProtocol: "ots-handoff/v1",
      audioProfile: {
        sampleRate: 48000,
        channels: 1,
        bitsPerSample: 16,
        metadataChunksAllowedOnExport: 0,
        exactSamplePropagation: true,
      },
      supportedPurposes: ["radio_documentary", "promo_teaser", "archive_reading_room"],
      privacyBoundary: "Raw master audio, full transcript, narrator identity, and withdrawal rationale never cross origins.",
    };
  }
}

export const registerActions = VaultBridgeActions.registerActions;
