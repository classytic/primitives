/**
 * An allergen list is an operator's vocabulary of allergen codes, each labelled per locale; food states what it
 * `contains` and what it `mayContain` from that list, and a guest's declared allergies match against both. A code may
 * name broader codes (`cashew` is a `tree-nut`), so an allergy and a food stated at different granularity still meet
 * (`matchAllergiesIn`). Regulated sets ship as data in `./allergen-lists`; the operator adds codes. Merging is a union,
 * so no part ever removes a code another part brings. Pinned by `tests/unit/allergens.test.ts`.
 */

/** A lowercase code: a letter, then letters, digits or hyphens, at most 40. */
export const ALLERGEN_CODE_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;

/** A GS1 AllergenTypeCode (`urn:gs1:gdd:cl:AllergenTypeCode`): two or three capitals or digits, a capital first. */
export const GS1_ALLERGEN_TYPE_PATTERN = /^[A-Z][A-Z0-9]{1,2}$/;

export interface AllergenEntry {
  readonly code: string;
  /** The label per locale tag (`en`, `bn`, …); at least one. */
  readonly labels: Readonly<Record<string, string>>;
  /** The codes this one is a kind of (`spelt` → `wheat`); they need not be on the same list. */
  readonly broader?: readonly string[];
  /** The GS1 AllergenTypeCode a GDSN or GS1 Web Vocabulary feed carries for this code (`AM` for `milk`). */
  readonly gs1?: string;
  /** Where a regulated entry comes from: instrument and section, one string each. */
  readonly cites?: readonly string[];
}

export type AllergenList = readonly AllergenEntry[];

/** `derived`: computed from the recipe's ingredients; `declared`: stated by hand. */
export type AllergenSource = 'derived' | 'declared';

export interface AllergenSets {
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
}

export interface AllergenFacts extends AllergenSets {
  readonly source: AllergenSource;
  /**
   * Derived facts only: the ingredients that state no allergens, so the sets are a floor, never "free of". Absent or
   * empty: every ingredient stated its allergens.
   */
  readonly unknownFrom?: readonly string[];
}

export function isAllergenCode(code: string): boolean {
  return ALLERGEN_CODE_PATTERN.test(code);
}

/** What is wrong with a list, one line per problem; empty when it is valid. */
export function allergenListIssues(list: AllergenList): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (!isAllergenCode(entry.code)) {
      issues.push(`invalid code "${entry.code}"`);
      continue;
    }
    if (seen.has(entry.code)) issues.push(`code "${entry.code}" listed twice`);
    seen.add(entry.code);
    if (!Object.values(entry.labels).some((label) => label.trim() !== ''))
      issues.push(`code "${entry.code}" has no label`);
    for (const broader of entry.broader ?? []) {
      if (!isAllergenCode(broader))
        issues.push(`code "${entry.code}" names an invalid broader code "${broader}"`);
      else if (broader === entry.code) issues.push(`code "${entry.code}" is broader than itself`);
    }
    if (entry.gs1 !== undefined && !GS1_ALLERGEN_TYPE_PATTERN.test(entry.gs1))
      issues.push(`code "${entry.code}" has an invalid GS1 allergen type "${entry.gs1}"`);
    if (entry.cites?.some((cite) => cite.trim() === ''))
      issues.push(`code "${entry.code}" has an empty citation`);
  }
  for (const code of broaderCycle(list)) issues.push(`code "${code}" is broader than itself`);
  return issues;
}

/** The codes on a cycle of `broader` links longer than one step, once each. */
function broaderCycle(list: AllergenList): string[] {
  const links = broaderLinks(list);
  const onCycle = new Set<string>();
  for (const start of links.keys()) {
    const seen = new Set<string>();
    const stack = [...(links.get(start) ?? [])].filter((code) => code !== start);
    while (stack.length > 0) {
      const code = stack.pop() as string;
      if (code === start) {
        onCycle.add(start);
        break;
      }
      if (seen.has(code)) continue;
      seen.add(code);
      stack.push(...(links.get(code) ?? []));
    }
  }
  return [...onCycle];
}

function broaderLinks(list: AllergenList): Map<string, readonly string[]> {
  const links = new Map<string, string[]>();
  for (const entry of list)
    links.set(entry.code, [...(links.get(entry.code) ?? []), ...(entry.broader ?? [])]);
  return links;
}

