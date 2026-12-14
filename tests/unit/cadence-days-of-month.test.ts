/**
 * `MonthlyDaysCadence` — several days of each month (`daysOfMonth`), e.g. semi-monthly
 * pay on the 15th and the last day. A day past the month's length snaps to its last day,
 * as `dayOfMonth` does; days landing on the same date are one occurrence.
 */

import { describe, expect, it } from 'vitest';
import {
  type Cadence,
  CadenceError,
  isMonthlyDaysCadence,
  type MonthDay,
  nextOccurrence,
  occurrencesBetween,
  validateCadence,
} from '../../src/scheduling/cadence.js';
import { civilDateOf, localTimeParts } from '../../src/scheduling/timezone.js';

const utc = (s: string) => new Date(`${s}T00:00:00.000Z`);
const days = (ds: Date[]) => ds.map((d) => d.toISOString().slice(0, 10));
const inYear = (c: Cadence, year: number) =>
  occurrencesBetween(c, utc(`${year}-01-01`), utc(`${year + 1}-01-01`));
const semi = (
  startAt: Date,
  daysOfMonth: readonly MonthDay[],
  extra: Partial<{ interval: number; timezone: string }> = {},
): Cadence => ({
  kind: 'monthly',
  interval: extra.interval ?? 1,
  daysOfMonth,
  startAt,
  ...(extra.timezone ? { timezone: extra.timezone } : {}),
});

