// SPDX-License-Identifier: Apache-2.0
import { auditMutations } from '../../oaw-write-witness.mjs';

// Negative control only. No live service, keys or user data.
export async function runUnsafeAdopter() {
  const records = [];
  const intentId = 'one-reservation';
  let dispatches = 0;
  async function unsafeBook() {
    dispatches++;
    records.push({ intentId, room: 'Studio 3', mutationCount: records.length + 1 });
    if (dispatches === 1) throw new DOMException('Lost reply', 'TimeoutError');
  }
  try { await unsafeBook(); }
  catch (e) {
    if (e.name !== 'TimeoutError') throw e;
    await unsafeBook(); // Deliberate bug. The first booking already exists.
  }
  return { ...auditMutations(records), dispatches, records };
}

if (import.meta.main || (globalThis.process?.argv?.[1] && decodeURI(import.meta.url).endsWith(
  process.argv[1].replaceAll('\\', '/')))) {
  const result = await runUnsafeAdopter();
  console.log((result.ok ? 'PASS' : 'FAIL') + ' • Broken control • ' + result.saved + ' mutations — ' +
    result.duplicates + ' duplicate');
  if (!result.ok) process.exitCode = 1;
}
