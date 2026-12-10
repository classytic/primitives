/**
 * An allergen list is the operator's codes, each labelled per locale; food states what it contains and what it may
 * contain from that list, and a guest's declared allergies match against both. Merging never removes a code.
 */
import { describe, expect, it } from 'vitest';
import {
  type AllergenList,
  allergenLabel,
  allergenListIssues,
  codesOutsideList,
  matchAllergies,
  mergeAllergenFacts,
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