/** Every code `code` is a kind of, through `broader` links on the list, sorted; never `code` itself. */
export function broaderAllergenCodes(list: AllergenList, code: string): string[] {
  const links = broaderLinks(list);
  const out = new Set<string>();
  const stack = [...(links.get(code) ?? [])];
  while (stack.length > 0) {
    const next = stack.pop() as string;
    if (next === code || out.has(next)) continue;
    out.add(next);
    stack.push(...(links.get(next) ?? []));
  }
  return [...out].sort();
}

/**
 * The lists as one: an entry per code, in first-seen order. Labels merge per locale with a later list winning, so an
 * operator's list relabels a pack's code; `broader` and `cites` are unions. A code given two different GS1 types throws.
 */
export function mergeAllergenLists(lists: readonly AllergenList[]): AllergenEntry[] {
  const byCode = new Map<string, AllergenEntry>();
  for (const entry of lists.flat()) {
    const held = byCode.get(entry.code);
    if (held?.gs1 !== undefined && entry.gs1 !== undefined && held.gs1 !== entry.gs1)
      throw new Error(
        `allergen "${entry.code}" has two GS1 allergen types: "${held.gs1}" and "${entry.gs1}"`,
      );
    const broader = [...new Set([...(held?.broader ?? []), ...(entry.broader ?? [])])];
    const cites = [...new Set([...(held?.cites ?? []), ...(entry.cites ?? [])])];
    const gs1 = held?.gs1 ?? entry.gs1;
    byCode.set(entry.code, {
      code: entry.code,
      labels: { ...held?.labels, ...entry.labels },
      ...(broader.length > 0 ? { broader } : {}),
      ...(gs1 !== undefined ? { gs1 } : {}),
      ...(cites.length > 0 ? { cites } : {}),
    });
  }
  return [...byCode.values()];
}

/** The codes not on the list, once each, in the order given. */
export function codesOutsideList(list: AllergenList, codes: readonly string[]): string[] {
  const known = new Set(list.map((entry) => entry.code));
  return [...new Set(codes)].filter((code) => !known.has(code));
}

/** The label in `locale`, else English, else the first label, else the code itself. */
export function allergenLabel(list: AllergenList, code: string, locale: string): string {
  const labels = list.find((entry) => entry.code === code)?.labels;
  if (!labels) return code;
  return labels[locale] ?? labels['en'] ?? Object.values(labels)[0] ?? code;
}

const sorted = (codes: Iterable<string>): string[] => [...new Set(codes)].sort();

/** Sorted and deduplicated; a code the food contains is not also listed as "may contain". */
export function normalizeAllergenFacts(facts: AllergenFacts): AllergenFacts {
  const contains = sorted(facts.contains);
  const held = new Set(contains);
  const unknownFrom = sorted(facts.unknownFrom ?? []);
  return {
    contains,
    mayContain: sorted(facts.mayContain).filter((code) => !held.has(code)),
    source: facts.source,
    ...(unknownFrom.length > 0 ? { unknownFrom } : {}),
  };
}

/** The union of every part's sets, normalised. */
export function mergeAllergenFacts(parts: readonly AllergenSets[]): {
  contains: string[];
  mayContain: string[];
} {
  const { contains, mayContain } = normalizeAllergenFacts({
    contains: parts.flatMap((part) => part.contains),
    mayContain: parts.flatMap((part) => part.mayContain),
    source: 'derived',
  });
  return { contains: [...contains], mayContain: [...mayContain] };
}

/** Which of the guest's allergies the food contains, and which it may contain. */
export function matchAllergies(
  declared: readonly string[],
  facts: AllergenSets,
): { contains: string[]; mayContain: string[] } {
  const merged = mergeAllergenFacts([facts]);
  const allergies = new Set(declared);
  return {
    contains: merged.contains.filter((code) => allergies.has(code)),
    mayContain: merged.mayContain.filter((code) => allergies.has(code)),
  };
}

/**
 * `matchAllergies` across granularity, through the list's `broader` links: a food code matches an allergy that is the
 * same code, broader than it (an allergy to `tree-nut`, a food with `cashew`) or narrower than it (an allergy to
 * `cashew`, a food stating only `tree-nut`, which may be cashew). Returns the food's codes.
 */
export function matchAllergiesIn(
  list: AllergenList,
  declared: readonly string[],
  facts: AllergenSets,
): { contains: string[]; mayContain: string[] } {
  const merged = mergeAllergenFacts([facts]);
  const allergies = new Set(declared);
  const hit = (code: string): boolean =>
    allergies.has(code) ||
    broaderAllergenCodes(list, code).some((broader) => allergies.has(broader)) ||
    declared.some((allergy) => broaderAllergenCodes(list, allergy).includes(code));
  return { contains: merged.contains.filter(hit), mayContain: merged.mayContain.filter(hit) };
}
