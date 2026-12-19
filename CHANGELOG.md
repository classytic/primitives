# Changelog

## Unreleased

## 0.45.0 — 2026-12-20

- `./monetization`: `lineMonetizationOf(monetization, planKey, currency)` answers what a sale line freezes of a product's monetization: the plan's price (the named plan, else `plans[0]` / `defaultPassOf`, the term `unitPriceOf` quotes), the snapshot's `monetizationKind`, and `metadata` (`monetization`, `duration`, `durationUnit`, `planKey`); a malformed, unknown or unpriced plan is refused with `invalid_plan` / `unknown_plan` / `plan_unpriced`. Client-safe. Consumers: a catalog bridge or an offline till that freezes a line calls it instead of reading plans itself.

## 0.44.0 — 2026-12-18

- Added `./base45` (client-safe): `base45Encode`, `base45Decode` (RFC 9285; `null` for a text that is not Base45, never trimmed or case-folded), `BASE45_ALPHABET`.
- Added `./check-character` (client-safe): `checkCharacter(text)` (throws `RangeError` outside `0`-`9` `A`-`Z`), `hasValidCheckCharacter(text)`, `CHECK_CHARACTER_ALPHABET`; GF(4) x GF(9), so every single-character error and every swap of two neighbours changes the check. Both moved from BCB's ticket code and ticket number byte for byte (`@classytic/ticketing` uses them). Consumers: none to change.

## 0.43.0 — 2026-12-14

- `/item-stock` includes negative rows in `valueMinor`, including when variant quantities cancel. A missing rate on any nonzero row still leaves the total unknown.

- `/cadence`: a monthly cadence on several days, `MonthlyDaysCadence` (`{ kind: 'monthly', daysOfMonth: [15, 'last'] }`) — e.g. semi-monthly pay. Each month yields one occurrence per listed day at the anchor's time of day; a day past the month's length snaps to its last day as `dayOfMonth` does, and days landing on the same date are one occurrence. UTC and zoned. New: `MonthDay`, `isMonthlyDaysCadence`, error code `INVALID_DAYS_OF_MONTH` (empty, out of range, repeated, or set together with `dayOfMonth`). Additive: `MonthlyCadence` and every `dayOfMonth` cadence are unchanged. Consumers: none to change; a reader that narrows a `Cadence` to `kind: 'monthly'` and reads `dayOfMonth` should check `isMonthlyDaysCadence` first.

## 0.42.0 — 2026-12-12

- Added `./signature-evidence` (client-safe): `createSignatureEvidence`, `canonicalEvidence`, `sealSignature` / `verifySignature` and their `*Sync` twins seal an electronic-acknowledgement record as a `/hash-chain` link.

- Built with tsdown 0.23 and TypeScript 7 (declarations keep their docblocks), tested on vitest 5; installs with pnpm; release notes come from changesets. Consumers: none to change.
- Added `./slug` (0.42.0, client-safe): `slugify` (NFKD diacritic folding, `&` as "and", punctuation splits words, `unicode: true` keeps every script in NFC, `transliterate` table or function, `replacements`, `pre`/`post` hooks, `maxLength` at a word boundary, `reserved` with `onReserved`), `createSlugifier`, `suffixSlug`, `isSlug`, `slugHash`, `SlugError`. A text that leaves no slug character never returns `''`: `onEmpty` throws `EMPTY_SLUG` (default), hashes the input or calls the caller. Consumers: replace a local slugify with this one; a host on `@classytic/mongoose-slug-plugin` moves to mongokit's `slugPlugin`.
- `classytic.clientSafe` in package.json (0.41.1) names the subpaths a browser bundle may load: every subpath except `./canonical`, `./outbox`, `./memory-outbox`, `./idempotency`, `./otp`, `./mac-token` (they load `node:crypto`) and `./testing/stock-key-seam`. Their built graph reaches no server module or Node builtin, checked by `check:client-safe` before publish. Consumers: none to change.

