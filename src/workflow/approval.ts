/**
 * Approval chain value object and pure state-transition helpers.
 *
 * Hosts embed an `ApprovalChain` on domain documents (quotation, return,
 * high-value transaction, etc.) as a subdocument — this primitive is
 * purely data + pure functions; no persistence, no I/O, no events.
 *
 * Supports:
 *   - sequential chains (step 2 activates only after step 1 approves)
 *   - parallel chains (all pending steps active at once)
 *   - per-step quorum (requiredApprovals out of N approvers)
 *   - skipping steps when a host-evaluated condition fails
 *
 * Chain status is computed from step statuses:
 *   - any step `rejected`                    → chain `rejected`
 *   - all required steps `approved`|`skipped` → chain `approved`
 *   - otherwise                               → chain `pending`
 *
 * @example
 * import { createChain, applyDecision, isApproved } from '@classytic/primitives/approval';
 *
 * let chain = createChain({
 *   order: 'sequential',
 *   steps: [
 *     { id: 'sales',   approvers: [{ id: 'rep1' }] },
 *     { id: 'finance', approvers: [{ id: 'cfo1' }, { id: 'cfo2' }], requiredApprovals: 1 },
 *   ],
 * });
 * chain = applyDecision(chain, { stepId: 'sales',   approverId: 'rep1', decision: 'approved' });
 * chain = applyDecision(chain, { stepId: 'finance', approverId: 'cfo1', decision: 'approved' });
 * isApproved(chain); // → true
 */

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'skipped';
export const CHAIN_ORDERS = ['sequential', 'parallel'] as const;
export type ChainOrder = (typeof CHAIN_ORDERS)[number];
export const APPROVAL_THRESHOLD_OPS = ['gt', 'gte', 'lt', 'lte', 'eq'] as const;

export interface Approver {
  readonly id: string;
  readonly name?: string;
  readonly role?: string;
}

export interface ApprovalDecision {
  readonly approverId: string;
  readonly decision: 'approved' | 'rejected';
  readonly note?: string;
  readonly decidedAt: Date;
  /**
   * The org the approver acted from, when it differs from the document's (a cross-branch
   * decision). The document's own org is the document's tenant field, so both are on the row.
   */
  readonly actorOrganizationId?: string;
}

/**
 * Optional threshold gate. The primitive does not evaluate this — it's
 * metadata the host reads when deciding whether to mark a step `skipped`
 * (via {@link skipStep}). Captures the intent in structured form so the
 * reason for the skip is auditable.
 */
export interface ApprovalThreshold {
  readonly field: string;
  readonly op: (typeof APPROVAL_THRESHOLD_OPS)[number];
  readonly value: number;
}

export interface ApprovalStep {
  readonly id: string;
  readonly name?: string;
  readonly approvers: readonly Approver[];
  /** How many distinct approver decisions of `approved` are needed. Default: 1. */
  readonly requiredApprovals: number;
  readonly threshold?: ApprovalThreshold;
  readonly status: ApprovalStatus;
  readonly decisions: readonly ApprovalDecision[];
  /** Populated when status transitions to `skipped`. */
  readonly skippedReason?: string;
}

export interface ApprovalChain {
  readonly order: ChainOrder;
  readonly steps: readonly ApprovalStep[];
  readonly status: ApprovalStatus;
  /**
   * Provenance for a chain built by {@link notRequiredChain} — why no approval
   * was needed. PROVENANCE ONLY: never branch on it. A subject schema that
   * does not declare this field STRIPS it on write (Mongoose strict mode), so
   * a predicate reading it would answer differently before and after the save.
   * {@link isNotRequired} tests the structure instead, which no schema can drop.
   */
  readonly notRequiredReason?: string;
  /** Who asked, when, and against what — set by {@link attachRequest}. The requester may not approve it. */
  readonly request?: ApprovalRequest;
}

/** The maker of an approval request, and the basis it was approved against. */
export interface ApprovalRequest {
  readonly by: string;
  readonly at: Date;
  /**
   * What the approval covers. A later amount above `basis.amount` is not covered. `unit` states the
   * amount is integer base-currency minor units; a stored amount without it is of unknown unit.
   */
  readonly basis?: {
    readonly amount?: number;
    readonly unit?: 'minor';
    readonly category?: string;
  };
  /**
   * The request was made by a delegate acting for `by` (an API key): `by` stays an approver, and may
   * decide it IN PERSON ({@link DecisionInput} `inPerson`); the delegate itself never may.
   */
  readonly delegated?: true;
}

