import { describe, expect, it } from 'vitest';
import { createEvent } from '../../src/events/events.js';
import {
  decodePaymentPayload,
  PAYMENT_EVENT_INSTANTS,
  PAYMENT_EVENT_TYPE,
  type PaymentSettledPayload,
  type PaymentSucceededPayload,
} from '../../src/events/payment-events.js';
import { decodeEvent, EventDecodeError, encodeEvent } from '../../src/events/wire.js';

const at = new Date('2026-12-05T08:30:00.000Z');
const succeeded: PaymentSucceededPayload = {
  eventType: PAYMENT_EVENT_TYPE.SUCCEEDED,
  paymentId: 'txn-1',
  providerCode: 'wallet',
  amount: { amount: 2500, currency: 'BDT' },
  methodKind: 'mobile_money',
  occurredAt: at,
  metadata: { sourceModel: 'Order', sourceId: 'order-1' },
};

describe('decodePaymentPayload', () => {
  it('gives a JSON-carried payload the in-process shape', () => {
    const wire = decodeEvent(encodeEvent(createEvent(PAYMENT_EVENT_TYPE.SUCCEEDED, succeeded)));
    expect(typeof (wire.payload as { occurredAt: unknown }).occurredAt).toBe('string');
    const decoded = decodePaymentPayload(PAYMENT_EVENT_TYPE.SUCCEEDED, wire.payload);
    expect(decoded.occurredAt).toBeInstanceOf(Date);
    expect(decoded.occurredAt.getTime()).toBe(at.getTime());
    expect(decoded).toEqual(succeeded);
  });

  it('leaves an in-process payload as it is', () => {
    expect(decodePaymentPayload(PAYMENT_EVENT_TYPE.SUCCEEDED, succeeded)).toEqual(succeeded);
  });

  it('decodes optional instants when present and leaves them absent when absent', () => {
    const settled: PaymentSettledPayload = {
      eventType: PAYMENT_EVENT_TYPE.SETTLED,
      paymentId: 'txn-1',
      providerCode: 'wallet',
      settledAmount: { amount: 2400, currency: 'BDT' },
      occurredAt: at,
      expectedArrivalAt: at,
    };
    const json = JSON.parse(JSON.stringify(settled)) as unknown;
    expect(decodePaymentPayload(PAYMENT_EVENT_TYPE.SETTLED, json).expectedArrivalAt).toEqual(at);
    const { expectedArrivalAt: _absent, ...bare } = settled;
    expect(
      decodePaymentPayload(PAYMENT_EVENT_TYPE.SETTLED, JSON.parse(JSON.stringify(bare))),
    ).not.toHaveProperty('expectedArrivalAt');
  });

  it.each([
    ['not an object', 'payment.succeeded'],
    [{ ...succeeded, eventType: 'payment.initiated' }, 'eventType'],
    [{ ...succeeded, occurredAt: undefined }, 'occurredAt'],
    [{ ...succeeded, occurredAt: 'not-a-date' }, 'occurredAt'],
    [{ ...succeeded, occurredAt: 1764923400000 }, 'occurredAt'],
  ])('refuses %j', (payload, named) => {
    expect(() => decodePaymentPayload(PAYMENT_EVENT_TYPE.SUCCEEDED, payload)).toThrow(
      EventDecodeError,
    );
    expect(() => decodePaymentPayload(PAYMENT_EVENT_TYPE.SUCCEEDED, payload)).toThrow(named);
  });

  it('declares instants for every payment event type', () => {
    expect(Object.keys(PAYMENT_EVENT_INSTANTS).sort()).toEqual(
      Object.values(PAYMENT_EVENT_TYPE).sort(),
    );
  });
});
