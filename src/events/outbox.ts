/**
 * Transactional outbox CONTRACT — the canonical owner. `@classytic/arc`
 * re-exports this; it keeps no copy of its own.
 *
 * Contract surface only: {@link OutboxStore}, its option types, the
 * {@link OutboxFailurePolicy} retry/DLQ contract, and the error classes.
 *
 * The split exists because a domain package MUST NOT peer-dep arc. Owning the
 * contract here lets a package write `implements OutboxStore` and hand the
 * result to arc's `new EventOutbox({ store })`, and since arc re-exports these
 * exact classes, `instanceof OutboxOwnershipError` works across the boundary.
 *
 * Runtimes live elsewhere: the DURABLE one (`EventOutbox` relay, Mongo store,
 * backoff, Fastify wiring) in `@classytic/arc/events`; the dependency-free
 * in-process reference (kernel bus + memory store, for tests/dev) in
 * `@classytic/primitives/event-infra`.
 */

import { canonicalDigest } from '../serialization/canonical.js';
import type { DeadLetteredEvent, DomainEvent } from './events.js';

// ============================================================================
// Option Types
// ============================================================================

/**
 * Options passed to {@link OutboxStore.save} for richer write semantics.
 * Stores may ignore fields they don't support — contract is best-effort.
 */
export interface OutboxWriteOptions {
  /**
   * Host-provided DB session/transaction handle for atomic writes. Typed as
   * `unknown` so stores can accept any backend (mongoose session, pg client,
   * Prisma tx, etc.) without primitives taking a peer dep.
   */
  readonly session?: unknown;

  /** Earliest time the event should be visible to relay workers (for delayed publishing). */
  readonly visibleAt?: Date;

  /** Idempotency key — stores that support it should dedupe on this. */
  readonly dedupeKey?: string;

  /** Partition / routing key for sharded transports (Kafka, Redis Streams). */
  readonly partitionKey?: string;

  /** Arbitrary headers propagated to the transport layer. */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Options for {@link OutboxStore.claimPending} — lease-based work claim.
 * Supports safe multi-worker relay: each worker atomically claims a batch
 * with a lease TTL, preventing duplicate publishes.
 */
export interface OutboxClaimOptions {
  /** Max events to claim. */
  readonly limit?: number;

  /** Unique identifier for the claiming worker. */
  readonly consumerId?: string;

  /** Lease duration in ms — claim is released automatically after this. */
  readonly leaseMs?: number;

  /** Only claim events of these types (optional filter). */
  readonly types?: readonly string[];
}

/**
 * A claim result carrying the FENCING TOKEN — returned by
 * {@link OutboxStore.claimPendingFenced}. The token is minted by the STORE
 * per claim epoch of that event: a re-claim after lease expiry mints a
 * STRICTLY GREATER token, so a stale ex-holder presenting its old token to
 * `acknowledge`/`fail` is rejected — the overlap window ownership checks
 * narrow but cannot close (holder ids recur; epochs do not).
 */
export interface OutboxClaimedEvent {
  readonly event: DomainEvent;
  readonly fencingToken: number;
  /**
   * DURABLE delivery-attempt count for this event, INCLUDING the claim that
   * returned it (1 on the first claim). Optional: stores that persist a
   * per-row counter report it; stores that don't leave it absent.
   *
   * Why it exists: a relay can only count failures in its own memory, and
   * that count is wrong in exactly the cases a failure policy exists for.
   * A poison event that crashes the relay restarts at 1 on every boot, so
   * `attempts >= 5 → deadLetter` never fires; and across N relays sharing a
   * store, each counts its own attempts, so "5" means 5×N. The store already
   * increments a counter atomically inside the claim — reporting it here is
   * what lets the policy see the true number.
   */
  readonly attempts?: number;
}

/** Options for {@link OutboxStore.acknowledge}. */
export interface OutboxAcknowledgeOptions {
  /** Worker identifier — stores may enforce "only owner can ack". */
  readonly consumerId?: string;
  /**
   * Fencing token from {@link OutboxStore.claimPendingFenced}. Stores that
   * fence MUST throw {@link OutboxOwnershipError} when it is not the event's
   * CURRENT claim token.
   */
  readonly fencingToken?: number;
}

/** Options for {@link OutboxStore.fail}. */
/** An operator's decision not to deliver a dead-lettered event. */
export interface OutboxDiscardDecision {
  /** Why it will not be delivered (e.g. "posted by hand as JE-104"). Required, non-empty. */
  readonly reason: string;
  /** Who decided. */
  readonly actorId?: string;
}

export interface OutboxFailOptions {
  /** Worker identifier — stores may enforce "only owner can fail". */
  readonly consumerId?: string;
  /** Fencing token — same contract as {@link OutboxAcknowledgeOptions.fencingToken}. */
  readonly fencingToken?: number;

