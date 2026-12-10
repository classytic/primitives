/**
 * The regulated lists are valid lists, carry a label and a citation on every entry, use one code per real allergen
 * across lists, and hold the counts and members their regulation states.
 */
import { describe, expect, it } from 'vitest';
import {
  ALLERGEN_CODES,
  ANZ_ALLERGENS,
  allergenCodeForGs1,
  EU_ALLERGENS,
  REGULATED_ALLERGEN_LISTS,
  type RegulatedAllergenList,
  US_ALLERGENS,
} from '../../src/food/allergen-lists.js';
import {
  type AllergenList,
  allergenListIssues,
  matchAllergiesIn,
  mergeAllergenLists,
} from '../../src/food/allergens.js';

const codes = (list: RegulatedAllergenList): string[] => list.entries.map((e) => e.code);
/** The entries no other entry on the same list is broader than: the regulation's own categories. */
const categories = (list: RegulatedAllergenList): string[] => {
  const on = new Set(codes(list));
  return list.entries.filter((e) => !(e.broader ?? []).some((b) => on.has(b))).map((e) => e.code);
};

describe.each(REGULATED_ALLERGEN_LISTS)('the $id list', (list) => {
  it('passes allergenListIssues', () => {
    expect(allergenListIssues(list.entries)).toEqual([]);
  });

  it('labels every entry in English and cites its source on every entry', () => {
    for (const entry of list.entries) {
      expect(entry.labels['en']?.trim(), entry.code).toBeTruthy();
      expect(entry.cites?.length, entry.code).toBeGreaterThan(0);
    }
    expect(list.url).toMatch(/^https:\/\//);
    expect(list.inForceFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("takes each entry's GS1 type and broader codes from the one table", () => {
    for (const entry of list.entries) {
      const known = ALLERGEN_CODES[entry.code as keyof typeof ALLERGEN_CODES];
      expect(known, entry.code).toBeDefined();
      expect(entry.gs1).toBe(known.gs1);
      expect(entry.broader ?? []).toEqual('broader' in known ? known.broader : []);
    }
  });
});

describe('the lists against their regulations', () => {
  it('EU: the 14 points of Annex II, with the cereals of point 1 and the nuts of point 8', () => {
    expect(categories(EU_ALLERGENS)).toEqual([
      'gluten',
      'crustacean',
      'egg',
      'fish',
      'peanut',
      'soy',
      'milk',
      'tree-nut',
      'celery',
      'mustard',
      'sesame',
      'sulphites',
      'lupin',
      'mollusc',
    ]);
    expect(codes(EU_ALLERGENS)).toEqual(
      expect.arrayContaining(['wheat', 'spelt', 'khorasan', 'rye', 'barley', 'oats']),
    );
    expect(
      EU_ALLERGENS.entries.filter((e) => e.broader?.includes('tree-nut')).map((e) => e.code),
    ).toEqual([
      'almond',
      'hazelnut',
      'walnut',
      'cashew',
      'pecan',
      'brazil-nut',
      'pistachio',
      'macadamia',
    ]);
  });

  it('US: the nine major food allergens, sesame included, and the 12 tree nuts of FDA Table 1', () => {
    expect(categories(US_ALLERGENS)).toEqual([
      'milk',
      'egg',
      'fish',
      'crustacean',
      'tree-nut',
      'peanut',
      'wheat',
      'soy',
      'sesame',
    ]);
    const nuts = US_ALLERGENS.entries.filter((e) => !categories(US_ALLERGENS).includes(e.code));
    expect(nuts).toHaveLength(12);
    expect(codes(US_ALLERGENS)).not.toContain('coconut');
  });

  it('ANZ: the S9-3 required names, nine tree nuts each named, no group code for tree nuts', () => {
    expect(codes(ANZ_ALLERGENS)).toHaveLength(24);
    expect(codes(ANZ_ALLERGENS)).not.toContain('tree-nut');
    expect(ANZ_ALLERGENS.entries.filter((e) => e.broader?.includes('tree-nut'))).toHaveLength(9);
    expect(ANZ_ALLERGENS.entries.find((e) => e.code === 'brazil-nut')?.labels['en']).toBe(
      'Brazil nut',
    );
  });
});

describe('one code per real allergen across lists', () => {
  it('merges every list without a GS1 conflict, and the merge is still a valid list', () => {
    const all: AllergenList = mergeAllergenLists(REGULATED_ALLERGEN_LISTS.map((l) => l.entries));
    expect(allergenListIssues(all)).toEqual([]);
    expect(all.find((e) => e.code === 'milk')?.cites).toHaveLength(3);
  });

  it('gives every GS1 type its broadest code', () => {
    expect(allergenCodeForGs1('AM')).toBe('milk');
    expect(allergenCodeForGs1('SW')).toBe('walnut');
    expect(allergenCodeForGs1('AW')).toBe('gluten');
    expect(allergenCodeForGs1('SO')).toBeUndefined();
  });

  it("matches a coeliac guest's EU-style gluten allergy against US wheat, and a walnut allergy against black walnut", () => {
    const all = mergeAllergenLists(REGULATED_ALLERGEN_LISTS.map((l) => l.entries));
    expect(
      matchAllergiesIn(all, ['gluten'], { contains: ['wheat'], mayContain: ['oats'] }),
    ).toEqual({
      contains: ['wheat'],
      mayContain: ['oats'],
    });
    expect(
      matchAllergiesIn(all, ['walnut'], { contains: ['black-walnut'], mayContain: [] }).contains,
    ).toEqual(['black-walnut']);
    expect(
      matchAllergiesIn(all, ['wheat'], { contains: ['barley'], mayContain: [] }).contains,
    ).toEqual([]);
  });
});

describe('an operator adding local allergens to a regulated list', () => {
  const own: AllergenList = [
    { code: 'buckwheat', labels: { en: 'Buckwheat', ja: 'そば' }, gs1: 'BWD' },
    { code: 'goat-milk', labels: { en: 'Goat milk' }, broader: ['milk'], gs1: 'GOM' },
    { code: 'mustard', labels: { bn: 'সরিষা' } },
  ];
  const all = mergeAllergenLists([EU_ALLERGENS.entries, own]);

  it('stays a valid list, the pack code relabelled and kept', () => {
    expect(allergenListIssues(all)).toEqual([]);
    expect(all.find((e) => e.code === 'mustard')).toMatchObject({
      labels: { en: 'Mustard', bn: 'সরিষা' },
      gs1: 'BM',
    });
  });

  it('matches a code of its own flat, and a narrower code against the regulated one', () => {
    expect(
      matchAllergiesIn(all, ['buckwheat'], { contains: ['buckwheat'], mayContain: [] }).contains,
    ).toEqual(['buckwheat']);
    expect(
      matchAllergiesIn(all, ['milk'], { contains: ['goat-milk'], mayContain: [] }).contains,
    ).toEqual(['goat-milk']);
    expect(
      matchAllergiesIn(all, ['goat-milk'], { contains: ['milk'], mayContain: [] }).contains,
    ).toEqual(['milk']);
  });
});
