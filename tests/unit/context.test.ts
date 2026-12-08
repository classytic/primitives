import { describe, expect, it } from 'vitest';
import { operationIdentity } from '../../src/composition/context.js';

describe('operationIdentity', () => {
  it('normalizes IdLike ids to strings', () => {
    const oid = { toString: () => '507f1f77bcf86cd799439011' };
    expect(operationIdentity({ actorId: oid, organizationId: 'org-1' })).toEqual({
      actorId: '507f1f77bcf86cd799439011',
      organizationId: 'org-1',
    });
  });

  it('leaves out absent and empty ids', () => {
    expect(operationIdentity(undefined)).toEqual({});
    expect(operationIdentity({ actorId: '', organizationId: 'org-1' })).toEqual({
      organizationId: 'org-1',
    });
  });

  it('keeps only the identity of a full context', () => {
    expect(
      operationIdentity({ actorId: 'u1', traceId: 't', requestId: 'r' } as Parameters<
        typeof operationIdentity
      >[0]),
    ).toEqual({ actorId: 'u1' });
  });
});

describe('operationIdentity with explicit undefined', () => {
  it('accepts ids held as optional values', () => {
    const maybe: string | undefined = undefined;
    expect(operationIdentity({ actorId: maybe, organizationId: 'org-1' })).toEqual({
      organizationId: 'org-1',
    });
  });
});
