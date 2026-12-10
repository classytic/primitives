/**
 * Regulated allergen lists as data: EU, US and Australia–New Zealand. One code per real allergen across every list, its
 * GS1 AllergenTypeCode and its `broader` links held once in `ALLERGEN_CODES`; a list adds only labels and citations.
 * Sources and modelling choices: `research/food/labelling-standards.md` in the commerce workspace. Pinned by
 * `tests/unit/allergen-lists.test.ts`.
 */
import type { AllergenEntry, AllergenList } from './allergens.js';

export interface AllergenCode {
  /** GS1 AllergenTypeCode (GDD code list `AllergenTypeCode`). */
  readonly gs1: string;
  readonly broader?: readonly string[];
}

/** Every code a regulated list uses. A walnut code is the genus `Juglans`, as GS1 `SW` is. */
export const ALLERGEN_CODES = {
  gluten: { gs1: 'AW' },
  wheat: { gs1: 'UW', broader: ['gluten'] },
  spelt: { gs1: 'GS', broader: ['wheat'] },
  khorasan: { gs1: 'GK', broader: ['wheat'] },
  rye: { gs1: 'NR', broader: ['gluten'] },
  barley: { gs1: 'GB', broader: ['gluten'] },
  oats: { gs1: 'GO', broader: ['gluten'] },
  crustacean: { gs1: 'AC' },
  mollusc: { gs1: 'UM' },
  egg: { gs1: 'AE' },
  fish: { gs1: 'AF' },
  peanut: { gs1: 'AP' },
  soy: { gs1: 'AY' },
  milk: { gs1: 'AM' },
  'tree-nut': { gs1: 'AN' },
  almond: { gs1: 'SA', broader: ['tree-nut'] },
  hazelnut: { gs1: 'SH', broader: ['tree-nut'] },
  walnut: { gs1: 'SW', broader: ['tree-nut'] },
  'black-walnut': { gs1: 'SW', broader: ['walnut'] },
  'california-walnut': { gs1: 'SW', broader: ['walnut'] },
  heartnut: { gs1: 'SW', broader: ['walnut'] },
  cashew: { gs1: 'SC', broader: ['tree-nut'] },
  pecan: { gs1: 'SP', broader: ['tree-nut'] },
  'brazil-nut': { gs1: 'SR', broader: ['tree-nut'] },
  pistachio: { gs1: 'ST', broader: ['tree-nut'] },
  macadamia: { gs1: 'SM', broader: ['tree-nut'] },
  'pine-nut': { gs1: 'PN', broader: ['tree-nut'] },
  celery: { gs1: 'BC' },
  mustard: { gs1: 'BM' },
  sesame: { gs1: 'AS' },
  sulphites: { gs1: 'AU' },
  lupin: { gs1: 'NL' },
} as const satisfies Record<string, AllergenCode>;

export type RegulatedAllergenCode = keyof typeof ALLERGEN_CODES;

export interface RegulatedAllergenList {
  readonly id: 'eu' | 'us' | 'anz';
  readonly instrument: string;
  /** The primary text the entries cite. */
  readonly url: string;
  /** ISO date the list as stated here applies from. */
  readonly inForceFrom: string;
  readonly entries: AllergenList;
}

function entry(code: RegulatedAllergenCode, label: string, cite: string): AllergenEntry {
  const known: AllergenCode = ALLERGEN_CODES[code];
  return {
    code,
    labels: { en: label },
    ...(known.broader ? { broader: [...known.broader] } : {}),
    gs1: known.gs1,
    cites: [cite],
  };
}

const EU = 'Regulation (EU) No 1169/2011, Annex II';
const eu = (point: number) => `${EU}, point ${point}`;

/** Annex II's 14 points; point 1 and point 8 also list the cereals and nuts they name. */
export const EU_ALLERGENS: RegulatedAllergenList = {
  id: 'eu',
  instrument: `${EU}, as amended by Delegated Regulation (EU) No 78/2014`,
  url: 'https://eur-lex.europa.eu/eli/reg/2011/1169/oj',
  inForceFrom: '2014-12-13',
  entries: [
    entry('gluten', 'Cereals containing gluten', eu(1)),
    entry('wheat', 'Wheat', eu(1)),
    entry('spelt', 'Spelt', eu(1)),
    entry('khorasan', 'Khorasan wheat', eu(1)),
    entry('rye', 'Rye', eu(1)),
    entry('barley', 'Barley', eu(1)),
    entry('oats', 'Oats', eu(1)),
    entry('crustacean', 'Crustaceans', eu(2)),
    entry('egg', 'Eggs', eu(3)),
    entry('fish', 'Fish', eu(4)),
    entry('peanut', 'Peanuts', eu(5)),
    entry('soy', 'Soybeans', eu(6)),
    entry('milk', 'Milk', eu(7)),
    entry('tree-nut', 'Nuts', eu(8)),
    entry('almond', 'Almonds', eu(8)),
    entry('hazelnut', 'Hazelnuts', eu(8)),
    entry('walnut', 'Walnuts', eu(8)),
    entry('cashew', 'Cashews', eu(8)),
    entry('pecan', 'Pecan nuts', eu(8)),
    entry('brazil-nut', 'Brazil nuts', eu(8)),
    entry('pistachio', 'Pistachio nuts', eu(8)),
    entry('macadamia', 'Macadamia or Queensland nuts', eu(8)),
    entry('celery', 'Celery', eu(9)),
    entry('mustard', 'Mustard', eu(10)),
    entry('sesame', 'Sesame seeds', eu(11)),
    entry('sulphites', 'Sulphur dioxide and sulphites', eu(12)),
    entry('lupin', 'Lupin', eu(13)),
    entry('mollusc', 'Molluscs', eu(14)),
  ],
};

