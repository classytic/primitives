/**
 * An allergen list is the operator's codes, each labelled per locale; food states what it contains and what it may
 * contain from that list, and a guest's declared allergies match against both. Merging never removes a code.
 */
import { describe, expect, it } from 'vitest';
import {
  type AllergenList,
  allergenLabel,
  allergenListIssues,
  broaderAllergenCodes,
  codesOutsideList,
  matchAllergies,
  matchAllergiesIn,
  mergeAllergenFacts,
  mergeAllergenLists,
  normalizeAllergenFacts,
} from '../../src/food/allergens.js';

const list: AllergenList = [
  { code: 'peanut', labels: { en: 'Peanut', bn: 'চিনাবাদাম' } },
  { code: 'milk', labels: { en: 'Milk' } },
  { code: 'sesame', labels: { en: 'Sesame' } },
];

describe('an allergen list', () => {
  it('is valid with lowercase codes, each labelled once', () => {
    expect(allergenListIssues(list)).toEqual([]);
  });

  it('names a bad code, a repeated code and an entry with no label', () => {
    expect(
      allergenListIssues([
        { code: 'Peanut', labels: { en: 'Peanut' } },
        { code: 'milk', labels: { en: 'Milk' } },
        { code: 'milk', labels: { en: 'Milk again' } },
        { code: 'egg', labels: {} },
      ]),
    ).toEqual(['invalid code "Peanut"', 'code "milk" listed twice', 'code "egg" has no label']);
  });

  it('names every code outside it, once each', () => {
    expect(codesOutsideList(list, ['peanut', 'gluten', 'gluten', 'shellfish'])).toEqual([
      'gluten',
      'shellfish',
    ]);
    expect(codesOutsideList(list, ['milk'])).toEqual([]);
  });

  it('labels a code in the asked locale, then English, then the first label, then the code itself', () => {
    expect(allergenLabel(list, 'peanut', 'bn')).toBe('চিনাবাদাম');
    expect(allergenLabel(list, 'milk', 'bn')).toBe('Milk');
    expect(allergenLabel([{ code: 'mustard', labels: { fr: 'Moutarde' } }], 'mustard', 'bn')).toBe(
      'Moutarde',
    );
    expect(allergenLabel(list, 'lupin', 'en')).toBe('lupin');
  });
});

describe('allergen facts', () => {
  it('sort and dedupe, and a code the food contains is not also "may contain"', () => {
    expect(
      normalizeAllergenFacts({
        contains: ['milk', 'peanut', 'milk'],
        mayContain: ['sesame', 'peanut'],
        source: 'declared',
      }),
    ).toEqual({
      contains: ['milk', 'peanut'],
      mayContain: ['sesame'],
      source: 'declared',
    });
  });

  it('keep the ingredients that stated nothing, sorted, so a derived set reads as a floor', () => {
    expect(
      normalizeAllergenFacts({
        contains: ['milk'],
        mayContain: [],
        source: 'derived',
        unknownFrom: ['sku-b', 'sku-a', 'sku-b'],
      }),
    ).toEqual({
      contains: ['milk'],
      mayContain: [],
      source: 'derived',
      unknownFrom: ['sku-a', 'sku-b'],
    });
    expect(
      normalizeAllergenFacts({ contains: [], mayContain: [], source: 'derived', unknownFrom: [] }),
    ).toEqual({ contains: [], mayContain: [], source: 'derived' });
  });

  it('merge as a union: a part never removes a code another part brings', () => {
    expect(
      mergeAllergenFacts([
        { contains: ['milk'], mayContain: ['sesame'] },
        { contains: [], mayContain: [] },
        { contains: ['sesame'], mayContain: ['peanut'] },
      ]),
    ).toEqual({ contains: ['milk', 'sesame'], mayContain: ['peanut'] });
  });

  it("match a guest's allergies against what the food contains and what it may contain", () => {
    const facts = { contains: ['milk'], mayContain: ['peanut'] };
    expect(matchAllergies(['peanut', 'milk', 'egg'], facts)).toEqual({
      contains: ['milk'],
      mayContain: ['peanut'],
    });
    expect(matchAllergies(['egg'], facts)).toEqual({ contains: [], mayContain: [] });
  });
});

const nested: AllergenList = [
  { code: 'tree-nut', labels: { en: 'Tree nuts' }, gs1: 'AN' },
  { code: 'cashew', labels: { en: 'Cashew' }, broader: ['tree-nut'], gs1: 'SC' },
  { code: 'almond', labels: { en: 'Almond' }, broader: ['tree-nut'], gs1: 'SA' },
  { code: 'wheat', labels: { en: 'Wheat' }, broader: ['gluten'] },
  { code: 'spelt', labels: { en: 'Spelt' }, broader: ['wheat'] },
  { code: 'milk', labels: { en: 'Milk' }, gs1: 'AM', cites: ['Annex II, point 7'] },
];

