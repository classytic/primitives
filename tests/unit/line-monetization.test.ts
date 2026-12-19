/**
 * `lineMonetizationOf`: the one rule a server's catalog bridge and an offline till freeze a sale line by. The default
 * plan is the one `unitPriceOf` quotes, so the price charged and the term frozen are the same plan's.
 */
import { describe, expect, it } from 'vitest';
import { lineMonetizationOf } from '../../src/money/monetization.js';

const BDT = (amount: number) => ({ amount, currency: 'BDT' });
const membership = {
  type: 'subscription',
  plans: [
    { key: 'monthly', label: 'Monthly', price: BDT(249_999), duration: 1, durationUnit: 'month' },
    { key: 'yearly', label: 'Yearly', price: BDT(2_399_997), duration: 1, durationUnit: 'year' },
  ],
} as const;
const passes = {
  type: 'pass',
  passes: [
    { key: 'season', label: 'Season', price: BDT(1_250_003), duration: 6, durationUnit: 'month' },
    { key: 'day', label: 'Day', price: BDT(35_001), duration: 1, durationUnit: 'day' },
    { key: 'week', label: 'Week', price: BDT(35_001), duration: 1, durationUnit: 'week' },
  ],
} as const;

describe('lineMonetizationOf', () => {
  it('a subscription with no plan named is priced and termed at plans[0], the price the till quotes', () => {
    const r = lineMonetizationOf(membership, undefined, 'BDT');
    expect(r).toEqual({
      ok: true,
      value: {
        planPriceMinor: 249_999,
        monetizationKind: 'subscription',
        metadata: { monetization: 'subscription', duration: 1, durationUnit: 'month' },
      },
    });
  });

  it('a named plan is priced at that plan and freezes its term and key', () => {
    expect(lineMonetizationOf(membership, 'yearly', 'BDT')).toEqual({
      ok: true,
      value: {
        planPriceMinor: 2_399_997,
        monetizationKind: 'subscription',
        metadata: {
          monetization: 'subscription',
          duration: 1,
          durationUnit: 'year',
          planKey: 'yearly',
        },
      },
    });
  });

  it('a pass with no term named takes defaultPassOf: the cheapest, ties broken by the shorter span', () => {
    const r = lineMonetizationOf(passes, undefined, 'BDT');
    expect(r).toEqual({
      ok: true,
      value: {
        planPriceMinor: 35_001,
        monetizationKind: 'pass',
        metadata: { monetization: 'pass', duration: 1, durationUnit: 'day' },
      },
    });
  });

  it('refuses a malformed key, a key not offered and a plan with no price in the sale currency, each with its code', () => {
    expect(lineMonetizationOf(membership, '', 'BDT')).toMatchObject({
      ok: false,
      code: 'invalid_plan',
    });
    expect(lineMonetizationOf(membership, 7, 'BDT')).toMatchObject({
      ok: false,
      code: 'invalid_plan',
    });
    expect(lineMonetizationOf(membership, 'weekly', 'BDT')).toMatchObject({
      ok: false,
      code: 'unknown_plan',
    });
    expect(lineMonetizationOf(membership, 'yearly', 'USD')).toMatchObject({
      ok: false,
      code: 'plan_unpriced',
    });
    expect(lineMonetizationOf(membership, undefined, 'USD')).toMatchObject({
      ok: false,
      code: 'plan_unpriced',
    });
    expect(
      lineMonetizationOf({ type: 'one_time', pricing: { basePrice: BDT(100) } }, 'monthly', 'BDT'),
    ).toMatchObject({ ok: false, code: 'unknown_plan' });
  });

  it('a priceByCurrency entry wins over the default price', () => {
    const priced = {
      type: 'subscription',
      plans: [
        { ...membership.plans[0], priceByCurrency: { USD: { amount: 2_099, currency: 'USD' } } },
      ],
    };
    expect(lineMonetizationOf(priced, undefined, 'USD')).toMatchObject({
      ok: true,
      value: { planPriceMinor: 2_099 },
    });
  });

  it('a one_time or untyped product freezes no plan price and no snapshot kind', () => {
    expect(
      lineMonetizationOf({ type: 'one_time', pricing: { basePrice: BDT(100) } }, undefined, 'BDT'),
    ).toEqual({ ok: true, value: { metadata: { monetization: 'one_time' } } });
    expect(lineMonetizationOf(undefined, undefined, 'BDT')).toEqual({
      ok: true,
      value: { metadata: {} },
    });
    expect(lineMonetizationOf({ type: 'free' }, undefined, 'BDT')).toEqual({
      ok: true,
      value: { monetizationKind: 'free', metadata: { monetization: 'free' } },
    });
  });
});
