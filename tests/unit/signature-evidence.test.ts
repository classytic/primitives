/**
 * Electronic acknowledgement evidence (@classytic/primitives/signature-evidence).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  appendLinkSync,
  canonicalPayload,
  genesisHash,
  verifyChainSync,
} from '../../src/security/hash-chain.js';
import {
  canonicalEvidence,
  createSignatureEvidence,
  evidenceSha256,
  evidenceSha256Sync,
  SIGNATURE_EVIDENCE_SCHEMA,
  SignatureEvidenceError,
  type SignatureEvidenceInput,
  type SignatureSeal,
  sealSignature,
  sealSignatureSync,
  verifySignature,
  verifySignatureSync,
} from '../../src/security/signature-evidence.js';

const DOC = createHash('sha256').update('the issued PDF bytes').digest('hex');

const input: SignatureEvidenceInput = {
  signerId: 'user-17',
  typedName: '  Sara   Al-Qahtani ',
  consentVersion: 'consent-v3',
  signedAt: new Date('2026-12-11T09:30:00.000Z'),
  documentSha256: `sha256:${DOC.toUpperCase()}`,
  ip: '10.0.0.4',
  userAgent: 'Mozilla/5.0',
  sessionHash: 'sha256:abc',
};

describe('createSignatureEvidence', () => {
  it('normalizes: collapsed name, ISO instant, lowercase bare digest, schema tag', () => {
    expect(createSignatureEvidence(input)).toEqual({
      schema: SIGNATURE_EVIDENCE_SCHEMA,
      signerId: 'user-17',
      typedName: 'Sara Al-Qahtani',
      consentVersion: 'consent-v3',
      signedAt: '2026-12-11T09:30:00.000Z',
      documentSha256: DOC,
      ip: '10.0.0.4',
      userAgent: 'Mozilla/5.0',
      sessionHash: 'sha256:abc',
    });
  });

  it('leaves absent optional fields out rather than empty', () => {
    const e = createSignatureEvidence({
      ...input,
      ip: null,
      userAgent: '',
      sessionHash: undefined,
    });
    expect(Object.keys(e)).not.toEqual(expect.arrayContaining(['ip']));
    expect(e).not.toHaveProperty('userAgent');
    expect(e).not.toHaveProperty('sessionHash');
  });

  it('NFC-normalizes the typed name so composed and decomposed input hash alike', () => {
    const composed = createSignatureEvidence({ ...input, typedName: 'Zoé' });
    const decomposed = createSignatureEvidence({ ...input, typedName: 'Zoé' });
    expect(canonicalEvidence(composed)).toBe(canonicalEvidence(decomposed));
  });

  it.each([
    ['signerId', { signerId: ' ' }],
    ['typedName', { typedName: 'x'.repeat(201) }],
    ['consentVersion', { consentVersion: 'v\u0000' }],
    ['signedAt', { signedAt: 'not a date' }],
    ['documentSha256', { documentSha256: 'abc' }],
    ['ip', { ip: '1'.repeat(65) }],
  ] as const)('refuses a bad %s, naming it', (field, patch) => {
    let error: unknown;
    try {
      createSignatureEvidence({ ...input, ...patch } as SignatureEvidenceInput);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(SignatureEvidenceError);
    expect((error as SignatureEvidenceError).field).toBe(field);
  });
});

describe('canonical form and digest', () => {
  it('canonical JSON is key-sorted and the digest is SHA-256 over it', async () => {
    const e = createSignatureEvidence(input);
    const canonical = canonicalEvidence(e);
    expect(canonical).toBe(canonicalPayload(e));
    expect(canonical.startsWith('{"consentVersion":')).toBe(true);
    const expected = createHash('sha256').update(canonical).digest('hex');
    expect(await evidenceSha256(e)).toBe(expected);
    expect(evidenceSha256Sync(e)).toBe(expected);
  });
});

describe('sealSignature', () => {
  it('links the evidence to genesis (or an anchor), async and sync agreeing', async () => {
    const seal = await sealSignature(input, { anchor: 'report:R-1' });
    expect(seal.prevHash).toBe(genesisHash({ anchor: 'report:R-1' }));
    expect(seal.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(seal.evidenceSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(sealSignatureSync(input, { anchor: 'report:R-1' })).toEqual(seal);
  });

  it('a run of seals on one record verifies as a hash chain', () => {
    const first = sealSignatureSync(input, { anchor: 'report:R-1' });
    const second = sealSignatureSync(
      { ...input, signerId: 'witness-2', typedName: 'Omar' },
      { prevHash: first.hash },
    );
    const result = verifyChainSync([first, second], {
      genesis: genesisHash({ anchor: 'report:R-1' }),
    });
    expect(result).toMatchObject({ ok: true, length: 2, head: second.hash });
    const rebuilt = appendLinkSync([], first.payload, { genesis: first.prevHash });
    expect(rebuilt[0]?.hash).toBe(first.hash);
  });
});

describe('verifySignature', () => {
  const seal = sealSignatureSync(input, { anchor: 'report:R-1' });

  it('accepts an intact seal over the document in hand', async () => {
    const opts = { anchor: 'report:R-1', documentSha256: DOC, expectedHash: seal.hash };
    expect(await verifySignature(seal, opts)).toMatchObject({ ok: true, hash: seal.hash });
    expect(verifySignatureSync(seal, opts)).toMatchObject({
      ok: true,
      evidence: { typedName: 'Sara Al-Qahtani' },
    });
  });

  const tampered: Array<[string, SignatureSeal, string]> = [
    [
      'an edited name',
      { ...seal, payload: { ...seal.payload, typedName: 'Someone Else' } },
      'evidence-digest-mismatch',
    ],
    [
      'an un-normalized payload',
      { ...seal, payload: { ...seal.payload, typedName: ' Sara Al-Qahtani' } },
      'invalid-evidence',
    ],
    [
      'a missing schema tag',
      { ...seal, payload: { ...seal.payload, schema: 'x' as typeof SIGNATURE_EVIDENCE_SCHEMA } },
      'invalid-evidence',
    ],
    [
      'an edited digest and payload',
      withDigest({ ...seal, payload: { ...seal.payload, consentVersion: 'consent-v1' } }),
      'hash-mismatch',
    ],
    [
      'a moved link',
      { ...seal, prevHash: genesisHash({ anchor: 'report:R-2' }) },
      'prev-hash-mismatch',
    ],
    [
      'a null payload',
      { ...seal, payload: null as unknown as SignatureSeal['payload'] },
      'invalid-evidence',
    ],
  ];

  it.each(tampered)('refuses %s', async (_label, bad, reason) => {
    expect(await verifySignature(bad, { anchor: 'report:R-1' })).toMatchObject({
      ok: false,
      reason,
    });
    expect(verifySignatureSync(bad, { anchor: 'report:R-1' })).toMatchObject({ ok: false, reason });
  });

  it('refuses a seal over other document bytes', () => {
    const other = createHash('sha256').update('another PDF').digest('hex');
    expect(verifySignatureSync(seal, { documentSha256: other })).toMatchObject({
      ok: false,
      reason: 'document-mismatch',
    });
  });

  it('refuses an intact seal that is not the trusted hash', () => {
    const other = sealSignatureSync(
      { ...input, signedAt: '2026-12-11T09:31:00Z' },
      { anchor: 'report:R-1' },
    );
    expect(verifySignatureSync(seal, { expectedHash: other.hash })).toMatchObject({
      ok: false,
      reason: 'unexpected-hash',
    });
  });
});

/** Recompute only the evidence digest, as a forger who forgot the link would. */
function withDigest(seal: SignatureSeal): SignatureSeal {
  return { ...seal, evidenceSha256: evidenceSha256Sync(seal.payload) };
}
