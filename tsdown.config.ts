import { defineConfig } from 'tsdown';

/**
 * Source is organized by domain category under `src/<category>/<name>.ts`,
 * but the published surface stays FLAT — consumers import
 * `@classytic/primitives/money`, NOT `@classytic/primitives/money/money`.
 *
 * We achieve that split via the `entry` MAP form below: each key is the
 * output basename (`money`, `phone`, …), each value is the source path.
 * tsdown emits `dist/<key>.mjs` regardless of source nesting, so source
 * layout and public surface stay decoupled.
 *
 * To add a new primitive:
 *   1. Drop the source under the appropriate `src/<category>/`.
 *   2. Add `<name>: 'src/<category>/<name>.ts'` here.
 *   3. Add the matching `./<name>` entry to `package.json#exports`.
 */
export default defineConfig({
  entry: {
    // ─── money ──────────────────────────────────────────────────────────
    money: 'src/money/money.ts',
    currency: 'src/money/currency.ts',
    'unit-cost-rate': 'src/money/unit-cost-rate.ts',
    'price-basis': 'src/money/price-basis.ts',
    'split-allocation': 'src/money/split-allocation.ts',
    'bank-transaction': 'src/money/bank-transaction.ts',
    'payment-gateway': 'src/money/payment-gateway.ts',
    'payment-method-kind': 'src/money/payment-method-kind.ts',
    'payment-allocation-status': 'src/money/payment-allocation-status.ts',
    monetization: 'src/money/monetization.ts',
    proration: 'src/money/proration.ts',
    'usage-pricing': 'src/money/usage-pricing.ts',

    // ─── identity ───────────────────────────────────────────────────────
    person: 'src/identity/person.ts',
    'person-parse': 'src/identity/person-parse.ts',
    subject: 'src/identity/subject.ts',
    'legal-form': 'src/identity/legal-form.ts',
    address: 'src/identity/address.ts',
    phone: 'src/identity/phone.ts',
    'identity-verification': 'src/identity/identity-verification.ts',
    otp: 'src/identity/otp.ts',
    'item-identity': 'src/identity/item-identity.ts',
    identifier: 'src/identity/identifier.ts',
    'check-character': 'src/identity/check-character.ts',
    slug: 'src/identity/slug.ts',
    'stock-level': 'src/inventory/stock-level.ts',
    'item-stock': 'src/inventory/item-stock.ts',
    quantity: 'src/inventory/quantity.ts',
    'signed-token': 'src/security/signed-token.ts',
    'mac-token': 'src/security/mac-token.ts',
    'hash-chain': 'src/security/hash-chain.ts',
    'signature-evidence': 'src/security/signature-evidence.ts',
    'item-facts': 'src/inventory/item-facts.ts',
    'line-settlement': 'src/inventory/line-settlement.ts',
    'testing/stock-key-seam': 'src/testing/stock-key-seam.ts',

    // ─── serialization ──────────────────────────────────────────────────
    canonical: 'src/serialization/canonical.ts',
    csv: 'src/serialization/csv.ts',
    base45: 'src/serialization/base45.ts',

    // ─── scheduling ─────────────────────────────────────────────────────
    period: 'src/scheduling/period.ts',
    calendar: 'src/scheduling/calendar.ts',
    // Attested dated FACTS (public holidays, employer closures) + the three-state lookup.
    // Sibling of `calendar`/`sla-policy`, not a field on either: gazette authority and
    // completeness are not schedule properties.
    'calendar-facts': 'src/scheduling/calendar-facts.ts',
    timezone: 'src/scheduling/timezone.ts',
    cadence: 'src/scheduling/cadence.ts',
    sla: 'src/scheduling/sla.ts',
    'sla-policy': 'src/scheduling/sla-policy.ts',
    'shelf-life': 'src/scheduling/shelf-life.ts',
    'period-snapshot': 'src/scheduling/period-snapshot.ts',

    // ─── food ───────────────────────────────────────────────────────────
    allergens: 'src/food/allergens.ts',
    'allergen-lists': 'src/food/allergen-lists.ts',
    nutrition: 'src/food/nutrition.ts',
    'nutrient-codes': 'src/food/nutrient-codes.ts',
    'menu-food': 'src/food/menu-food.ts',

    // ─── workflow ───────────────────────────────────────────────────────
    'state-machine': 'src/workflow/state-machine.ts',
    'state-diagram': 'src/workflow/state-diagram.ts',
    suspension: 'src/workflow/suspension.ts',
    'status-history': 'src/workflow/status-history.ts',
    approval: 'src/workflow/approval.ts',
    idempotency: 'src/workflow/idempotency.ts',
    hold: 'src/workflow/hold.ts',
    condition: 'src/workflow/condition.ts',

    // ─── events ─────────────────────────────────────────────────────────
    events: 'src/events/events.ts',
    'event-wire': 'src/events/wire.ts',
    'event-infra': 'src/events/event-infra.ts',
    'durable-events': 'src/events/durable.ts',
    'memory-outbox': 'src/events/memory-outbox.ts',
    outbox: 'src/events/outbox.ts',
    'payment-events': 'src/events/payment-events.ts',

    // ─── retention ──────────────────────────────────────────────────────
    retention: 'src/retention/purge-evidence.ts',

    // ─── composition ────────────────────────────────────────────────────
    mixin: 'src/composition/mixin.ts',
    deadline: 'src/composition/deadline.ts',
    concurrency: 'src/composition/concurrency.ts',
    reference: 'src/composition/reference.ts',
    'fault-attribution': 'src/composition/fault-attribution.ts',
    context: 'src/composition/context.ts',
    brand: 'src/composition/brand.ts',
    result: 'src/composition/result.ts',
    registry: 'src/composition/registry.ts',
    environment: 'src/composition/environment.ts',
  },
  format: ['esm'],
  dts: { sourcemap: false },
  // Manifest gate: 13 kernels shipped exports pointing at files that did not exist
  // and built green. primitives is the most depended-upon package here.
  publint: true,
  clean: true,
  sourcemap: false,
  treeshake: true,
  target: 'node22',
  outDir: 'dist',
});
