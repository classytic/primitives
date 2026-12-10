/**
 * Nutrient codes beyond the named `Nutrients` fields, as data: GS1 NutrientTypeCode values (INFOODS tagnames), each
 * with the units a statement may use, the first being the one a sum is stated in. A new nutrient is a row here.
 * Sources: `research/food/labelling-standards.md` in the commerce workspace. Pinned by `tests/unit/nutrition.test.ts`.
 */

export type NutrientUnit = 'g' | 'mg' | 'µg';

export interface NutrientCode {
  /** GS1 NutrientTypeCode (GDD code list `NutrientTypeCode`). */
  readonly code: string;
  readonly label: string;
  /** The units a statement may use; the first is the unit a sum is stated in. */
  readonly units: readonly [NutrientUnit, ...NutrientUnit[]];
}

/** Grams in one of each unit. */
export const NUTRIENT_UNIT_GRAMS: Readonly<Record<NutrientUnit, number>> = {
  g: 1,
  mg: 0.001,
  µg: 0.000_001,
};

const row = (code: string, label: string, unit: NutrientUnit): NutrientCode => ({
  code,
  label,
  units: [unit],
});

/** Units: Regulation (EU) No 1169/2011, Annex XIII Part A and Annex XV. */
export const NUTRIENT_CODES: readonly NutrientCode[] = [
  row('FAMSCIS', 'Monounsaturated fat', 'g'),
  row('FAPUCIS', 'Polyunsaturated fat', 'g'),
  row('POLYL', 'Polyols', 'g'),
  row('STARCH', 'Starch', 'g'),
  row('VITA-', 'Vitamin A', 'µg'),
  row('VITD-', 'Vitamin D', 'µg'),
  row('VITE-', 'Vitamin E', 'mg'),
  row('VITK', 'Vitamin K', 'µg'),
  row('VITC-', 'Vitamin C', 'mg'),
  row('THIA', 'Thiamin', 'mg'),
  row('RIBF', 'Riboflavin', 'mg'),
  row('NIA', 'Niacin', 'mg'),
  row('VITB6-', 'Vitamin B6', 'mg'),
  row('FOLDFE', 'Folic acid', 'µg'),
  row('VITB12', 'Vitamin B12', 'µg'),
  row('BIOT', 'Biotin', 'µg'),
  row('PANTAC', 'Pantothenic acid', 'mg'),
  row('K', 'Potassium', 'mg'),
  row('CLD', 'Chloride', 'mg'),
  row('CA', 'Calcium', 'mg'),
  row('P', 'Phosphorus', 'mg'),
  row('MG', 'Magnesium', 'mg'),
  row('FE', 'Iron', 'mg'),
  row('ZN', 'Zinc', 'mg'),
  row('CU', 'Copper', 'mg'),
  row('MN', 'Manganese', 'mg'),
  row('FD', 'Fluoride', 'mg'),
  row('SE', 'Selenium', 'µg'),
  row('CR', 'Chromium', 'µg'),
  row('MO', 'Molybdenum', 'µg'),
  row('ID', 'Iodine', 'µg'),
];

/** The GS1 NutrientTypeCode of each named `Nutrients` field; an `additional` row never repeats one. */
export const NAMED_NUTRIENT_CODES = {
  energyKcal: 'ENER-',
  proteinG: 'PRO-',
  fatG: 'FAT',
  carbohydrateG: 'CHOAVL',
  saturatedFatG: 'FASAT',
  sugarsG: 'SUGAR-',
  fibreG: 'FIBTG',
  saltG: 'SALTEQ',
  sodiumMg: 'NA',
  transFatG: 'FATRN',
  addedSugarsG: 'SUGAD',
  cholesterolMg: 'CHOL-',
} as const;

/** The row for `code`, or `undefined` for a code not on the list. */
export function nutrientCode(code: string): NutrientCode | undefined {
  return NUTRIENT_CODES.find((row) => row.code === code);
}
