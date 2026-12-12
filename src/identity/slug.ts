/**
 * Text to URL slug: one deterministic pipeline, never an empty answer.
 *
 * Slug, not token: a slug is derived from text a person wrote and stays
 * readable. Opaque or random identifiers belong elsewhere (`./signed-token`,
 * `./mac-token`, `./identifier` for typed ids).
 *
 * Pure, zero-dependency, safe in the browser. Tests: `tests/unit/slug.test.ts`.
 */

import { asciiDigits } from './identifier.js';

/** One text-to-text step: a `pre` / `post` hook or a `transliterate` function. */
export type SlugTransform = (text: string) => string;

export interface SlugOptions {
  /** Joins words. Default `'-'`. Must contain no letter or digit. */
  separator?: string;
  /** Lowercase the result. Default `true`. */
  lowercase?: boolean;
  /**
   * `false` (default): ASCII output. Latin diacritics are folded (NFKD), other
   * scripts are dropped unless `transliterate` maps them.
   * `true`: keep the letters and digits of every script (NFKC in, NFC out), so a
   * Bangla name keeps its own letters (`ঢাকা-শাখা`).
   */
  unicode?: boolean;
  /**
   * Map characters before ASCII folding: a table keyed by single characters
   * (`{ 'ä': 'ae' }`), or a function over the whole text (e.g. the
   * `transliteration` package's `transliterate`). Runs in both modes.
   */
  transliterate?: Readonly<Record<string, string>> | SlugTransform;
  /**
   * Literal substrings to replace first, caller's before the defaults
   * ({@link DEFAULT_SLUG_REPLACEMENTS}); a caller entry for the same `from` wins.
   * Pad the target with spaces to make it its own word (`['+', ' plus ']`).
   */
  replacements?: ReadonlyArray<readonly [from: string, to: string]>;
  /** Longest result in code points; cut at the last word boundary that fits. */
  maxLength?: number;
  /** Slugs the caller owns (routes, `admin`, `new`); compared after slugifying. */
  reserved?: readonly string[];
  /** A reserved result: `'throw'` (default) or `'suffix'` (`new-2`, `new-3`, ...). */
  onReserved?: 'throw' | 'suffix';
  /**
   * Input with text that leaves no slug character (an emoji, a Bangla name in
   * ASCII mode): `'throw'` (default), `'hash'` ({@link slugHash} of the input),
   * or a function whose result is slugified in turn and must not be empty.
   */
  onEmpty?: 'throw' | 'hash' | SlugTransform;
  /** Run in order on the raw input. */
  pre?: readonly SlugTransform[];
  /** Run in order on the joined slug, before `maxLength` and `reserved`. */
  post?: readonly SlugTransform[];
}

export type SlugErrorCode = 'EMPTY_INPUT' | 'EMPTY_SLUG' | 'RESERVED' | 'INVALID_OPTION';

/** Why no slug was produced. `input` is the text that was given. */
export class SlugError extends Error {
  readonly code: SlugErrorCode;
  readonly input: string;
  constructor(code: SlugErrorCode, message: string, input = '') {
    super(message);
    this.name = 'SlugError';
    this.code = code;
    this.input = input;
  }
}

/** `&` reads as a word in every slug library (`slugify`, `@sindresorhus/slugify`). */
export const DEFAULT_SLUG_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [['&', ' and ']];

/** Latin letters NFKD does not decompose; ASCII mode only. */
const LATIN_LETTERS: Readonly<Record<string, string>> = {
  ß: 'ss',
  ẞ: 'SS',
  æ: 'ae',
  Æ: 'AE',
  œ: 'oe',
  Œ: 'OE',
  ø: 'o',
  Ø: 'O',
  đ: 'd',
  Đ: 'D',
  ð: 'd',
  Ð: 'D',
  þ: 'th',
  Þ: 'TH',
  ł: 'l',
  Ł: 'L',
  ı: 'i',
  ħ: 'h',
  Ħ: 'H',
  ŋ: 'ng',
  Ŋ: 'NG',
  ŧ: 't',
  Ŧ: 'T',
  ĸ: 'k',
  ƒ: 'f',
};

