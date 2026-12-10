/**
 * An allergen list is an operator's vocabulary of allergen codes, each labelled per locale; food states what it
 * `contains` and what it `mayContain` from that list, and a guest's declared allergies match against both. This
 * package holds no list: a country pack supplies a regulated set as data, the operator adds codes. Merging is a union,
 * so no part ever removes a code another part brings. Pinned by `tests/unit/allergens.test.ts`.
 */

/** A lowercase code: a letter, then letters, digits or hyphens, at most 40. */
export const ALLERGEN_CODE_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;

export interface AllergenEntry {
  readonly code: string;
  /** The label per locale tag (`en`, `bn`, …); at least one. */
  readonly labels: Readonly<Record<string, string>>;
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
  }
  return issues;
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