## 0.41.0 — 2026-12-10

Additive: no existing field, export or output changes.

- Added `./allergen-lists`: `EU_ALLERGENS` (Regulation (EU) No 1169/2011 Annex II), `US_ALLERGENS` (FD&C Act 201(qq) with the FASTER Act; FDA Table 1 tree nuts), `ANZ_ALLERGENS` (Food Standards Code S9-3), `REGULATED_ALLERGEN_LISTS`, `ALLERGEN_CODES` (one lowercase code per allergen across lists with its GS1 AllergenTypeCode and `broader` codes) and `allergenCodeForGs1`. Every entry cites its source. Consumers: a country pack can serve one of these lists in place of hand-written data.
- `./allergens`: `AllergenEntry` takes optional `broader` (the codes it is a kind of), `gs1` and `cites`; `allergenListIssues` also names a bad broader code, a broader cycle, a bad GS1 type and an empty citation. New `broaderAllergenCodes`, `mergeAllergenLists` (later labels win per locale; throws on a code given two GS1 types) and `matchAllergiesIn(list, declared, facts)`, which matches an allergy and a food stated at different granularity (`tree-nut` and `cashew`, `gluten` and `wheat`). `matchAllergies` is unchanged. Consumers: no action; a host that keeps only `{ code, labels }` of an entry drops `broader`, so switch to `matchAllergiesIn` only after carrying it.
- `./nutrition`: optional `sodiumMg`, `transFatG`, `addedSugarsG`, `cholesterolMg` and `additional` (rows `{ code, amount, unit }` keyed by a `./nutrient-codes` code); `SALT_PER_SODIUM` (2.5), `saltFromSodiumMg`, `sodiumMgFromSalt`, `saltOf`, `sodiumOf`; `KJ_PER_KCAL` (4.184) and `energyKj`. A sum reads salt from sodium and the reverse; `nutritionIssues` names added sugars over sugars, trans fat over fat, salt and sodium that disagree, a new field over 100 g per 100 g, and an unknown, misunited, repeated or named-field `additional` code; `additionalNutrientIssues(rows)` checks rows at any quantity (a per-serving statement). Consumers: a strict nutrient schema adds the new optional fields.
- Added `./nutrient-codes`: `NUTRIENT_CODES` (GS1 NutrientTypeCode values for the vitamins and minerals of Regulation (EU) No 1169/2011 Annex XIII and four more panel lines, each with its unit), `NAMED_NUTRIENT_CODES`, `NUTRIENT_UNIT_GRAMS`, `nutrientCode`. A new nutrient is a row. Consumers: no action.
- `./menu-food`: `menuFood(food, { allergensOn, kilojoules: true })` adds `kjPer100g` / `kjPerServing` (whole kJ from the unrounded kcal) and the energy badge carries `kj`. Without the option the output is unchanged. Consumers: an ANZ or EU menu passes `kilojoules: true`.

## 0.40.1 — 2026-12-10

- `./approval`: delegated requests. `ApprovalRequest.delegated` (made by a delegate, e.g. an API key, acting for `by`) keeps `by` on the steps in `attachRequest`; `applyDecision` accepts `by`'s approval only with `inPerson: true` (`DecisionInput.inPerson`); the delegate's own decision stays `SELF_APPROVAL`. Additive; consumers: none to change. Test: `tests/unit/approval.test.ts`.

## 0.40.0 — 2026-12-09

- Added `./menu-food`: `menuFood(food, { allergensOn })` (what a menu shows of a food: allergens while the list is on, `complete: false` when an ingredient stated none; energy in whole kcal, `approximate` when derived) and `menuBadges(menu, list, locale)` (contains, may contain, incomplete, energy; allergens labelled). Consumers: no action.

