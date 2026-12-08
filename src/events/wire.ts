/**
 * The event wire format: how a {@link DomainEvent} crosses a process boundary,
 * the same on every transport (Redis, Kafka, NATS, SQS, a webhook).
 *
 * - `encodeEvent` / `decodeEvent`: the native format, JSON text of the event.
 *   `meta.timestamp` travels as ISO 8601 and is the ONLY value revived to a
 *   `Date`. The payload is JSON: write ISO strings, not `Date`s, so a
 *   handler sees the same types in process and across the wire. The payment
 *   payloads declare `Date`s: a consumer decodes them with
 *   `decodePaymentPayload` (`./payment-events`).
 * - `toCloudEvent` / `fromCloudEvent`: the CNCF CloudEvents 1.0 JSON format
 *   (structured mode), for a broker or a service in another language.
 *   Send it with content type {@link CLOUDEVENTS_JSON}.
 * - `partitionKeyOf`: the message key an ordered transport partitions by.
 *
 * Decoding treats its input as untrusted: `__proto__` and
 * `constructor.prototype` keys are dropped, and a malformed event throws
 * {@link EventDecodeError} instead of reaching a handler half-typed.
 */

import type { DomainEvent, EventMeta } from './events.js';

/** Content type of a structured-mode CloudEvent (Kafka header, HTTP `Content-Type`). */
export const CLOUDEVENTS_JSON = 'application/cloudevents+json';

/** An event that could not be decoded. `code` is stable; the message says what was wrong. */
export class EventDecodeError extends Error {
  readonly code = 'events.decode_failed';
  constructor(message: string, options?: { cause?: unknown }) {
    super(`event decode failed: ${message}`, options);
    this.name = 'EventDecodeError';
  }
}

/**
 * The key an ordered transport partitions by: `meta.partitionKey`, else
 * `meta.resourceId`, else none (any partition). Events with the same key are
 * delivered in publish order by transports that honour ordering.
 */
export function partitionKeyOf(event: DomainEvent): string | undefined {
  return event.meta.partitionKey ?? event.meta.resourceId;
}

// ── Native format ───────────────────────────────────────────────────────

/** The event as JSON text, `meta.timestamp` as ISO 8601. */
export function encodeEvent(event: DomainEvent): string {
  return JSON.stringify({
    ...event,
    meta: { ...event.meta, timestamp: event.meta.timestamp.toISOString() },
  });
}

/** An event from {@link encodeEvent}'s JSON (text or UTF-8 bytes), checked. */
export function decodeEvent<T = unknown>(raw: string | Uint8Array): DomainEvent<T> {
  const value = parseUntrusted(raw);
  if (!isRecord(value)) throw new EventDecodeError('not a JSON object');
  if (typeof value.type !== 'string' || value.type === '') {
    throw new EventDecodeError('`type` must be a non-empty string');
  }
  if (!('payload' in value)) throw new EventDecodeError('`payload` is missing');
  if (!isRecord(value.meta)) throw new EventDecodeError('`meta` must be an object');
  return { type: value.type, payload: value.payload as T, meta: decodeMeta(value.meta) };
}

const STRING_META = [
  'id',
  'correlationId',
  'causationId',
  'partitionKey',
  'resource',
  'resourceId',
  'userId',
  'organizationId',
  'source',
  'idempotencyKey',
] as const;

function decodeMeta(raw: Record<string, unknown>): EventMeta {
  if (typeof raw.id !== 'string' || raw.id === '') {
    throw new EventDecodeError('`meta.id` must be a non-empty string');
  }
  for (const key of STRING_META) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') {
      throw new EventDecodeError(`\`meta.${key}\` must be a string`);
    }
  }
  if (raw.schemaVersion !== undefined && !Number.isInteger(raw.schemaVersion)) {
    throw new EventDecodeError('`meta.schemaVersion` must be an integer');
  }
  const aggregate = raw.aggregate;
  if (
    aggregate !== undefined &&
    !(isRecord(aggregate) && typeof aggregate.type === 'string' && typeof aggregate.id === 'string')
  ) {
    throw new EventDecodeError('`meta.aggregate` must be `{ type, id }` strings');
  }
  // Unknown keys are kept: a package may extend EventMeta (`CartEventMeta`).
  return { ...raw, id: raw.id, timestamp: timeOf(raw.timestamp, '`meta.timestamp`') };
}

// ── CloudEvents 1.0 (JSON format, structured mode) ──────────────────────

/** A CloudEvents 1.0 event in the JSON format, with this contract's extensions. */
export interface CloudEvent<T = unknown> {
  specversion: '1.0';
  id: string;
  /** URI-reference naming the producer: `meta.source`. */
  source: string;
  type: string;
  /** RFC 3339: `meta.timestamp`. */
  time?: string;
  /** `meta.resourceId`: the resource the event is about. */
  subject?: string;
  datacontenttype?: string;
  dataschema?: string;
  data?: T;
  // Extension attributes (lowercase, per the spec's naming rule).
  correlationid?: string;
  causationid?: string;
  /** The CloudEvents Partitioning extension: `partitionKeyOf(event)`. */
  partitionkey?: string;
  resource?: string;
  userid?: string;
  organizationid?: string;
  idempotencykey?: string;
  schemaversion?: number;
  aggregatetype?: string;
  aggregateid?: string;
}

/**
 * The event as a CloudEvent. `source` is required by the spec: `meta.source`,
 * else `options.source`; with neither this throws (name your producer once,
 * where it emits).
 */
