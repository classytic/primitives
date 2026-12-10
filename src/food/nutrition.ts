/**
 * Nutrients are stated per 100 g of an item. A quantity's share scales them by its grams; a recipe's nutrients are the
 * sum of its ingredients' shares. Each share and each total is rounded to a tenth. An optional nutrient survives a sum
 * only when every share states it, so a total never under-states by omission. Pinned by `tests/unit/nutrition.test.ts`.
 */

export interface Nutrients {
  readonly energyKcal: number;
  readonly proteinG: number;
  readonly fatG: number;
  readonly carbohydrateG: number;
  readonly saturatedFatG?: number;
  readonly sugarsG?: number;
  readonly fibreG?: number;
  readonly saltG?: number;
}

const REQUIRED = ['energyKcal', 'proteinG', 'fatG', 'carbohydrateG'] as const;
const OPTIONAL = ['saturatedFatG', 'sugarsG', 'fibreG', 'saltG'] as const;
const KEYS = [...REQUIRED, ...OPTIONAL] as const;
type Key = (typeof KEYS)[number];

const tenth = (value: number): number => Math.round(value * 10) / 10;

function build(read: (key: Key) => number | undefined): Nutrients {
  const out: Partial<Record<Key, number>> = {};
  for (const key of KEYS) {
    const value = read(key);
    if (value !== undefined) out[key] = tenth(value);
  }
  return out as Nutrients;
}

/** What a per-100 g statement gives in `grams` of the item. */
export function nutrientsFor(per100: Nutrients, grams: number): Nutrients {
  const factor = grams / 100;
  return build((key) => (per100[key] === undefined ? undefined : (per100[key] as number) * factor));
}

/** The sum of shares; an optional nutrient only when every share states it. */
export function sumNutrients(shares: readonly Nutrients[]): Nutrients {
  const optional = new Set<string>(OPTIONAL);
  return build((key) => {
    if (
      optional.has(key) &&
      (shares.length === 0 || shares.some((share) => share[key] === undefined))
    )
      return undefined;
    return shares.reduce((total, share) => total + (share[key] ?? 0), 0);
  });
}

/** A total over `grams` restated per 100 g. */
export function per100g(total: Nutrients, grams: number): Nutrients {
  return nutrientsFor(total, 10_000 / grams);
}

/** What is wrong with a per-100 g statement, one line per problem; empty when it is valid. */
export function nutritionIssues(per100: Nutrients): string[] {
  const issues: string[] = [];
  for (const key of KEYS) {
    const value = per100[key];
    if (value === undefined) continue;
    if (!Number.isFinite(value) || value < 0)
      issues.push(`${key} is not a finite amount of at least zero`);
  }
  const mass = per100.proteinG + per100.fatG + per100.carbohydrateG;
  if (Number.isFinite(mass) && mass > 100)
    issues.push('protein, fat and carbohydrate weigh more than 100 g per 100 g');
  return issues;
}