const US = 'FD&C Act section 201(qq) (21 U.S.C. 321(qq))';
const US_NUTS =
  'FDA, Questions and Answers Regarding Food Allergens (Edition 5), January 2025, Table 1';

/** The nine major food allergens, sesame included; tree nuts are FDA's Table 1. */
export const US_ALLERGENS: RegulatedAllergenList = {
  id: 'us',
  instrument: `${US}, as amended by the FASTER Act (Public Law 117-11)`,
  url: 'https://www.fda.gov/media/117410/download',
  inForceFrom: '2023-01-01',
  entries: [
    entry('milk', 'Milk', US),
    entry('egg', 'Eggs', US),
    entry('fish', 'Fish', US),
    entry('crustacean', 'Crustacean shellfish', US),
    entry('tree-nut', 'Tree nuts', US),
    entry('almond', 'Almond', US_NUTS),
    entry('black-walnut', 'Black walnut', US_NUTS),
    entry('brazil-nut', 'Brazil nut', US_NUTS),
    entry('california-walnut', 'California walnut', US_NUTS),
    entry('cashew', 'Cashew', US_NUTS),
    entry('hazelnut', 'Filbert/Hazelnut', US_NUTS),
    entry('heartnut', 'Heartnut/Japanese walnut', US_NUTS),
    entry('macadamia', 'Macadamia nut/Bush nut', US_NUTS),
    entry('pecan', 'Pecan', US_NUTS),
    entry('pine-nut', 'Pine nut/Pinon nut', US_NUTS),
    entry('pistachio', 'Pistachio', US_NUTS),
    entry('walnut', 'Walnut (English, Persian)', US_NUTS),
    entry('peanut', 'Peanuts', US),
    entry('wheat', 'Wheat', US),
    entry('soy', 'Soybeans', US),
    entry('sesame', 'Sesame', `${US}; FASTER Act section 2`),
  ],
};

const ANZ = 'Australia New Zealand Food Standards Code, Schedule 9, section S9-3';
const anz = (item: number) => `${ANZ}, item ${item}`;

/** Plain English allergen labelling: the required names of section S9-3. */
export const ANZ_ALLERGENS: RegulatedAllergenList = {
  id: 'anz',
  instrument: `${ANZ}, with Standard 1.2.3 Division 3`,
  url: 'https://www.foodstandards.gov.au/business/labelling/allergen-labelling',
  inForceFrom: '2024-02-25',
  entries: [
    entry('sulphites', 'sulphites', anz(1)),
    entry('gluten', 'gluten', anz(2)),
    entry('barley', 'barley', anz(2)),
    entry('oats', 'oats', anz(2)),
    entry('rye', 'rye', anz(2)),
    entry('wheat', 'wheat', anz(3)),
    entry('almond', 'almond', anz(4)),
    entry('brazil-nut', 'Brazil nut', anz(4)),
    entry('cashew', 'cashew', anz(4)),
    entry('hazelnut', 'hazelnut', anz(4)),
    entry('macadamia', 'macadamia', anz(4)),
    entry('pecan', 'pecan', anz(4)),
    entry('pine-nut', 'pine nut', anz(4)),
    entry('pistachio', 'pistachio', anz(4)),
    entry('walnut', 'walnut', anz(4)),
    entry('crustacean', 'crustacean', anz(5)),
    entry('egg', 'egg', anz(6)),
    entry('fish', 'fish', anz(7)),
    entry('lupin', 'lupin', anz(8)),
    entry('milk', 'milk', anz(9)),
    entry('mollusc', 'mollusc', anz(10)),
    entry('peanut', 'peanut', anz(11)),
    entry('sesame', 'sesame', anz(12)),
    entry('soy', 'soy', anz(13)),
  ],
};

export const REGULATED_ALLERGEN_LISTS: readonly RegulatedAllergenList[] = [
  EU_ALLERGENS,
  US_ALLERGENS,
  ANZ_ALLERGENS,
];

/**
 * The code a GS1 AllergenTypeCode names: the broadest code carrying it (`SW` is `walnut`, not `black-walnut`), or
 * `undefined` for a type no regulated list uses.
 */
export function allergenCodeForGs1(gs1: string): RegulatedAllergenCode | undefined {
  const table: Readonly<Record<string, AllergenCode>> = ALLERGEN_CODES;
  return (Object.keys(ALLERGEN_CODES) as RegulatedAllergenCode[]).find(
    (code) =>
      table[code]?.gs1 === gs1 &&
      !(table[code]?.broader ?? []).some((broader) => table[broader]?.gs1 === gs1),
  );
}
