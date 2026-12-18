/**
 * Base45 (RFC 9285): bytes written in the 45 characters of the QR alphanumeric mode, so a binary payload
 * fills a QR code at 5.5 bits per character. Two bytes become three characters, a trailing byte two.
 *
 * Pure, zero-dependency, safe in the browser and React Native. Pinned by tests/unit/base45.test.ts.
 */

/** The 45 characters, in value order: `0`..`9`, `A`..`Z`, space, `$%*+-./:`. */
export const BASE45_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

/** The Base45 text of `bytes`. */
export function base45Encode(bytes: Uint8Array): string {
  let text = '';
  for (let index = 0; index + 1 < bytes.length; index += 2) {
    const value = (bytes[index] as number) * 256 + (bytes[index + 1] as number);
    text +=
      (BASE45_ALPHABET[value % 45] as string) +
      (BASE45_ALPHABET[Math.floor(value / 45) % 45] as string) +
      (BASE45_ALPHABET[Math.floor(value / 2025)] as string);
  }
  if (bytes.length % 2 === 1) {
    const value = bytes[bytes.length - 1] as number;
    text +=
      (BASE45_ALPHABET[value % 45] as string) + (BASE45_ALPHABET[Math.floor(value / 45)] as string);
  }
  return text;
}

/**
 * The bytes of a Base45 text, or `null` when it is not one: a character outside the alphabet (lower case
 * included), a length of 3n+1, or a group whose value overflows its bytes. Never trims or folds case.
 */
export function base45Decode(text: string): Uint8Array | null {
  if (text.length % 3 === 1) return null;
  const bytes = new Uint8Array(Math.floor(text.length / 3) * 2 + (text.length % 3 === 2 ? 1 : 0));
  let at = 0;
  for (let index = 0; index < text.length; index += 3) {
    const digits: number[] = [];
    for (let offset = 0; offset < 3 && index + offset < text.length; offset++) {
      const digit = BASE45_ALPHABET.indexOf(text[index + offset] as string);
      if (digit < 0) return null;
      digits.push(digit);
    }
    if (digits.length === 3) {
      const value =
        (digits[0] as number) + (digits[1] as number) * 45 + (digits[2] as number) * 2025;
      if (value > 65535) return null;
      bytes[at++] = Math.floor(value / 256);
      bytes[at++] = value % 256;
    } else {
      const value = (digits[0] as number) + (digits[1] as number) * 45;
      if (value > 255) return null;
      bytes[at++] = value;
    }
  }
  return bytes;
}
