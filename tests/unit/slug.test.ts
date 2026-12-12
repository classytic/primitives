import { describe, expect, it } from 'vitest';
import {
  createSlugifier,
  DEFAULT_SLUG_REPLACEMENTS,
  isSlug,
  SlugError,
  slugHash,
  slugify,
  suffixSlug,
} from '../../src/identity/slug.js';

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof SlugError ? e.code : `not-a-SlugError:${(e as Error).name}`;
  }
  return undefined;
};

describe('slugify: Latin text', () => {
  it('lowercases, joins words with the separator, trims edges', () => {
    expect(slugify('Gulshan Avenue Store')).toBe('gulshan-avenue-store');
    expect(slugify('  --Leading & trailing--  ')).toBe('leading-and-trailing');
    expect(slugify("Size Guide (Men's) 2024!")).toBe('size-guide-mens-2024');
  });

  it('treats punctuation as a word boundary, so numbers keep their meaning', () => {
    expect(slugify('1.5L Bottle')).toBe('1-5l-bottle');
    expect(slugify('Size 10/12')).toBe('size-10-12');
    expect(slugify('foo@bar.com')).toBe('foo-bar-com');
    expect(slugify('snake_case name')).toBe('snake-case-name');
  });

  it('drops apostrophes inside words instead of splitting them', () => {
    expect(slugify("it's")).toBe('its');
    expect(slugify('Men’s Shirts')).toBe('mens-shirts');
  });

  it('reads & as "and" by default', () => {
    expect(slugify('T-Shirts & Tops')).toBe('t-shirts-and-tops');
    expect(DEFAULT_SLUG_REPLACEMENTS).toEqual([['&', ' and ']]);
  });

  it('collapses runs of separators and whitespace', () => {
    expect(slugify('a  --  b')).toBe('a-b');
    expect(slugify('a\t\nb')).toBe('a-b');
  });
});

describe('slugify: diacritics and compatibility forms', () => {
  it('folds diacritics through NFKD', () => {
    expect(slugify('Café Crème Brûlée')).toBe('cafe-creme-brulee');
    expect(slugify('naïve résumé')).toBe('naive-resume');
    expect(slugify('Ünïcödé Ţëxţ')).toBe('unicode-text');
    expect(slugify('Tiếng Việt')).toBe('tieng-viet');
  });

  it('maps the Latin letters NFKD does not decompose', () => {
    expect(slugify('Straße Ærø Łódź')).toBe('strasse-aero-lodz');
    expect(slugify('Ñandú Øresund œuvre Þór Đorđe')).toBe('nandu-oresund-oeuvre-thor-dorde');
  });

  it('folds ligatures, fullwidth forms and the dotted capital I', () => {
    expect(slugify('ﬁne ﬂour')).toBe('fine-flour');
    expect(slugify('Ｆｕｌｌｗｉｄｔｈ')).toBe('fullwidth');
    expect(slugify('İstanbul')).toBe('istanbul');
  });

  it('maps every decimal digit system to ASCII in ASCII mode', () => {
    expect(slugify('Dhaka ২০২৪')).toBe('dhaka-2024');
  });

  it('removes invisible format characters without splitting the word', () => {
    expect(slugify(`Hello${String.fromCodePoint(0x200d)}World`)).toBe('helloworld');
  });
});