export interface CreateChainInput {
  readonly order: ChainOrder;
  readonly steps: readonly CreateStepInput[];
}

export interface CreateStepInput {
  readonly id: string;
  readonly name?: string;
  readonly approvers: readonly Approver[];
  readonly requiredApprovals?: number;
  readonly threshold?: ApprovalThreshold;
}

export type ApprovalErrorCode =
  | 'EMPTY_STEPS'
  | 'DUPLICATE_STEP_ID'
  | 'EMPTY_APPROVERS'
  | 'DUPLICATE_APPROVER_ID'
  | 'INVALID_QUORUM'
  | 'UNKNOWN_STEP'
  | 'UNAUTHORIZED_APPROVER'
  | 'STEP_NOT_ACTIVE'
  | 'STEP_ALREADY_DECIDED_BY_APPROVER'
  /** A finalize/commit was attempted while the chain has not reached
   *  `approved` (still `pending`, or `rejected`). The single canonical
   *  "not yet approved" gate — hosts route it through arc-approval's
   *  `rethrowApprovalError` to the `approval.chain_incomplete` wire code. */
  | 'CHAIN_INCOMPLETE'
  /** A finalize/commit was attempted with NO chain at all. Distinct from
   *  `CHAIN_INCOMPLETE`: the chain is not unfinished, it is absent — the
   *  document never carried one, or a schema that never declared the field
   *  stripped it on write. See {@link assertApproved}. */
  | 'CHAIN_MISSING'
  /** The requester tried to approve their own request (maker-checker). */
  | 'SELF_APPROVAL'
  /** Removing the requester left a step with fewer approvers than its quorum. */
  | 'NO_INDEPENDENT_APPROVER';

export class ApprovalError extends Error {
  override readonly name = 'ApprovalError';
  readonly code: ApprovalErrorCode;

