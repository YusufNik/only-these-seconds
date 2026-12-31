<!-- SPDX-License-Identifier: Apache-2.0 -->
# OAW Write Witness

1. Copy this directory, import `createWitness` and `oaw-write-witness-drawer.js`, then attach `<oaw-write-witness>` to the witness after `await witness.resume()`.
2. Supply a one-shot write, a read-only lookup and a trusted owner key or verifier. Call `propose` and `reviewAndSend` with human confirmation. For `unknown`, call only `reconcile`.

## Minimal adopter

The [room reservation](examples/clean-adopter/room-reservation.mjs) is an executable adapter. For a same-origin browser demo, put `<oaw-write-witness open></oaw-write-witness>` in the page and serve this code as an ES module over HTTPS or localhost. Keep the adjacent stylesheet, storage module and examples in place.

```js
import { createWitness } from './oaw-write-witness.mjs'
import { createOwnerLedger } from './owner-adapter.mjs'
import './oaw-write-witness-drawer.js'

const owner = createOwnerLedger('rooms')
const { publicKeyJwk } = await owner.getStats()
const witness = createWitness({
  namespace: 'room-requests', publicKeyJwk,
  transport: { name: 'booking', sendOnce: owner.accept, status: owner.lookup }
})
await witness.resume()
document.querySelector('oaw-write-witness').attach(witness)

export async function book() {
  const p = await witness.propose({
    caller: location.origin, owner: location.origin, network: 'rooms',
    action: 'reserve', actionFamily: 'booking', effect: 'write',
    resourceRef: 'studio-3/saturday/10', expectedVersion: 0,
    expiry: Date.now() + 60000, policyHash: 'booking-policy-v1', peerRevision: 1,
    publicArgs: { room: 'Studio 3', day: 'Saturday', hour: 10 }
  })
  if (p.reusedLocked && p.state !== 'prepared') return p
  return witness.reviewAndSend(p.intentId, {
    confirmFn: review => window.confirm(JSON.stringify(review, null, 2))
  })
}
```

## Adapter contract

- `policy.prepare(spec)` may return a normalized proposal. Both `write` and `irreversible` require literal `true` from `confirmFn`. The snapshot is immutable. Show the action, destination and complete arguments in a review UI. A decline cancels before dispatch. Expiry uses Unix milliseconds or an ISO timestamp.
- `transport.sendOnce(request)` receives `intentId`, `idempotencyKey`, `payload`, `payloadDigest`, `resource`, `expectedVersion`, `requestId`, `proposal` and an abort `signal`. Optional `prepareArgs(review)` must produce the reviewed JSON. The adapter must send those exact arguments once. `transport.status` receives the attempt identifiers, proposal and signal. Never implement it with a write.
- For federation, run `createOwnerLedger` in the owner's first-party context and authenticate the channel and peer origin. Bind a separately obtained `publicKeyJwk` to that owner. The demo ledger starts each resource at version 0. Its signed stale refusal or explicit `closeAttempt` fences the key. A missing lookup proves nothing.
- A custom `ownerVerifier(rawResult, proposal)` returns `{ verified: true, state, receipt, resultVersion }` after authenticating and binding the reply. Opaque `evidence` can replace `receipt`. Refusals must prove zero mutation for this attempt, for example `mutated: false`. A key pin requires a valid signed receipt. Missing verification, malformed replies and deadlines leave the attempt locked.
- `recordObservation({ kind, router, keyStatus, contactedOrigin, sly_data: { allowed, blocked }, consent, customsVerdict })` accepts **field names** for boundary lists. Use `contacted: false` for denied calls. The latest 200 observations stay local. `subscribe(listener)` returns an unsubscribe function. `getSnapshot()` counts dispatch records, verified saves and duplicate observed commits by intent. To audit independent owner records use `auditMutations(records)`.
- `attach(witness, options)` accepts `expanded`, `routerLabel`, `publicKeyJwk`, `onReconcile(id)`, `onExport(bundle)` and `adapters` for the deck. Arrow keys, Home and End select tabs. Escape collapses the drawer. The shadow root loads the adjacent CSS with a stylesheet link.

## Security and recovery

The witness holds one lock per caller, owner, action family and resource. It persists confirmation and dispatch together before transport, then persists terminal evidence and unlocks atomically. A reload conservatively marks unfinished dispatches `unknown`. Only verified status clears that state. No automatic resend occurs. Reopening an active tab may require a status check in the other tab.

IndexedDB is origin-local. The owner ledger atomically stores the domain record, version, counter and signed receipt. Other databases, files and network side effects need their own atomic owner integration. Clearing browser data destroys local history and keys. Use `clearDemoData()` only on disposable witness namespaces. Memory mode (`backend: 'memory'` or absent IndexedDB) shares a namespace within one JS realm and lasts only for that process. An IndexedDB failure does not silently switch to memory.

`exportProof(id)` includes public arguments and evidence, never the raw idempotency key or telemetry. Exclude private data before proposing. Pattern redaction is a backstop. `verifyProof(bundle, { trustedHead, publicKeyJwk })` accepts JSON text or an object and returns `{ ok, state, head, ownerVerified, pinned }` on success. Use `parseStrictJson` before any other parser when duplicate names matter. Check `state` and `pinned` for an authenticated commit. A self-supplied key only demonstrates signature consistency. An independently saved head detects truncation or replacement of local history. These receipts cannot establish human attention or secure a compromised origin.

Each chain uses the intent ID, one-based indices and a 64-zero genesis. `domainHash(tag, fields)` hashes the UTF-8 canonical JSON tuple `[tag, ...fields]`. For array-valued arguments use `domainHash('args/v1', [publicArgs])`. The display and evidence domains are `display/v1` and `owner-evidence/v1`. P-256 signs `['owner/v1', receiptWithoutSignature]` using SHA-256 and base64url encoding. The private signing key is non-extractable.

`boundedPublicFetch` returns a buffered `Response`. Supply exact `allowedUrls` for peer calls, also required for loopback HTTP. Defaults are 8 seconds and 1 MiB. Check `response.ok` before parsing.

## Verification

From the repository root on Node.js 22+ run

```sh
node --test "packages/oaw-write-witness/tests/*.test.mjs"
node packages/oaw-write-witness/examples/clean-adopter/room-reservation.mjs
node packages/oaw-write-witness/examples/broken-control/unsafe-adopter.mjs
```

The clean example recovers one booking after a lost reply. The [broken control](examples/broken-control/unsafe-adopter.mjs) deliberately exits 1 after two mutations. `runFaultDeck({ onRow })` exercises both and the requested MVP §6 guards in isolated fixtures. Override `network`, `step`, `consent` or `fetchPublic` to exercise normalized host checks. Passing these checks alone does not certify an entire publisher or its network.

Apache-2.0 · No runtime dependencies.
