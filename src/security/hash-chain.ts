/**
 * `@classytic/primitives/hash-chain` — append-only, tamper-evident hash chains.
 *
 * Each link stores the hash of the link before it, and its own hash covers
 * that previous hash plus its payload:
 *
 *   hash = "<algo>:" + hex( algo( utf8( prevHash + "\n" + canonicalPayload(payload) ) ) )
 *
 * So editing, inserting, deleting or reordering any link breaks the chain at
 * that point. Truncating the TAIL is invisible to the links themselves; pass
 * the trusted head (or length) you stored elsewhere to `verifyChain` to catch it.
 *
 * Format (stable; changing any of it is a breaking change):
 *   - `hash` is `<algo>:<lowercase hex>`; the algorithm id travels in every link,
 *     so one chain may move from sha256 to sha512 without rewriting old links.
 *   - Genesis (the `prevHash` of link 0) is `<algo>:genesis`, or
 *     `<algo>:genesis:<anchor>` when the chain is anchored to an id (an incident,
 *     a tenant) so its links cannot be transplanted into another chain. A chain
 *     can also start from any other link hash (the head of a sealed segment).
 *   - `canonicalPayload`: keys sorted by UTF-16 code unit at every depth; arrays
 *     keep order; a `Date` becomes `{"$date":"<ISO-8601>"}`; an OBJECT property
 *     set to `undefined` is omitted (same as absent); `undefined` anywhere else,
 *     array holes, `NaN`/`Infinity`, `BigInt`, functions, symbols, `Map`/`Set`,
 *     class instances (an `ObjectId`, a `Buffer`), cycles and nesting past 100
 *     levels throw `CanonicalizeError`. Strings and numbers use `JSON.stringify`
 *     (so `-0` hashes as `0` and lone surrogates are escaped).
 *
 * Runtime: the async API (`hashLink`, `appendLink`, `verifyChain`) uses Web
 * Crypto (`globalThis.crypto.subtle`), so it runs in Node 22+, browsers and
 * workers. The `*Sync` twins use `node:crypto`, loaded lazily through
 * `process.getBuiltinModule`, so importing this module never needs Node. Both
 * produce identical hashes.
 *
 * Tamper-EVIDENT, not tamper-proof: anyone with write access can rebuild the
 * whole chain. Keep the head somewhere the writer cannot rewrite (a sealed
 * audit record, an RFC 3161 timestamp, a signature) and verify against it.
 */

import type * as NodeCrypto from 'node:crypto';
import { CanonicalizeError, canonicalJson } from '../serialization/canonical-core.js';

export { CanonicalizeError } from '../serialization/canonical-core.js';

// ─── Algorithms ──────────────────────────────────────────────────────────────

export type HashAlgorithm = 'sha256' | 'sha384' | 'sha512';

export const HASH_ALGORITHMS: readonly HashAlgorithm[] = Object.freeze([
  'sha256',
  'sha384',
  'sha512',
]);

export const DEFAULT_HASH_ALGORITHM: HashAlgorithm = 'sha256';

const WEB_NAME: Readonly<Record<HashAlgorithm, string>> = {
  sha256: 'SHA-256',
  sha384: 'SHA-384',
  sha512: 'SHA-512',
};

const HEX_LENGTH: Readonly<Record<HashAlgorithm, number>> = {
  sha256: 64,
  sha384: 96,
  sha512: 128,
};

export function isHashAlgorithm(value: unknown): value is HashAlgorithm {
  return value === 'sha256' || value === 'sha384' || value === 'sha512';
}

export class HashChainError extends Error {
  constructor(message: string) {
    super(`hash-chain: ${message}`);
    this.name = 'HashChainError';
  }
}

function assertAlgorithm(algo: unknown): asserts algo is HashAlgorithm {
  if (!isHashAlgorithm(algo)) {
    throw new HashChainError(
      `unsupported algorithm ${JSON.stringify(algo)}; use one of ${HASH_ALGORITHMS.join(', ')}`,
    );
  }
}

// ─── Hash strings ────────────────────────────────────────────────────────────

export interface ParsedLinkHash {
  readonly algo: HashAlgorithm;
  readonly hex: string;
}

const LINK_HASH = /^([a-z0-9-]+):([0-9a-f]+)$/;

/**
 * Split `<algo>:<hex>` into its parts. `null` when the string is not a link
 * hash of a supported algorithm with the right digest length (a genesis value
 * such as `sha256:genesis` is not a link hash).
 */
