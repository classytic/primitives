# @classytic/primitives

[![Sponsor](https://img.shields.io/github/sponsors/classytic?style=flat-square&label=Sponsor&logo=GitHub&color=EA4AAA)](https://github.com/sponsors/classytic)

Framework-agnostic TypeScript primitives shared across Classytic packages.
Zero runtime dependencies. ESM only. Node 22+.

These are the building blocks every Classytic package speaks in common:
`Money`, `DomainEvent`, `OperationContext`, polymorphic references. When a
package duplicates one of these shapes, it drifts — this package exists so it
doesn't.

> **Canonical-contract relocations in 0.3.0.** Three modules moved out to
> `@classytic/repo-core` so kits and arc see one source of truth instead of
> two:
> - **Pagination** (`OffsetPaginationResult`, `KeysetPaginationResult`,
>   `AggregatePaginationResult`, `PaginationResult`, `toCanonicalList()`) →
>   `@classytic/repo-core/pagination`.
> - **Tenant config** (`TenantConfig`, `TenantStrategy`, `TenantFieldType`,
>   `resolveTenantConfig`, `DEFAULT_TENANT_CONFIG`, `ResolvedTenantConfig`) →
>   `@classytic/repo-core/tenant`. Mongokit and sqlitekit's
>   `MultiTenantOptions extends Pick<TenantConfig, ...>`.
> - **Error contracts** (`HttpError` throwable, `ErrorContract` wire shape,
>   `ErrorDetail`, `ErrorCode`, `ERROR_CODES`, `toErrorContract()`,
>   `statusToErrorCode()`) → `@classytic/repo-core/errors`.
>   `ArcError implements HttpError`.
>
> Events stay here. `@classytic/primitives/events` remains the canonical
> source for `EventMeta`, `DomainEvent`, `EventHandler`, `EventLogger`,
> `EventTransport`, `DeadLetteredEvent`, `PublishManyResult`, `createEvent`,
> `createChildEvent`, `matchEventPattern`. Arc 2.12 re-exports only the
> runtime `MemoryEventTransport`.

## Install

```bash
npm install @classytic/primitives
```

## Use

Prefer **subpath imports** — each concern is its own entry point, types erase
at compile time, runtime helpers are tiny.

```ts
import { addMoney, fromMajor, type Money } from '@classytic/primitives/money';
import { createEvent, type DomainEvent, type EventTransport } from '@classytic/primitives/events';
import type { OperationContext } from '@classytic/primitives/context';
import { allocate, type SplitResult } from '@classytic/primitives/split-allocation';
// Tenant config, error contracts, and pagination now live in repo-core:
import { resolveTenantConfig, type TenantConfig } from '@classytic/repo-core/tenant';
import type { HttpError, ErrorContract } from '@classytic/repo-core/errors';
import type {
  OffsetPaginationResult, KeysetPaginationResult, AggregatePaginationResult,
} from '@classytic/repo-core/pagination';
```

There is intentionally **no root barrel** — a barrel forces the Node ESM
loader and TypeScript compiler to walk every module on a single convenience
import, which slows CI and pulls unused code into the consumer's graph. Use
subpath imports only.

## What's inside

| Subpath | Ships |
|---|---|
| `/money` | `Money`, `fromMajor`, `toMajor`, `addMoney`, `subtractMoney`, `multiplyMoney`, `sumMoney`, `equalsMoney`, `compareMoney`, `negateMoney`, `absMoney`, `isMoney`, `CurrencyMismatchError` |
| `/currency` | `CurrencyCode` brand, `CURRENCIES`, `MINOR_UNIT_FACTOR`, `minorUnitFactor`, `isKnownCurrency`, `toCurrencyCode`, `currencyCode`, `isCurrencyCode`, `InvalidCurrencyCodeError`, `CurrencyMismatchError`, `FxSnapshot`, `convertWithSnapshot`, `reverseWithSnapshot`, `FxRounding` |
| `/address` | `Address`, `ContactAddress`, `GeoPoint`, `GeoJsonPoint`, `toGeoJsonPoint`, `fromGeoJsonPoint` |
| `/period` | `DateRange`, `Period`, `isDateRange`, `isWithin`, `rangeDurationMs`, `rangesOverlap`, `DateRangeError` — **plus timezone-aware resolution**: `resolvePeriod`, `resolveDay`, `resolveMonth`, `resolveQuarter`, `resolveYear`, `resolveDateSpan`, `dayStart`, `periodOf`, `parsePeriod`, `formatPeriod`, `granularityOf`, `periodTimeZone`, `inclusiveEnd`, `PeriodError` |
| `/reference` | `ExternalRef`, `ObjectIdLike`, `IdLike`, `DocumentRef`, `idToString`, `isExternalRef` |
| `/context` | `OperationContext`, `OperationIdentity` + `operationIdentity`, `ActorRef` |
| `/events` | `DomainEvent`, `EventMeta`, `EventHandler`, `EventLogger`, `EventTransport`, `DeadLetteredEvent`, `PublishManyResult`, `createEvent`, `createChildEvent`, `matchEventPattern` |
| `/event-wire` | `encodeEvent`, `decodeEvent`, `toCloudEvent`, `fromCloudEvent`, `partitionKeyOf`, `CLOUDEVENTS_JSON`, `EventDecodeError`, `CloudEvent` |
| `/result` | `Result<T, E>`, `ok`, `err`, `isOk`, `isErr`, `mapResult`, `mapError`, `unwrap` |
| `/brand` | `Brand<T, B>`, `Prettify`, `DeepPartial`, `DeepReadonly`, `RequireKeys`, `OptionalKeys`, `Nullable`, `KeysMatching`, `NonEmptyArray` |
| `/split-allocation` | `allocate`, `isBalanced`, `SplitAllocationError`, `SplitMethod`, `SplitSubject`, `SplitPart`, `SplitResult` |
| `/idempotency` | `decideClaim`, `completeClaim`, `renewLease`, `identityKey`, `sameIdentity`, `fingerprintRequest`, `newLeaseToken`, `isLeaseExpired`, `holdsLease`, `isInFlight`, `DEFAULT_LEASE_MS`, `IdempotencyClaim`, `ClaimOutcome`, `ClaimResult`, `ClaimState`, `IdempotencyIdentity`, `IdempotencyError` |
| `/approval` | `createChain`, `applyDecision`, `skipStep`, `nextPendingStep`, `pendingSteps`, `isApproved`, `assertApproved`, `assertApprovedIfPresent`, `isRejected`, `isPending`, `decisionCount`, `chainToJson`, `ApprovalChainJson`, `ApprovalError`, `ApprovalChain`, `ApprovalStep`, `ApprovalDecision`, `Approver`, `ApprovalThreshold` |
| `/cadence` | `nextOccurrence`, `occurrencesBetween`, `validateCadence`, `CadenceError`, `Cadence`, `DailyCadence`, `WeeklyCadence`, `MonthlyCadence`, `YearlyCadence`, `CronCadence`, `IsoWeekday` |
| `/hold` | `addHold`, `resolveHold`, `activeHolds`, `resolvedHolds`, `isOnHold`, `hasActiveHoldOfCode`, `HoldError`, `HoldReason`, `HoldActor` |
| `/sla` | `breachedAt`, `remainingMs`, `elapsedMs`, `isBreached`, `consumedFraction`, `validateSLA`, `SLAError`, `SLA`, `BreachPolicy` |
| `/timezone` | civil dates and zones (`civilDateOf`, `civilDateToInstant`, `addCivilDays`, `addCivilMonths`, ...) plus daily wall-clock windows: `WallTime`, `WallWindow`, `parseWallTime`, `wallTimeOf`, `wallInstant`, `resolveWallWindow`, `wallWindowAt`, `wallWindowStartsBetween` (overnight, DST-exact, half-open) |
| `/identifier` | `cleanIdentifier` (invisible marks removed, NFKC, digits to ASCII, trimmed), `asciiDigits` (every Unicode decimal digit), `stripInvisible` (`\p{Cf}`) for pasted staff numbers, national IDs, e-mail |
| `/check-character` | `checkCharacter` (GF(4) x GF(9) over `0`-`9` `A`-`Z`: catches every single-character error and every neighbour swap), `hasValidCheckCharacter`, `CHECK_CHARACTER_ALPHABET` for typed reference numbers |
| `/base45` | `base45Encode`, `base45Decode` (RFC 9285; `null` for a text that is not Base45), `BASE45_ALPHABET`: binary payloads in QR alphanumeric text |
| `/slug` | `slugify` (NFKD, `&` as "and", `unicode` keeps every script, `transliterate` tables, `maxLength` at a word boundary, `reserved`, `pre`/`post` hooks; never an empty slug: `onEmpty` throws, hashes or calls you), `createSlugifier`, `suffixSlug`, `isSlug`, `slugHash` |
| `/concurrency` | `mapBounded(items, concurrency, fn)` (worker pool, ordered results, fail-fast after in-flight settle; `NaN` concurrency throws), `chunked(items, size)` |
| `/mac-token` | `createSealedToken` (claims in the token), `createProofToken` (a MAC over facts the server recomputes): HMAC-SHA256 (`node:crypto`), required `purpose`, keyring rotation, injected clock, explicit expiry or `'never'`; `MacKeyring`, `MacExpiry`, `OpenedToken`, `CheckedProof`, `MacTokenRefusal`, `MacTokenError`, `MAC_TOKEN_SINGLE_KID` |
| `/hash-chain` | `hashLink`, `appendLink`, `verifyChain` (Web Crypto, any runtime) and their `*Sync` twins (`node:crypto`), `genesisHash`, `chainHead`, `canonicalPayload`, `parseLinkHash`, `isHashAlgorithm`, `HASH_ALGORITHMS`, `HashChainError`, `ChainLink`, `ChainVerification`, `ChainBreakReason` |
| `/signature-evidence` | `createSignatureEvidence`, `sealSignature`, `verifySignature`: the record of an electronic acknowledgement (name, consent text, document SHA-256, time) sealed as a `/hash-chain` link. Evidence of no later edit, not a cryptographic signature. |

## Design

### Money — integer minor units, always

```ts
import { fromMajor, addMoney, toMajor } from '@classytic/primitives/money';

const subtotal = fromMajor(19.99, 'USD');     // { amount: 1999, currency: 'USD' }
const shipping = fromMajor(5.00,  'USD');     // { amount: 500,  currency: 'USD' }
const total    = addMoney(subtotal, shipping); // { amount: 2499, currency: 'USD' }
toMajor(total);                                // 24.99
```

`Money.amount` is always an integer in the currency's minor unit — `1` = one
cent for USD, one yen for JPY, one fils for KWD. Mixing currencies throws
`CurrencyMismatchError`. This eliminates the float-rounding drift that happens
when every package rolls its own `{ amount: number, currency: string }`.

### DomainEvent — structurally identical to Arc

```ts
import { createEvent, type EventTransport } from '@classytic/primitives/events';

const event = createEvent('order:placed', { orderId: 'ord_123' }, {
  organizationId: ctx.organizationId,
  userId: ctx.actorId,
  correlationId: ctx.correlationId,
});

await transport.publish(event);
```

Shape matches `@classytic/arc`'s `DomainEvent` exactly — any Arc transport
(memory, Redis pub/sub, Redis Streams, Kafka) plugs into a package expecting
this interface without adapters. See PACKAGE_RULES.md §11.

### TenantConfig — moved to `@classytic/repo-core/tenant`

```ts
import { resolveTenantConfig } from '@classytic/repo-core/tenant';

const tenant = resolveTenantConfig(config.tenant);
// { enabled: true, tenantField: 'organizationId', fieldType: 'objectId',
//   ref: 'organization', contextKey: 'organizationId', required: true }
```

Mongokit's `MultiTenantOptions` and sqlitekit's equivalent both
`extends Pick<TenantConfig, ...>` from repo-core — pass the resolved config
straight into `multiTenantPlugin(resolved)`.

### ExternalRef — polymorphic, framework-free

```ts
interface ExternalRef {
  sourceId: string;
  sourceModel: string;
}
```

For references that cross trust boundaries (another package, another service,
Stripe, Postgres) — paired with a host-implemented `SourceBridge`. Works for
ObjectId, UUID, Stripe ID, anything. See PACKAGE_RULES.md §7.

### Hash chain — tamper-evident, algorithm-agile

```ts
import { appendLink, chainHead, genesisHash, hashLink, verifyChain } from '@classytic/primitives/hash-chain';

const genesis = genesisHash({ anchor: 'incident:INC-0042' }); // 'sha256:genesis:incident:INC-0042'
let chain = await appendLink([], { seq: 0, type: 'reported' }, { genesis });
chain = await appendLink(chain, { seq: 1, type: 'assigned', actor: 'u7' });
await verifyChain(chain, { genesis, expectedHead: chainHead(chain) }); // { ok: true, length: 2, head }

// Links stored as documents: hash the payload against the current head, verify with payloadOf.
const hash = await hashLink(chainHead(chain), { seq: 2, type: 'closed' });
```

The format is fixed (changing it is a breaking change):

- `hash = "<algo>:" + hex(algo(utf8(prevHash + "\n" + canonicalPayload(payload))))`. The algorithm id (`sha256`, `sha384`, `sha512`) travels in every hash, so a chain can move to a stronger algorithm without rewriting old links. `verifyChain({ algorithms })` refuses a downgrade.
- Link 0's `prevHash` is `<algo>:genesis`, `<algo>:genesis:<anchor>` (binds the chain to one record, so links cannot be moved between chains), or the head of a sealed earlier segment.
- `canonicalPayload`: keys sorted by UTF-16 code unit at every depth, arrays in order, `Date` as `{"$date":"<ISO>"}`, an object property set to `undefined` omitted (same as absent). `undefined` elsewhere, array holes, `NaN`/`Infinity`, `BigInt`, functions, symbols, `Map`/`Set`, class instances (`ObjectId`, `Buffer`), cycles and nesting past 100 levels throw `CanonicalizeError`.
- `verifyChain` returns the first broken index and a reason (`malformed-hash`, `unsupported-algorithm`, `genesis-mismatch`, `prev-hash-mismatch`, `unserializable-payload`, `hash-mismatch`, `length-mismatch`, `head-mismatch`). It never throws for a bad chain.

Tamper-evident, not tamper-proof: whoever can write the store can rebuild the whole chain, and a cut tail leaves every remaining link valid. Keep the head (and length) somewhere that writer cannot rewrite, such as a sealed audit record, a signature or an RFC 3161 timestamp, and pass it as `expectedHead` / `expectedLength`. The async API uses Web Crypto and loads in browsers and workers; the `*Sync` twins use `node:crypto` (Node 22.3+). Both produce the same hashes.

## What's not here (on purpose)

- **Mongoose types** — use `ObjectIdLike` from `/reference`. Any Mongoose
  `Types.ObjectId` satisfies it structurally.
- **Transaction / Order / Cart shapes** — those are domain types, not
  primitives. They live in their respective packages.
- **Error subclasses** — throw plain `Error`s; hosts serialize them into
  `ErrorContract` (from `@classytic/repo-core/errors`) at the HTTP boundary
  via `toErrorContract(err)`.
- **Runtime currency database** — ship a whitelist at the app layer if you
  need one. `MINOR_UNIT_FACTOR` covers common cases.

## License

MIT © Classytic

## Package boundaries

Import shared contracts from their exported subpaths. Use `satisfies` for a domain subset, and compose a generic contract with domain-owned fields instead of redeclaring it. Keep repository query and update shapes in repo-core. The event owner declares the schema and stable identity. Durable mutations stage the fact in the same unit of work through the delivery seam configured by the host.