describe('broader codes, GS1 types and citations on a list', () => {
  it('are valid when each broader code is a code, each GS1 type is one and each citation says something', () => {
    expect(allergenListIssues(nested)).toEqual([]);
  });

  it('name a bad broader code, a code broader than itself, a bad GS1 type and an empty citation', () => {
    expect(
      allergenListIssues([
        { code: 'cashew', labels: { en: 'Cashew' }, broader: ['Tree nut'] },
        { code: 'milk', labels: { en: 'Milk' }, broader: ['milk'] },
        { code: 'egg', labels: { en: 'Egg' }, gs1: 'ae' },
        { code: 'soy', labels: { en: 'Soy' }, cites: [' '] },
      ]),
    ).toEqual([
      'code "cashew" names an invalid broader code "Tree nut"',
      'code "milk" is broader than itself',
      'code "egg" has an invalid GS1 allergen type "ae"',
      'code "soy" has an empty citation',
    ]);
  });

  it('name every code on a cycle of broader links', () => {
    expect(
      allergenListIssues([
        { code: 'a', labels: { en: 'A' }, broader: ['b'] },
        { code: 'b', labels: { en: 'B' }, broader: ['c'] },
        { code: 'c', labels: { en: 'C' }, broader: ['a'] },
        { code: 'd', labels: { en: 'D' }, broader: ['a'] },
      ]),
    ).toEqual([
      'code "a" is broader than itself',
      'code "b" is broader than itself',
      'code "c" is broader than itself',
    ]);
  });

  it('give every code a code is a kind of, through codes off the list too', () => {
    expect(broaderAllergenCodes(nested, 'spelt')).toEqual(['gluten', 'wheat']);
    expect(broaderAllergenCodes(nested, 'milk')).toEqual([]);
    expect(broaderAllergenCodes(nested, 'unknown')).toEqual([]);
  });
});

describe('matching allergies across granularity', () => {
  it('matches an allergy to a group against a food stating a member', () => {
    expect(
      matchAllergiesIn(nested, ['tree-nut'], { contains: ['cashew'], mayContain: ['almond'] }),
    ).toEqual({
      contains: ['cashew'],
      mayContain: ['almond'],
    });
    expect(
      matchAllergiesIn(nested, ['gluten'], { contains: ['spelt'], mayContain: [] }).contains,
    ).toEqual(['spelt']);
  });

  it('matches an allergy to a member against a food stating only the group, which may be that member', () => {
    expect(
      matchAllergiesIn(nested, ['cashew'], { contains: ['tree-nut'], mayContain: [] }),
    ).toEqual({
      contains: ['tree-nut'],
      mayContain: [],
    });
  });

  it('never matches a sibling: an almond allergy against cashew, a spelt food against an oats allergy', () => {
    expect(matchAllergiesIn(nested, ['almond'], { contains: ['cashew'], mayContain: [] })).toEqual({
      contains: [],
      mayContain: [],
    });
    expect(
      matchAllergiesIn(nested, ['oats'], { contains: ['spelt'], mayContain: [] }).contains,
    ).toEqual([]);
  });

  it('agrees with matchAllergies on a flat list', () => {
    const facts = { contains: ['milk'], mayContain: ['peanut'] };
    expect(matchAllergiesIn(list, ['peanut', 'milk', 'egg'], facts)).toEqual(
      matchAllergies(['peanut', 'milk', 'egg'], facts),
    );
  });
});

describe('merging allergen lists', () => {
  it('keeps one entry per code: later labels win per locale, broader codes and citations unite', () => {
    expect(
      mergeAllergenLists([
        [
          {
            code: 'walnut',
            labels: { en: 'Walnuts', fr: 'Noix' },
            broader: ['tree-nut'],
            gs1: 'SW',
            cites: ['EU'],
          },
        ],
        [
          {
            code: 'walnut',
            labels: { en: 'Walnut' },
            broader: ['tree-nut'],
            gs1: 'SW',
            cites: ['US'],
          },
        ],
        [{ code: 'milk', labels: { bn: 'দুধ' } }],
      ]),
    ).toEqual([
      {
        code: 'walnut',
        labels: { en: 'Walnut', fr: 'Noix' },
        broader: ['tree-nut'],
        gs1: 'SW',
        cites: ['EU', 'US'],
      },
      { code: 'milk', labels: { bn: 'দুধ' } },
    ]);
  });

  it('refuses a code given two GS1 types', () => {
    expect(() =>
      mergeAllergenLists([
        [{ code: 'milk', labels: { en: 'Milk' }, gs1: 'AM' }],
        [{ code: 'milk', labels: { en: 'Milk' }, gs1: 'GOM' }],
      ]),
    ).toThrow('allergen "milk" has two GS1 allergen types: "AM" and "GOM"');
  });
});