- Added `./nutrition`: `Nutrients` (per 100 g; energy, protein, fat, carbohydrate, optional saturated fat, sugars, fibre, salt), `nutrientsFor`, `sumNutrients` (an optional nutrient only when every share states it), `per100g`, `nutritionIssues`. `AllergenFacts.unknownFrom`: on derived facts, the ingredients that stated no allergens. Consumers: no action.
- Added `./allergens`: `AllergenList` (codes labelled per locale, `allergenListIssues`, `codesOutsideList`, `allergenLabel`), `AllergenFacts` (`contains`, `mayContain`, `source` derived or declared; `normalizeAllergenFacts`, `mergeAllergenFacts` as a union that never removes a code) and `matchAllergies`. No list ships with the package. Consumers: no action.
- `OutboxStore.discard?(eventId, { reason, actorId? })` and `OutboxDiscardDecision`: an operator closes a dead-lettered event without delivering it and gets the event back, or `null` (dead-letter-scoped like `requeue`; the row keeps `discarded` until retention). `MemoryOutboxStore` implements it. Additive. Test: arc `src/testing/outboxStoreContract.ts` ("discard").
- Added to `./environment`: `recognizeEnv` (the closed set dev | development | test | qa | prod | production, else `'unknown'`), `isDevelopmentOrTestEnv` (the gate for disclosing internals: an unrecognised or unset value discloses nothing) and `requireKnownEnv(variable, value)` (throws `InvalidEnvError`). `classifyEnv` is unchanged. Consumers: gate disclosure on `isDevelopmentOrTestEnv`, not `!isProductionEnv`.
- Added to `./context`: `OperationIdentity` (`actorId`, `organizationId` as strings) and `operationIdentity(ctx)`, which normalizes an `OperationContext`'s `IdLike` ids. The one identity shape packages key ownership, idempotency and audit by. Consumers: no action.
- Added `./event-wire`: `encodeEvent` / `decodeEvent` (the one JSON wire format; only `meta.timestamp` is revived, untrusted input is checked and stripped of `__proto__` keys, `EventDecodeError`), `toCloudEvent` / `fromCloudEvent` (CloudEvents 1.0 structured mode, `CLOUDEVENTS_JSON`), `partitionKeyOf`. Transports use it instead of their own JSON handling. Consumers: no action; transport authors should switch.
- `EventTransport` documents the delivery guarantees every transport keeps: at least once, a throwing handler has not consumed the event, order per partition key only, JSON across processes, one delivery per consumer group. Consumers: no action.
- `OperationContext`'s optional fields accept an explicit `undefined`, so a context built from optional values (`{ actorId: req.user?.id }`) type-checks under `exactOptionalPropertyTypes`. Widening only. Consumers: no action.

- Added `./registry`: `createRegistry({ name, keyOf })` with `register(item, { owner, replace? })`, `get`, `require`, `list`, `freeze`; a duplicate key, an unknown key, a late write and a reasonless override throw `RegistryError` (`code`, `context`, `suggestion`). Consumers: no action.
- Added `./mac-token` (Node): `createSealedToken` (`seal(claims, expiresAt | 'never')`, `open(token, at?)`) and `createProofToken` (`prove(facts, expiresAt | 'never')`, `check(token, facts, at?)`), HMAC-SHA256 with a required `purpose` in the MAC input, a keyring or one secret (32 bytes minimum), an injected `now` and a closed refusal list (`malformed`, `too_long`, `unknown_key`, `bad_signature`, `expired`, `invalid_claims`). Consumers: no action.

## 0.39.0 — 2026-11-28

- Added `./hash-chain` (`hashLink`, `appendLink`, `verifyChain` + sync twins, `genesisHash`, `chainHead`), `canonicalJson({ omitUndefinedProperties })`, and a sparse-array hole now throws `CanonicalizeError`; consumers: no action unless you relied on `[1,,3]` serialising. These first shipped in 0.38.0; 0.39.0 types the default `verifyChain` payload reader without a cast and trims comments (no behaviour change).