export function toCloudEvent<T>(
  event: DomainEvent<T>,
  options: { source?: string } = {},
): CloudEvent<T> {
  const { meta } = event;
  const source = meta.source ?? options.source;
  if (!source) {
    throw new TypeError(
      'toCloudEvent: the event has no `meta.source` and no `options.source` was given',
    );
  }
  const partitionkey = partitionKeyOf(event);
  const extensions: Partial<CloudEvent<T>> = {
    ...(meta.correlationId !== undefined ? { correlationid: meta.correlationId } : {}),
    ...(meta.causationId !== undefined ? { causationid: meta.causationId } : {}),
    ...(partitionkey !== undefined ? { partitionkey } : {}),
    ...(meta.resource !== undefined ? { resource: meta.resource } : {}),
    ...(meta.userId !== undefined ? { userid: meta.userId } : {}),
    ...(meta.organizationId !== undefined ? { organizationid: meta.organizationId } : {}),
    ...(meta.idempotencyKey !== undefined ? { idempotencykey: meta.idempotencyKey } : {}),
    ...(meta.schemaVersion !== undefined ? { schemaversion: meta.schemaVersion } : {}),
    ...(meta.aggregate !== undefined
      ? { aggregatetype: meta.aggregate.type, aggregateid: meta.aggregate.id }
      : {}),
  };
  return {
    specversion: '1.0',
    id: meta.id,
    source,
    type: event.type,
    time: meta.timestamp.toISOString(),
    ...(meta.resourceId !== undefined ? { subject: meta.resourceId } : {}),
    datacontenttype: 'application/json',
    data: event.payload,
    ...extensions,
  };
}

/**
 * An event from a CloudEvent (an object or its JSON text, from any producer).
 * The data must be JSON (`datacontenttype` absent, `application/json` or
 * `…+json`); `data_base64` is refused. A CloudEvent without `time` takes
 * `options.now()` (default: the current time). Extensions outside this
 * contract are dropped.
 */
export function fromCloudEvent<T = unknown>(
  input: unknown,
  options: { now?: () => Date } = {},
): DomainEvent<T> {
  const ce =
    typeof input === 'string' || input instanceof Uint8Array ? parseUntrusted(input) : input;
  if (!isRecord(ce)) throw new EventDecodeError('a CloudEvent must be a JSON object');
  if (ce.specversion !== '1.0') throw new EventDecodeError('`specversion` must be "1.0"');
  for (const key of ['id', 'source', 'type'] as const) {
    if (typeof ce[key] !== 'string' || ce[key] === '') {
      throw new EventDecodeError(`\`${key}\` must be a non-empty string`);
    }
  }
  if ('data_base64' in ce) throw new EventDecodeError('binary `data_base64` is not supported');
  const contentType = ce.datacontenttype;
  if (contentType !== undefined && !isJsonContentType(contentType)) {
    throw new EventDecodeError(`\`datacontenttype\` ${String(contentType)} is not JSON`);
  }
  const str = (key: string): string | undefined => {
    const value = ce[key];
    if (value === undefined) return undefined;
    if (typeof value !== 'string') throw new EventDecodeError(`\`${key}\` must be a string`);
    return value;
  };
  const schemaversion = ce.schemaversion;
  if (schemaversion !== undefined && !Number.isInteger(schemaversion)) {
    throw new EventDecodeError('`schemaversion` must be an integer');
  }
  const aggregateType = str('aggregatetype');
  const aggregateId = str('aggregateid');
  if ((aggregateType === undefined) !== (aggregateId === undefined)) {
    throw new EventDecodeError('`aggregatetype` and `aggregateid` come together');
  }
  const fields: Array<[keyof EventMeta, string | undefined]> = [
    ['source', str('source')],
    ['resourceId', str('subject')],
    ['correlationId', str('correlationid')],
    ['causationId', str('causationid')],
    ['partitionKey', str('partitionkey')],
    ['resource', str('resource')],
    ['userId', str('userid')],
    ['organizationId', str('organizationid')],
    ['idempotencyKey', str('idempotencykey')],
  ];
  const meta: EventMeta = {
    id: ce.id as string,
    timestamp:
      ce.time === undefined ? (options.now ?? (() => new Date()))() : timeOf(ce.time, '`time`'),
    ...Object.fromEntries(fields.filter(([, value]) => value !== undefined)),
    ...(schemaversion !== undefined ? { schemaVersion: schemaversion as number } : {}),
    ...(aggregateType !== undefined && aggregateId !== undefined
      ? { aggregate: { type: aggregateType, id: aggregateId } }
      : {}),
  };
  return { type: ce.type as string, payload: ce.data as T, meta };
}

// ── helpers ─────────────────────────────────────────────────────────────

function parseUntrusted(raw: string | Uint8Array): unknown {
  const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
  try {
    return JSON.parse(text, (key, value: unknown) => {
      // A key named `__proto__` or `constructor.prototype` could reach a
      // prototype once the object is merged (`Object.assign`): drop it.
      if (key === '__proto__') return undefined;
      if (key === 'constructor' && isRecord(value) && 'prototype' in value) return undefined;
      return value;
    });
  } catch (cause) {
    throw new EventDecodeError('not valid JSON', { cause });
  }
}

function timeOf(value: unknown, label: string): Date {
  if (typeof value !== 'string') throw new EventDecodeError(`${label} must be an ISO 8601 string`);
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) throw new EventDecodeError(`${label} is not a valid time`);
  return time;
}

function isJsonContentType(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const type = value.split(';')[0]?.trim().toLowerCase() ?? '';
  return type === 'application/json' || type.endsWith('+json');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