export function parseLinkHash(hash: unknown): ParsedLinkHash | null {
  if (typeof hash !== 'string') return null;
  const m = LINK_HASH.exec(hash);
  if (!m) return null;
  const algo = m[1];
  const hex = m[2] as string;
  if (!isHashAlgorithm(algo) || hex.length !== HEX_LENGTH[algo]) return null;
  return { algo, hex };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to refuse control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

function assertPrevHash(prevHash: unknown): asserts prevHash is string {
  if (typeof prevHash !== 'string' || prevHash.length === 0 || CONTROL.test(prevHash)) {
    throw new HashChainError(
      'prevHash must be a non-empty string without control characters (a link hash or a genesisHash())',
    );
  }
}

export interface GenesisOptions {
  /** Algorithm of the first link. Default `sha256`. */
  readonly algo?: HashAlgorithm;
  /**
   * Binds the chain to an identity (`incident:INC-0042`, a tenant id), so a link
   * copied from another chain fails at link 0. Non-empty, no control characters,
   * at most 512 characters.
   */
  readonly anchor?: string;
}

/** The `prevHash` of link 0: `<algo>:genesis` or `<algo>:genesis:<anchor>`. */
export function genesisHash(options: GenesisOptions = {}): string {
  const algo = options.algo ?? DEFAULT_HASH_ALGORITHM;
  assertAlgorithm(algo);
  const { anchor } = options;
  if (anchor === undefined) return `${algo}:genesis`;
  if (
    typeof anchor !== 'string' ||
    anchor.length === 0 ||
    anchor.length > 512 ||
    CONTROL.test(anchor)
  ) {
    throw new HashChainError(
      'anchor must be a non-empty string of at most 512 characters without control characters',
    );
  }
  return `${algo}:genesis:${anchor}`;
}

// ─── Canonical payload + digest plumbing ─────────────────────────────────────

/** The exact string a payload contributes to its link hash (see the module doc). */
export function canonicalPayload(payload: unknown): string {
  return canonicalJson(payload, { omitUndefinedProperties: true });
}

interface DigestRequest {
  readonly algo: HashAlgorithm;
  readonly material: string;
}

/**
 * Chain logic is written once as a generator that YIELDS digest requests; the
 * sync driver answers with `node:crypto`, the async driver with Web Crypto.
 */
type Steps<T> = Generator<DigestRequest, T, string>;

function runSync<T>(steps: Steps<T>): T {
  let next = steps.next();
  while (!next.done) next = steps.next(digestSync(next.value));
  return next.value;
}

async function runAsync<T>(steps: Steps<T>): Promise<T> {
  let next = steps.next();
  while (!next.done) next = steps.next(await digestAsync(next.value));
  return next.value;
}

let nodeCrypto: typeof NodeCrypto | undefined;

function digestSync({ algo, material }: DigestRequest): string {
  if (nodeCrypto === undefined) {
    const getBuiltin =
      typeof process === 'undefined'
        ? undefined
        : (process as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
    if (typeof getBuiltin !== 'function') {
      throw new HashChainError(
        'the *Sync functions need Node 22.3+ (process.getBuiltinModule); use the async API elsewhere',
      );
    }
    nodeCrypto = getBuiltin('node:crypto') as typeof NodeCrypto;
  }
  return `${algo}:${nodeCrypto.createHash(algo).update(material, 'utf8').digest('hex')}`;
}

const encoder = new TextEncoder();

async function digestAsync({ algo, material }: DigestRequest): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) {
    throw new HashChainError('Web Crypto (globalThis.crypto.subtle) is not available here');
  }
  const bytes = new Uint8Array(await subtle.digest(WEB_NAME[algo], encoder.encode(material)));
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return `${algo}:${hex}`;
}

function* linkSteps(prevHash: string, payload: unknown, algo: HashAlgorithm): Steps<string> {
  assertPrevHash(prevHash);
  assertAlgorithm(algo);
  return yield { algo, material: `${prevHash}\n${canonicalPayload(payload)}` };
}

// ─── Linking ─────────────────────────────────────────────────────────────────

/**
 * Hash of a link whose predecessor hashed to `prevHash` (or a `genesisHash()`).
 * Throws `CanonicalizeError` for a payload that cannot be canonicalized and
 * `HashChainError` for a bad `prevHash` or algorithm.
 */
