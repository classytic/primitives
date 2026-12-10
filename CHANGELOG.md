# Changelog

## Unreleased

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
