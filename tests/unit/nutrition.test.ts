/**
 * Nutrients are stated per 100 g; a quantity's share scales them by its grams, and a recipe's are the sum of its
 * ingredients' shares, rounded once to a tenth.
 */
import { describe, expect, it } from 'vitest';
import {
  type Nutrients,
  nutrientsFor,
  nutritionIssues,
  per100g,
  sumNutrients,
} from '../../src/food/nutrition.js';

const cheddar: Nutrients = {
  energyKcal: 403,
  proteinG: 25,
  fatG: 33,
  carbohydrateG: 1.3,
  saltG: 1.8,
};
const bun: Nutrients = { energyKcal: 270, proteinG: 9, fatG: 4, carbohydrateG: 50 };

describe('nutrients', () => {
  it('scale a per-100 g statement to a quantity in grams', () => {
    expect(nutrientsFor(cheddar, 20)).toEqual({
      energyKcal: 80.6,
      proteinG: 5,
      fatG: 6.6,
      carbohydrateG: 0.3,
      saltG: 0.4,
    });
  });

  it('sum shares, keeping an optional nutrient only when every share states it', () => {
    expect(sumNutrients([nutrientsFor(cheddar, 20), nutrientsFor(bun, 80)])).toEqual({
      energyKcal: 296.6,
      proteinG: 12.2,
      fatG: 9.8,
      carbohydrateG: 40.3,
    });
  });

  it('restate a total as per 100 g of the whole', () => {
    expect(
      per100g({ energyKcal: 296.6, proteinG: 12.2, fatG: 9.8, carbohydrateG: 40.3 }, 100),
    ).toEqual({
      energyKcal: 296.6,
      proteinG: 12.2,
      fatG: 9.8,
      carbohydrateG: 40.3,
    });
    expect(
      per100g({ energyKcal: 50, proteinG: 1, fatG: 0, carbohydrateG: 10 }, 200).energyKcal,
    ).toBe(25);
  });

  it('name a negative or non-finite value, and a statement over 100 g per 100 g', () => {
    expect(nutritionIssues({ energyKcal: -1, proteinG: 30, fatG: 60, carbohydrateG: 50 })).toEqual([
      'energyKcal is not a finite amount of at least zero',
      'protein, fat and carbohydrate weigh more than 100 g per 100 g',
    ]);
    expect(
      nutritionIssues({ energyKcal: 10, proteinG: Number.NaN, fatG: 1, carbohydrateG: 1 }),
    ).toEqual(['proteinG is not a finite amount of at least zero']);
    expect(nutritionIssues(cheddar)).toEqual([]);
  });
});
