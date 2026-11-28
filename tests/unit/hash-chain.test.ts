/**
 * Tamper-evident hash chains (@classytic/primitives/hash-chain).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  appendLink,
  appendLinkSync,
  CanonicalizeError,
  type ChainLink,
  canonicalPayload,
  chainHead,
  DEFAULT_HASH_ALGORITHM,
  genesisHash,
  HASH_ALGORITHMS,
  HashChainError,
  hashLink,
  hashLinkSync,
  isHashAlgorithm,
  parseLinkHash,
  verifyChain,
  verifyChainSync,
} from '../../src/security/hash-chain.js';

interface Event {
  readonly seq: number;
  readonly type: string;
  readonly at?: string | Date;
  readonly actor?: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

function build(n: number): ChainLink<Event>[] {
  let chain: ChainLink<Event>[] = [];
  for (let i = 0; i < n; i++) chain = appendLinkSync(chain, { seq: i, type: `e${i}` });
  return chain;
}

// ─── Golden vectors: computed outside the module (scripted node:crypto) ──────

const G = {
  l0: 'sha256:6c63fb8e2401f1cd0a64a10829c8541dfacbc53de33f711bd965f2db83ce9b85',
  l1: 'sha256:7f796ce3c3cb5aa0d17af6e8ee072ec8ad1fea59bf6deac64bf49de7319e04c4',
  l2: 'sha512:bf080c7d9af31af08014a5410275d2defd31ed2cb840086d693f059f62416b7a47c4c0b39c9a0906c08c4c15e0df97e16025fa17bdd469901bb1adfcf821cb98',
  a0: 'sha384:acd338145bbadf4aa11e099f349e5bb6d661cc60b801aaa86684cdfb20bc08112e455fbca2559ae27c7a34505544936c',
} as const;

const P0: Event = { type: 'incident.reported', seq: 0, at: '2026-11-15T08:00:00.000Z' };
const P1: Event = {
  type: 'incident.assigned',
  seq: 1,
  at: new Date('2026-11-15T08:05:00.000Z'),
  actor: 'u-7',
  data: { tags: ['a', 'b'], note: undefined },
};
const P2: Event = { seq: 2, type: 'incident.closed' };

describe('golden vectors', () => {
  it('sync and async produce the pinned hashes, including a mid-chain algorithm change', async () => {
    expect(hashLinkSync('sha256:genesis', P0)).toBe(G.l0);
    expect(await hashLink('sha256:genesis', P0)).toBe(G.l0);
    expect(hashLinkSync(G.l0, P1)).toBe(G.l1);
    expect(await hashLink(G.l0, P1)).toBe(G.l1);
    expect(hashLinkSync(G.l1, P2, 'sha512')).toBe(G.l2);
    expect(await hashLink(G.l1, P2, 'sha512')).toBe(G.l2);

    let chain: ChainLink<Event>[] = await appendLink([], P0);
    chain = await appendLink(chain, P1);
    chain = await appendLink(chain, P2, { algo: 'sha512' });
    expect(chain.map((l) => l.hash)).toEqual([G.l0, G.l1, G.l2]);
    expect(await verifyChain(chain)).toEqual({ ok: true, length: 3, head: G.l2 });
    expect(verifyChainSync(chain)).toEqual({ ok: true, length: 3, head: G.l2 });
  });

  it('anchored genesis', async () => {
    const genesis = genesisHash({ algo: 'sha384', anchor: 'incident:INC-0042' });
    expect(genesis).toBe('sha384:genesis:incident:INC-0042');
    const chain = await appendLink([], { n: 1 }, { algo: 'sha384', genesis });
    expect(chain[0]?.hash).toBe(G.a0);
    expect(await verifyChain(chain, { genesis })).toMatchObject({ ok: true });
    // Without the anchor the verifier expects the plain genesis: a foreign chain.
    expect(await verifyChain(chain)).toMatchObject({ ok: false, reason: 'genesis-mismatch' });
    const other = genesisHash({ algo: 'sha384', anchor: 'incident:INC-0043' });
    expect(await verifyChain(chain, { genesis: other })).toMatchObject({
      ok: false,
      brokenAt: 0,
      reason: 'genesis-mismatch',
    });
  });

  it('is byte-compatible with the @classytic/esign 0.1 evidence chain for plain JSON payloads', () => {
    // esign: sha256(prevHash + "\n" + canonicalJson({seq,event,at,actor,data})), genesis "sha256:genesis".
    const esignHash = (prev: string, body: string) =>
      `sha256:${createHash('sha256').update(`${prev}\n${body}`, 'utf8').digest('hex')}`;
    const e0 = esignHash(
      'sha256:genesis',
      '{"at":"2026-07-07T10:00:00Z","event":"request.sent","seq":0}',
    );
    const e1 = esignHash(
      e0,
      '{"actor":"buyer","at":"2026-07-07T10:05:00Z","data":{"ip":"10.0.0.1"},"event":"party.signed","seq":1}',
    );
    const link0 = hashLinkSync(genesisHash(), {
      seq: 0,
      event: 'request.sent',
      at: '2026-07-07T10:00:00Z',
      actor: undefined,
      data: undefined,
    });
    expect(link0).toBe(e0);
    expect(
      hashLinkSync(link0, {
        seq: 1,
        event: 'party.signed',
        at: '2026-07-07T10:05:00Z',
        actor: 'buyer',
        data: { ip: '10.0.0.1' },
      }),
    ).toBe(e1);
  });
});

// ─── Tamper detection ────────────────────────────────────────────────────────

describe('tamper detection', () => {
  it('an empty chain verifies, with the genesis as head', async () => {
    expect(await verifyChain([])).toEqual({ ok: true, length: 0, head: 'sha256:genesis' });
  });

  it('edit: a changed payload breaks at that link', async () => {
    const chain = build(5);
    const edited = chain.map((l, i) =>
      i === 2 ? { ...l, payload: { ...l.payload, type: 'x' } } : l,
    );
    expect(await verifyChain(edited)).toMatchObject({
      ok: false,
      brokenAt: 2,
      reason: 'hash-mismatch',
    });
  });

  it('edit + rehash: the NEXT link no longer points at it', async () => {
    const chain = build(5);
    const forged = { ...(chain[2] as ChainLink<Event>), payload: { seq: 2, type: 'forged' } };
    const rehashed = { ...forged, hash: hashLinkSync(forged.prevHash, forged.payload) };
    const tampered = chain.map((l, i) => (i === 2 ? rehashed : l));
    expect(await verifyChain(tampered)).toMatchObject({
      ok: false,
      brokenAt: 3,
      reason: 'prev-hash-mismatch',
    });
  });

  it('edit + rehash of the whole tail: only the trusted head catches it', async () => {
    const chain = build(4);
    const trustedHead = chainHead(chain);
    let rebuilt: ChainLink<Event>[] = chain.slice(0, 1);
    rebuilt = appendLinkSync(rebuilt, { seq: 1, type: 'rewritten' });
    rebuilt = appendLinkSync(rebuilt, { seq: 2, type: 'e2' });
    rebuilt = appendLinkSync(rebuilt, { seq: 3, type: 'e3' });
    expect(await verifyChain(rebuilt)).toMatchObject({ ok: true });
    expect(await verifyChain(rebuilt, { expectedHead: trustedHead })).toMatchObject({
      ok: false,
      brokenAt: 3,
      reason: 'head-mismatch',
    });
  });

  it('a changed prevHash is caught even if it points nowhere', async () => {
    const chain = build(3);
    const bad = chain.map((l, i) => (i === 1 ? { ...l, prevHash: `sha256:${'0'.repeat(64)}` } : l));
    expect(await verifyChain(bad)).toMatchObject({ brokenAt: 1, reason: 'prev-hash-mismatch' });
  });

  it('insert: a well-formed link spliced in breaks the link after it', async () => {
    const chain = build(4);
    const prev = chain[1] as ChainLink<Event>;
    const payload: Event = { seq: 99, type: 'inserted' };
    const inserted: ChainLink<Event> = {
      payload,
      prevHash: prev.hash,
      hash: hashLinkSync(prev.hash, payload),
    };
    const spliced = [...chain.slice(0, 2), inserted, ...chain.slice(2)];
    expect(await verifyChain(spliced)).toMatchObject({
      ok: false,
      brokenAt: 3,
      reason: 'prev-hash-mismatch',
    });
  });

  it('delete in the middle', async () => {
    const chain = build(5);
    const cut = [...chain.slice(0, 2), ...chain.slice(3)];
    expect(await verifyChain(cut)).toMatchObject({ brokenAt: 2, reason: 'prev-hash-mismatch' });
  });

  it('delete the first link', async () => {
    expect(await verifyChain(build(3).slice(1))).toMatchObject({
      brokenAt: 0,
      reason: 'genesis-mismatch',
    });
  });

  it('delete the tail: invisible to the links, caught by expectedLength / expectedHead', async () => {
    const chain = build(5);
    const head = chainHead(chain);
    const short = chain.slice(0, 3);
    expect(await verifyChain(short)).toMatchObject({ ok: true, length: 3 });
    expect(await verifyChain(short, { expectedLength: 5 })).toMatchObject({
      ok: false,
      brokenAt: 3,
      reason: 'length-mismatch',
    });
    expect(await verifyChain(short, { expectedHead: head })).toMatchObject({
      ok: false,
      brokenAt: 2,
      reason: 'head-mismatch',
    });
    expect(await verifyChain(chain, { expectedHead: head, expectedLength: 5 })).toMatchObject({
      ok: true,
    });
  });

  it('reorder', async () => {
    const chain = build(4);
    const swapped = [chain[0], chain[2], chain[1], chain[3]] as ChainLink<Event>[];
    expect(await verifyChain(swapped)).toMatchObject({ brokenAt: 1, reason: 'prev-hash-mismatch' });
  });

  it('malformed hashes and garbage entries come back as a result, never a throw', async () => {
    const chain = build(2);
    const cases: unknown[] = [
      { ...chain[0], hash: 'sha256:XYZ' },
      { ...chain[0], hash: 'sha256:abc' },
      { ...chain[0], hash: `md5:${'a'.repeat(32)}` },
      { ...chain[0], hash: null },
      null,
      'link',
    ];
    for (const c of cases) {
      const v = verifyChainSync([c] as unknown as ChainLink<Event>[]);
      expect(v).toMatchObject({ ok: false, brokenAt: 0, reason: 'malformed-hash' });
    }
  });

  it('an unserializable stored payload is a break, not a throw', async () => {
    const chain = build(2);
    const bad = [
      chain[0],
      { ...chain[1], payload: { n: Number.NaN } },
    ] as unknown as ChainLink<Event>[];
    expect(await verifyChain(bad)).toMatchObject({ brokenAt: 1, reason: 'unserializable-payload' });
  });

  it('algorithms: narrowing the accepted set refuses a downgrade', async () => {
    const chain = appendLinkSync([], { n: 1 }, { algo: 'sha256' });
    expect(await verifyChain(chain, { algorithms: ['sha512'] })).toMatchObject({
      ok: false,
      reason: 'unsupported-algorithm',
    });
  });

  it('a hash relabelled to another algorithm does not verify', async () => {
    const chain = appendLinkSync([], { n: 1 }, { algo: 'sha512' });
    const link = chain[0] as ChainLink<{ n: number }>;
    const hex = (parseLinkHash(link.hash)?.hex ?? '').slice(0, 96);
    const relabelled = [{ ...link, hash: `sha384:${hex}` }];
    expect(await verifyChain(relabelled)).toMatchObject({ ok: false, brokenAt: 0 });
  });
});

describe('stored entries of any shape (payloadOf)', () => {
  interface TimelineDoc {
    readonly seq: number;
    readonly type: string;
    readonly by: string;
    readonly prevHash: string;
    readonly hash: string;
    readonly _id: string;
  }

  it('verifies a flat document, hashing only what payloadOf returns', async () => {
    const genesis = genesisHash({ anchor: 'incident:INC-1' });
    const docs: TimelineDoc[] = [];
    let prev = genesis;
    for (let seq = 0; seq < 3; seq++) {
      const payload = { seq, type: `t${seq}`, by: 'u1' };
      const hash = await hashLink(prev, payload);
      docs.push({ ...payload, prevHash: prev, hash, _id: `id${seq}` });
      prev = hash;
    }
    const payloadOf = (d: TimelineDoc) => ({ seq: d.seq, type: d.type, by: d.by });
    expect(await verifyChain(docs, { payloadOf, genesis })).toMatchObject({ ok: true, length: 3 });
    const edited = docs.map((d, i) => (i === 1 ? { ...d, by: 'u2' } : d));
    expect(verifyChainSync(edited, { payloadOf, genesis })).toMatchObject({
      brokenAt: 1,
      reason: 'hash-mismatch',
    });
  });

  it('a non-canonicalize error from payloadOf is a bug, so it propagates', async () => {
    const chain = build(1);
    await expect(
      verifyChain(chain, {
        payloadOf: () => {
          throw new TypeError('boom');
        },
      }),
    ).rejects.toThrow(TypeError);
  });
});

// ─── Canonical payload ───────────────────────────────────────────────────────

describe('canonicalPayload', () => {
  it('sorts keys at every depth and keeps array order', () => {
    expect(canonicalPayload({ b: 1, a: { d: [3, 1], c: 'x' } })).toBe(
      '{"a":{"c":"x","d":[3,1]},"b":1}',
    );
    expect(canonicalPayload({ a: { c: 'x', d: [3, 1] }, b: 1 })).toBe(
      canonicalPayload({ b: 1, a: { d: [3, 1], c: 'x' } }),
    );
  });

  it('sorts by UTF-16 code unit, including digit-like keys', () => {
    expect(canonicalPayload({ b: 1, B: 2, '10': 3, '9': 4, é: 5 })).toBe(
      '{"10":3,"9":4,"B":2,"b":1,"é":5}',
    );
  });

  it('omits undefined object properties; refuses undefined elsewhere', () => {
    expect(canonicalPayload({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalPayload({ a: 1, b: undefined })).toBe(canonicalPayload({ a: 1 }));
    expect(canonicalPayload({ n: { x: undefined } })).toBe('{"n":{}}');
    expect(() => canonicalPayload(undefined)).toThrow(CanonicalizeError);
    expect(() => canonicalPayload([1, undefined])).toThrow(CanonicalizeError);
    // biome-ignore lint/suspicious/noSparseArray: the hole is the case under test
    expect(() => canonicalPayload([1, , 3])).toThrow(CanonicalizeError);
  });

  it('null is a value, distinct from absent', () => {
    expect(canonicalPayload({ a: null })).toBe('{"a":null}');
    expect(hashLinkSync('sha256:genesis', { a: null })).not.toBe(
      hashLinkSync('sha256:genesis', {}),
    );
  });

  it('Date is explicit, and distinct from its ISO string', () => {
    const at = new Date('2026-11-15T00:00:00Z');
    expect(canonicalPayload({ at })).toBe('{"at":{"$date":"2026-11-15T00:00:00.000Z"}}');
    expect(canonicalPayload({ at })).not.toBe(canonicalPayload({ at: at.toISOString() }));
    expect(() => canonicalPayload({ at: new Date('nope') })).toThrow(CanonicalizeError);
  });

  it('nested arrays and objects', () => {
    expect(canonicalPayload([[{ b: [], a: {} }], []])).toBe('[[{"a":{},"b":[]}],[]]');
  });

  it('strings: escapes, unicode and lone surrogates are unambiguous', () => {
    expect(canonicalPayload({ s: 'a"b\\c\n' })).toBe('{"s":"a\\"b\\\\c\\n"}');
    expect(hashLinkSync('sha256:genesis', { s: '\ud800' })).not.toBe(
      hashLinkSync('sha256:genesis', { s: '�' }),
    );
  });

  it('numbers: -0 is 0, non-finite throws', () => {
    expect(canonicalPayload({ n: -0 })).toBe('{"n":0}');
    expect(canonicalPayload({ n: 1e21 })).toBe('{"n":1e+21}');
    for (const n of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => canonicalPayload({ n })).toThrow(CanonicalizeError);
    }
  });

  it('refuses values that would hash ambiguously', () => {
    class Id {
      readonly v: string;
      constructor(v: string) {
        this.v = v;
      }
    }
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const bad of [
      { n: 1n },
      { f: () => 1 },
      { s: Symbol('x') },
      { m: new Map() },
      { s: new Set() },
      { id: new Id('x') },
      cyclic,
    ]) {
      expect(() => canonicalPayload(bad)).toThrow(CanonicalizeError);
    }
  });

  it('a shared (non-cyclic) reference is fine', () => {
    const shared = { k: 1 };
    expect(canonicalPayload({ a: shared, b: shared })).toBe('{"a":{"k":1},"b":{"k":1}}');
  });

  it('a null-prototype object is plain data', () => {
    const o = Object.create(null) as Record<string, unknown>;
    o.b = 2;
    o.a = 1;
    expect(canonicalPayload(o)).toBe('{"a":1,"b":2}');
  });
});

// ─── Inputs, helpers ─────────────────────────────────────────────────────────

describe('inputs and helpers', () => {
  it('algorithm guards', () => {
    expect(HASH_ALGORITHMS).toEqual(['sha256', 'sha384', 'sha512']);
    expect(DEFAULT_HASH_ALGORITHM).toBe('sha256');
    expect(isHashAlgorithm('sha512')).toBe(true);
    expect(isHashAlgorithm('md5')).toBe(false);
    expect(() => hashLinkSync('sha256:genesis', {}, 'md5' as 'sha256')).toThrow(HashChainError);
    expect(() => genesisHash({ algo: 'sha1' as 'sha256' })).toThrow(HashChainError);
  });

  it('async API rejects instead of throwing synchronously', async () => {
    await expect(hashLink('', {})).rejects.toThrow(HashChainError);
    await expect(hashLink('sha256:genesis', undefined)).rejects.toThrow(CanonicalizeError);
  });

  it('prevHash and anchor must be single-line', () => {
    expect(() => hashLinkSync('sha256:genesis\n{}', {})).toThrow(HashChainError);
    expect(() => hashLinkSync('', {})).toThrow(HashChainError);
    expect(() => genesisHash({ anchor: '' })).toThrow(HashChainError);
    expect(() => genesisHash({ anchor: 'a\nb' })).toThrow(HashChainError);
    expect(() => genesisHash({ anchor: 'x'.repeat(513) })).toThrow(HashChainError);
  });

  it('parseLinkHash', () => {
    const h = hashLinkSync('sha256:genesis', {});
    expect(parseLinkHash(h)).toEqual({ algo: 'sha256', hex: h.slice(7) });
    expect(parseLinkHash('sha256:genesis')).toBeNull();
    expect(parseLinkHash(`sha512:${'a'.repeat(64)}`)).toBeNull();
    expect(parseLinkHash(`SHA256:${'a'.repeat(64)}`)).toBeNull();
    expect(parseLinkHash(42)).toBeNull();
  });

  it('appendLink never mutates its input and defaults the genesis to the link algorithm', async () => {
    const chain = build(2);
    const copy = structuredClone(chain);
    const next = await appendLink(chain, { seq: 2, type: 'e2' });
    expect(chain).toEqual(copy);
    expect(next).toHaveLength(3);
    const fresh = appendLinkSync([], { n: 1 }, { algo: 'sha512' });
    expect(fresh[0]?.prevHash).toBe('sha512:genesis');
    expect(verifyChainSync(fresh)).toMatchObject({ ok: true });
  });

  it('a chain continued from a sealed segment verifies with that head as genesis', () => {
    const first = build(3);
    const sealedHead = chainHead(first);
    const second = appendLinkSync([], { seq: 3, type: 'e3' }, { genesis: sealedHead });
    expect(second[0]?.prevHash).toBe(sealedHead);
    expect(verifyChainSync(second, { genesis: sealedHead })).toMatchObject({ ok: true });
    expect(verifyChainSync(second)).toMatchObject({ reason: 'genesis-mismatch' });
  });

  it('round-trips through JSON when the payload is JSON-native', () => {
    const chain = build(4);
    const restored = JSON.parse(JSON.stringify(chain)) as ChainLink<Event>[];
    expect(verifyChainSync(restored)).toMatchObject({ ok: true, length: 4 });
  });
});

// ─── Randomized properties (seeded; no fast-check dependency) ────────────────

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomValue(rand: () => number, depth: number): unknown {
  const r = rand();
  if (depth > 3 || r < 0.35) {
    const k = Math.floor(rand() * 4);
    if (k === 0) return Math.floor(rand() * 1000) - 500;
    if (k === 1) return rand().toString(36).slice(2, 7);
    if (k === 2) return rand() < 0.5;
    return null;
  }
  if (r < 0.65) {
    return Array.from({ length: Math.floor(rand() * 4) }, () => randomValue(rand, depth + 1));
  }
  const o: Record<string, unknown> = {};
  for (let i = Math.floor(rand() * 4); i > 0; i--) {
    o[rand().toString(36).slice(2, 5)] = randomValue(rand, depth + 1);
  }
  return o;
}

function shuffledKeys(v: unknown, rand: () => number): unknown {
  if (Array.isArray(v)) return v.map((x) => shuffledKeys(x, rand));
  if (v !== null && typeof v === 'object') {
    const entries = Object.entries(v).sort(() => rand() - 0.5);
    return Object.fromEntries(entries.map(([k, x]) => [k, shuffledKeys(x, rand)]));
  }
  return v;
}

describe('properties (200 seeded cases each)', () => {
  it('key order never changes the hash; sync equals async', async () => {
    const rand = prng(20261115);
    for (let i = 0; i < 200; i++) {
      const payload = { seq: i, data: randomValue(rand, 0) };
      const a = hashLinkSync('sha256:genesis', payload);
      expect(hashLinkSync('sha256:genesis', shuffledKeys(payload, rand))).toBe(a);
      expect(await hashLink('sha256:genesis', payload)).toBe(a);
    }
  });

  it('any single mutation (edit, insert, delete, swap) of a valid chain is detected', async () => {
    const rand = prng(42);
    for (let trial = 0; trial < 200; trial++) {
      const n = 2 + Math.floor(rand() * 8);
      let chain: ChainLink<unknown>[] = [];
      const algo = HASH_ALGORITHMS[Math.floor(rand() * 3)] ?? 'sha256';
      for (let i = 0; i < n; i++) {
        chain = appendLinkSync(chain, { i, v: randomValue(rand, 0) }, { algo });
      }
      const head = chainHead(chain);
      const at = Math.floor(rand() * n);
      const op = Math.floor(rand() * 4);
      let tampered: ChainLink<unknown>[];
      if (op === 0) {
        tampered = chain.map((l, i) => (i === at ? { ...l, payload: { i, v: 'tampered' } } : l));
      } else if (op === 1) {
        const prev = chain[at] as ChainLink<unknown>;
        const payload = { i: -1 };
        const extra = {
          payload,
          prevHash: prev.hash,
          hash: hashLinkSync(prev.hash, payload, algo),
        };
        tampered = [...chain.slice(0, at + 1), extra, ...chain.slice(at + 1)];
      } else if (op === 2) {
        tampered = chain.filter((_, i) => i !== at);
      } else {
        const j = (at + 1) % n;
        tampered = chain.slice();
        tampered[at] = chain[j] as ChainLink<unknown>;
        tampered[j] = chain[at] as ChainLink<unknown>;
      }
      const v = verifyChainSync(tampered, { expectedHead: head, expectedLength: n });
      expect(v.ok, `trial ${trial} op ${op} at ${at}`).toBe(false);
    }
  });
});