  /** Schedule retry for a later time (implements backoff). */
  readonly retryAt?: Date;

  /** Move the event to dead-letter state (no further retries). */
  readonly deadLetter?: boolean;
}

/** Normalized error info passed to {@link OutboxStore.fail}. */
export interface OutboxErrorInfo {
  readonly message: string;
  readonly code?: string;
}

// ============================================================================
// Failure policy
// ============================================================================

/** Context passed to {@link OutboxFailurePolicy}. */
export interface OutboxFailureContext {
  /** The event whose delivery just failed. */
  readonly event: DomainEvent;

  /** The error returned by the transport / handler. */
  readonly error: Error;

  /**
   * Attempt count including this failure (1 on the first fail).
   *
   * DURABLE when the store reports {@link OutboxClaimedEvent.attempts} from a
   * fenced claim — survives relay restarts and is shared by every relay on the
   * store. Otherwise the relay's in-process count: accurate within one relay
   * process, reset on restart. Relays take the larger of the two.
   */
  readonly attempts: number;
}

/**
 * Decision returned by {@link OutboxFailurePolicy} — controls how the relay
 * calls `store.fail()` for a failed event.
 */
export interface OutboxFailureDecision {
  /** Schedule retry for this time. Omit for immediate (next-poll) retry. */
  readonly retryAt?: Date;

  /** Move the event to dead-letter state (no further retries). */
  readonly deadLetter?: boolean;
}

/**
 * Centralised retry/DLQ policy evaluated by the arc relay on every failure.
 * Returns the options passed to `store.fail()`.
 *
 * ```ts
 * failurePolicy: ({ attempts }) => {
 *   if (attempts >= 5) return { deadLetter: true };
 *   return { retryAt: exponentialBackoff({ attempt: attempts }) };
 * }
 * ```
 */
export type OutboxFailurePolicy = (
  ctx: OutboxFailureContext,
) => OutboxFailureDecision | Promise<OutboxFailureDecision>;

// ============================================================================
// Error classes
// ============================================================================

/**
 * Thrown by a store when `acknowledge` / `fail` is called by a consumer that
 * does not own the event's current lease.
 *
 * Stores that enforce lease ownership MUST throw this (not silently return)
 * so the relay can detect the mismatch and avoid over-counting successful
 * deliveries.
 */
export class OutboxOwnershipError extends Error {
  override readonly name = 'OutboxOwnershipError';
  readonly eventId: string;
  readonly attemptedBy: string;
  readonly currentOwner: string | null;

  constructor(eventId: string, attemptedBy: string, currentOwner: string | null) {
    super(
      `Outbox ownership mismatch for event "${eventId}": attempted by "${attemptedBy}", current owner is "${currentOwner ?? 'none'}". ` +
        'The lease may have expired and been reclaimed by another worker.',
    );
    this.eventId = eventId;
    this.attemptedBy = attemptedBy;
    this.currentOwner = currentOwner;
  }
}

/**
 * Thrown by `save` when a row with this event id already exists with a DIFFERENT payload.
 * A same-id, same-payload save is an idempotent success; a different payload is two
 * occurrences minted onto one id, and dropping either one loses money silently.
 */
export class OutboxConflictError extends Error {
  override readonly name = 'OutboxConflictError';
  readonly code = 'outbox.conflict';
  readonly eventId: string;
  readonly eventType: string;

  constructor(eventId: string, eventType: string) {
    super(
      `Outbox already holds event "${eventId}" (${eventType}) with a different payload — ` +
        'two occurrences share one id. Derive the occurrence from the aggregate id plus the step.',
    );
    this.eventId = eventId;
    this.eventType = eventType;
  }
}

/**
 * Order-independent fingerprint of an event payload as it travels (JSON: `Date` becomes its
 * ISO string, `undefined` drops). Stores compare it on a duplicate id; see {@link OutboxConflictError}.
 */
export function outboxPayloadFingerprint(event: DomainEvent): string {
  const wire: unknown = JSON.parse(JSON.stringify(event.payload ?? null));
  return canonicalDigest(wire);
}

/** Thrown when an event missing `type` or `meta.id` is passed to the outbox. */
export class InvalidOutboxEventError extends Error {
  override readonly name = 'InvalidOutboxEventError';

