/**
 * A menu shows allergens only while the operator's list is on, flags them incomplete when an ingredient stated none,
 * and energy in whole kilocalories, approximate when derived; badges label allergens in the asked language.
 */
import { describe, expect, it } from 'vitest';
import { menuBadges, menuFood } from '../../src/food/menu-food.js';

const per100g = { energyKcal: 151.6, proteinG: 5, fatG: 6, carbohydrateG: 20 };
const LIST = [
  { code: 'milk', labels: { en: 'Milk', bn: 'দুধ' } },
  { code: 'peanut', labels: { en: 'Peanut' } },
];

describe('menuFood', () => {
  it('shows allergens while the list is on, incomplete when an ingredient stated none', () => {
    const food = {
      allergens: {
        contains: ['milk'],
        mayContain: ['peanut'],
        source: 'derived' as const,
        unknownFrom: ['ghee'],
      },
    };
    expect(menuFood(food, { allergensOn: true })).toEqual({
      allergens: { contains: ['milk'], mayContain: ['peanut'], complete: false },
    });
    expect(
      menuFood(
        { allergens: { contains: [], mayContain: [], source: 'declared' } },
        { allergensOn: true },
      )?.allergens?.complete,
    ).toBe(true);
    expect(menuFood(food, { allergensOn: false })).toBeNull();
  });

  it('shows energy in whole kilocalories, approximate when derived, exact when declared', () => {
    const derived = {
      nutrition: {
        per100g,
        perServing: { ...per100g, energyKcal: 454.8 },
        servingGrams: 300,
        source: 'derived' as const,
      },
    };
    expect(menuFood(derived, { allergensOn: false })).toEqual({
      energy: { kcalPer100g: 152, kcalPerServing: 455, servingGrams: 300, approximate: true },
    });
    expect(
      menuFood({ nutrition: { per100g, source: 'declared' } }, { allergensOn: false }),
    ).toEqual({ energy: { kcalPer100g: 152, approximate: false } });
  });

  it('a food stating neither shows nothing', () => {
    expect(menuFood(undefined, { allergensOn: true })).toBeNull();
    expect(menuFood({}, { allergensOn: true })).toBeNull();
  });
});

describe('menuBadges', () => {
  it('contains, may contain, incomplete, then energy per serving; allergens in the asked language', () => {
    const menu = {
      allergens: { contains: ['milk'], mayContain: ['peanut'], complete: false },
      energy: { kcalPer100g: 152, kcalPerServing: 455, approximate: true },
    };
    expect(menuBadges(menu, LIST, 'bn')).toEqual([
      { kind: 'contains', code: 'milk', label: 'দুধ' },
      { kind: 'may-contain', code: 'peanut', label: 'Peanut' },
      { kind: 'incomplete' },
      { kind: 'energy', kcal: 455, per: 'serving', approximate: true },
    ]);
    expect(menuBadges({ energy: { kcalPer100g: 152, approximate: false } }, LIST, 'en')).toEqual([
      { kind: 'energy', kcal: 152, per: '100g', approximate: false },
    ]);
    expect(menuBadges(null, LIST, 'en')).toEqual([]);
  });
});
