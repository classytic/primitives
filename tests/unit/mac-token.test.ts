/** MAC tokens: what one purpose and key issues only that purpose and key accepts; every refusal is named. */
import { describe, expect, it } from 'vitest';
import {
  createProofToken,
  createSealedToken,
  MAC_TOKEN_SINGLE_KID,
  type MacTokenConfig,
  MacTokenError,
} from '../../src/security/mac-token.js';

const SECRET = 'mac-token-secret-one-0123456789abcdef';
const OTHER = 'mac-token-secret-two-0123456789abcdef';
const T0 = 1_900_000_000_000;

interface Grant {
  sub: string;
  level: number;
}
const parse = (value: unknown): Grant | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { sub, level, ...extra } = value as Record<string, unknown>;
  if (Object.keys(extra).length > 0 || typeof sub !== 'string' || !Number.isSafeInteger(level))
    return null;
  return { sub, level: level as number };
};

function sealed(overrides: Partial<MacTokenConfig> = {}, clock = { at: T0 }) {
  return createSealedToken<Grant>({
    purpose: 'grant',
    keys: SECRET,
    now: () => clock.at,
    parse,
    ...overrides,
  });
}
const grant: Grant = { sub: 'till-7', level: 2 };
const segments = (token: string) => token.split('.') as [string, string, string, string];

