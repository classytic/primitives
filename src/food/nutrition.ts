/**
 * Nutrients are stated per 100 g of an item. A quantity's share scales them by its grams; a recipe's nutrients are the
 * sum of its ingredients' shares. Each share and each total is rounded to a tenth. An optional nutrient survives a sum
 * only when every share states it, so a total never under-states by omission. Salt and sodium are one fact (salt =
 * sodium × 2.5); energy is stated in kcal only and kJ is derived. A nutrient with no named field is an `additional` row
 * keyed by a code from `./nutrient-codes`. Pinned by `tests/unit/nutrition.test.ts`.
 */
import {
  NAMED_NUTRIENT_CODES,
  NUTRIENT_UNIT_GRAMS,
  type NutrientUnit,
  nutrientCode,
} from './nutrient-codes.js';

/** An amount of a nutrient with no named field. */
export interface AdditionalNutrient {
  /** A code from `NUTRIENT_CODES`. */
  readonly code: string;
  readonly amount: number;
  /** One of the code's `units`. */
  readonly unit: NutrientUnit;
}

export interface Nutrients {
  readonly energyKcal: number;
  readonly proteinG: number;
  readonly fatG: number;
  readonly carbohydrateG: number;
  readonly saturatedFatG?: number;
  readonly sugarsG?: number;
  readonly fibreG?: number;
  readonly saltG?: number;
  /** The same fact as `saltG`; a sum reads either. */
  readonly sodiumMg?: number;
  readonly transFatG?: number;
  /** Part of `sugarsG`, never more. */
  readonly addedSugarsG?: number;
  readonly cholesterolMg?: number;
  /** Each code once, never a named field's code. */
  readonly additional?: readonly AdditionalNutrient[];
}

const REQUIRED = ['energyKcal', 'proteinG', 'fatG', 'carbohydrateG'] as const;
const OPTIONAL = [
  'saturatedFatG',
  'sugarsG',
  'fibreG',
  'saltG',
  'sodiumMg',
  'transFatG',
  'addedSugarsG',
  'cholesterolMg',
] as const;
const KEYS = [...REQUIRED, ...OPTIONAL] as const;
type Key = (typeof KEYS)[number];

/** Salt equivalent per gram of sodium: Regulation (EU) No 1169/2011, Annex I point 11. */
export const SALT_PER_SODIUM = 2.5;

/** Kilojoules per kilocalorie (the thermochemical calorie). */
export const KJ_PER_KCAL = 4.184;

/** Grams of salt `sodiumMg` milligrams of sodium make. */
export function saltFromSodiumMg(sodiumMg: number): number {
  return (sodiumMg * SALT_PER_SODIUM) / 1000;
}

/** Milligrams of sodium in `saltG` grams of salt. */
export function sodiumMgFromSalt(saltG: number): number {
  return (saltG * 1000) / SALT_PER_SODIUM;
}

/** The statement's salt in grams, from `saltG` or else `sodiumMg`. */
export function saltOf(n: Nutrients): number | undefined {
  return n.saltG ?? (n.sodiumMg === undefined ? undefined : saltFromSodiumMg(n.sodiumMg));
}

/** The statement's sodium in milligrams, from `sodiumMg` or else `saltG`. */
export function sodiumOf(n: Nutrients): number | undefined {
  return n.sodiumMg ?? (n.saltG === undefined ? undefined : sodiumMgFromSalt(n.saltG));
}

/** Energy in kilojoules, converted from the stated kilocalories and rounded to a tenth. */
export function energyKj(n: Pick<Nutrients, 'energyKcal'>): number {
  return tenth(n.energyKcal * KJ_PER_KCAL);
}

const tenth = (value: number): number => Math.round(value * 10) / 10;
/** Additional amounts round to a hundredth: a micronutrient in mg or µg is often under a tenth. */
const hundredth = (value: number): number => Math.round(value * 100) / 100;

/** How far a stated salt and a stated sodium may differ, in grams of salt, and still agree once each is rounded. */
const SALT_TOLERANCE_G = 0.1;

function build(
  read: (key: Key) => number | undefined,
  additional?: readonly AdditionalNutrient[],
): Nutrients {
  const out: Partial<Record<Key, number>> = {};
  for (const key of KEYS) {
    const value = read(key);
    if (value !== undefined) out[key] = tenth(value);
  }
  const rows = additional?.map((row) => ({ ...row, amount: hundredth(row.amount) }));
  return (rows === undefined ? out : { ...out, additional: rows }) as Nutrients;
}

/** What a per-100 g statement gives in `grams` of the item. */
export function nutrientsFor(per100: Nutrients, grams: number): Nutrients {
  const factor = grams / 100;
  return build(
    (key) => (per100[key] === undefined ? undefined : (per100[key] as number) * factor),
    per100.additional?.map((row) => ({ ...row, amount: row.amount * factor })),
  );
}