describe('UTC: the 15th and the last day', () => {
  const c = semi(utc('2026-01-15'), [15, 'last']);

  it('gives 24 dates a year, the last day of every month included', () => {
    const d = days(inYear(c, 2026));
    expect(d).toHaveLength(24);
    expect(d.slice(0, 6)).toEqual([
      '2026-01-15',
      '2026-01-31',
      '2026-02-15',
      '2026-02-28',
      '2026-03-15',
      '2026-03-31',
    ]);
    expect(d).toContain('2026-04-30');
    expect(d).toContain('2026-06-30');
    expect(d.at(-1)).toBe('2026-12-31');
  });

  it('a leap year ends February on the 29th', () => {
    const d = days(inYear(c, 2028));
    expect(d).toHaveLength(24);
    expect(d).toContain('2028-02-29');
    expect(d).not.toContain('2028-02-28');
  });

  it('the next occurrence is strictly after `from`', () => {
    expect(nextOccurrence(c, utc('2026-02-15'))?.toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(nextOccurrence(c, utc('2026-02-14'))?.toISOString()).toBe('2026-02-15T00:00:00.000Z');
    expect(nextOccurrence(c, utc('2026-12-31'))?.toISOString()).toBe('2027-01-15T00:00:00.000Z');
  });

  it('the order of the listed days does not matter', () => {
    expect(days(inYear(semi(utc('2026-01-15'), ['last', 15]), 2026))).toEqual(
      days(inYear(c, 2026)),
    );
  });

  it("keeps the anchor's time of day", () => {
    const at = semi(new Date('2026-01-15T09:30:00.000Z'), [15, 'last']);
    for (const d of inYear(at, 2026)) expect(d.toISOString().slice(11)).toBe('09:30:00.000Z');
  });
});

describe('days that do not exist in a month snap to its last day, and collapse', () => {
  it('[29, "last"]: one date in February, two elsewhere (common and leap)', () => {
    const c = semi(utc('2026-01-29'), [29, 'last']);
    const d2026 = days(inYear(c, 2026));
    expect(d2026.filter((d) => d.startsWith('2026-02'))).toEqual(['2026-02-28']);
    expect(d2026).toHaveLength(23);
    const d2028 = days(inYear(c, 2028));
    expect(d2028.filter((d) => d.startsWith('2028-02'))).toEqual(['2028-02-29']);
    expect(d2028).toHaveLength(23);
  });

  it('[30, 31]: one date in February and in 30-day months', () => {
    const c = semi(utc('2026-01-30'), [30, 31]);
    const d = days(inYear(c, 2026));
    expect(d.filter((x) => x.startsWith('2026-02'))).toEqual(['2026-02-28']);
    expect(d.filter((x) => x.startsWith('2026-04'))).toEqual(['2026-04-30']);
    expect(d.filter((x) => x.startsWith('2026-03'))).toEqual(['2026-03-30', '2026-03-31']);
  });
});

describe('interval and anchor', () => {
  it('interval 2 pays every other month from the anchor month', () => {
    const c = semi(utc('2026-01-15'), [1, 15], { interval: 2 });
    expect(days(inYear(c, 2026))).toEqual([
      '2026-01-15',
      '2026-03-01',
      '2026-03-15',
      '2026-05-01',
      '2026-05-15',
      '2026-07-01',
      '2026-07-15',
      '2026-09-01',
      '2026-09-15',
      '2026-11-01',
      '2026-11-15',
    ]);
  });

  it('startAt is the first occurrence, as for every kind, even off the listed days', () => {
    const c = semi(utc('2026-01-10'), [15, 'last']);
    expect(days(inYear(c, 2026)).slice(0, 3)).toEqual(['2026-01-10', '2026-01-15', '2026-01-31']);
  });
});

describe('zoned: the local calendar decides the day', () => {
  it('east of UTC (Asia/Dhaka): the local last day of February, at local midnight', () => {
    const c = semi(new Date('2026-01-14T18:00:00.000Z'), [15, 'last'], { timezone: 'Asia/Dhaka' }); // 15 Jan 00:00 Dhaka
    const feb = occurrencesBetween(
      c,
      new Date('2026-01-31T18:00:00.000Z'),
      new Date('2026-02-28T18:00:00.000Z'),
    );
    expect(feb.map((d) => d.toISOString())).toEqual([
      '2026-02-14T18:00:00.000Z',
      '2026-02-27T18:00:00.000Z',
    ]);
    expect(feb.map((d) => civilDateOf(d, 'Asia/Dhaka'))).toEqual(['2026-02-15', '2026-02-28']);
  });

  it('across a DST change (America/Toronto): 09:00 local before and after, 24 a year', () => {
    const start = new Date('2026-01-15T14:00:00.000Z'); // 15 Jan 09:00 EST
    const c = semi(start, [15, 'last'], { timezone: 'America/Toronto' });
    const year = occurrencesBetween(c, start, new Date('2027-01-15T14:00:00.000Z'));
    expect(year).toHaveLength(24);
    for (const d of year)
      expect(localTimeParts(d, 'America/Toronto')).toMatchObject({ hour: 9, minute: 0 });
    const march = year.filter((d) => civilDateOf(d, 'America/Toronto').startsWith('2026-03'));
    expect(march.map((d) => d.toISOString())).toEqual([
      '2026-03-15T13:00:00.000Z',
      '2026-03-31T13:00:00.000Z',
    ]); // EDT
  });

  it('across the date line (Pacific/Auckland): the local 31st is the UTC 30th', () => {
    const c = semi(new Date('2026-01-14T11:00:00.000Z'), [15, 'last'], {
      timezone: 'Pacific/Auckland',
    }); // 15 Jan 00:00 NZDT
    const next = nextOccurrence(c, new Date('2026-01-14T11:00:00.000Z'));
    expect(next?.toISOString()).toBe('2026-01-30T11:00:00.000Z');
    expect(civilDateOf(next ?? new Date(0), 'Pacific/Auckland')).toBe('2026-01-31');
    const year = occurrencesBetween(
      c,
      new Date('2026-01-14T11:00:00.000Z'),
      new Date('2027-01-14T11:00:00.000Z'),
    );
    expect(year).toHaveLength(24);
    expect(year.map((d) => civilDateOf(d, 'Pacific/Auckland'))).toContain('2026-02-28');
    for (const d of year)
      expect(localTimeParts(d, 'Pacific/Auckland')).toMatchObject({ hour: 0, minute: 0 });
  });

  it('a zoned leap February ends on the local 29th', () => {
    const c = semi(new Date('2028-01-14T18:00:00.000Z'), [15, 'last'], { timezone: 'Asia/Dhaka' });
    const feb = occurrencesBetween(
      c,
      new Date('2028-01-31T18:00:00.000Z'),
      new Date('2028-02-29T18:00:00.000Z'),
    );
    expect(feb.map((d) => civilDateOf(d, 'Asia/Dhaka'))).toEqual(['2028-02-15', '2028-02-29']);
  });
});

describe('validation', () => {
  const code = (c: Cadence) => {
    try {
      validateCadence(c);
      return 'valid';
    } catch (e) {
      return e instanceof CadenceError ? e.code : 'other';
    }
  };
  // A stored document, as read back from a database: not checked by the compiler.
  const stored = (daysOfMonth: unknown, extra: Record<string, unknown> = {}): Cadence => ({
    ...JSON.parse(JSON.stringify({ kind: 'monthly', interval: 1, daysOfMonth, ...extra })),
    startAt: utc('2026-01-15'),
  });

  it('accepts days 1–31 and "last"', () => {
    expect(code(semi(utc('2026-01-01'), [1, 31, 'last']))).toBe('valid');
  });

  it.each([
    ['empty', []],
    ['zero', [0]],
    ['32', [32]],
    ['a fraction', [15.5]],
    ['an unknown word', ['first']],
    ['a repeated day', [15, 15]],
    ['"last" twice', ['last', 'last']],
  ])('refuses %s', (_why, daysOfMonth) => {
    expect(code(stored(daysOfMonth))).toBe('INVALID_DAYS_OF_MONTH');
  });

  it('refuses a document carrying both dayOfMonth and daysOfMonth', () => {
    expect(code(stored([15, 'last'], { dayOfMonth: 15 }))).toBe('INVALID_DAYS_OF_MONTH');
  });

  it('isMonthlyDaysCadence tells the two monthly forms apart', () => {
    expect(isMonthlyDaysCadence(semi(utc('2026-01-15'), [15, 'last']))).toBe(true);
    expect(
      isMonthlyDaysCadence({
        kind: 'monthly',
        interval: 1,
        dayOfMonth: 15,
        startAt: utc('2026-01-15'),
      }),
    ).toBe(false);
    expect(isMonthlyDaysCadence({ kind: 'daily', interval: 1, startAt: utc('2026-01-15') })).toBe(
      false,
    );
  });
});

describe('dayOfMonth cadences are unchanged', () => {
  it('31 still snaps to the end of a short month', () => {
    const c: Cadence = { kind: 'monthly', interval: 1, dayOfMonth: 31, startAt: utc('2026-01-31') };
    expect(days(inYear(c, 2026)).slice(0, 4)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
  });
});
