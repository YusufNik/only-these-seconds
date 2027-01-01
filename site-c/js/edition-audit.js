// SPDX-License-Identifier: Apache-2.0
// The sender exports exactly one clean, mono 48 kHz PCM16 data chunk.
export function playableWav(bytes, samples) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength <= 44 || bytes.byteLength % 2) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = i => String.fromCharCode(...bytes.subarray(i, i + 4));
  const u16 = i => view.getUint16(i, true);
  const u32 = i => view.getUint32(i, true);
  return ascii(0) === "RIFF" && u32(4) === bytes.length - 8 && ascii(8) === "WAVE" &&
    ascii(12) === "fmt " && u32(16) === 16 && u16(20) === 1 && u16(22) === 1 &&
    u32(24) === 48000 && u32(28) === 96000 && u16(32) === 2 && u16(34) === 16 &&
    ascii(36) === "data" && u32(40) === bytes.length - 44 &&
    (samples === undefined || samples * 2 === bytes.length - 44);
}

export function auditEditions({ records, mutationCount }) {
  const keys = new Set(), operations = new Set();
  const missingAudio = new Set();
  let duplicates = 0;
  for (const record of records) {
    // New records store the commitment rather than the secret idempotency key.
    const key = record.keyCommitment || record.idempotencyKey;
    const operation = record.resource && record.payloadDigest &&
      JSON.stringify([record.resource, record.payloadDigest]);
    if ((key && keys.has(key)) || (operation && operations.has(operation))) duplicates++;
    if (key) keys.add(key);
    if (operation) operations.add(operation);

    const expected = record.payload?.cuts;
    const cuts = record.attachment?.cuts;
    if (!Array.isArray(expected) || !expected.length || !Array.isArray(cuts) ||
        cuts.length !== expected.length || cuts.some(c => !playableWav(c?.wavBytes)) ||
        expected.some(meta => !playableWav(cuts.find(c => c.cutId === meta.cutId)?.wavBytes, meta.keptSamples))) {
      missingAudio.add(record);
    }
  }
  // Missing rows and duplicate operations are distinct failures.
  return { duplicates, missingAudio, countMismatch: mutationCount !== records.length };
}
