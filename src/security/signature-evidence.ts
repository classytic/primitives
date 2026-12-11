/**
 * `@classytic/primitives/signature-evidence`: the evidence record of an electronic
 * acknowledgement (who typed which name, under which consent text, over which
 * document bytes, when), canonicalized, digested and sealed as a `/hash-chain` link.
 *
 * Format (stable; changing it is a breaking change): the evidence is a flat object
 * tagged `schema: "signature-evidence/1"`, `signedAt` an ISO-8601 UTC string,
 * `documentSha256` 64 lowercase hex characters, optional fields absent rather than
 * empty. The seal is a `ChainLink<SignatureEvidence>` plus `evidenceSha256` (hex of
 * SHA-256 over `canonicalEvidence`), so a run of seals verifies with `verifyChain`.
 *
 * Evidence, not a cryptographic signature: it proves the record was not edited
 * after sealing only while the head is kept where the writer cannot rewrite it.
 */

import type * as NodeCrypto from 'node:crypto';
import {
  type ChainLink,
  canonicalPayload,
  genesisHash,
  hashLink,
  hashLinkSync,
} from './hash-chain.js';

export const SIGNATURE_EVIDENCE_SCHEMA = 'signature-evidence/1';

/** What the caller knows at the moment of signing. */
export interface SignatureEvidenceInput {
  /** The signer's stable id (a user id), never a display name. */
  readonly signerId: string;
  /** The full name the signer typed. Whitespace collapsed, NFC-normalized. */
  readonly typedName: string;
  /** Version of the consent text shown (`lar-consent-v3`). */
  readonly consentVersion: string;
  readonly signedAt: Date | string;
  /** SHA-256 of the exact document bytes signed: hex, or `sha256:<hex>`. */
  readonly documentSha256: string;
  readonly ip?: string | null | undefined;
  readonly userAgent?: string | null | undefined;
  /** A hash of the session or token the signer authenticated with, never the token itself. */
  readonly sessionHash?: string | null | undefined;
}

/** The normalized record that is hashed. Store it exactly as returned. */
export interface SignatureEvidence {
  readonly schema: typeof SIGNATURE_EVIDENCE_SCHEMA;
  readonly signerId: string;
  readonly typedName: string;
  readonly consentVersion: string;
  /** ISO-8601 UTC, millisecond precision. */
  readonly signedAt: string;
  /** 64 lowercase hex characters. */
  readonly documentSha256: string;
  readonly ip?: string;
  readonly userAgent?: string;
  readonly sessionHash?: string;
}

/** A sealed signature: a hash-chain link over the evidence, plus the evidence's own digest. */
export interface SignatureSeal extends ChainLink<SignatureEvidence> {
  /** Lowercase hex SHA-256 of `canonicalEvidence(payload)`: the value to print on the signed document. */
  readonly evidenceSha256: string;
}

export type SignatureEvidenceField = keyof SignatureEvidenceInput | 'schema';

export class SignatureEvidenceError extends Error {
  readonly field: SignatureEvidenceField;
  constructor(field: SignatureEvidenceField, message: string) {
    super(`signature-evidence: ${field} ${message}`);
    this.name = 'SignatureEvidenceError';
    this.field = field;
  }
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to refuse control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const HEX64 = /^[0-9a-f]{64}$/;

const LIMITS = {
  signerId: 256,
  typedName: 200,
  consentVersion: 64,
  ip: 64,
  userAgent: 1024,
  sessionHash: 256,
} as const;

function text(field: keyof typeof LIMITS, value: unknown): string {
  if (typeof value !== 'string') throw new SignatureEvidenceError(field, 'must be a string');
  const v =
    field === 'typedName' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : value.trim();
  if (v.length === 0) throw new SignatureEvidenceError(field, 'must not be empty');
  if (v.length > LIMITS[field])
    throw new SignatureEvidenceError(field, `must be at most ${LIMITS[field]} characters`);
  if (CONTROL.test(v))
    throw new SignatureEvidenceError(field, 'must not contain control characters');
  return v;
}

function optional(field: 'ip' | 'userAgent' | 'sessionHash', value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return text(field, value);
}

function instant(value: unknown): string {
  const date =
    value instanceof Date ? value : typeof value === 'string' ? new Date(value) : undefined;
  if (date === undefined || Number.isNaN(date.getTime())) {
    throw new SignatureEvidenceError('signedAt', 'must be a valid Date or ISO-8601 string');
  }
  return date.toISOString();
}

function documentDigest(value: unknown): string {
  if (typeof value !== 'string')
    throw new SignatureEvidenceError('documentSha256', 'must be a string');
  const hex = value
    .trim()
    .toLowerCase()
    .replace(/^sha256:/, '');
  if (!HEX64.test(hex))
    throw new SignatureEvidenceError('documentSha256', 'must be 64 hex characters (SHA-256)');
  return hex;
}

/** Validate and normalize the evidence. Throws `SignatureEvidenceError` naming the bad field. */
export function createSignatureEvidence(input: SignatureEvidenceInput): SignatureEvidence {
  const ip = optional('ip', input.ip);
  const userAgent = optional('userAgent', input.userAgent);
  const sessionHash = optional('sessionHash', input.sessionHash);
  return {
    schema: SIGNATURE_EVIDENCE_SCHEMA,
    signerId: text('signerId', input.signerId),
    typedName: text('typedName', input.typedName),
    consentVersion: text('consentVersion', input.consentVersion),
    signedAt: instant(input.signedAt),
    documentSha256: documentDigest(input.documentSha256),
    ...(ip !== undefined ? { ip } : {}),
    ...(userAgent !== undefined ? { userAgent } : {}),
    ...(sessionHash !== undefined ? { sessionHash } : {}),
  };
}

/** The exact string the evidence digest and the chain link cover (keys sorted). */
export function canonicalEvidence(evidence: SignatureEvidence): string {
  return canonicalPayload(evidence);
}

// ─── digests ─────────────────────────────────────────────────────────────────

const encoder = new TextEncoder();

async function sha256Hex(material: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined)
    throw new Error(
      'signature-evidence: Web Crypto (globalThis.crypto.subtle) is not available here',
    );
  const bytes = new Uint8Array(await subtle.digest('SHA-256', encoder.encode(material)));
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
}