/** An additional row's amount in the code's first unit; `undefined` for an unknown code or unit. */
function inSumUnit(row: AdditionalNutrient): { unit: NutrientUnit; amount: number } | undefined {
  const known = nutrientCode(row.code);
  if (!known?.units.includes(row.unit)) return undefined;
  const unit = known.units[0];
  return { unit, amount: (row.amount * NUTRIENT_UNIT_GRAMS[row.unit]) / NUTRIENT_UNIT_GRAMS[unit] };
}

/** The additional rows every share states, summed in each code's first unit, in the first share's order; none: absent. */
function sumAdditional(shares: readonly Nutrients[]): AdditionalNutrient[] | undefined {
  if (shares.length === 0 || shares.every((share) => share.additional === undefined))
    return undefined;
  const [first, ...rest] = shares;
  const rows = (first?.additional ?? []).flatMap((row) => {
    const parts = [row, ...rest.map((share) => share.additional?.find((r) => r.code === row.code))];
    const amounts = parts.map((part) => (part ? inSumUnit(part) : undefined));
    if (amounts.some((a) => a === undefined)) return [];
    const unit = amounts[0]?.unit ?? row.unit;
    return [{ code: row.code, unit, amount: amounts.reduce((t, a) => t + (a?.amount ?? 0), 0) }];
  });
  return rows.length > 0 ? rows : undefined;
}

/**
 * The sum of shares; an optional nutrient only when every share states it. Salt and sodium: a share gives either from
 * whichever it states, and the total states each one some share stated.
 */
export function sumNutrients(shares: readonly Nutrients[]): Nutrients {
  const optional = new Set<string>(OPTIONAL);
  const readers: Partial<Record<Key, (share: Nutrients) => number | undefined>> = {
    saltG: saltOf,
    sodiumMg: sodiumOf,
  };
  return build((key) => {
    const read = readers[key] ?? ((share: Nutrients) => share[key]);
    if (!optional.has(key)) return shares.reduce((total, share) => total + (share[key] ?? 0), 0);
    if (shares.length === 0 || shares.every((share) => share[key] === undefined)) return undefined;
    if (shares.some((share) => read(share) === undefined)) return undefined;
    return shares.reduce((total, share) => total + (read(share) ?? 0), 0);
  }, sumAdditional(shares));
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
  const { addedSugarsG, sugarsG, transFatG, fatG, saltG, sodiumMg } = per100;
  if (addedSugarsG !== undefined && sugarsG !== undefined && addedSugarsG > sugarsG)
    issues.push('added sugars exceed sugars');
  if (transFatG !== undefined && transFatG > fatG) issues.push('trans fat exceeds fat');
  if (
    saltG !== undefined &&
    sodiumMg !== undefined &&
    Math.abs(saltG - saltFromSodiumMg(sodiumMg)) > SALT_TOLERANCE_G
  )
    issues.push('salt and sodium disagree (salt = sodium × 2.5)');
  for (const key of ['sodiumMg', 'transFatG', 'addedSugarsG', 'cholesterolMg'] as const) {
    const value = per100[key];
    if (value !== undefined && value * NAMED_UNIT_GRAMS[key] > 100)
      issues.push(`${key} weighs more than 100 g per 100 g`);
  }
  const rows = per100.additional ?? [];
  issues.push(...additionalNutrientIssues(rows));
  for (const row of rows)
    if (
      nutrientCode(row.code)?.units.includes(row.unit) &&
      row.amount * NUTRIENT_UNIT_GRAMS[row.unit] > 100
    )
      issues.push(`nutrient "${row.code}" weighs more than 100 g per 100 g`);
  return issues;
}

const NAMED_UNIT_GRAMS = {
  sodiumMg: 0.001,
  transFatG: 1,
  addedSugarsG: 1,
  cholesterolMg: 0.001,
} as const;

/** What is wrong with `additional` rows at any quantity (per 100 g or per serving), one line per problem. */
export function additionalNutrientIssues(rows: readonly AdditionalNutrient[]): string[] {
  const issues: string[] = [];
  const named = new Set<string>(Object.values(NAMED_NUTRIENT_CODES));
  const seen = new Set<string>();
  for (const row of rows) {
    const known = nutrientCode(row.code);
    if (named.has(row.code))
      issues.push(`nutrient "${row.code}" has a named field; state it there`);
    else if (!known) issues.push(`nutrient "${row.code}" is not a known nutrient code`);
    else if (!known.units.includes(row.unit))
      issues.push(
        `nutrient "${row.code}" is stated in ${known.units.join(' or ')}, not ${row.unit}`,
      );
    if (seen.has(row.code)) issues.push(`nutrient "${row.code}" is stated twice`);
    seen.add(row.code);
    if (!Number.isFinite(row.amount) || row.amount < 0)
      issues.push(`nutrient "${row.code}" is not a finite amount of at least zero`);
  }
  return issues;
}