  constructor(code: ApprovalErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** Build a fresh chain in `pending` state. Validates inputs. */
export function createChain(input: CreateChainInput): ApprovalChain {
  if (input.steps.length === 0) {
    throw new ApprovalError('EMPTY_STEPS', 'chain must have at least one step');
  }

  const seenStepIds = new Set<string>();
  const steps: ApprovalStep[] = input.steps.map((s) => {
    if (seenStepIds.has(s.id)) {
      throw new ApprovalError('DUPLICATE_STEP_ID', `duplicate step id: ${s.id}`);
    }
    seenStepIds.add(s.id);

    if (s.approvers.length === 0) {
      throw new ApprovalError('EMPTY_APPROVERS', `step ${s.id} has no approvers`);
    }
    const seenApproverIds = new Set<string>();
    for (const a of s.approvers) {
      if (seenApproverIds.has(a.id)) {
        throw new ApprovalError(
          'DUPLICATE_APPROVER_ID',
          `step ${s.id} has duplicate approver id: ${a.id}`,
        );
      }
      seenApproverIds.add(a.id);
    }

    const quorum = s.requiredApprovals ?? 1;
    if (!Number.isInteger(quorum) || quorum < 1 || quorum > s.approvers.length) {
      throw new ApprovalError(
        'INVALID_QUORUM',
        `step ${s.id}: requiredApprovals must be integer in [1, ${s.approvers.length}], got ${quorum}`,
      );
    }

    return {
      id: s.id,
      ...(s.name !== undefined ? { name: s.name } : {}),
      approvers: s.approvers,
      requiredApprovals: quorum,
      ...(s.threshold !== undefined ? { threshold: s.threshold } : {}),
      status: 'pending' as ApprovalStatus,
      decisions: [] as readonly ApprovalDecision[],
    };
  });

  return { order: input.order, steps, status: 'pending' };
}

/**
 * The chain for a subject that needs NO approval — zero steps, already
 * resolved. The explicit, greppable answer to "the policy engine ran and
 * decided this document does not require approval."
 *
 * ## Why this is not a fabricated approval
 *
 * {@link computeChainStatus} already folds an empty step list to `'approved'`
 * — "nothing is outstanding" is what approved MEANS to this primitive, and
 * that fold predates this function. What {@link createChain} refuses
 * (`EMPTY_STEPS`) is building a ROUTING chain that routes nowhere, which is a
 * different mistake and stays refused. So this constructor states the same
 * conclusion the fold reaches, under a name a reviewer can search for, rather
 * than letting a caller reach it by handing `createChain` an empty array.
 *
 * ## Why a chain at all, instead of leaving `approvals` absent
 *
 * Because absence is the one input that occurs by accident. A schema that
 * never declared the field strips it, a failed write leaves it unset — and
 * {@link assertApproved} must keep treating that as CHAIN_MISSING. A present,
 * zero-step chain is distinguishable from both a lost chain (absent) and a
 * granted one (has steps and decisions), so every existing gate keeps working
 * unchanged and no caller needs a second predicate beside `isApproved`.
 *
 * ## The hazard, stated plainly
 *
 * This makes {@link isApproved} true without a human deciding anything. It is
 * only correct where a policy engine ASKED and got "no policy applies" — never
 * as a fallback for a lookup that failed, errored, or was not configured. A
 * resolver that cannot reach its policy store must throw; answering "not
 * required" there would auto-approve every document in the deployment, which
 * is precisely the permissive-default failure this codebase designs against.
 *
 * @param reason Why approval was not required, for the audit trail.
 */
export function notRequiredChain(reason: string): ApprovalChain {
  return {
    order: 'sequential',
    steps: [],
    status: computeChainStatus([]),
    notRequiredReason: reason,
  };
}

/**
 * Stamp the requester onto a chain and remove them from every step's approvers
 * (maker-checker). A zero-step chain gets the request and nothing else.
 *
 * A `delegated` request keeps `by` on its steps: the person reviews their delegate's request.
 *
 * @throws ApprovalError `NO_INDEPENDENT_APPROVER` when a step is left with
 *   fewer approvers than `requiredApprovals` — nobody else can approve it.
 */
export function attachRequest(chain: ApprovalChain, request: ApprovalRequest): ApprovalChain {
  const steps = chain.steps.map((step) => {
    const approvers = request.delegated
      ? step.approvers
      : step.approvers.filter((a) => a.id !== request.by);
    if (step.status === 'pending' && approvers.length < step.requiredApprovals) {
      throw new ApprovalError(
        'NO_INDEPENDENT_APPROVER',
        `step ${step.id} needs ${step.requiredApprovals} approver(s) other than the requester ${request.by}; it has ${approvers.length}`,
      );
    }
    return approvers.length === step.approvers.length ? step : { ...step, approvers };
  });
  return { ...chain, steps, request };
}

/**
 * Returns the next step awaiting a decision — or `null` if none.
 *
 * For `sequential` chains: the first `pending` step in order; later steps
 * remain inactive until earlier ones finalise.
 *
 * For `parallel` chains: returns the first pending step (all pending steps
 * are active simultaneously; host typically iterates with {@link pendingSteps}).
 */
export function nextPendingStep<S extends { readonly status: ApprovalStatus }>(chain: {
  readonly steps: readonly S[];
}): S | null {
  for (const step of chain.steps) {
    if (step.status === 'pending') return step;
  }
  return null;
}

/** All steps currently eligible to receive a decision. */
export function pendingSteps<S extends { readonly status: ApprovalStatus }>(chain: {
  readonly order: ChainOrder;
  readonly steps: readonly S[];
}): readonly S[] {
  if (chain.order === 'sequential') {
    const next = nextPendingStep(chain);
    return next ? [next] : [];
  }
  return chain.steps.filter((s) => s.status === 'pending');
}

// ─── Wire contract ───────────────────────────────────────────────────────

/**
 * The verbs every approval-bearing resource mounts at `POST /:id/action`.
 * Servers (arc-approval) and clients (SDK, UI) both read these; never write the strings.
 */
export const APPROVAL_ACTIONS = { submit: 'submit_for_approval', decide: 'decide' } as const;
export type ApprovalActionName = (typeof APPROVAL_ACTIONS)[keyof typeof APPROVAL_ACTIONS];

/** Where a submit sources its chain: inline `chain`, the policy matrix, or inferred. */
export const APPROVAL_CHAIN_SOURCES = ['auto', 'literal', 'policy'] as const;
export type ApprovalChainSource = (typeof APPROVAL_CHAIN_SOURCES)[number];

export const APPROVAL_DECISIONS = ['approved', 'rejected'] as const;
export type ApprovalDecisionKind = (typeof APPROVAL_DECISIONS)[number];

/** Longest decision note the server accepts. */
export const APPROVAL_NOTE_MAX_LENGTH = 1000;

/** `submit_for_approval` body. */
export type ApprovalSubmitBody = {
  readonly source?: ApprovalChainSource;
  readonly chain?: CreateChainInput;
};

/** `decide` body. The approver is the authenticated actor — never a body field. */
export type ApprovalDecideBody = {
  readonly stepId: string;
  readonly decision: ApprovalDecisionKind;
  readonly note?: string;
};

/** The chain fields {@link decidableStepIds} reads — satisfied by a stored chain and by its JSON form. */
export interface DecidableChain {
  readonly order: ChainOrder;
  readonly status: ApprovalStatus;
  readonly steps: readonly {
    readonly id: string;
    readonly status: ApprovalStatus;
    readonly approvers: readonly { readonly id: string }[];
    readonly decisions: readonly { readonly approverId: string }[];
  }[];
}

/**
 * The steps `actorId` may decide now: active, naming the actor as an approver, not yet
 * decided by them. The ONE answer to "may this actor decide" for server and UI alike.
 */
export function decidableStepIds(
  chain: DecidableChain,
  actorId: string | null | undefined,
): string[] {
  if (!actorId || chain.status !== 'pending') return [];
  return pendingSteps(chain)
    .filter(
      (s) =>
        s.approvers.some((a) => a.id === actorId) &&
        !s.decisions.some((d) => d.approverId === actorId),
    )
    .map((s) => s.id);
}

export interface DecisionInput {
  readonly stepId: string;
  readonly approverId: string;
  readonly decision: 'approved' | 'rejected';
  readonly note?: string;
  readonly decidedAt?: Date;
  readonly actorOrganizationId?: string;
  /** The approver acts in person (not through a delegate): only then may they decide their delegate's request. */
  readonly inPerson?: boolean;
}

/**
 * Apply a decision to a step. Returns a new chain — original is not mutated.
 * Throws if the step is unknown, not active, the approver isn't listed, or
 * the approver has already decided.
 */
export function applyDecision(chain: ApprovalChain, input: DecisionInput): ApprovalChain {
  const stepIndex = chain.steps.findIndex((s) => s.id === input.stepId);
  if (stepIndex === -1) {
    throw new ApprovalError('UNKNOWN_STEP', `no step with id ${input.stepId}`);
  }
  const step = chain.steps[stepIndex];
  if (!step) {
    throw new ApprovalError('UNKNOWN_STEP', `no step with id ${input.stepId}`);
  }

  const active = pendingSteps(chain).some((s) => s.id === input.stepId);
  if (!active) {
    throw new ApprovalError(
      'STEP_NOT_ACTIVE',
      `step ${input.stepId} is not currently active (status=${step.status})`,
    );
  }

  const reviewsDelegate = chain.request?.delegated === true && input.inPerson === true;
  if (
    input.decision === 'approved' &&
    chain.request &&
    chain.request.by === input.approverId &&
    !reviewsDelegate
  ) {
    throw new ApprovalError(
      'SELF_APPROVAL',
      `approver ${input.approverId} requested this approval and may not approve it`,
    );
  }

  const approverAllowed = step.approvers.some((a) => a.id === input.approverId);
  if (!approverAllowed) {
    throw new ApprovalError(
      'UNAUTHORIZED_APPROVER',
      `approver ${input.approverId} is not listed on step ${input.stepId}`,
    );
  }

  if (step.decisions.some((d) => d.approverId === input.approverId)) {
    throw new ApprovalError(
      'STEP_ALREADY_DECIDED_BY_APPROVER',
      `approver ${input.approverId} has already decided on step ${input.stepId}`,
    );
  }

  const decision: ApprovalDecision = {
    approverId: input.approverId,
    decision: input.decision,
    ...(input.note !== undefined ? { note: input.note } : {}),
    decidedAt: input.decidedAt ?? new Date(),
    ...(input.actorOrganizationId !== undefined
      ? { actorOrganizationId: input.actorOrganizationId }
      : {}),
  };

  const updatedStep = computeStepStatus({
    ...step,
    decisions: [...step.decisions, decision],
  });

  const updatedSteps = chain.steps.map((s, i) => (i === stepIndex ? updatedStep : s));
  return { ...chain, steps: updatedSteps, status: computeChainStatus(updatedSteps) };
}

/**
 * Mark a step as skipped — for when a host-evaluated condition determines
 * the step is not required (e.g., amount < threshold). Skipped steps count
 * as "completed" for chain approval.
 */
export function skipStep(chain: ApprovalChain, stepId: string, reason?: string): ApprovalChain {
  const stepIndex = chain.steps.findIndex((s) => s.id === stepId);
  if (stepIndex === -1) {
    throw new ApprovalError('UNKNOWN_STEP', `no step with id ${stepId}`);
  }
  const step = chain.steps[stepIndex];
  if (!step) {
    throw new ApprovalError('UNKNOWN_STEP', `no step with id ${stepId}`);
  }
  if (step.status !== 'pending') {
    throw new ApprovalError(
      'STEP_NOT_ACTIVE',
      `step ${stepId} cannot be skipped (status=${step.status})`,
    );
  }

  const updatedStep: ApprovalStep = {
    ...step,
    status: 'skipped',
    ...(reason !== undefined ? { skippedReason: reason } : {}),
  };
  const updatedSteps = chain.steps.map((s, i) => (i === stepIndex ? updatedStep : s));
  return { ...chain, steps: updatedSteps, status: computeChainStatus(updatedSteps) };
}

export function isApproved(chain: ApprovalChain): boolean {
  return chain.status === 'approved';
}

/**
 * Was this chain built by {@link notRequiredChain} — i.e. approval did not
 * apply, as opposed to having been granted?
 *
 * Both are `isApproved`, and for GATING that is correct: neither blocks the
 * operation. Use this only where the difference is worth showing — an audit
 * trail or an approvals UI, where rendering "Approved" for a document nobody
 * approved misleads the reader.
 *
 * Tests the STRUCTURE (no steps ⇒ nobody was ever asked), not
 * `notRequiredReason`, which a subject schema that never declared the field
 * silently drops on write.
 */
export function isNotRequired(chain: ApprovalChain): boolean {
  return chain.steps.length === 0;
}

export interface AssertApprovedOptions {
  /** Override the thrown message. */
  readonly message?: string;
}

/**
 * The canonical finalize-time gate: assert a chain EXISTS and has reached
 * `approved`, else throw. Use it at every commit/post/finalize boundary that
 * must not proceed unapproved (journal-entry post, PO approve, transfer
 * dispatch, payment release) so they all raise the same two codes instead of
 * hand-rolling divergent ones.
 *
 * ## Absence is not approval
 *
 * This function used to PASS on `null`/`undefined`, documented as "no chain
 * required", with only prose telling callers to check presence separately. That
 * is the permissive default with the widest blast radius: the gate reads as
 * enforced at every call site while doing nothing for the one input most likely
 * to occur by accident.
 *
 * And it occurs by accident routinely — a mongoose schema that never declared
 * `approvalChain` **strips it on write**, so a document that carried a chain in
 * memory reads back without one. The gate then passes, the money moves, and
 * nothing anywhere says so. The flag has to survive the write; a gate that
 * cannot tell "no approval configured" from "approval silently lost" must
 * assume the dangerous one.
 *
 * A caller that genuinely permits an absent chain must say so by name —
 * {@link assertApprovedIfPresent} — which is greppable in review, unlike a
 * `null` that never got checked.
 *
 * @throws ApprovalError `CHAIN_MISSING` when `chain` is null/undefined.
 * @throws ApprovalError `CHAIN_INCOMPLETE` when it exists but is not `approved`.
 */
export function assertApproved(
  chain: ApprovalChain | null | undefined,
  options: AssertApprovedOptions = {},
): void {
  if (chain == null) {
    throw new ApprovalError(
      'CHAIN_MISSING',
      options.message ??
        'no approval chain present at a gate that requires one — an absent chain is not an approved one. ' +
          'If this boundary legitimately runs without approval, call assertApprovedIfPresent() so the exemption is explicit.',
    );
  }
  if (!isApproved(chain)) {
    throw new ApprovalError(
      'CHAIN_INCOMPLETE',
      options.message ?? `approval chain has not reached 'approved' (status='${chain.status}')`,
    );
  }
}

/**
 * The EXPLICIT opt-out: enforce the chain when one is present, allow the
 * operation when none is.
 *
 * Only correct where "no chain" is a configured state the host can distinguish
 * from a lost one — e.g. a policy engine that decided this document needs no
 * approval and recorded that decision elsewhere. If you cannot tell the two
 * apart, use {@link assertApproved}.
 */
export function assertApprovedIfPresent(
  chain: ApprovalChain | null | undefined,
  options: AssertApprovedOptions = {},
): void {
  if (chain == null) return;
  assertApproved(chain, options);
}

export function isRejected(chain: ApprovalChain): boolean {
  return chain.status === 'rejected';
}

export function isPending(chain: ApprovalChain): boolean {
  return chain.status === 'pending';
}

/**
 * Count total decisions across all steps. Useful for audit summaries.
 */
export function decisionCount(chain: ApprovalChain): number {
  return chain.steps.reduce((n, s) => n + s.decisions.length, 0);
}

// ─────────────────────────────────────────────────────────────────────────
// JSON form
// ─────────────────────────────────────────────────────────────────────────

/** `T` as JSON carries it: every `Date` an ISO-8601 string. */
type JsonOf<T> = T extends Date
  ? string
  : T extends readonly (infer U)[]
    ? readonly JsonOf<U>[]
    : T extends object
      ? { readonly [K in keyof T]: JsonOf<T[K]> }
      : T;

/**
 * An {@link ApprovalChain} on the wire: the same fields, every instant (`decidedAt`, `request.at`)
 * an ISO-8601 UTC string. What {@link chainToJson} returns and what a client reads; it satisfies
 * {@link DecidableChain}.
 */
export type ApprovalChainJson = JsonOf<ApprovalChain>;
export type ApprovalStepJson = ApprovalChainJson['steps'][number];

/**
 * The JSON form of a chain, for a response body or an evidence record: every instant as an
 * ISO-8601 UTC string, optional fields present only when set (no `undefined` keys), nothing
 * shared with the input. Equal to `JSON.parse(JSON.stringify(chain))` for a stored chain, but
 * typed, and an invalid instant throws `RangeError` instead of becoming `null`. Accepts a chain
 * read back from JSON too (its instants are re-validated and normalised to UTC `Z` form).
 */
export function chainToJson(chain: ApprovalChain | ApprovalChainJson): ApprovalChainJson {
  return {
    order: chain.order,
    status: chain.status,
    steps: chain.steps.map((s) => ({
      id: s.id,
      ...(s.name !== undefined ? { name: s.name } : {}),
      approvers: s.approvers.map((a) => ({
        id: a.id,
        ...(a.name !== undefined ? { name: a.name } : {}),
        ...(a.role !== undefined ? { role: a.role } : {}),
      })),
      requiredApprovals: s.requiredApprovals,
      ...(s.threshold !== undefined
        ? { threshold: { field: s.threshold.field, op: s.threshold.op, value: s.threshold.value } }
        : {}),
      status: s.status,
      decisions: s.decisions.map((d) => ({
        approverId: d.approverId,
        decision: d.decision,
        ...(d.note !== undefined ? { note: d.note } : {}),
        decidedAt: isoInstant(d.decidedAt, 'decidedAt'),
        ...(d.actorOrganizationId !== undefined
          ? { actorOrganizationId: d.actorOrganizationId }
          : {}),
      })),
      ...(s.skippedReason !== undefined ? { skippedReason: s.skippedReason } : {}),
    })),
    ...(chain.notRequiredReason !== undefined
      ? { notRequiredReason: chain.notRequiredReason }
      : {}),
    ...(chain.request !== undefined
      ? {
          request: {
            by: chain.request.by,
            at: isoInstant(chain.request.at, 'request.at'),
            ...(chain.request.basis !== undefined
              ? {
                  basis: {
                    ...(chain.request.basis.amount !== undefined
                      ? { amount: chain.request.basis.amount }
                      : {}),
                    ...(chain.request.basis.unit !== undefined
                      ? { unit: chain.request.basis.unit }
                      : {}),
                    ...(chain.request.basis.category !== undefined
                      ? { category: chain.request.basis.category }
                      : {}),
                  },
                }
              : {}),
          },
        }
      : {}),
  };
}

function isoInstant(value: Date | string, field: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`chainToJson: ${field} is not a valid instant (${String(value)}).`);
  }
  return date.toISOString();
}

// ─────────────────────────────────────────────────────────────────────────
// internals
// ─────────────────────────────────────────────────────────────────────────

function computeStepStatus(step: ApprovalStep): ApprovalStep {
  if (step.decisions.some((d) => d.decision === 'rejected')) {
    return { ...step, status: 'rejected' };
  }
  const approvedCount = step.decisions.filter((d) => d.decision === 'approved').length;
  if (approvedCount >= step.requiredApprovals) {
    return { ...step, status: 'approved' };
  }
  return step;
}

function computeChainStatus(steps: readonly ApprovalStep[]): ApprovalStatus {
  if (steps.some((s) => s.status === 'rejected')) {
    return 'rejected';
  }
  const allResolved = steps.every((s) => s.status === 'approved' || s.status === 'skipped');
  return allResolved ? 'approved' : 'pending';
}
