/**
 * `createRegistry` — the one keyed registry kernels and modules build on: a duplicate key throws
 * naming both owners, an override needs a written reason, a frozen registry refuses a late write.
 *
 * ```ts
 * const carriers = createRegistry<CarrierAdapter>({ name: 'logistics.carrier', keyOf: (c) => c.code });
 * carriers.register(adapter, { owner: '@classytic/carrier-bd' });
 * carriers.register(other, { owner: 'host', replace: 'redx contract rates differ' });
 * carriers.require('pathao'); // throws REGISTRY_UNKNOWN_KEY listing the registered keys
 * carriers.freeze();          // a later register throws REGISTRY_FROZEN
 * ```
 *
 * Instance-scoped: there is no module-global map.
 */

export type RegistryErrorCode =
  | 'REGISTRY_DUPLICATE_KEY'
  | 'REGISTRY_UNKNOWN_KEY'
  | 'REGISTRY_FROZEN'
  | 'REGISTRY_NOTHING_TO_REPLACE'
  | 'REGISTRY_REASON_REQUIRED'
  | 'REGISTRY_INVALID_KEY';

/** A registry refusal: a closed `code`, the facts in `context`, and what to do in `suggestion`. */
export class RegistryError extends Error {
  readonly code: RegistryErrorCode;
  readonly context: Readonly<Record<string, unknown>>;
  readonly suggestion: string;

  constructor(
    code: RegistryErrorCode,
    message: string,
    context: Record<string, unknown>,
    suggestion: string,
  ) {
    super(`${message} ${suggestion}`);
    this.name = 'RegistryError';
    this.code = code;
    this.context = Object.freeze({ ...context });
    this.suggestion = suggestion;
  }
}

export interface RegisterOptions {
  /** Who registers: a package name, a module name, or `host`. Named in every duplicate error. */
  readonly owner: string;
  /** Override an existing key. The reason is required and shown by `list()`. */
  readonly replace?: string;
}

/** One registered key, as the catalog shows it. */
export interface RegistryEntryInfo {
  readonly key: string;
  readonly owner: string;
  /** Set when this entry replaced another: whose it was and why. */
  readonly replacedFrom?: { readonly owner: string; readonly reason: string };
}

export interface Registry<T> {
  readonly name: string;
  register(item: T, options: RegisterOptions): void;
  /** The item under `key`, or `undefined`. */
  get(key: string): T | undefined;
  /** The item under `key`; throws `REGISTRY_UNKNOWN_KEY` listing every registered key. */
  require(key: string): T;
  has(key: string): boolean;
  keys(): string[];
  values(): T[];
  list(): RegistryEntryInfo[];
  /** Refuse every later `register`. Idempotent. */
  freeze(): void;
  readonly frozen: boolean;
}

export interface CreateRegistryOptions<T> {
  /** The registry's name in every error (`logistics.carrier`). */
  readonly name: string;
  /** The key an item registers under. */
  readonly keyOf: (item: T) => string;
}

interface Slot<T> {
  readonly item: T;
  readonly info: RegistryEntryInfo;
}

export function createRegistry<T>(options: CreateRegistryOptions<T>): Registry<T> {
  const { name, keyOf } = options;
  const slots = new Map<string, Slot<T>>();
  let frozen = false;

  const register = (item: T, opts: RegisterOptions): void => {
    const key = keyOf(item);
    if (typeof key !== 'string' || key.length === 0) {
      throw new RegistryError(
        'REGISTRY_INVALID_KEY',
        `[registry:${name}] "${opts.owner}" registered an item whose key is ${JSON.stringify(key)}.`,
        { registry: name, owner: opts.owner },
        'keyOf must return a non-empty string for every item.',
      );
    }
    if (frozen) {
      throw new RegistryError(
        'REGISTRY_FROZEN',
        `[registry:${name}] "${opts.owner}" registered "${key}" after the registry was frozen.`,
        { registry: name, key, owner: opts.owner },
        'Register during composition, before boot completes.',
      );
    }
    const existing = slots.get(key);
    if (opts.replace !== undefined) {
      if (opts.replace.trim().length === 0) {
        throw new RegistryError(
          'REGISTRY_REASON_REQUIRED',
          `[registry:${name}] "${opts.owner}" replaces "${key}" with an empty reason.`,
          { registry: name, key, owner: opts.owner },
          'State why the override exists: `replace: "<reason>"`.',
        );
      }
      if (!existing) {
        throw new RegistryError(
          'REGISTRY_NOTHING_TO_REPLACE',
          `[registry:${name}] "${opts.owner}" replaces "${key}", which nobody registered.`,
          { registry: name, key, owner: opts.owner, registered: [...slots.keys()] },
          `Drop \`replace\`, or name a registered key: ${[...slots.keys()].join(', ') || '(none)'}.`,
        );
      }
      slots.set(key, {
        item,
        info: {
          key,
          owner: opts.owner,
          replacedFrom: { owner: existing.info.owner, reason: opts.replace },
        },
      });
      return;
    }
    if (existing) {
      throw new RegistryError(
        'REGISTRY_DUPLICATE_KEY',
        `[registry:${name}] "${key}" is registered by "${existing.info.owner}"; "${opts.owner}" registered it again.`,
        { registry: name, key, owner: opts.owner, existingOwner: existing.info.owner },
        'Use another key, or override with `replace: "<reason>"`.',
      );
    }
    slots.set(key, { item, info: { key, owner: opts.owner } });
  };

  const require = (key: string): T => {
    const slot = slots.get(key);
    if (slot) return slot.item;
    const registered = [...slots.keys()];
    throw new RegistryError(
      'REGISTRY_UNKNOWN_KEY',
      `[registry:${name}] no entry "${key}".`,
      { registry: name, key, registered },
      `Registered keys: ${registered.join(', ') || '(none)'}.`,
    );
  };

  return {
    name,
    register,
    get: (key) => slots.get(key)?.item,
    require,
    has: (key) => slots.has(key),
    keys: () => [...slots.keys()],
    values: () => [...slots.values()].map((s) => s.item),
    list: () => [...slots.values()].map((s) => s.info),
    freeze: () => {
      frozen = true;
    },
    get frozen() {
      return frozen;
    },
  };
}
