/**
 * MAC tokens: HMAC-SHA256 capabilities that one server both issues and checks.
 *
 *   const access = createSealedToken({ purpose: 'till-approval', keys, now: Date.now, parse });
 *   const read = access.open(access.seal(claims, expiresAt));   // claims travel in the token
 *
 *   const quote = createProofToken({ purpose: 'checkout-quote', keys, now: Date.now });
 *   quote.check(quote.prove([tenantId, fingerprint], expiresAt), [tenantId, fingerprint]).ok;
 *
 * `purpose` is in the MAC input: a token of one purpose never verifies as another under the same
 * secret. Times are epoch milliseconds, the clock is injected, and every token states its expiry.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAC_TOKEN_MIN_SECRET_BYTES = 32;
export const MAC_TOKEN_DEFAULT_MAX_LENGTH = 2048;
/** The key id a bare secret is filed under; name it so in a keyring to keep its tokens valid. */
export const MAC_TOKEN_SINGLE_KID = 'k1';

export type MacSecret = string | Uint8Array;

export interface MacKeyring {
  /** The key new tokens are made with; must be a key of `keys`. */
  readonly current: string;
  /** Every key a token may still verify under: `kid` → secret of at least 32 bytes. */
  readonly keys: Readonly<Record<string, MacSecret>>;
}

/** An absolute time in epoch milliseconds, or `'never'`. */
export type MacExpiry = number | 'never';

export type MacTokenRefusal =
  | 'malformed'
  | 'too_long'
  | 'unknown_key'
  | 'bad_signature'
  | 'expired'
  | 'invalid_claims';

export interface MacTokenRefused {
  readonly ok: false;
  readonly reason: MacTokenRefusal;
}

/** `expiresAt` is absent on a token sealed `'never'`. */
export type CheckedProof =
  | { readonly ok: true; readonly kid: string; readonly expiresAt?: number }
  | MacTokenRefused;

export type OpenedToken<C> =
  | { readonly ok: true; readonly claims: C; readonly kid: string; readonly expiresAt?: number }
  | MacTokenRefused;

export interface MacTokenConfig {
  /** Domain-separation label, distinct per kind of token. */
  readonly purpose: string;
  /** A keyring, or one secret (a one-key ring under {@link MAC_TOKEN_SINGLE_KID}). */
  readonly keys: MacSecret | MacKeyring;
  /** Epoch milliseconds. */
  readonly now: () => number;
  /** Longest token accepted. Default {@link MAC_TOKEN_DEFAULT_MAX_LENGTH}. */
  readonly maxLength?: number | undefined;
}

export interface SealedTokenConfig<C> extends MacTokenConfig {
  /** The claims when `value` is exactly a valid claim set, else `null`. */
  readonly parse: (value: unknown) => C | null;
}

export interface SealedToken<C> {
  /** Throws {@link MacTokenError} on claims `parse` refuses or an invalid expiry. */
  seal(claims: C, expiresAt: MacExpiry): string;
  /** `at` overrides the configured clock for this call. */
  open(token: unknown, at?: number): OpenedToken<C>;
}

export interface ProofToken {
  /** A token over `facts`, in order; the facts are not in the token. */
  prove(facts: readonly string[], expiresAt: MacExpiry): string;
  /** `at` overrides the configured clock for this call. */
  check(token: unknown, facts: readonly string[], at?: number): CheckedProof;
}

export class MacTokenError extends Error {
  readonly code = 'primitives.mac_token.invalid';

  constructor(purpose: string, message: string) {
    super(`[mac-token] ${purpose}: ${message}`);
    this.name = 'MacTokenError';
  }
}

const KID = /^[A-Za-z0-9_-]{1,64}$/;
const SEGMENT = '[A-Za-z0-9_-]';
const refused = (reason: MacTokenRefusal): MacTokenRefused => ({ ok: false, reason });

function isKeyring(keys: MacSecret | MacKeyring): keys is MacKeyring {
  return typeof keys === 'object' && !(keys instanceof Uint8Array);
}

type Kind = 'sealed' | 'proof';
type Read =
  | { readonly ok: true; readonly kid: string; readonly expiresAt?: number; readonly body: string }
  | MacTokenRefused;

