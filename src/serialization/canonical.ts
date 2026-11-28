/**
 * `@classytic/primitives/canonical` — strict, deterministic JSON canonicalization
 * + a SHA-256 hex helper.
 *
 * Cross-domain vocabulary: any subsystem that needs a STABLE checksum of
 * structured data (a cleanup plan/manifest, a financial-close evidence
 * manifest, an audit seal) canonicalizes here so the digest is:
 *
 *   - invariant to object key insertion order (keys sorted recursively);
 *   - explicit about `Date` (serialized as `{"$date":"<iso>"}`), so timestamps
 *     actually participate in the digest instead of collapsing to `{}` the way
 *     a naive `JSON.stringify` of a `Date`-bearing object would; and
 *   - STRICT — ambiguous / non-portable values (`undefined`, `NaN`/`Infinity`,
 *     `BigInt`, `function`, `symbol`, `Map`, `Set`, cyclic refs) are REJECTED
 *     with a `CanonicalizeError` rather than silently mis-hashed.
 *
 * These are integrity CHECKSUMS (accidental-corruption + drift detection), NOT
 * tamper-proof seals: plain SHA-256 does not stop an actor with write access
 * from replacing a record and recomputing its digest. Pair with access control
 * / keyed signatures where that matters.
 *
 * `node:crypto` is used directly (precedent: `@classytic/primitives/identity`
 * OTP already imports `node:crypto`); the zero-runtime-dependency policy covers
 * third-party deps, not Node built-ins.
 */

import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical-core.js';

// The canonicalizer itself is crypto-free (shared with `./hash-chain`, which must
// load without `node:crypto`); this module adds the Node digests.
export {
  CanonicalizeError,
  type CanonicalizeOptions,
  canonicalJson,
  MAX_CANONICAL_DEPTH,
} from './canonical-core.js';

/** `sha256(input)` as a lowercase hex digest. */
export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

/** Convenience: `sha256Hex(canonicalJson(value))` — the integrity digest of a value. */
export function canonicalDigest(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}
