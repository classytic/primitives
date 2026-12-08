import { describe, expect, it } from 'vitest';
import { createEvent } from '../../src/events/events.js';
import {
  CLOUDEVENTS_JSON,
  decodeEvent,
  EventDecodeError,
  encodeEvent,
  fromCloudEvent,
  partitionKeyOf,
  toCloudEvent,
} from '../../src/events/wire.js';

const at = new Date('2026-12-05T10:00:00.000Z');
const placed = createEvent(
  'order.placed',
  { orderId: 'o1', timestamp: '2026-01-01T00:00:00.000Z', lines: [{ sku: 'A', qty: 2 }] },
  {
    id: 'evt_1',
    timestamp: at,
    source: 'commerce',
    resource: 'order',
    resourceId: 'o1',
    organizationId: 'org-1',
    userId: 'u1',
    correlationId: 'corr-1',
    causationId: 'evt_0',
    idempotencyKey: 'order:o1:placed',
    schemaVersion: 2,
    aggregate: { type: 'order', id: 'o1' },
  },
);

describe('encodeEvent / decodeEvent', () => {
  it('round-trips an event; only meta.timestamp becomes a Date', () => {
    const decoded = decodeEvent(encodeEvent(placed));
    expect(decoded).toEqual(placed);
    expect(decoded.meta.timestamp).toBeInstanceOf(Date);
    // A payload field named `timestamp` stays the string it was sent as.
    expect((decoded.payload as { timestamp: unknown }).timestamp).toBe('2026-01-01T00:00:00.000Z');
  });

  it('decodes UTF-8 bytes and keeps meta keys an extended EventMeta adds', () => {
    const extended = { ...placed, meta: { ...placed.meta, cartId: 'c1' } };
    const bytes = new TextEncoder().encode(encodeEvent(extended));
    expect(decodeEvent(bytes).meta).toMatchObject({ cartId: 'c1', id: 'evt_1' });
  });

  it('drops __proto__ and constructor.prototype keys from untrusted input', () => {
    const raw =
      '{"type":"x","payload":{"__proto__":{"polluted":true},"constructor":{"prototype":{"p":1}},"ok":1},' +
      '"meta":{"id":"e","timestamp":"2026-12-05T10:00:00.000Z"}}';
    const decoded = decodeEvent<Record<string, unknown>>(raw);
    expect(Object.keys(decoded.payload)).toEqual(['ok']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    Object.assign({}, decoded.payload);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it.each([
    ['not json', 'not valid JSON'],
    ['[1]', 'not a JSON object'],
    ['{"payload":1,"meta":{"id":"e","timestamp":"2026-12-05T10:00:00Z"}}', '`type`'],
    ['{"type":"x","meta":{"id":"e","timestamp":"2026-12-05T10:00:00Z"}}', '`payload`'],
    ['{"type":"x","payload":1,"meta":{"timestamp":"2026-12-05T10:00:00Z"}}', '`meta.id`'],
    ['{"type":"x","payload":1,"meta":{"id":"e","timestamp":"yesterday"}}', '`meta.timestamp`'],
    [
      '{"type":"x","payload":1,"meta":{"id":"e","timestamp":"2026-12-05T10:00:00Z","userId":7}}',
      '`meta.userId`',
    ],
    [
      '{"type":"x","payload":1,"meta":{"id":"e","timestamp":"2026-12-05T10:00:00Z","schemaVersion":1.5}}',
      'schemaVersion',
    ],
    [
      '{"type":"x","payload":1,"meta":{"id":"e","timestamp":"2026-12-05T10:00:00Z","aggregate":{"type":"a"}}}',
      'aggregate',
    ],
  ])('refuses %s', (raw, message) => {
    expect(() => decodeEvent(raw)).toThrow(EventDecodeError);
    expect(() => decodeEvent(raw)).toThrow(message);
  });

  it('a decode error carries a stable code', () => {
    try {
      decodeEvent('{');
    } catch (error) {
      expect((error as EventDecodeError).code).toBe('events.decode_failed');
    }
  });
});

describe('partitionKeyOf', () => {
  it('is partitionKey, else resourceId, else none', () => {
    expect(partitionKeyOf(placed)).toBe('o1');
    expect(partitionKeyOf({ ...placed, meta: { ...placed.meta, partitionKey: 'cust-9' } })).toBe(
      'cust-9',
    );
    expect(partitionKeyOf(createEvent('ping', {}))).toBeUndefined();
  });
});

describe('CloudEvents', () => {
  it('maps the envelope onto CloudEvents 1.0 attributes and extensions', () => {
    expect(toCloudEvent(placed)).toEqual({
      specversion: '1.0',
      id: 'evt_1',
      source: 'commerce',
      type: 'order.placed',
      time: '2026-12-05T10:00:00.000Z',
      subject: 'o1',
      datacontenttype: 'application/json',
      data: placed.payload,
      correlationid: 'corr-1',
      causationid: 'evt_0',
      partitionkey: 'o1',
      resource: 'order',
      userid: 'u1',
      organizationid: 'org-1',
      idempotencykey: 'order:o1:placed',
      schemaversion: 2,
      aggregatetype: 'order',
      aggregateid: 'o1',
    });
    expect(CLOUDEVENTS_JSON).toBe('application/cloudevents+json');
  });

  it('round-trips through its JSON text', () => {
    const back = fromCloudEvent(JSON.stringify(toCloudEvent(placed)));
    expect(back).toEqual({ ...placed, meta: { ...placed.meta, partitionKey: 'o1' } });
  });

  it('needs a source: meta.source, else options.source', () => {
    const anonymous = createEvent('ping', {}, { id: 'p1', timestamp: at });
    expect(() => toCloudEvent(anonymous)).toThrow(/source/);
    expect(toCloudEvent(anonymous, { source: '/billing' }).source).toBe('/billing');
  });

  it('reads a foreign producer: no time takes now(), unknown extensions are dropped', () => {
    const event = fromCloudEvent(
      {
        specversion: '1.0',
        id: 'x1',
        source: 'urn:svc:go',
        type: 'user.created',
        data: { id: 7 },
        traceparent: 't',
      },
      { now: () => at },
    );
    expect(event).toEqual({
      type: 'user.created',
      payload: { id: 7 },
      meta: { id: 'x1', timestamp: at, source: 'urn:svc:go' },
    });
  });

  it.each([
    [{ specversion: '0.3', id: 'x', source: 's', type: 't' }, 'specversion'],
    [{ specversion: '1.0', source: 's', type: 't' }, '`id`'],
    [{ specversion: '1.0', id: 'x', source: 's', type: 't', data_base64: 'AA==' }, 'data_base64'],
    [
      { specversion: '1.0', id: 'x', source: 's', type: 't', datacontenttype: 'text/plain' },
      'not JSON',
    ],
    [{ specversion: '1.0', id: 'x', source: 's', type: 't', time: 'soon' }, '`time`'],
    [
      { specversion: '1.0', id: 'x', source: 's', type: 't', aggregatetype: 'order' },
      'aggregateid',
    ],
    [{ specversion: '1.0', id: 'x', source: 's', type: 't', userid: 7 }, '`userid`'],
  ])('refuses %j', (input, message) => {
    expect(() => fromCloudEvent(input)).toThrow(EventDecodeError);
    expect(() => fromCloudEvent(input)).toThrow(message);
  });

  it('accepts a +json content type with parameters', () => {
    const event = fromCloudEvent({
      specversion: '1.0',
      id: 'x',
      source: 's',
      type: 't',
      datacontenttype: 'application/vnd.acme+json; charset=utf-8',
      time: '2026-12-05T10:00:00Z',
      data: { ok: true },
    });
    expect(event.payload).toEqual({ ok: true });
  });
});