/** Wire: `<kid>.<expiry>.[<body>.]<mac>`; the MAC covers kind, purpose, kid, expiry and `parts`. */
function createCore(config: MacTokenConfig, kind: Kind) {
  const purpose = config?.purpose;
  if (typeof purpose !== 'string' || purpose.length === 0 || purpose.length > 100) {
    throw new MacTokenError(String(purpose), '`purpose` must be a string of 1..100 characters');
  }
  const fail = (message: string) => new MacTokenError(purpose, message);
  if (typeof config.now !== 'function') throw fail('`now` is required');
  const maxLength = config.maxLength ?? MAC_TOKEN_DEFAULT_MAX_LENGTH;
  if (!Number.isSafeInteger(maxLength) || maxLength < 1)
    throw fail('`maxLength` must be a positive integer');

  const ring = isKeyring(config.keys)
    ? config.keys
    : { current: MAC_TOKEN_SINGLE_KID, keys: { [MAC_TOKEN_SINGLE_KID]: config.keys } };
  const keys = new Map<string, Buffer>();
  for (const [kid, secret] of Object.entries(ring.keys ?? {})) {
    if (!KID.test(kid)) throw fail(`key id '${kid}' must match ${KID.source}`);
    const bytes =
      typeof secret === 'string' ? Buffer.from(secret, 'utf8') : Buffer.from(secret ?? []);
    if (bytes.length < MAC_TOKEN_MIN_SECRET_BYTES) {
      throw fail(`secret '${kid}' must be at least ${MAC_TOKEN_MIN_SECRET_BYTES} bytes`);
    }
    keys.set(kid, bytes);
  }
  const current = keys.get(ring.current);
  if (!current) throw fail('`current` is not a key of the keyring');

  const pattern = new RegExp(
    `^(${SEGMENT}{1,64})\\.(never|[0-9]{1,16})\\.${kind === 'sealed' ? `(${SEGMENT}+)\\.` : '()'}(${SEGMENT}{43})$`,
  );
  const mac = (secret: Buffer, kid: string, expiry: string, parts: readonly string[]): Buffer =>
    Buffer.from(
      createHmac('sha256', secret)
        .update(JSON.stringify(['mac-token.v1', kind, purpose, kid, expiry, ...parts]))
        .digest('base64url'),
    );

  return {
    fail,
    issue(expiresAt: MacExpiry, parts: readonly string[], body?: string): string {
      if (expiresAt !== 'never' && (!Number.isSafeInteger(expiresAt) || expiresAt < 0)) {
        throw fail("expiry must be epoch milliseconds or 'never'");
      }
      const head = `${ring.current}.${expiresAt}`;
      const signature = mac(current, ring.current, String(expiresAt), parts).toString();
      return body === undefined ? `${head}.${signature}` : `${head}.${body}.${signature}`;
    },
    read(token: unknown, partsOf: (body: string) => readonly string[], at?: number): Read {
      if (typeof token !== 'string') return refused('malformed');
      if (token.length > maxLength) return refused('too_long');
      const [, kid = '', expiry = '', body = '', supplied = ''] = pattern.exec(token) ?? [];
      if (!kid) return refused('malformed');
      const secret = keys.get(kid);
      if (!secret) return refused('unknown_key');
      const wanted = mac(secret, kid, expiry, partsOf(body));
      const given = Buffer.from(supplied);
      if (given.length !== wanted.length || !timingSafeEqual(given, wanted))
        return refused('bad_signature');
      if (expiry === 'never') return { ok: true, kid, body };
      const expiresAt = Number(expiry);
      return expiresAt <= (at ?? config.now())
        ? refused('expired')
        : { ok: true, kid, expiresAt, body };
    },
  };
}

/** A token that carries its claims; `parse` decides, on seal and on open, what a claim set is. */
export function createSealedToken<C>(config: SealedTokenConfig<C>): SealedToken<C> {
  const core = createCore(config, 'sealed');
  if (typeof config.parse !== 'function') throw core.fail('`parse` is required');
  const decode = (body: string): C | null => {
    try {
      return config.parse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')));
    } catch {
      return null;
    }
  };
  return {
    seal(claims, expiresAt) {
      const body = Buffer.from(JSON.stringify(claims) ?? '', 'utf8').toString('base64url');
      if (decode(body) === null) throw core.fail('claims are not a valid claim set');
      return core.issue(expiresAt, [body], body);
    },
    open(token, at) {
      const read = core.read(token, (body) => [body], at);
      if (!read.ok) return read;
      const claims = decode(read.body);
      if (claims === null) return refused('invalid_claims');
      const { body: _body, ...verified } = read;
      return { ...verified, claims };
    },
  };
}

/** A token over facts the server recomputes at check time; it carries only key id and expiry. */
export function createProofToken(config: MacTokenConfig): ProofToken {
  const core = createCore(config, 'proof');
  return {
    prove: (facts, expiresAt) => core.issue(expiresAt, facts),
    check(token, facts, at) {
      const read = core.read(token, () => facts, at);
      if (!read.ok) return read;
      const { body: _body, ...verified } = read;
      return verified;
    },
  };
}