let nodeCrypto: typeof NodeCrypto | undefined;

function sha256HexSync(material: string): string {
  if (nodeCrypto === undefined) {
    const getBuiltin =
      typeof process === 'undefined'
        ? undefined
        : (process as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
    if (typeof getBuiltin !== 'function') {
      throw new Error(
        'signature-evidence: the *Sync functions need Node 22.3+; use the async API elsewhere',
      );
    }
    nodeCrypto = getBuiltin('node:crypto') as typeof NodeCrypto;
  }
  return nodeCrypto.createHash('sha256').update(material, 'utf8').digest('hex');
}

/** Lowercase hex SHA-256 of `canonicalEvidence(evidence)` (Web Crypto). */
export function evidenceSha256(evidence: SignatureEvidence): Promise<string> {
  return sha256Hex(canonicalEvidence(evidence));
}

/** `evidenceSha256` on `node:crypto`, synchronous. Node only. */
export function evidenceSha256Sync(evidence: SignatureEvidence): string {
  return sha256HexSync(canonicalEvidence(evidence));
}

// ─── sealing ─────────────────────────────────────────────────────────────────

export interface SealSignatureOptions {
  /** The previous link's hash (an earlier signature on the same record). Default: genesis. */
  readonly prevHash?: string;
  /** Genesis anchor when `prevHash` is absent (`lar:LAR-0042-2026-003`), binding the seal to its record. */
  readonly anchor?: string;
}

function prevHashOf(options: SealSignatureOptions): string {
  return (
    options.prevHash ?? genesisHash(options.anchor !== undefined ? { anchor: options.anchor } : {})
  );
}

/** Validate, digest and link the evidence. */
export async function sealSignature(
  input: SignatureEvidenceInput,
  options: SealSignatureOptions = {},
): Promise<SignatureSeal> {
  const payload = createSignatureEvidence(input);
  const prevHash = prevHashOf(options);
  const [digest, hash] = await Promise.all([evidenceSha256(payload), hashLink(prevHash, payload)]);
  return { payload, prevHash, hash, evidenceSha256: digest };
}

/** `sealSignature` on `node:crypto`, synchronous. Node only. */
export function sealSignatureSync(
  input: SignatureEvidenceInput,
  options: SealSignatureOptions = {},
): SignatureSeal {
  const payload = createSignatureEvidence(input);
  const prevHash = prevHashOf(options);
  return {
    payload,
    prevHash,
    hash: hashLinkSync(prevHash, payload),
    evidenceSha256: evidenceSha256Sync(payload),
  };
}

// ─── verification ────────────────────────────────────────────────────────────

export type SignatureBreakReason =
  /** The stored evidence is not a normalized `signature-evidence/1` record. */
  | 'invalid-evidence'
  /** `evidenceSha256` does not match the evidence. */
  | 'evidence-digest-mismatch'
  /** `prevHash` is not the one expected (`options.prevHash`, or the anchored genesis). */
  | 'prev-hash-mismatch'
  /** The link hash does not cover this evidence and `prevHash`. */
  | 'hash-mismatch'
  /** The evidence names other document bytes than `options.documentSha256`. */
  | 'document-mismatch'
  /** The seal is intact but is not the trusted `options.expectedHash`. */
  | 'unexpected-hash';

export type SignatureVerification =
  | { readonly ok: true; readonly hash: string; readonly evidence: SignatureEvidence }
  | { readonly ok: false; readonly reason: SignatureBreakReason; readonly message: string };

export interface VerifySignatureOptions extends SealSignatureOptions {
  /** SHA-256 of the document bytes in hand (hex or `sha256:<hex>`): proves the seal is over THIS document. */
  readonly documentSha256?: string;
  /** Trusted hash stored elsewhere (the record's head). */
  readonly expectedHash?: string;
}

type Digests = (
  seal: SignatureSeal,
) => { evidence: string; link: string } | Promise<{ evidence: string; link: string }>;

function precheck(
  seal: SignatureSeal,
  options: VerifySignatureOptions,
): SignatureVerification | SignatureEvidence {
  const fail = (reason: SignatureBreakReason, message: string): SignatureVerification => ({
    ok: false,
    reason,
    message,
  });
  let evidence: SignatureEvidence;
  try {
    evidence = createSignatureEvidence(seal.payload);
  } catch (error) {
    return fail('invalid-evidence', error instanceof Error ? error.message : String(error));
  }
  if (
    seal.payload?.schema !== SIGNATURE_EVIDENCE_SCHEMA ||
    canonicalPayload(seal.payload) !== canonicalEvidence(evidence)
  ) {
    return fail('invalid-evidence', 'evidence is not a normalized signature-evidence/1 record');
  }
  if (
    (options.prevHash !== undefined || options.anchor !== undefined) &&
    seal.prevHash !== prevHashOf(options)
  ) {
    return fail('prev-hash-mismatch', 'prevHash is not the expected previous link or genesis');
  }
  if (options.documentSha256 !== undefined) {
    let expected: string;
    try {
      expected = documentDigest(options.documentSha256);
    } catch (error) {
      return fail('document-mismatch', error instanceof Error ? error.message : String(error));
    }
    if (evidence.documentSha256 !== expected)
      return fail('document-mismatch', 'the seal is over other document bytes');
  }
  return evidence;
}

function conclude(
  seal: SignatureSeal,
  evidence: SignatureEvidence,
  digests: { evidence: string; link: string },
  options: VerifySignatureOptions,
): SignatureVerification {
  if (seal.evidenceSha256 !== digests.evidence) {
    return {
      ok: false,
      reason: 'evidence-digest-mismatch',
      message: 'evidenceSha256 does not match the evidence',
    };
  }
  if (seal.hash !== digests.link) {
    return {
      ok: false,
      reason: 'hash-mismatch',
      message: 'the link hash does not cover this evidence',
    };
  }
  if (options.expectedHash !== undefined && seal.hash !== options.expectedHash) {
    return { ok: false, reason: 'unexpected-hash', message: 'the seal is not the trusted hash' };
  }
  return { ok: true, hash: seal.hash, evidence };
}

const asyncDigests: Digests = async (seal) => {
  const [evidence, link] = await Promise.all([
    evidenceSha256(seal.payload),
    hashLink(seal.prevHash, seal.payload),
  ]);
  return { evidence, link };
};

const syncDigests = (seal: SignatureSeal) => ({
  evidence: evidenceSha256Sync(seal.payload),
  link: hashLinkSync(seal.prevHash, seal.payload),
});

/**
 * Re-derive everything a seal claims. Never throws for a bad seal: the first failure comes
 * back as `{ ok: false, reason }`. Verify a run of seals on one record with `verifyChain`.
 */
export async function verifySignature(
  seal: SignatureSeal,
  options: VerifySignatureOptions = {},
): Promise<SignatureVerification> {
  const pre = precheck(seal, options);
  if ('ok' in pre) return pre;
  try {
    return conclude(seal, pre, await asyncDigests(seal), options);
  } catch (error) {
    return {
      ok: false,
      reason: 'hash-mismatch',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/** `verifySignature` on `node:crypto`, synchronous. Node only. */
export function verifySignatureSync(
  seal: SignatureSeal,
  options: VerifySignatureOptions = {},
): SignatureVerification {
  const pre = precheck(seal, options);
  if ('ok' in pre) return pre;
  try {
    return conclude(seal, pre, syncDigests(seal), options);
  } catch (error) {
    return {
      ok: false,
      reason: 'hash-mismatch',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