describe('slugify: Bangla and other scripts', () => {
  const bangla = 'গুলশান এভিনিউ স্টোর';

  it('refuses, by default, a name that leaves no ASCII character (never an empty slug)', () => {
    expect(codeOf(() => slugify(bangla))).toBe('EMPTY_SLUG');
    expect(codeOf(() => slugify('ঢাকা শাখা'))).toBe('EMPTY_SLUG');
    expect(codeOf(() => slugify('Привет мир'))).toBe('EMPTY_SLUG');
    expect(codeOf(() => slugify('日本語'))).toBe('EMPTY_SLUG');
  });

  it('keeps the Latin part of a mixed name', () => {
    expect(slugify('Dhaka শাখা 2')).toBe('dhaka-2');
  });

  it('unicode: true keeps Bangla letters, vowel signs and virama intact', () => {
    expect(slugify(bangla, { unicode: true })).toBe('গুলশান-এভিনিউ-স্টোর');
    expect(slugify('ঢাকা শাখা', { unicode: true })).toBe('ঢাকা-শাখা');
    expect(slugify('Dhaka শাখা ২', { unicode: true })).toBe('dhaka-শাখা-২');
    // U+09DF and য + nukta meet in NFC (the decomposed pair), so both spellings slug alike.
    expect(slugify(String.fromCodePoint(0x09af, 0x09bc), { unicode: true })).toBe(
      slugify(String.fromCodePoint(0x09df), { unicode: true }),
    );
    expect(slugify('Café', { unicode: true })).toBe('café');
  });

  it('onEmpty: hash gives a deterministic 8-hex fallback per input', () => {
    const a = slugify(bangla, { onEmpty: 'hash' });
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(slugify(bangla, { onEmpty: 'hash' })).toBe(a);
    expect(a).toBe(slugHash(bangla));
    expect(slugify('ঢাকা শাখা', { onEmpty: 'hash' })).not.toBe(a);
    // NFC and NFD spellings of the same text hash alike.
    expect(slugHash(String.fromCodePoint(0x09af, 0x09bc))).toBe(
      slugHash(String.fromCodePoint(0x09df)),
    );
  });

  it('pins the hash so stored fallbacks stay reachable', () => {
    expect(slugHash('')).toBe('811c9dc5');
    expect(slugHash('a')).toBe('e40c292c');
  });

  it('onEmpty: a function supplies text that is slugified in turn', () => {
    expect(slugify('🎉', { onEmpty: () => 'Party Time' })).toBe('party-time');
    expect(codeOf(() => slugify('🎉', { onEmpty: () => '!!!' }))).toBe('EMPTY_SLUG');
  });

  it('a transliteration table maps a script the caller chooses', () => {
    const table = { ঢ: 'dh', 'া': 'a', ক: 'k', শ: 'sh', খ: 'kh' };
    expect(slugify('ঢাকা শাখা', { transliterate: table })).toBe('dhaka-shakha');
  });

  it('a transliteration function runs over the whole text', () => {
    const upper = (t: string) => t.replace(/ß/g, 'sz');
    expect(slugify('Straße', { transliterate: upper })).toBe('strasze');
  });

  it('refuses a table key longer than one character', () => {
    expect(codeOf(() => slugify('x', { transliterate: { ab: 'c' } }))).toBe('INVALID_OPTION');
  });
});

describe('slugify: emoji, empty and all-separator input', () => {
  it('drops emoji between words', () => {
    expect(slugify('🎉 Party 🎉 Time')).toBe('party-time');
  });

  it('refuses empty and blank input whatever onEmpty says', () => {
    for (const input of ['', '   ', '​']) {
      expect(codeOf(() => slugify(input))).toBe('EMPTY_INPUT');
      expect(codeOf(() => slugify(input, { onEmpty: 'hash' }))).toBe('EMPTY_INPUT');
    }
  });

  it('applies onEmpty to text made only of separators or symbols', () => {
    expect(codeOf(() => slugify('---'))).toBe('EMPTY_SLUG');
    expect(codeOf(() => slugify('🎉'))).toBe('EMPTY_SLUG');
    expect(slugify('---', { onEmpty: 'hash' })).toBe(slugHash('---'));
  });

  it('refuses a non-string with a TypeError', () => {
    expect(() => slugify(null as never)).toThrow(TypeError);
    expect(() => slugify(42 as never)).toThrow(TypeError);
  });
});

describe('slugify: separator and case', () => {
  it('uses a custom separator, collapsing and trimming it', () => {
    expect(slugify('Hello  World', { separator: '_' })).toBe('hello_world');
    expect(slugify('a__b', { separator: '_' })).toBe('a_b');
    expect(slugify(' x - y ', { separator: '.' })).toBe('x.y');
    expect(slugify('one two', { separator: '--' })).toBe('one--two');
  });

  it('keeps case when lowercase is false', () => {
    expect(slugify('Hello World', { lowercase: false })).toBe('Hello-World');
    expect(slugify('Straße', { lowercase: false })).toBe('Strasse');
  });

  it('refuses a separator that is empty or holds a word character', () => {
    for (const separator of ['', 'a', '1', 'x-']) {
      expect(codeOf(() => slugify('a b', { separator }))).toBe('INVALID_OPTION');
    }
  });
});

