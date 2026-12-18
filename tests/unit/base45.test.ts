import { describe, expect, it } from 'vitest';
import { BASE45_ALPHABET, base45Decode, base45Encode } from '../../src/serialization/base45.js';

const bytesOf = (text: string) => new TextEncoder().encode(text);

describe('base45', () => {
  it('uses the 45 QR alphanumeric characters in value order', () => {
    expect(BASE45_ALPHABET).toHaveLength(45);
    expect(new Set(BASE45_ALPHABET).size).toBe(45);
  });

  it('matches the RFC 9285 examples both ways', () => {
    const examples: Array<[string, string]> = [
      ['AB', 'BB8'],
      ['Hello!!', '%69 VD92EX0'],
      ['base-45', 'UJCLQE7W581'],
      ['ietf!', 'QED8WEX0'],
    ];
    for (const [plain, encoded] of examples) {
      expect(base45Encode(bytesOf(plain))).toBe(encoded);
      expect(base45Decode(encoded)).toEqual(bytesOf(plain));
    }
  });

  it('round-trips every length from 0 to 64 and the byte extremes', () => {
    for (let length = 0; length <= 64; length++) {
      const bytes = Uint8Array.from(
        { length },
        (_unused, index) => (index * 37 + length * 11) % 256,
      );
      expect(base45Decode(base45Encode(bytes))).toEqual(bytes);
    }
    for (const bytes of [[0], [255], [0, 0], [255, 255], [255, 255, 255]]) {
      expect(base45Decode(base45Encode(Uint8Array.from(bytes)))).toEqual(Uint8Array.from(bytes));
    }
    expect(base45Encode(Uint8Array.from([255, 255]))).toBe('FGW');
  });

  it('is null for a text that is not Base45, and never trims or folds case', () => {
    expect(base45Decode('A')).toBeNull(); // 3n+1 characters
    expect(base45Decode('ZZZZ')).toBeNull();
    expect(base45Decode(':::')).toBeNull(); // 3-character group over 65535
    expect(base45Decode('GGW')).toBeNull(); // 65536
    expect(base45Decode('::')).toBeNull(); // 2-character group over 255
    expect(base45Decode('bb8')).toBeNull();
    expect(base45Decode(' BB8')).toBeNull();
    expect(base45Decode('BB8\n')).toBeNull();
    expect(base45Decode('BB!')).toBeNull();
    expect(base45Decode('')).toEqual(new Uint8Array(0));
  });
});