  constructor(reason: string) {
    super(`Invalid outbox event: ${reason}`);
  }
}

// ============================================================================
// Outbox Store Interface
// ============================================================================

/**
 * Durable storage contract for the transactional outbox pattern.
 *
 * **Required methods**: `save`, `getPending`, `acknowledge`.
 *
 * **Optional capabilities** — stores opt-in to richer semantics:
 *
 *   - `claimPending` — lease-based work claim for multi-worker relay
 *   - `fail` — failure tracking with retry scheduling and dead-letter
 *   - `getDeadLettered` — typed DLQ replay surface
 *   - `purge` — acknowledged event cleanup
 *
 * Arc's runtime detects capabilities at runtime and degrades gracefully for
 * legacy stores that only implement the required methods.
 *
 * ## Required semantics
 *
 * Implementations MUST honor these contracts — arc's relay depends on them
 * for correctness of at-least-once delivery:
 *
 * 1. **`save` must reject invalid events.** If `event.type` or `event.meta.id`
 *    is missing/empty, throw — do not persist. Callers pre-validate but
 *    stores should defend against direct-save code paths.
 *
 * 2. **`claimPending` must be atomic.** Two workers calling `claimPending`
 *    concurrently must never receive the same event. SQL: `SELECT ... FOR
 *    UPDATE SKIP LOCKED`; Mongo: `findOneAndUpdate` with `{ leaseOwner:
 *    null }` in the match condition.
 *
 * 3. **`acknowledge` / `fail` must throw {@link OutboxOwnershipError} on
 *    ownership mismatch.** When `options.consumerId` is provided and does
 *    not match the current lease owner, throw — never silently no-op. The
 *    relay relies on this signal to avoid counting hijacked events as
 *    successfully relayed.
 *
 * 4. **`acknowledge` on an unknown `eventId` is a no-op.** Keeps the relay
 *    idempotent when the store has been purged or the event was manually
 *    removed. Do NOT throw `OutboxOwnershipError` in this case.
 *
 * 5. **`fail` must deterministically update lease/visibility.** On success,
 *    the event MUST become re-claimable (immediately or at `retryAt`) or
 *    transition to dead-letter. Lease owner should be cleared.
 *
 * 6. **Malformed events must never be returned by `getPending` /
 *    `claimPending`.** If the underlying storage has corrupt rows, the
 *    store is responsible for quarantining them.
 */
/**
 * The delivery states an outbox row can hold.
 *
 * Named HERE, in the contract, rather than in each store. It went unnamed while every
 * method took an event id and none took a state — `countByStatus` is the first member
 * that makes the vocabulary part of the interface, and two stores had already written
 * the same three strings independently by then.
 *
 * `dead_letter` is terminal until an operator calls `requeue`; it is a durable statement
 * that something is owed, not a deletion.
 */
export const OUTBOX_STATUSES = ['pending', 'delivered', 'dead_letter'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export interface OutboxStore {
  /**
   * Declares that `save` ENLISTS `options.session` in the caller's transaction,
   * so the event row and the caller's domain write commit or roll back together.
   *
   * ## Why this must be declared rather than assumed
   *
   * `OutboxWriteOptions.session` is documented above as BEST-EFFORT — "stores may
   * ignore fields they don't support". That is the right contract for a
   * multi-backend interface, but it means a caller cannot infer atomicity from
   * the mere presence of an outbox. A Redis-backed store, a store on a second
   * Mongo connection, or one that simply drops the option will happily persist an
   * event for a domain write that later rolls back — a GHOST event describing
   * something that never happened. For an access-control or ledger consumer that
   * is worse than a lost event, because downstream acts on it.
   *
   * Absent or `false` therefore means "assume NOT atomic". Callers that need the
   * guarantee (see `@classytic/access`'s `atomically()`) check this flag and say
   * so plainly at boot rather than claiming a property they cannot keep.
   *
   * Set `true` ONLY when `save` passes the session through to the same
   * transactional resource the caller is writing (e.g. a mongoose model on the
   * SAME connection). An in-memory store must NOT set it: it cannot participate
   * in a Mongo transaction, so its write survives a rollback.
   */
  readonly transactionalSave?: boolean;

  /**
   * Save an event to the outbox (typically called inside a business
   * transaction). MUST reject events missing `type` or `meta.id` — throw
   * rather than persist. A second save of an existing `meta.id` is a no-op when
   * the payload matches, and throws {@link OutboxConflictError} when it does not.
   */
  save(event: DomainEvent, options?: OutboxWriteOptions): Promise<void>;

  /**
   * Get pending (unrelayed) events, ordered FIFO. Multi-worker deployments
   * should prefer {@link OutboxStore.claimPending}. Events returned MUST be
   * well-formed (valid `type` and `meta.id`).
   */
  getPending(limit: number): Promise<DomainEvent[]>;

  /**
   * Atomically claim pending events with a lease. Two concurrent callers
   * must never receive overlapping events. When implemented, the relay
   * prefers this over `getPending`.
   */
  claimPending?(options?: OutboxClaimOptions): Promise<DomainEvent[]>;

  /**
   * FENCED claim — same atomic semantics as `claimPending`, returning each
   * event with a store-minted fencing token (see {@link OutboxClaimedEvent}).
   * Additive and feature-detected, mirroring `LockAdapter.tryAcquireFenced`:
   * a store that cannot mint monotonic per-event tokens omits this method.
   */
  claimPendingFenced?(options?: OutboxClaimOptions): Promise<OutboxClaimedEvent[]>;

  /**
   * Mark event as successfully relayed.
   *
   * **Ownership contract**: If `options.consumerId` is provided and does
   * not match the current lease owner, throw {@link OutboxOwnershipError}.
   * Unknown `eventId` is a no-op.
   *
   * @throws {@link OutboxOwnershipError} on ownership mismatch
   */
  acknowledge(eventId: string, options?: OutboxAcknowledgeOptions): Promise<void>;

  /**
   * Mark every listed event delivered in ONE write — what a unit of work's post-commit flush
   * calls, so N delivered events cost one command, not N. Unleased rows only (no fencing);
   * unknown or already-delivered ids are ignored.
   */
  acknowledgeMany?(eventIds: readonly string[]): Promise<void>;

  /**
   * Record a relay failure. When implemented, the relay calls this instead
   * of stopping the batch — enables retry scheduling and DLQ.
   *
   * **Ownership contract**: Same as `acknowledge` — throw
   * {@link OutboxOwnershipError} on mismatch. After a successful call the
   * lease owner MUST be cleared and the event MUST be re-claimable (at
   * `retryAt` if provided) or transitioned to dead-letter.
   *
   * @throws {@link OutboxOwnershipError} on ownership mismatch
   */
  fail?(eventId: string, error: OutboxErrorInfo, options?: OutboxFailOptions): Promise<void>;

  /**
   * Return events currently in dead-letter state as typed
   * {@link DeadLetteredEvent} envelopes. Closes the loop between
   * `fail({ deadLetter: true })` and the DLQ replay surface. MUST populate
   * `error`, `attempts`, `firstFailedAt`, `lastFailedAt` from whatever the
   * store tracked during `fail()` calls. `handlerName` is optional.
   */
  getDeadLettered?(limit: number): Promise<DeadLetteredEvent[]>;

  /**
   * Purge old **delivered** events. Scoped to `delivered` state only —
   * pending, failed, or dead-lettered events MUST NOT be removed.
   *
   * - MongoDB: typically done via TTL index on `deliveredAt` (zero-code).
   * - SQL: scheduled `DELETE WHERE status = 'delivered' AND delivered_at < :cutoff`.
   * - Redis: `EXPIRE` on delivered keys.
   *
   * @returns Number of purged events.
   */
  purge?(olderThanMs: number): Promise<number>;

  /**
   * Re-drive ONE dead-lettered event: back to `pending`, attempts reset, lease cleared,
   * immediately visible.
   *
   * The other half of `fail({ deadLetter: true })`. Dead-lettering is only a durable
   * statement that something is owed; a store that can dead-letter but not requeue leaves
   * an operator who has fixed the root cause with no way to act on the worklist except
   * hand-editing rows in the database.
   *
   * MUST be scoped to `dead_letter` — requeuing a `pending` row would reset the attempt
   * count on an event that is merely backing off, defeating the retry policy, and
   * requeuing a `delivered` row would republish an event every subscriber already saw.
   *
   * @returns `true` if a dead-lettered event was requeued, `false` if no such event
   *   exists — NOT an error. An operator re-driving a worklist races the relay, and an
   *   id that has already been dealt with is an ordinary outcome.
   */
  requeue?(eventId: string): Promise<boolean>;

  /**
   * Close ONE dead-lettered event by an operator's decision not to deliver it: it leaves the
   * dead-letter worklist and is never published. The row keeps `discarded` (the reason, who,
   * when) until retention removes it like a delivered row.
   *
   * MUST be scoped to `dead_letter`, as `requeue` is. `reason` is required: a discard is a
   * decision someone must be able to read back.
   *
   * @returns the discarded event, or `null` when no dead-lettered event has that id.
   */
  discard?(eventId: string, decision: OutboxDiscardDecision): Promise<DomainEvent | null>;

  /**
   * How many events are in `status`. The health surface behind an operator dashboard or
   * an alert (`dead_letter > 0` means money or access may be unrecorded).
   */
  countByStatus?(status: OutboxStatus): Promise<number>;

  /**
   * Age in ms of the OLDEST pending event, or `null` when nothing is pending.
   *
   * The single most useful outbox health signal, and the one a naive dashboard misses: a
   * pending COUNT looks identical whether the queue is draining briskly or has been
   * wedged for an hour behind one poison row. Age distinguishes them.
   *
   * Measured from the event's creation, not its last attempt — the question being asked
   * is "how long has this event gone undelivered", and resetting the clock on each retry
   * would make a permanently-failing row look permanently fresh.
   */
  oldestPendingAgeMs?(): Promise<number | null>;
}