describe('slugify: maxLength', () => {
  it('cuts at the last word boundary that fits', () => {
    expect(slugify('summer sale collection', { maxLength: 15 })).toBe('summer-sale');
    expect(slugify('summer sale collection', { maxLength: 11 })).toBe('summer-sale');
    expect(slugify('summer sale collection', { maxLength: 12 })).toBe('summer-sale');
  });

  it('cuts a single long word hard', () => {
    expect(slugify('Supercalifragilistic', { maxLength: 5 })).toBe('super');
  });

  it('never ends on a separator and never splits a Bangla grapheme', () => {
    expect(slugify('ab cd', { maxLength: 3 })).toBe('ab');
    expect(slugify('স্টোর', { unicode: true, maxLength: 4 })).toBe('স্টো');
    // No whole grapheme fits in 3: the result is empty, so onEmpty decides.
    const s = slugify('স্টোর', { unicode: true, maxLength: 3, onEmpty: 'hash' });
    expect(s.endsWith('\u09cd')).toBe(false);
  });

  it('counts code points, not UTF-16 units', () => {
    expect(slugify('\u{20000}\u{20001}', { unicode: true, maxLength: 2 })).toBe(
      '\u{20000}\u{20001}',
    );
  });

  it('applies to the hash fallback', () => {
    expect(slugify('🎉', { onEmpty: 'hash', maxLength: 4 })).toBe(slugHash('🎉').slice(0, 4));
  });

  it('refuses a non-positive or fractional maxLength', () => {
    for (const maxLength of [0, -1, 1.5]) {
      expect(codeOf(() => slugify('a', { maxLength }))).toBe('INVALID_OPTION');
    }
  });
});

describe('slugify: reserved words', () => {
  it('refuses a reserved result by default', () => {
    const e = (() => {
      try {
        slugify('Admin', { reserved: ['admin'] });
      } catch (err) {
        return err as SlugError;
      }
      return undefined;
    })();
    expect(e?.code).toBe('RESERVED');
    expect(e?.input).toBe('Admin');
  });

  it('suffixes past every reserved word when asked', () => {
    expect(slugify('New', { reserved: ['new', 'new-2'], onReserved: 'suffix' })).toBe('new-3');
  });

  it('compares reserved words case-insensitively when lowercasing', () => {
    expect(codeOf(() => slugify('api', { reserved: ['API'] }))).toBe('RESERVED');
  });

  it('only matches the whole slug', () => {
    expect(slugify('Admin Panel', { reserved: ['admin'] })).toBe('admin-panel');
  });

  it('checks the result after maxLength', () => {
    expect(codeOf(() => slugify('admin tools', { reserved: ['admin'], maxLength: 6 }))).toBe(
      'RESERVED',
    );
  });
});

