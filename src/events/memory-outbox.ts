/**
 * In-memory outbox store — reference implementation for dev / testing.
 *
 * Supports the full `OutboxStore` capability set (claim/lease, fail/retry,
 * dedupe, visibleAt). Production deployments should pass a `repository` to
 * `EventOutbox` instead of using this; the memory store exists for unit
 * tests and single-process dev where durable persistence is noise.
 */

import type { DeadLetteredEvent, DomainEvent } from './events.js';
import {
  InvalidOutboxEventError,
  type OutboxAcknowledgeOptions,
  type OutboxClaimedEvent,
  type OutboxClaimOptions,
  OutboxConflictError,
  type OutboxDiscardDecision,
  type OutboxErrorInfo,
  type OutboxFailOptions,
  OutboxOwnershipError,
  type OutboxStatus,
  type OutboxStore,
  type OutboxWriteOptions,
  outboxPayloadFingerprint,
} from './outbox.js';

const DEFAULT_LEASE_MS = 30_000;

interface MemoryEntry {
  event: DomainEvent;
  status: 'pending' | 'delivered' | 'dead_letter';
  attempts: number;
  visibleAt: number;
  leaseOwner: string | null;
  /** Fencing token — one per claim epoch of this event. */
  fenceToken?: number;
  leaseExpiresAt: number;
  deliveredAt: number | null;
  firstFailedAt: number | null;
  lastFailedAt: number | null;
  lastError: OutboxErrorInfo | null;
  /** Set when an operator discarded the dead letter instead of delivering it. */
  discarded?: { reason: string; actorId?: string; at: number };
  dedupeKey?: string;
  /**
   * When the row was written. Distinct from `visibleAt`, which retries push forward —
   * `oldestPendingAgeMs` must answer "how long has this gone undelivered", and reading
   * it off a field that every retry resets would make a permanently-failing row look
   * permanently fresh.
   */
  createdAt: number;
}

export class MemoryOutboxStore implements OutboxStore {
  private readonly entries: MemoryEntry[] = [];
  private readonly seenDedupeKeys = new Set<string>();

  /**
   * Drop every entry (including delivered / failed / dead-lettered rows) and
   * the dedupe-key memory.
   *
   * For tests only — it is the in-memory analogue of truncating the table, and
   * exists so a suite can isolate cases against ONE store instance (the
   * `reset` hook of `runOutboxStoreContract`). Not part of `OutboxStore`; a
   * production store must never expose this.
   */
  clear(): void {
    this.entries.length = 0;
    this.seenDedupeKeys.clear();
  }

  /**
   * For tests only — every stored event regardless of status, in insertion
   * order. The in-memory analogue of `SELECT * FROM outbox`, used by the
   * `/event-infra` contract test to assert what a `purge` left behind. Not part
   * of `OutboxStore`; a production store must never expose this.
   */
  all(): DomainEvent[] {
    return this.entries.map((e) => e.event);
  }

  async save(event: DomainEvent, options?: OutboxWriteOptions): Promise<void> {
    if (!event?.type || typeof event.type !== 'string') {
      throw new InvalidOutboxEventError('event.type is required');
    }
    if (!event.meta?.id || typeof event.meta.id !== 'string') {
      throw new InvalidOutboxEventError('event.meta.id is required');
    }
    const existing = this.entries.find((e) => e.event.meta.id === event.meta.id);
    if (existing) {
      if (outboxPayloadFingerprint(existing.event) === outboxPayloadFingerprint(event)) return;
      throw new OutboxConflictError(event.meta.id, event.type);
    }
    if (options?.dedupeKey) {
      if (this.seenDedupeKeys.has(options.dedupeKey)) return;
      this.seenDedupeKeys.add(options.dedupeKey);
    }
    this.entries.push({
      createdAt: Date.now(),
      event,
      status: 'pending',
      attempts: 0,
      visibleAt: options?.visibleAt?.getTime() ?? 0,
      leaseOwner: null,
      leaseExpiresAt: 0,
      deliveredAt: null,
      firstFailedAt: null,
      lastFailedAt: null,
      lastError: null,
      dedupeKey: options?.dedupeKey,
    });
  }

  async getPending(limit: number): Promise<DomainEvent[]> {
    const now = Date.now();
    return this.entries
      .filter(
        (e) =>
          e.status === 'pending' &&
          e.visibleAt <= now &&
          (e.leaseOwner === null || e.leaseExpiresAt <= now),
      )
      .slice(0, limit)
      .map((e) => e.event);
  }

  async claimPending(options?: OutboxClaimOptions): Promise<DomainEvent[]> {
    return (await this.claimPendingFenced(options)).map((c) => c.event);
  }

  async claimPendingFenced(options?: OutboxClaimOptions): Promise<OutboxClaimedEvent[]> {
    const now = Date.now();
    const limit = options?.limit ?? 100;
    const leaseMs = options?.leaseMs ?? DEFAULT_LEASE_MS;
    const consumerId = options?.consumerId ?? 'anonymous';
    const typeFilter = options?.types ? new Set(options.types) : null;

    const claimed: OutboxClaimedEvent[] = [];
    for (const entry of this.entries) {
      if (claimed.length >= limit) break;
      if (entry.status !== 'pending') continue;
      if (entry.visibleAt > now) continue;
      if (entry.leaseOwner !== null && entry.leaseExpiresAt > now) continue;
      if (typeFilter && !typeFilter.has(entry.event.type)) continue;

      entry.leaseOwner = consumerId;
      entry.leaseExpiresAt = now + leaseMs;
      entry.attempts++;
      // Fencing: one token per CLAIM EPOCH of this event — a takeover after
      // lease expiry mints strictly greater, so the previous holder's token
      // stops acknowledging. Minted by the store; a process cannot fence itself.
      entry.fenceToken = (entry.fenceToken ?? 0) + 1;
      // `attempts` was incremented above, inside the same claim — the durable
      // count a failure policy needs (see `OutboxClaimedEvent.attempts`).
      claimed.push({
        event: entry.event,
        fencingToken: entry.fenceToken,
        attempts: entry.attempts,
      });
    }
    return claimed;
  }