export function hashLink(
  prevHash: string,
  payload: unknown,
  algo: HashAlgorithm = DEFAULT_HASH_ALGORITHM,
): Promise<string> {
  return runAsync(linkSteps(prevHash, payload, algo));
}

/** `hashLink` on `node:crypto`, synchronous. Node only. */
export function hashLinkSync(
  prevHash: string,
  payload: unknown,
  algo: HashAlgorithm = DEFAULT_HASH_ALGORITHM,
): string {
  return runSync(linkSteps(prevHash, payload, algo));
}

/** One sealed link of an in-memory chain. JSON-serializable when `P` is. */
export interface ChainLink<P = unknown> {
  readonly payload: P;
  /** Hash of the previous link, or the genesis value for link 0. */
  readonly prevHash: string;
  /** `<algo>:<hex>` over `prevHash + "\n" + canonicalPayload(payload)`. */
  readonly hash: string;
}

/** The fields `verifyChain` reads from a stored entry of any shape. */
export interface LinkHashes {
  readonly prevHash: string;
  readonly hash: string;
}

/** Hash of the last link, or `genesis` (default `sha256:genesis`) for an empty chain. */
export function chainHead(chain: readonly LinkHashes[], genesis: string = genesisHash()): string {
  const last = chain.at(-1);
  return last === undefined ? genesis : last.hash;
}

export interface AppendLinkOptions {
  /** Algorithm for the NEW link. Default `sha256`. */
  readonly algo?: HashAlgorithm;
  /** `prevHash` used when the chain is empty. Default `genesisHash({ algo })`. */
  readonly genesis?: string;
}

function* appendSteps<P>(
  chain: readonly ChainLink<P>[],
  payload: P,
  options: AppendLinkOptions,
): Steps<ChainLink<P>[]> {
  const algo = options.algo ?? DEFAULT_HASH_ALGORITHM;
  assertAlgorithm(algo);
  const prevHash = chainHead(chain, options.genesis ?? genesisHash({ algo }));
  const hash = yield* linkSteps(prevHash, payload, algo);
  return [...chain, { payload, prevHash, hash }];
}

/** Append a payload, returning a NEW array (the input is never mutated). */
export function appendLink<P>(
  chain: readonly ChainLink<P>[],
  payload: P,
  options: AppendLinkOptions = {},
): Promise<ChainLink<P>[]> {
  return runAsync(appendSteps(chain, payload, options));
}

/** `appendLink` on `node:crypto`, synchronous. Node only. */
export function appendLinkSync<P>(
  chain: readonly ChainLink<P>[],
  payload: P,
  options: AppendLinkOptions = {},
): ChainLink<P>[] {
  return runSync(appendSteps(chain, payload, options));
}

// ─── Verification ────────────────────────────────────────────────────────────

export type ChainBreakReason =
  /** `hash` is not `<algo>:<hex>` of a known algorithm and its digest length. */
  | 'malformed-hash'
  /** The link uses an algorithm outside `options.algorithms`. */
  | 'unsupported-algorithm'
  /** Link 0's `prevHash` is not the expected genesis (a deleted first link, or a foreign chain). */
  | 'genesis-mismatch'
  /** `prevHash` is not the previous link's hash (an insert, delete or reorder). */
  | 'prev-hash-mismatch'
  /** The payload cannot be canonicalized (a `CanonicalizeError`). */
  | 'unserializable-payload'
  /** The payload or `prevHash` was edited after the link was sealed. */
  | 'hash-mismatch'
  /** The chain's length differs from `options.expectedLength` (a truncated tail). */
  | 'length-mismatch'
  /** The last hash differs from `options.expectedHead` (a truncated or rebuilt chain). */
  | 'head-mismatch';

export type ChainVerification =
  | { readonly ok: true; readonly length: number; readonly head: string }
  | {
      readonly ok: false;
      /** Index of the first link that fails (for a short chain: its length). */
      readonly brokenAt: number;
      readonly reason: ChainBreakReason;
      readonly message: string;
    };

export interface VerifyChainOptions<E> {
  /**
   * Where the hashed payload lives on a stored entry. Default `entry.payload`
   * (the `ChainLink` shape). Return EXACTLY what was hashed.
   */
  readonly payloadOf?: (entry: E) => unknown;
  /**
   * Expected `prevHash` of link 0. Default `<algo of link 0>:genesis`. Pass
   * `genesisHash({ anchor })` for an anchored chain, or the previous segment's
   * head for a continued one.
   */
  readonly genesis?: string;
  /** Algorithms accepted. Default all of `HASH_ALGORITHMS`. Narrow it to refuse a downgrade. */
  readonly algorithms?: readonly HashAlgorithm[];
  /** Trusted head stored elsewhere; catches a truncated or fully rebuilt chain. */
  readonly expectedHead?: string;
  /** Trusted length stored elsewhere; catches a truncated tail. */
  readonly expectedLength?: number;
}

