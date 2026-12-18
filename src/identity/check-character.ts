/**
 * A check character over `0`-`9` `A`-`Z` that catches every single-character error and every swap of two
 * adjacent characters in a typed reference number (ticket, voucher, member, parcel).
 *
 * The 36 characters are the elements of GF(4) x GF(9): value `v` is the pair (`v % 4`, `v / 4`). Each step
 * is `state = A * state + character` with `A` and `A - 1` invertible in both fields; arithmetic modulo 36
 * has no such `A`, which is why a mod-36 checksum misses some swaps. A text ending in its check character
 * folds to zero. Pure, zero-dependency, safe in the browser. Pinned by tests/unit/check-character.test.ts.
 */

/** The characters a checked text is written in; a character's value is its index. */
export const CHECK_CHARACTER_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Multiplication by `A` in GF(4) = GF(2)[w], with A = w. */
const GF4_TIMES_A = [0, 2, 3, 1] as const;

function step(state: number, value: number): number {
  const low = (GF4_TIMES_A[state % 4] as number) ^ (value % 4);
  const high = Math.floor(state / 4);
  const real = high % 3;
  const imaginary = Math.floor(high / 3);
  const symbol = Math.floor(value / 4);
  // GF(9) is GF(3)[i] with i*i = -1; A is i, so A * (real + imaginary*i) = -imaginary + real*i.
  const nextReal = (((3 - imaginary) % 3) + (symbol % 3)) % 3;
  const nextImaginary = (real + Math.floor(symbol / 3)) % 3;
  return low + 4 * (nextReal + 3 * nextImaginary);
}

/** The folded state of `text`, or `null` when a character is outside the alphabet. */
function fold(text: string): number | null {
  let state = 0;
  for (const character of text) {
    const value = CHECK_CHARACTER_ALPHABET.indexOf(character);
    if (value < 0) return null;
    state = step(state, value);
  }
  return state;
}

/**
 * The check character to append to `text`: the one that brings the folded state to zero.
 *
 * @throws RangeError when `text` holds a character outside {@link CHECK_CHARACTER_ALPHABET} (lower case included).
 */
export function checkCharacter(text: string): string {
  const state = fold(text);
  if (state === null) {
    const bad = [...text].find((character) => !CHECK_CHARACTER_ALPHABET.includes(character));
    throw new RangeError(
      `checkCharacter: "${bad}" is not a check-character alphabet character (0-9, A-Z).`,
    );
  }
  const advanced = step(state, 0);
  const low = advanced % 4;
  const high = Math.floor(advanced / 4);
  const negated = ((3 - (high % 3)) % 3) + 3 * ((3 - Math.floor(high / 3)) % 3);
  return CHECK_CHARACTER_ALPHABET[low + 4 * negated] as string;
}

/** Whether `text` ends in its own check character: non-empty, every character in the alphabet, folding to zero. */
export function hasValidCheckCharacter(text: string): boolean {
  return text.length > 0 && fold(text) === 0;
}