/** Combining diacritics (generic blocks only): a script's own vowel signs are kept. */
const DIACRITICS = /[̀-ͯ᪰-᫿᷀-᷿⃐-⃿︠-︯]/g;
const APOSTROPHES = /['‘’ʼ`]/g;
const FORMAT_CHARS = /\p{Cf}/gu;
const NOT_ASCII_WORD = /[^A-Za-z0-9]+/g;
const NOT_ASCII_LOWER_WORD = /[^a-z0-9]+/g;
const NOT_UNICODE_WORD = /[^\p{L}\p{M}\p{N}]+/gu;
const WORD_CHAR = /[\p{L}\p{N}]/u;

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * FNV-1a (32-bit) of the NFC input, 8 lowercase hex digits: the `onEmpty: 'hash'`
 * fallback. Deterministic across runtimes; not a secret and not collision-free
 * (a unique index still decides).
 */
export function slugHash(input: string): string {
  let h = 0x811c9dc5;
  for (const ch of input.normalize('NFC')) {
    const cp = ch.codePointAt(0) as number;
    h ^= cp;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

interface Resolved {
  separator: string;
  lowercase: boolean;
  unicode: boolean;
  transliterate: SlugTransform | undefined;
  replacements: ReadonlyArray<readonly [string, string]>;
  maxLength: number | undefined;
  reserved: ReadonlySet<string>;
  onReserved: 'throw' | 'suffix';
  onEmpty: 'throw' | 'hash' | SlugTransform;
  pre: readonly SlugTransform[];
  post: readonly SlugTransform[];
  runs: RegExp;
  edges: RegExp;
}

const invalid = (message: string): SlugError =>
  new SlugError('INVALID_OPTION', `slugify: ${message}`);

function tableTransform(table: Readonly<Record<string, string>>): SlugTransform {
  for (const key of Object.keys(table)) {
    if ([...key].length !== 1) {
      throw invalid(
        `transliterate table key ${JSON.stringify(key)} is not one character; use \`replacements\``,
      );
    }
  }
  return (text) => {
    let out = '';
    for (const ch of text) out += Object.hasOwn(table, ch) ? (table[ch] as string) : ch;
    return out;
  };
}

const LATIN_TRANSFORM = tableTransform(LATIN_LETTERS);

function resolve(options: SlugOptions): Resolved {
  const separator = options.separator ?? '-';
  if (typeof separator !== 'string' || separator.length === 0 || WORD_CHAR.test(separator)) {
    throw invalid(
      `separator must be a non-empty string with no letter or digit, got ${JSON.stringify(separator)}`,
    );
  }
  const { maxLength } = options;
  if (maxLength !== undefined && !(Number.isInteger(maxLength) && maxLength >= 1)) {
    throw invalid(`maxLength must be a positive integer, got ${maxLength}`);
  }
  for (const [name, list] of [
    ['pre', options.pre],
    ['post', options.post],
  ] as const) {
    if (
      list !== undefined &&
      !(Array.isArray(list) && list.every((f) => typeof f === 'function'))
    ) {
      throw invalid(`${name} must be an array of functions`);
    }
  }
  const onEmpty = options.onEmpty ?? 'throw';
  if (onEmpty !== 'throw' && onEmpty !== 'hash' && typeof onEmpty !== 'function') {
    throw invalid(`onEmpty must be 'throw', 'hash' or a function, got ${JSON.stringify(onEmpty)}`);
  }
  const onReserved = options.onReserved ?? 'throw';
  if (onReserved !== 'throw' && onReserved !== 'suffix') {
    throw invalid(`onReserved must be 'throw' or 'suffix', got ${JSON.stringify(onReserved)}`);
  }
  const custom = options.replacements ?? [];
  for (const entry of custom) {
    if (
      !Array.isArray(entry) ||
      typeof entry[0] !== 'string' ||
      entry[0] === '' ||
      typeof entry[1] !== 'string'
    ) {
      throw invalid('replacements must be [from, to] string pairs with a non-empty `from`');
    }
  }
  const overridden = new Set(custom.map(([from]) => from));
  const t = options.transliterate;
  const lowercase = options.lowercase ?? true;
  const sep = escapeRegExp(separator);
  return {
    separator,
    lowercase,
    unicode: options.unicode ?? false,
    transliterate: t === undefined ? undefined : typeof t === 'function' ? t : tableTransform(t),
    replacements: [
      ...custom,
      ...DEFAULT_SLUG_REPLACEMENTS.filter(([from]) => !overridden.has(from)),
    ],
    maxLength,
    reserved: new Set((options.reserved ?? []).map((r) => (lowercase ? r.toLowerCase() : r))),
    onReserved,
    onEmpty,
    pre: options.pre ?? [],
    post: options.post ?? [],
    runs: new RegExp(`(?:${sep})+`, 'gu'),
    edges: new RegExp(`^(?:${sep})+|(?:${sep})+$`, 'gu'),
  };
}

function applyAll(text: string, steps: readonly SlugTransform[], stage: string): string {
  let out = text;
  for (const step of steps) {
    out = step(out);
    if (typeof out !== 'string')
      throw invalid(`a ${stage} hook returned ${typeof out}, not a string`);
  }
  return out;
}

/** Words joined by the separator, edges trimmed; no length, reserved or empty policy yet. */
function words(input: string, r: Resolved): string {
  let s = applyAll(input, r.pre, 'pre').replace(FORMAT_CHARS, '');
  s = s.normalize(r.unicode ? 'NFKC' : 'NFC');
  for (const [from, to] of r.replacements) s = s.split(from).join(to);
  if (r.transliterate) s = applyAll(s, [r.transliterate], 'transliterate');
  s = s.replace(APOSTROPHES, '');
  if (r.unicode) {
    if (r.lowercase) s = s.toLowerCase();
    s = s.replace(NOT_UNICODE_WORD, r.separator).normalize('NFC');
  } else {
    s = LATIN_TRANSFORM(s);
    if (r.lowercase) s = s.toLowerCase();
    s = asciiDigits(s.normalize('NFKD').replace(DIACRITICS, ''));
    s = s.replace(r.lowercase ? NOT_ASCII_LOWER_WORD : NOT_ASCII_WORD, r.separator);
  }
  s = tidy(s, r);
  if (r.post.length > 0) s = tidy(applyAll(s, r.post, 'post'), r);
  return s;
}

function tidy(s: string, r: Resolved): string {
  return s.replace(r.runs, r.separator).replace(r.edges, '');
}

/**
 * Cut to `max` code points at the last separator that fits, else at a grapheme
 * boundary; `''` when not even one grapheme fits (then `onEmpty` decides).
 */
function cut(slug: string, max: number, separator: string): string {
  const points = [...slug];
  if (points.length <= max) return slug;
  const head = points.slice(0, max).join('');
  if (slug.startsWith(separator, head.length)) return head;
  const boundary = head.lastIndexOf(separator);
  if (boundary > 0) return head.slice(0, boundary);
  let out = '';
  let used = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(
    slug,
  )) {
    const size = [...segment].length;
    if (used + size > max) break;
    out += segment;
    used += size;
  }
  return out;
}

/**
 * `base` with `suffix` joined by the separator, the base cut so the whole fits
 * `maxLength`: the collision form (`summer-sale-2`). Pure; a store picks `suffix`.
 */
export function suffixSlug(
  base: string,
  suffix: string | number,
  options: Pick<SlugOptions, 'separator' | 'maxLength'> = {},
): string {
  const r = resolve({ separator: options.separator, maxLength: options.maxLength });
  const tail = `${r.separator}${suffix}`;
  if (r.maxLength === undefined) return `${base}${tail}`;
  const room = r.maxLength - [...tail].length;
  if (room < 1)
    throw invalid(`maxLength ${r.maxLength} leaves no room for suffix ${JSON.stringify(tail)}`);
  return `${cut(base, room, r.separator).replace(r.edges, '')}${tail}`;
}

function finish(slug: string, input: string, r: Resolved): string {
  let out = r.maxLength === undefined ? slug : tidy(cut(slug, r.maxLength, r.separator), r);
  if (out === '') out = fallback(input, r);
  if (!r.reserved.has(out)) return out;
  if (r.onReserved === 'throw') {
    throw new SlugError('RESERVED', `slugify: ${JSON.stringify(out)} is a reserved slug`, input);
  }
  const base = out;
  for (let n = 2; ; n++) {
    out = suffixSlug(base, n, { separator: r.separator, maxLength: r.maxLength });
    if (!r.reserved.has(out)) return out;
  }
}

function fallback(input: string, r: Resolved): string {
  if (r.onEmpty === 'hash') {
    const h = slugHash(input);
    return r.maxLength === undefined ? h : h.slice(0, r.maxLength);
  }
  if (typeof r.onEmpty === 'function') {
    const replacement = r.onEmpty(input);
    const out = typeof replacement === 'string' ? words(replacement, r) : '';
    const fitted = r.maxLength === undefined ? out : tidy(cut(out, r.maxLength, r.separator), r);
    if (fitted !== '') return fitted;
  }
  throw new SlugError(
    'EMPTY_SLUG',
    `slugify: ${JSON.stringify(input)} leaves no slug character (${r.unicode ? 'unicode' : 'ASCII'} mode); ` +
      `pass transliterate, unicode: true, or onEmpty`,
    input,
  );
}

function run(input: unknown, r: Resolved): string {
  if (typeof input !== 'string') {
    throw new TypeError(
      `slugify: expected a string, got ${input === null ? 'null' : typeof input}`,
    );
  }
  if (input.replace(FORMAT_CHARS, '').trim() === '') {
    throw new SlugError('EMPTY_INPUT', 'slugify: the input is empty', input);
  }
  return finish(words(input, r), input, r);
}

/**
 * Bind options once (validated now, not per call) and return the slugifier:
 * the form a schema plugin or a form field keeps.
 *
 * @throws SlugError `INVALID_OPTION` on a bad option.
 */
export function createSlugifier(options: SlugOptions = {}): (input: string) => string {
  const r = resolve(options);
  return (input) => run(input, r);
}

/**
 * The slug of `input`.
 *
 * @example
 * slugify('Café Crème & Co.')                         // 'cafe-creme-and-co'
 * slugify('ঢাকা শাখা', { unicode: true })              // 'ঢাকা-শাখা'
 * slugify('ঢাকা শাখা', { onEmpty: 'hash' })            // 8 hex digits, the same every time
 * slugify('New', { reserved: ['new'], onReserved: 'suffix' }) // 'new-2'
 *
 * @throws TypeError when `input` is not a string.
 * @throws SlugError `EMPTY_INPUT` (blank input), `EMPTY_SLUG` (nothing left and
 *   `onEmpty: 'throw'`), `RESERVED`, `INVALID_OPTION`.
 */
export function slugify(input: string, options: SlugOptions = {}): string {
  return run(input, resolve(options));
}

/**
 * Whether `value` is already a slug these options produce the shape of: non-empty,
 * word characters joined by single separators, no edge separator, within
 * `maxLength`. For validating a slug a caller typed.
 */
export function isSlug(
  value: unknown,
  options: Pick<SlugOptions, 'separator' | 'lowercase' | 'unicode' | 'maxLength'> = {},
): boolean {
  if (typeof value !== 'string' || value === '') return false;
  const r = resolve(options);
  if (r.maxLength !== undefined && [...value].length > r.maxLength) return false;
  const word = r.unicode
    ? r.lowercase
      ? '(?:(?!\\p{Lu})[\\p{L}\\p{M}\\p{N}])'
      : '[\\p{L}\\p{M}\\p{N}]'
    : r.lowercase
      ? '[a-z0-9]'
      : '[A-Za-z0-9]';
  const sep = escapeRegExp(r.separator);
  if (!new RegExp(`^${word}+(?:${sep}${word}+)*$`, 'u').test(value)) return false;
  return !r.unicode || value === value.normalize('NFC');
}