function broken(brokenAt: number, reason: ChainBreakReason, message: string): ChainVerification {
  return { ok: false, brokenAt, reason, message };
}

function* verifySteps<E extends LinkHashes>(
  entries: readonly E[],
  options: VerifyChainOptions<E>,
): Steps<ChainVerification> {
  const payloadOf =
    options.payloadOf ?? ((e: E): unknown => ('payload' in e ? e.payload : undefined));
  const allowed = options.algorithms ?? HASH_ALGORITHMS;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] as E;
    if (typeof entry !== 'object' || entry === null) {
      return broken(i, 'malformed-hash', `link ${i}: not an object`);
    }
    const parsed = parseLinkHash(entry.hash);
    if (parsed === null) {
      return broken(i, 'malformed-hash', `link ${i}: hash is not <algo>:<hex>`);
    }
    if (!allowed.includes(parsed.algo)) {
      return broken(i, 'unsupported-algorithm', `link ${i}: ${parsed.algo} is not accepted`);
    }
    if (i === 0) {
      const genesis = options.genesis ?? genesisHash({ algo: parsed.algo });
      if (entry.prevHash !== genesis) {
        return broken(0, 'genesis-mismatch', 'link 0: prevHash is not the expected genesis');
      }
    } else if (entry.prevHash !== (entries[i - 1] as E).hash) {
      return broken(i, 'prev-hash-mismatch', `link ${i}: prevHash is not link ${i - 1}'s hash`);
    }
    let material: string;
    try {
      assertPrevHash(entry.prevHash);
      material = `${entry.prevHash}\n${canonicalPayload(payloadOf(entry))}`;
    } catch (error) {
      if (error instanceof CanonicalizeError || error instanceof HashChainError) {
        return broken(i, 'unserializable-payload', `link ${i}: ${error.message}`);
      }
      throw error;
    }
    const expected = yield { algo: parsed.algo, material };
    if (entry.hash !== expected) {
      return broken(i, 'hash-mismatch', `link ${i}: content does not match its hash`);
    }
  }
  const head = chainHead(entries, options.genesis ?? genesisHash());
  if (options.expectedLength !== undefined && entries.length !== options.expectedLength) {
    return broken(
      Math.min(entries.length, options.expectedLength),
      'length-mismatch',
      `chain has ${entries.length} links, expected ${options.expectedLength}`,
    );
  }
  if (options.expectedHead !== undefined && head !== options.expectedHead) {
    return broken(
      Math.max(entries.length - 1, 0),
      'head-mismatch',
      'last hash is not the expected head',
    );
  }
  return { ok: true, length: entries.length, head };
}

/**
 * Re-hash every link and check each points at its predecessor. Never throws for
 * a bad chain: the first failure comes back as `{ ok: false, brokenAt, reason }`.
 */
export function verifyChain<P>(
  entries: readonly ChainLink<P>[],
  options?: VerifyChainOptions<ChainLink<P>>,
): Promise<ChainVerification>;
export function verifyChain<E extends LinkHashes>(
  entries: readonly E[],
  options: VerifyChainOptions<E> & { readonly payloadOf: (entry: E) => unknown },
): Promise<ChainVerification>;
export function verifyChain<E extends LinkHashes>(
  entries: readonly E[],
  options: VerifyChainOptions<E> = {},
): Promise<ChainVerification> {
  return runAsync(verifySteps(entries, options));
}

/** `verifyChain` on `node:crypto`, synchronous. Node only. */
export function verifyChainSync<P>(
  entries: readonly ChainLink<P>[],
  options?: VerifyChainOptions<ChainLink<P>>,
): ChainVerification;
export function verifyChainSync<E extends LinkHashes>(
  entries: readonly E[],
  options: VerifyChainOptions<E> & { readonly payloadOf: (entry: E) => unknown },
): ChainVerification;
export function verifyChainSync<E extends LinkHashes>(
  entries: readonly E[],
  options: VerifyChainOptions<E> = {},
): ChainVerification {
  return runSync(verifySteps(entries, options));
}
