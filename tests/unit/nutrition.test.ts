/**
 * Nutrients are stated per 100 g; a quantity's share scales them by its grams, and a recipe's are the sum of its
 * ingredients' shares, rounded once to a tenth.
 */
import { describe, expect, it } from 'vitest';
import {
  NAMED_NUTRIENT_CODES,
  NUTRIENT_CODES,
  nutrientCode,
} from '../../src/food/nutrient-codes.js';
import {
  additionalNutrientIssues,
  energyKj,
  KJ_PER_KCAL,
  type Nutrients,
  nutrientsFor,
  nutritionIssues,
  per100g,
  SALT_PER_SODIUM,
  saltFromSodiumMg,
  saltOf,
  sodiumMgFromSalt,
  sodiumOf,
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

/** A US-labelled sauce: sodium in mg, trans fat, added sugars and cholesterol stated. */
const sauce: Nutrients = {
  energyKcal: 120,
  proteinG: 1,
  fatG: 8,
  carbohydrateG: 12,
  sugarsG: 10,
  addedSugarsG: 6,
  transFatG: 0.5,
  cholesterolMg: 15,
  sodiumMg: 800,
};

describe('US and ANZ panel nutrients', () => {
  it('scale sodium, trans fat, added sugars and cholesterol with the rest', () => {
    expect(nutrientsFor(sauce, 50)).toEqual({
      energyKcal: 60,
      proteinG: 0.5,
      fatG: 4,
      carbohydrateG: 6,
      sugarsG: 5,
      addedSugarsG: 3,
      transFatG: 0.3,
      cholesterolMg: 7.5,
      sodiumMg: 400,
    });
  });

  it('keep each in a sum only when every share states it', () => {
    const total = sumNutrients([
      nutrientsFor(sauce, 50),
      nutrientsFor({ ...sauce, cholesterolMg: undefined }, 50),
    ]);
    expect(total.transFatG).toBe(0.6);
    expect(total.cholesterolMg).toBeUndefined();
  });

  it('name added sugars over sugars and trans fat over fat', () => {
    expect(nutritionIssues({ ...sauce, addedSugarsG: 11 })).toEqual(['added sugars exceed sugars']);
    expect(nutritionIssues({ ...sauce, transFatG: 9 })).toEqual(['trans fat exceeds fat']);
    expect(nutritionIssues(sauce)).toEqual([]);
    expect(nutritionIssues({ ...sauce, cholesterolMg: -1 })).toEqual([
      'cholesterolMg is not a finite amount of at least zero',
    ]);
  });
});

describe('salt and sodium', () => {
  it('convert at salt = sodium x 2.5', () => {
    expect(SALT_PER_SODIUM).toBe(2.5);
    expect(saltFromSodiumMg(400)).toBe(1);
    expect(sodiumMgFromSalt(1.8)).toBe(720);
  });

  it('read from whichever the statement states, stated value first', () => {
    expect(saltOf(sauce)).toBe(2);
    expect(sodiumOf(cheddar)).toBe(720);
    expect(saltOf(bun)).toBeUndefined();
    expect(sodiumOf({ ...sauce, saltG: 3 })).toBe(800);
  });

  it('sum a recipe mixing a salt-labelled and a sodium-labelled ingredient into both', () => {
    const total = sumNutrients([nutrientsFor(cheddar, 100), nutrientsFor(sauce, 100)]);
    expect(total.saltG).toBe(3.8);
    expect(total.sodiumMg).toBe(1520);
  });

  it('state neither in a total when a share gives neither', () => {
    const total = sumNutrients([nutrientsFor(cheddar, 100), nutrientsFor(bun, 100)]);
    expect(total.saltG).toBeUndefined();
    expect(total.sodiumMg).toBeUndefined();
  });

  it('do not add sodium to a total no share stated sodium for', () => {
    expect('sodiumMg' in sumNutrients([cheddar, cheddar])).toBe(false);
  });

  it('flag a statement whose salt and sodium disagree', () => {
    expect(nutritionIssues({ ...cheddar, sodiumMg: 720 })).toEqual([]);
    expect(nutritionIssues({ ...cheddar, sodiumMg: 500 })).toEqual([
      'salt and sodium disagree (salt = sodium × 2.5)',
    ]);
  });
});

describe('energy in kilojoules', () => {
  it('is converted from the stated kilocalories at 4.184 and rounded to a tenth', () => {
    expect(KJ_PER_KCAL).toBe(4.184);
    expect(energyKj(cheddar)).toBe(1686.2);
    expect(energyKj({ energyKcal: 0 })).toBe(0);
  });

  it('is never stored: a statement carries no kilojoule field', () => {
    expect(Object.keys(nutrientsFor(cheddar, 100)).some((key) => /kj/i.test(key))).toBe(false);
  });
});

/** Fortified flour: iron and calcium in mg, folic acid in µg. */
const flour: Nutrients = {
  energyKcal: 364,
  proteinG: 10,
  fatG: 1,
  carbohydrateG: 76,
  additional: [
    { code: 'FE', amount: 4.4, unit: 'mg' },
    { code: 'CA', amount: 150, unit: 'mg' },
    { code: 'FOLDFE', amount: 154, unit: 'µg' },
  ],
};

describe('additional nutrients', () => {
  it('ship as data: each code once, none repeating a named field, every unit known', () => {
    const codes = NUTRIENT_CODES.map((row) => row.code);
    expect(new Set(codes).size).toBe(codes.length);
    const named = new Set<string>(Object.values(NAMED_NUTRIENT_CODES));
    expect(codes.filter((code) => named.has(code))).toEqual([]);
    expect(nutrientCode('VITC-')?.units).toEqual(['mg']);
    expect(nutrientCode('NOPE')).toBeUndefined();
  });

  it('scale with the quantity, rounded to a hundredth', () => {
    expect(nutrientsFor(flour, 30).additional).toEqual([
      { code: 'FE', amount: 1.32, unit: 'mg' },
      { code: 'CA', amount: 45, unit: 'mg' },
      { code: 'FOLDFE', amount: 46.2, unit: 'µg' },
    ]);
  });

  it('sum only the codes every share states, in the code unit', () => {
    const other: Nutrients = {
      ...bun,
      additional: [
        { code: 'FE', amount: 1, unit: 'mg' },
        { code: 'VITC-', amount: 3, unit: 'mg' },
      ],
    };
    expect(sumNutrients([flour, other]).additional).toEqual([
      { code: 'FE', amount: 5.4, unit: 'mg' },
    ]);
    expect(sumNutrients([flour, bun])).not.toHaveProperty('additional');
    expect(sumNutrients([cheddar, bun])).not.toHaveProperty('additional');
  });

  it('name an unknown code, a wrong unit, a repeated code, a named field, a bad amount and an impossible weight', () => {
    const at = (rows: Nutrients['additional']) => nutritionIssues({ ...bun, additional: rows });
    expect(at(flour.additional)).toEqual([]);
    expect(at([{ code: 'XYZ', amount: 1, unit: 'mg' }])).toEqual([
      'nutrient "XYZ" is not a known nutrient code',
    ]);
    expect(at([{ code: 'FE', amount: 1, unit: 'µg' }])).toEqual([
      'nutrient "FE" is stated in mg, not µg',
    ]);
    expect(
      at([
        { code: 'FE', amount: 1, unit: 'mg' },
        { code: 'FE', amount: 2, unit: 'mg' },
      ]),
    ).toEqual(['nutrient "FE" is stated twice']);
    expect(at([{ code: 'NA', amount: 400, unit: 'mg' }])).toEqual([
      'nutrient "NA" has a named field; state it there',
    ]);
    expect(at([{ code: 'CA', amount: -1, unit: 'mg' }])).toEqual([
      'nutrient "CA" is not a finite amount of at least zero',
    ]);
    expect(at([{ code: 'K', amount: 100_001, unit: 'mg' }])).toEqual([
      'nutrient "K" weighs more than 100 g per 100 g',
    ]);
  });

  it('check rows at any quantity without the per-100 g weight bound, for a per-serving statement', () => {
    expect(additionalNutrientIssues([{ code: 'K', amount: 150_000, unit: 'mg' }])).toEqual([]);
    expect(additionalNutrientIssues([{ code: 'XYZ', amount: 1, unit: 'mg' }])).toEqual([
      'nutrient "XYZ" is not a known nutrient code',
    ]);
  });

  it('name a named panel nutrient over 100 g per 100 g in its own unit', () => {
    expect(nutritionIssues({ ...bun, sodiumMg: 100_000 })).toEqual([]);
    expect(nutritionIssues({ ...bun, sodiumMg: 100_001 })).toEqual([
      'sodiumMg weighs more than 100 g per 100 g',
    ]);
  });
});