describe('slugify: hooks and replacements', () => {
  it('runs pre hooks in order on the raw input', () => {
    const calls: string[] = [];
    const out = slugify('a', {
      pre: [
        (t) => {
          calls.push(`1:${t}`);
          return `${t}b`;
        },
        (t) => {
          calls.push(`2:${t}`);
          return `${t} c`;
        },
      ],
    });
    expect(calls).toEqual(['1:a', '2:ab']);
    expect(out).toBe('ab-c');
  });

  it('runs post hooks in order on the joined slug, then tidies it', () => {
    const calls: string[] = [];
    const out = slugify('Hello World', {
      post: [
        (s) => {
          calls.push(`1:${s}`);
          return `-${s}-`;
        },
        (s) => {
          calls.push(`2:${s}`);
          return s.replace('world', 'there');
        },
      ],
    });
    expect(calls).toEqual(['1:hello-world', '2:-hello-world-']);
    expect(out).toBe('hello-there');
  });

  it('runs pre before replacements and post before maxLength', () => {
    expect(slugify('x', { pre: [() => 'A&B'] })).toBe('a-and-b');
    expect(slugify('ab', { post: [(s) => `${s}-cdefgh`], maxLength: 4 })).toBe('ab');
  });

  it('a caller replacement overrides the default for the same text', () => {
    expect(slugify('Tom & Jerry', { replacements: [['&', ' y ']] })).toBe('tom-y-jerry');
    expect(slugify('Tom & Jerry', { replacements: [['&', ' ']] })).toBe('tom-jerry');
    expect(
      slugify('C++ & C#', {
        replacements: [
          ['++', ' plus plus '],
          ['#', ' sharp '],
        ],
      }),
    ).toBe('c-plus-plus-and-c-sharp');
  });

  it('refuses a hook that does not return a string', () => {
    expect(codeOf(() => slugify('a', { post: [() => 1 as never] }))).toBe('INVALID_OPTION');
    expect(codeOf(() => slugify('a', { pre: 'x' as never }))).toBe('INVALID_OPTION');
  });
});

describe('slugify: stability', () => {
  const samples = [
    'Gulshan Avenue Store',
    'Café Crème & Co.',
    'Straße 10/12',
    'summer sale collection',
    'গুলশান এভিনিউ স্টোর',
    '🎉 Party',
  ];

  it('gives the same result for the same input', () => {
    for (const s of samples) {
      expect(slugify(s, { onEmpty: 'hash' })).toBe(slugify(s, { onEmpty: 'hash' }));
    }
  });

  it('is idempotent: a slug slugifies to itself', () => {
    for (const s of samples) {
      for (const options of [
        { onEmpty: 'hash' as const },
        { unicode: true },
        { maxLength: 12, onEmpty: 'hash' as const },
      ]) {
        const once = slugify(s, options);
        expect(slugify(once, options)).toBe(once);
        expect(isSlug(once, options)).toBe(true);
      }
    }
  });

  it('createSlugifier validates once and matches slugify', () => {
    expect(codeOf(() => createSlugifier({ separator: '' }))).toBe('INVALID_OPTION');
    const slug = createSlugifier({ separator: '_', maxLength: 10 });
    expect(slug('Hello Big World')).toBe(
      slugify('Hello Big World', { separator: '_', maxLength: 10 }),
    );
  });
});

describe('suffixSlug', () => {
  it('joins with the separator', () => {
    expect(suffixSlug('summer-sale', 2)).toBe('summer-sale-2');
    expect(suffixSlug('summer_sale', 'x7', { separator: '_' })).toBe('summer_sale_x7');
  });

  it('cuts the base so the whole fits maxLength', () => {
    expect(suffixSlug('summer-sale-collection', 12, { maxLength: 15 })).toBe('summer-sale-12');
    expect(suffixSlug('abcdefgh', 2, { maxLength: 5 })).toBe('abc-2');
  });

  it('refuses a suffix that leaves no room', () => {
    expect(codeOf(() => suffixSlug('abc', 123, { maxLength: 4 }))).toBe('INVALID_OPTION');
  });
});

describe('isSlug', () => {
  it('accepts the shape slugify produces', () => {
    expect(isSlug('summer-sale-2')).toBe(true);
    expect(isSlug('ঢাকা-শাখা', { unicode: true })).toBe(true);
    expect(isSlug('hello_world', { separator: '_' })).toBe(true);
  });

  it('refuses edges, doubles, case, other scripts and overlength', () => {
    for (const v of ['', '-a', 'a-', 'a--b', 'A-b', 'a b', 'ঢাকা', 'café', 42, null]) {
      expect(isSlug(v)).toBe(false);
    }
    expect(isSlug('abcdef', { maxLength: 5 })).toBe(false);
    expect(isSlug('Ab', { unicode: true })).toBe(false);
    expect(isSlug(String.fromCodePoint(0x09df), { unicode: true })).toBe(false); // U+09DF is not NFC
  });
});
