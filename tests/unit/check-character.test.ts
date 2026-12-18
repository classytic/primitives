import { describe, expect, it } from 'vitest';
import {
  CHECK_CHARACTER_ALPHABET,
  checkCharacter,
  hasValidCheckCharacter,
} from '../../src/identity/check-character.js';

const replaceAt = (text: string, index: number, character: string) =>
  text.slice(0, index) + character + text.slice(index + 1);
const checked = (body: string) => body + checkCharacter(body);

describe('check character', () => {
  it('is one of the 36 characters, and a checked text validates', () => {
    expect(CHECK_CHARACTER_ALPHABET).toHaveLength(36);
    for (const body of ['', '0', 'U1907EG00123', 'Z9A0QK', 'BPL2746GS199999']) {
      const text = checked(body);
      expect(CHECK_CHARACTER_ALPHABET).toContain(text.at(-1));
      expect(hasValidCheckCharacter(text), text).toBe(true);
    }
  });

  it('catches every substitution and every neighbour swap over the whole alphabet', () => {
    const base = 'Z9A0QK';
    let tried = 0;
    for (const first of CHECK_CHARACTER_ALPHABET) {
      for (const second of CHECK_CHARACTER_ALPHABET) {
        if (first === second) continue;
        for (const index of [0, 2, 4]) {
          const text = checked(replaceAt(replaceAt(base, index, first), index + 1, second));
          const swapped = replaceAt(replaceAt(text, index, second), index + 1, first);
          expect(hasValidCheckCharacter(swapped), `${text} -> ${swapped}`).toBe(false);
          expect(
            hasValidCheckCharacter(replaceAt(text, index, second)),
            `${text} substitution`,
          ).toBe(false);
          tried++;
        }
        const text = checked(replaceAt(base, 5, first));
        if (text[5] !== text[6])
          expect(
            hasValidCheckCharacter(
              replaceAt(replaceAt(text, 5, text[6] as string), 6, text[5] as string),
            ),
          ).toBe(false);
        if (second !== text[6])
          expect(hasValidCheckCharacter(replaceAt(text, 6, second))).toBe(false);
      }
    }
    expect(tried).toBe(36 * 35 * 3);
  });

  it('uses every character of the alphabet as a check character', () => {
    const seen = new Set<string>();
    for (let serial = 1; serial <= 400; serial++)
      seen.add(checkCharacter(`U1907EG${String(serial).padStart(5, '0')}`));
    expect(seen.size).toBe(36);
  });

  it('refuses a character outside the alphabet; validation says false rather than throwing', () => {
    expect(() => checkCharacter('ab')).toThrow(RangeError);
    expect(() => checkCharacter('A-B')).toThrow(/"-"/);
    expect(() => checkCharacter('১২')).toThrow(RangeError);
    expect(hasValidCheckCharacter('')).toBe(false);
    expect(hasValidCheckCharacter(checked('AB').toLowerCase())).toBe(false);
    expect(hasValidCheckCharacter(`${checked('AB')} `)).toBe(false);
  });
});
