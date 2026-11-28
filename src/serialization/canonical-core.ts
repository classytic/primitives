/**
 * Crypto-free canonical JSON core, shared by `./canonical` (Node digests) and
 * `./hash-chain` (Web Crypto + Node). Kept apart from `canonical.ts` so a
 * module that must load in a browser or worker never pulls in `node:crypto`.
 *
 * Not a public subpath: `./canonical` re-exports `CanonicalizeError`,
 * `MAX_CANONICAL_DEPTH` and `canonicalJson`.
 */

export class CanonicalizeError extends Error {
  constructor(message: string) {
    super(`canonicalize: ${message}`);
    this.name = 'CanonicalizeError';
  }
}

/**
 * Deepest nesting canonicalized — MongoDB's own document limit. Deeper input is refused
 * rather than recursed: it may be hostile (a request body), and recursion would blow the stack.
 */
export const MAX_CANONICAL_DEPTH = 100;

export interface CanonicalizeOptions {
  /**
   * `true`: an OBJECT property whose value is `undefined` is left out, exactly as
   * if it were absent (`{ a: 1, b: undefined }` ≡ `{ a: 1 }`). `undefined` as an
   * array element, or as the whole value, still throws: JSON would turn it into
   * `null` there, which is a different value.
   *
   * `false` (default): any `undefined` throws.
   */
  readonly omitUndefinedProperties?: boolean;
}

function canonicalize(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
  omitUndefined: boolean,
): string {
  if (value === null) return 'null';

  const t = typeof value;
  if (t === 'string') return JSON.stringify(value);
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') {
    if (!Number.isFinite(value as number)) {
      throw new CanonicalizeError(`non-finite number ${String(value)}`);
    }
    return JSON.stringify(value);
  }
  if (t === 'undefined') throw new CanonicalizeError('undefined is not serializable');
  if (t === 'bigint') throw new CanonicalizeError('bigint is not serializable');
  if (t === 'function' || t === 'symbol') throw new CanonicalizeError(`${t} is not serializable`);

  // Objects
  if (value instanceof Date) {
    const time = value.getTime();
    if (Number.isNaN(time)) throw new CanonicalizeError('invalid Date');
    return `{"$date":${JSON.stringify(value.toISOString())}}`;
  }
  if (value instanceof Map || value instanceof Set) {
    throw new CanonicalizeError(
      `${value.constructor.name} is not supported — use a plain object/array`,
    );
  }

  const obj = value as object;
  if (depth >= MAX_CANONICAL_DEPTH) {
    throw new CanonicalizeError(`nesting deeper than ${MAX_CANONICAL_DEPTH} levels`);
  }
  if (seen.has(obj)) throw new CanonicalizeError('cyclic reference');
  seen.add(obj);
  try {
    if (Array.isArray(value)) {
      // Indexed loop, not `.map`: `.map` skips holes and `join` then emits `[1,,3]`
      // (invalid JSON). A hole reads as `undefined` here and is refused like one.
      const parts: string[] = [];
      for (let i = 0; i < value.length; i++) {
        parts.push(canonicalize(value[i], seen, depth + 1, omitUndefined));
      }
      return `[${parts.join(',')}]`;
    }
    /**
     * Reject CLASS INSTANCES — the silent-collapse hole.
     *
     * `Object.keys()` sees only own enumerable properties, so a `Types.ObjectId`,
     * a `Buffer`, a `URL` or a hydrated Mongoose subdocument serializes as `{}`
     * (or as a digit-keyed byte map). The digest then ignores the value entirely:
     * two manifests referencing DIFFERENT documents hash identically, and the
     * integrity check this module exists to provide reports "unchanged". That is
     * the same failure mode the explicit `Date` branch above was written to
     * prevent, so it gets the same treatment — an unsupported type FAILS.
     *
     * Callers holding ORM values project them to plain data first (see
     * spine-accounting's `plainRef` / `plainSummary`); this makes that discipline
     * enforced rather than remembered.
     */
    const proto = Object.getPrototypeOf(value) as object | null;
    if (proto !== null && proto !== Object.prototype) {
      const ctor = (value as { constructor?: { name?: string } }).constructor?.name ?? 'unknown';
      throw new CanonicalizeError(
        `class instance '${ctor}' is not serializable — its own enumerable keys are not its value, ` +
          'so it would digest as {} and silently defeat the checksum. Project it to a plain object first.',
      );
    }
    const rec = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const k of Object.keys(rec).sort()) {
      const v = rec[k];
      if (v === undefined && omitUndefined) continue;
      parts.push(`${JSON.stringify(k)}:${canonicalize(v, seen, depth + 1, omitUndefined)}`);
    }
    return `{${parts.join(',')}}`;
  } finally {
    seen.delete(obj);
  }
}

/**
 * Strict canonical JSON string of any value. Deterministic (sorted keys),
 * `Date`-explicit; throws {@link CanonicalizeError} on unsupported/ambiguous
 * input. Arrays keep their order (semantically meaningful).
 */
export function canonicalJson(value: unknown, options: CanonicalizeOptions = {}): string {
  return canonicalize(value, new WeakSet(), 0, options.omitUndefinedProperties === true);
}
