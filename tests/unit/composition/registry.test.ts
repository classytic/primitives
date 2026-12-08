/** `createRegistry`: duplicate names both owners, unknown lists keys, override needs a reason, frozen refuses. */
import { describe, expect, it } from 'vitest';
import { createRegistry, RegistryError } from '../../../src/composition/registry.js';

interface Carrier {
  code: string;
  rate: number;
}

const carriers = () => createRegistry<Carrier>({ name: 'logistics.carrier', keyOf: (c) => c.code });

function caught(fn: () => unknown): RegistryError {
  try {
    fn();
  } catch (e) {
    if (e instanceof RegistryError) return e;
    throw e;
  }
  throw new Error('expected a RegistryError');
}

describe('createRegistry', () => {
  it('a duplicate key throws naming both owners', () => {
    const r = carriers();
    r.register({ code: 'pathao', rate: 60 }, { owner: '@classytic/carrier-bd' });
    const e = caught(() => r.register({ code: 'pathao', rate: 70 }, { owner: 'host' }));
    expect(e.code).toBe('REGISTRY_DUPLICATE_KEY');
    expect(e.message).toContain('@classytic/carrier-bd');
    expect(e.message).toContain('"host"');
    expect(e.context).toMatchObject({
      key: 'pathao',
      existingOwner: '@classytic/carrier-bd',
      owner: 'host',
    });
    expect(r.require('pathao').rate).toBe(60);
  });

  it('an unknown key lists the registered keys; get answers undefined', () => {
    const r = carriers();
    r.register({ code: 'pathao', rate: 60 }, { owner: 'a' });
    r.register({ code: 'redx', rate: 55 }, { owner: 'b' });
    const e = caught(() => r.require('steadfast'));
    expect(e.code).toBe('REGISTRY_UNKNOWN_KEY');
    expect(e.suggestion).toContain('pathao, redx');
    expect(r.get('steadfast')).toBeUndefined();
  });

  it('an override takes a reason, which list() shows', () => {
    const r = carriers();
    r.register({ code: 'redx', rate: 55 }, { owner: '@classytic/carrier-bd' });
    expect(
      caught(() => r.register({ code: 'redx', rate: 50 }, { owner: 'host', replace: ' ' })).code,
    ).toBe('REGISTRY_REASON_REQUIRED');
    r.register(
      { code: 'redx', rate: 50 },
      { owner: 'host', replace: 'redx contract rates differ' },
    );
    expect(r.require('redx').rate).toBe(50);
    expect(r.list()).toEqual([
      {
        key: 'redx',
        owner: 'host',
        replacedFrom: { owner: '@classytic/carrier-bd', reason: 'redx contract rates differ' },
      },
    ]);
  });

  it('replacing a key nobody registered throws', () => {
    const e = caught(() =>
      carriers().register({ code: 'redx', rate: 1 }, { owner: 'host', replace: 'why' }),
    );
    expect(e.code).toBe('REGISTRY_NOTHING_TO_REPLACE');
  });

  it('a frozen registry refuses a late register', () => {
    const r = carriers();
    r.register({ code: 'pathao', rate: 60 }, { owner: 'a' });
    r.freeze();
    expect(r.frozen).toBe(true);
    expect(caught(() => r.register({ code: 'redx', rate: 1 }, { owner: 'b' })).code).toBe(
      'REGISTRY_FROZEN',
    );
    expect(r.keys()).toEqual(['pathao']);
  });

  it('an empty key is refused', () => {
    expect(caught(() => carriers().register({ code: '', rate: 1 }, { owner: 'a' })).code).toBe(
      'REGISTRY_INVALID_KEY',
    );
  });

  it('two registries share nothing', () => {
    const a = carriers();
    const b = carriers();
    a.register({ code: 'pathao', rate: 60 }, { owner: 'a' });
    expect(b.has('pathao')).toBe(false);
  });
});