  async acknowledge(eventId: string, options?: OutboxAcknowledgeOptions): Promise<void> {
    const entry = this.entries.find((e) => e.event.meta.id === eventId);
    if (!entry) return;
    if (entry.status === 'delivered') return;
    if (options?.consumerId && entry.leaseOwner && entry.leaseOwner !== options.consumerId) {
      throw new OutboxOwnershipError(eventId, options.consumerId, entry.leaseOwner);
    }
    if (options?.fencingToken !== undefined && options.fencingToken !== entry.fenceToken) {
      throw new OutboxOwnershipError(
        eventId,
        `token ${options.fencingToken}`,
        `token ${entry.fenceToken}`,
      );
    }
    entry.status = 'delivered';
    entry.deliveredAt = Date.now();
    entry.leaseOwner = null;
  }

  async acknowledgeMany(eventIds: readonly string[]): Promise<void> {
    const ids = new Set(eventIds);
    const now = Date.now();
    for (const entry of this.entries) {
      if (!ids.has(entry.event.meta.id) || entry.status === 'delivered') continue;
      entry.status = 'delivered';
      entry.deliveredAt = now;
      entry.leaseOwner = null;
    }
  }

  async fail(eventId: string, error: OutboxErrorInfo, options?: OutboxFailOptions): Promise<void> {
    const entry = this.entries.find((e) => e.event.meta.id === eventId);
    if (!entry) return;
    if (options?.consumerId && entry.leaseOwner && entry.leaseOwner !== options.consumerId) {
      throw new OutboxOwnershipError(eventId, options.consumerId, entry.leaseOwner);
    }
    const now = Date.now();
    entry.lastError = error;
    entry.leaseOwner = null;
    entry.leaseExpiresAt = 0;
    if (entry.firstFailedAt === null) entry.firstFailedAt = now;
    entry.lastFailedAt = now;
    if (options?.deadLetter) {
      entry.status = 'dead_letter';
      return;
    }
    entry.status = 'pending';
    entry.visibleAt = options?.retryAt ? options.retryAt.getTime() : 0;
  }

  async getDeadLettered(limit: number): Promise<DeadLetteredEvent[]> {
    const out: DeadLetteredEvent[] = [];
    for (const entry of this.entries) {
      if (out.length >= limit) break;
      if (entry.status !== 'dead_letter') continue;
      out.push({
        event: entry.event,
        error: {
          message: entry.lastError?.message ?? 'unknown',
          ...(entry.lastError?.code !== undefined ? { code: entry.lastError.code } : {}),
        },
        attempts: entry.attempts,
        firstFailedAt: new Date(entry.firstFailedAt ?? entry.lastFailedAt ?? Date.now()),
        lastFailedAt: new Date(entry.lastFailedAt ?? entry.firstFailedAt ?? Date.now()),
      });
    }
    return out;
  }

  async purge(olderThanMs: number): Promise<number> {
    const cutoff = Date.now() - olderThanMs;
    let purged = 0;
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i];
      if (!entry) continue;
      if (
        entry.status === 'delivered' &&
        entry.deliveredAt !== null &&
        entry.deliveredAt < cutoff
      ) {
        if (entry.dedupeKey) this.seenDedupeKeys.delete(entry.dedupeKey);
        this.entries.splice(i, 1);
        purged++;
      }
    }
    return purged;
  }
  /**
   * Re-drive one dead-lettered row. Scoped to `dead_letter`: a row that is merely
   * backing off must keep its attempt count, and the id alone cannot tell the two apart.
   */
  async requeue(eventId: string): Promise<boolean> {
    const entry = this.entries.find(
      (e) => e.event.meta.id === eventId && e.status === 'dead_letter',
    );
    if (!entry) return false;
    entry.status = 'pending';
    entry.attempts = 0;
    entry.leaseOwner = null;
    entry.leaseExpiresAt = 0;
    entry.visibleAt = 0;
    entry.lastError = null;
    return true;
  }

  async discard(eventId: string, decision: OutboxDiscardDecision): Promise<DomainEvent | null> {
    if (!decision.reason?.trim()) throw new Error('A discard needs a reason.');
    const entry = this.entries.find(
      (e) => e.event.meta.id === eventId && e.status === 'dead_letter',
    );
    if (!entry) return null;
    entry.status = 'delivered';
    entry.deliveredAt = Date.now();
    entry.leaseOwner = null;
    entry.discarded = {
      reason: decision.reason,
      ...(decision.actorId !== undefined ? { actorId: decision.actorId } : {}),
      at: Date.now(),
    };
    return entry.event;
  }

  async countByStatus(status: OutboxStatus): Promise<number> {
    return this.entries.filter((e) => e.status === status).length;
  }

  /** Age of the oldest PENDING row — see `MemoryEntry.createdAt` for why not `visibleAt`. */
  async oldestPendingAgeMs(): Promise<number | null> {
    const pending = this.entries.filter((e) => e.status === 'pending');
    if (pending.length === 0) return null;
    const oldest = Math.min(...pending.map((e) => e.createdAt));
    return Date.now() - oldest;
  }

  /** Test helper: inspect entry by id */
  _getEntry(eventId: string): Readonly<MemoryEntry> | undefined {
    return this.entries.find((e) => e.event.meta.id === eventId);
  }
}