describe('sealed token', () => {
  it('opens what it sealed, with the key id and the expiry', () => {
    const token = sealed().seal(grant, T0 + 60_000);
    expect(sealed().open(token)).toEqual({
      ok: true,
      claims: grant,
      kid: MAC_TOKEN_SINGLE_KID,
      expiresAt: T0 + 60_000,
    });
  });

  it('refuses another purpose under the same secret', () => {
    const token = sealed().seal(grant, 'never');
    expect(sealed({ purpose: 'refund' }).open(token)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });

  it('refuses changed claims, a changed expiry, a changed or truncated mac, and another secret', () => {
    const [kid, expiry, body, mac] = segments(sealed().seal(grant, T0 + 60_000));
    const forged = Buffer.from(JSON.stringify({ ...grant, level: 9 })).toString('base64url');
    const flipped = `${mac.startsWith('A') ? 'B' : 'A'}${mac.slice(1)}`;
    expect(sealed().open(`${kid}.${expiry}.${forged}.${mac}`)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(sealed().open(`${kid}.${T0 + 90_000}.${body}.${mac}`)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(sealed().open(`${kid}.never.${body}.${mac}`)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(sealed().open(`${kid}.${expiry}.${body}.${flipped}`)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(sealed().open(`${kid}.${expiry}.${body}.${mac.slice(0, -1)}`)).toEqual({
      ok: false,
      reason: 'malformed',
    });
    expect(sealed({ keys: OTHER }).open(`${kid}.${expiry}.${body}.${mac}`)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });

  it('seals with the current key, still opens a retained key, and refuses a removed one', () => {
    const old = sealed({ keys: { current: 'a', keys: { a: SECRET } } }).seal(grant, 'never');
    const rotated = sealed({ keys: { current: 'b', keys: { a: SECRET, b: OTHER } } });
    expect(rotated.open(old)).toMatchObject({ ok: true, kid: 'a' });
    expect(rotated.open(rotated.seal(grant, 'never'))).toMatchObject({ ok: true, kid: 'b' });
    expect(sealed({ keys: { current: 'b', keys: { b: OTHER } } }).open(old)).toEqual({
      ok: false,
      reason: 'unknown_key',
    });
  });

  it('expires on the injected clock, at the expiry instant; never does not expire', () => {
    const clock = { at: T0 };
    const tokens = sealed({}, clock);
    const token = tokens.seal(grant, T0 + 1_000);
    const forever = tokens.seal(grant, 'never');
    clock.at = T0 + 999;
    expect(tokens.open(token)).toMatchObject({ ok: true });
    clock.at = T0 + 1_000;
    expect(tokens.open(token)).toEqual({ ok: false, reason: 'expired' });
    expect(tokens.open(token, T0)).toMatchObject({ ok: true });
    clock.at = Number.MAX_SAFE_INTEGER;
    expect(tokens.open(forever)).toEqual({ ok: true, claims: grant, kid: MAC_TOKEN_SINGLE_KID });
  });

  it('refuses an over-long token before any key is used, and anything that is not a token', () => {
    const short = sealed({ maxLength: 100 });
    expect(short.open(short.seal(grant, 'never'))).toMatchObject({ ok: true });
    expect(short.open(short.seal({ sub: 'x'.repeat(60), level: 1 }, 'never'))).toEqual({
      ok: false,
      reason: 'too_long',
    });
    for (const value of [
      null,
      7,
      '',
      'a.b',
      'k1.never.e30',
      `k1.never.e30.${'å'.repeat(43)}`,
      'k 1.never.e30.x',
    ]) {
      expect(sealed().open(value), String(value)).toEqual({ ok: false, reason: 'malformed' });
    }
  });

  it('refuses a correctly signed claim set the parser rejects, and never seals one', () => {
    const loose = createSealedToken<Record<string, unknown>>({
      purpose: 'grant',
      keys: SECRET,
      now: () => T0,
      parse: (value) => value as Record<string, unknown>,
    });
    expect(sealed().open(loose.seal({ ...grant, admin: true }, 'never'))).toEqual({
      ok: false,
      reason: 'invalid_claims',
    });
    expect(sealed().open(loose.seal({ sub: 'till-7' }, 'never'))).toEqual({
      ok: false,
      reason: 'invalid_claims',
    });
    expect(() => sealed().seal({ sub: 'till-7', level: 1.5 }, 'never')).toThrow(MacTokenError);
  });

  it('refuses a short secret, an unknown current key, a missing purpose or clock, and a non-explicit expiry', () => {
    expect(() => sealed({ keys: 'x'.repeat(31) })).toThrow(/at least 32 bytes/);
    expect(() => sealed({ keys: new Uint8Array(31) })).toThrow(/at least 32 bytes/);
    expect(sealed({ keys: new Uint8Array(32).fill(7) }).seal(grant, 'never')).toContain('.never.');
    expect(() => sealed({ keys: { current: 'b', keys: { a: SECRET } } })).toThrow(/current/);
    expect(() => sealed({ keys: { current: 'a.b', keys: { 'a.b': SECRET } } })).toThrow(/key id/);
    expect(() => sealed({ purpose: '' })).toThrow(/purpose/);
    // @ts-expect-error the clock is required
    expect(() => sealed({ now: undefined })).toThrow(/now/);
    // @ts-expect-error expiry is stated on every seal
    expect(() => sealed().seal(grant)).toThrow(/expiry/);
    expect(() => sealed().seal(grant, Number.NaN)).toThrow(/expiry/);
  });
});

describe('proof token', () => {
  const proof = (overrides: Partial<MacTokenConfig> = {}) =>
    createProofToken({ purpose: 'quote', keys: SECRET, now: () => T0, ...overrides });
  const facts = ['org-41', 'ORD-1009'];

  it('is deterministic over its facts and expiry, and checks only against the same ordered facts', () => {
    const token = proof().prove(facts, T0 + 60_000);
    expect(proof().prove(facts, T0 + 60_000)).toBe(token);
    expect(proof().check(token, facts)).toEqual({
      ok: true,
      kid: MAC_TOKEN_SINGLE_KID,
      expiresAt: T0 + 60_000,
    });
    for (const changed of [
      ['org-42', 'ORD-1009'],
      ['ORD-1009', 'org-41'],
      ['org-41'],
      ['org-41', 'ORD-1009', ''],
      ['org-41ORD-1009'],
    ]) {
      expect(proof().check(token, changed), changed.join('|')).toEqual({
        ok: false,
        reason: 'bad_signature',
      });
    }
  });

  it('refuses another purpose, expiry and a moved expiry', () => {
    const token = proof().prove(facts, T0 + 60_000);
    expect(proof({ purpose: 'order-access' }).check(token, facts)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    const [kid, , mac] = token.split('.');
    expect(proof().check(`${kid}.${T0 + 90_000}.${mac}`, facts)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(proof().check(token, facts, T0 + 60_000)).toEqual({ ok: false, reason: 'expired' });
  });

  it('never opens as a sealed token of the same purpose and secret', () => {
    const body = Buffer.from(JSON.stringify(facts)).toString('base64url');
    const [kid, expiry, mac] = proof().prove([body], 'never').split('.');
    const asSealed = createSealedToken({
      purpose: 'quote',
      keys: SECRET,
      now: () => T0,
      parse: (v) => v as string[],
    });
    expect(asSealed.open(`${kid}.${expiry}.${body}.${mac}`)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });
});
