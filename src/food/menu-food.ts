/**
 * What a menu shows of a food's facts: the allergens it states, flagged incomplete when an ingredient stated none, and
 * its energy in whole kilocalories, approximate when derived from a recipe. Allergens show only while the operator's
 * allergen list is on. One projection for every menu: storefront, till tile, admin list.
 */
import type { AllergenFacts, AllergenList } from './allergens.js';
import { allergenLabel } from './allergens.js';
import type { Nutrients } from './nutrition.js';

/** The facts a food may carry (structurally the catalog's `FoodFacts`). */
export interface MenuFoodInput {
  allergens?: AllergenFacts | undefined;
  nutrition?:
    | {
        per100g: Nutrients;
        perServing?: Nutrients | undefined;
        servingGrams?: number | undefined;
        source: 'derived' | 'declared';
      }
    | undefined;
}

export interface MenuFood {
  /** `complete: false`: an ingredient stated no allergens, so the food may hold more than it lists. */
  allergens?: { contains: string[]; mayContain: string[]; complete: boolean };
  /** Whole kilocalories; `approximate` when derived from a recipe's ingredient facts. */
  energy?: {
    kcalPer100g: number;
    kcalPerServing?: number;
    servingGrams?: number;
    approximate: boolean;
  };
}

/** The menu's view of a food; `null` when it shows nothing. */
export function menuFood(
  food: MenuFoodInput | undefined,
  opts: { allergensOn: boolean },
): MenuFood | null {
  const a = opts.allergensOn ? food?.allergens : undefined;
  const n = food?.nutrition;
  const out: MenuFood = {
    ...(a
      ? {
          allergens: {
            contains: [...a.contains],
            mayContain: [...a.mayContain],
            complete: !a.unknownFrom?.length,
          },
        }
      : {}),
    ...(n
      ? {
          energy: {
            kcalPer100g: Math.round(n.per100g.energyKcal),
            ...(n.perServing ? { kcalPerServing: Math.round(n.perServing.energyKcal) } : {}),
            ...(n.servingGrams ? { servingGrams: Math.round(n.servingGrams) } : {}),
            approximate: n.source === 'derived',
          },
        }
      : {}),
  };
  return out.allergens || out.energy ? out : null;
}

/** One badge a menu draws; the screen phrases it ("May contain Peanut", "~455 kcal"). */
export type MenuBadge =
  | { kind: 'contains' | 'may-contain'; code: string; label: string }
  | { kind: 'incomplete' }
  | { kind: 'energy'; kcal: number; per: 'serving' | '100g'; approximate: boolean };

/** A menu's badges, allergens labelled in `locale`: contains, then may contain, then incomplete, then energy (per serving when known). */
export function menuBadges(menu: MenuFood | null, list: AllergenList, locale: string): MenuBadge[] {
  if (!menu) return [];
  const a = menu.allergens;
  const e = menu.energy;
  const allergen =
    (kind: 'contains' | 'may-contain') =>
    (code: string): MenuBadge => ({ kind, code, label: allergenLabel(list, code, locale) });
  return [
    ...(a ? a.contains.map(allergen('contains')) : []),
    ...(a ? a.mayContain.map(allergen('may-contain')) : []),
    ...(a && !a.complete ? [{ kind: 'incomplete' as const }] : []),
    ...(e
      ? [
          {
            kind: 'energy' as const,
            kcal: e.kcalPerServing ?? e.kcalPer100g,
            per: e.kcalPerServing === undefined ? ('100g' as const) : ('serving' as const),
            approximate: e.approximate,
          },
        ]
      : []),
  ];
}
