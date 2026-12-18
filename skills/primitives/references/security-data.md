# Security and data: signed tokens, canonical JSON, hash chains, CSV, purge evidence

Subpaths: `/signed-token`, `/mac-token`, `/canonical`, `/hash-chain`, `/csv`, `/base45`, `/retention`. One-time codes are in `references/identity.md`.

## /signed-token
Compact JWS tokens, ES256 over WebCrypto (server and offline devices share the code). `typ` is required on both sides so one token kind is never accepted as another; a token without `exp` is refused.
- Keys: `generateSigningJwk()` -> private JWK; `publicJwkOf(privateJwk)`; `importSigningKey(privateJwk)` and `importVerifyingKey(publicJwk)` -> `CryptoKey`.
- `signToken(claims, { kid, privateKey }, { typ })` -> token string. `claims` must carry `exp` (seconds since epoch); `nbf` and `iat` are also read.
- `verifyToken<Claims>(token, keyOf, { typ, now?, leewaySeconds? })` -> `{ ok: true, claims, kid }` or `{ ok: false, reason }`; it never throws on a bad token. `keyOf(kid)` returns the verifying key (sync or async). Reasons: `malformed`, `unsupported`, `wrong_type`, `unknown_key`, `bad_signature`, `no_expiry`, `expired`, `not_yet_valid`.

```ts
import { generateSigningJwk, importSigningKey, importVerifyingKey, publicJwkOf, signToken, verifyToken } from "@classytic/primitives/signed-token";

const jwk = await generateSigningJwk();
const privateKey = await importSigningKey(jwk);
const publicKey = await importVerifyingKey(publicJwkOf(jwk));
const token = await signToken({ sub: "u1", exp: Math.floor(Date.now() / 1000) + 60 }, { kid: "k1", privateKey }, { typ: "check-in" });
const good = await verifyToken<{ sub: string }>(token, (kid) => (kid === "k1" ? publicKey : undefined), { typ: "check-in" });
const wrong = await verifyToken(token, () => publicKey, { typ: "other" });
console.log(good.ok && good.claims.sub, !wrong.ok && wrong.reason);
```

## /mac-token
HMAC-SHA256 tokens one server issues and checks (Node). `purpose` is required and is in the MAC, so one kind never verifies as another under the same secret. `keys` is a secret (32 bytes minimum) or `{ current, keys: { kid: secret } }`; `now` returns epoch milliseconds; expiry is stated on every token (`number` or `'never'`).
- `createSealedToken({ purpose, keys, now, parse, maxLength? })`: `seal(claims, expiresAt)`, `open(token, at?)` -> `{ ok: true, claims, kid, expiresAt? }` or `{ ok: false, reason }`. `parse(value)` returns the claims or `null`.
- `createProofToken({ purpose, keys, now })`: `prove(facts, expiresAt)`, `check(token, facts, at?)`; the string facts are recomputed by the server, never carried.
- Reasons: `malformed`, `too_long`, `unknown_key`, `bad_signature`, `expired`, `invalid_claims`. Invalid config or claims throw `MacTokenError`.

```ts
import { createProofToken } from "@classytic/primitives/mac-token";

const quote = createProofToken({ purpose: "quote", keys: process.env.QUOTE_SECRET ?? "", now: Date.now });
const token = quote.prove(["org-1", "cart-hash"], Date.now() + 600_000);
console.log(quote.check(token, ["org-1", "cart-hash"]).ok);
```

## /canonical
Deterministic JSON for stable checksums. Keys sort recursively; a `Date` becomes `{"$date":"<iso>"}`; ambiguous values (`undefined`, `NaN`, `BigInt`, `Map`, `Set`, functions, cycles) throw `CanonicalizeError`.
- `canonicalJson(value)`, `sha256Hex(string)`, `canonicalDigest(value)` (hash of the canonical form).
- These are integrity checksums, not tamper-proof seals; pair with signatures where tampering matters.

```ts
import { canonicalDigest, canonicalJson } from "@classytic/primitives/canonical";

console.log(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }), canonicalDigest({ b: 1, a: 2 }) === canonicalDigest({ a: 2, b: 1 }));
```

## /hash-chain
Append-only, tamper-evident chains: each link stores the previous link's hash, and its own `hash` is `<algo>:<hex>` over `prevHash + "\n" + canonicalPayload(payload)`. An edit, insert, delete or reorder breaks the chain at that link.
- `appendLink(chain, payload, { algo?, genesis? })` -> new array of `{ payload, prevHash, hash }`; `hashLink(prevHash, payload, algo?)` -> hash, for links stored as documents. `algo` is `sha256` (default), `sha384` or `sha512`, and may change mid-chain.
- `verifyChain(entries, { payloadOf?, genesis?, algorithms?, expectedHead?, expectedLength? })` -> `{ ok: true, length, head }` or `{ ok: false, brokenAt, reason, message }`; it never throws for a bad chain. A cut tail is only caught with `expectedHead` or `expectedLength` kept somewhere the writer cannot rewrite.
- `genesisHash({ algo?, anchor? })`: link 0's `prevHash`; an anchor (`incident:INC-1`) binds the chain to one record. `chainHead(chain)` is the value to store.
- The async functions use Web Crypto (any runtime); `hashLinkSync`, `appendLinkSync`, `verifyChainSync` use `node:crypto`. Same hashes.
- Payloads canonicalize like `/canonical`, except an object property set to `undefined` is left out. A `Date` hashes as `{"$date":...}`, not as its ISO string: store the payload exactly as it was hashed.

```ts
import { appendLink, chainHead, genesisHash, verifyChain } from "@classytic/primitives/hash-chain";

const genesis = genesisHash({ anchor: "incident:INC-1" });
let chain = await appendLink([], { seq: 0, type: "reported" }, { genesis });
chain = await appendLink(chain, { seq: 1, type: "assigned", actor: "u7" });
const head = chainHead(chain);
console.log(await verifyChain(chain, { genesis, expectedHead: head }));
```

## /base45
RFC 9285 Base45: bytes as QR alphanumeric text, the compact form of a signed binary payload in a QR code. `base45Encode(bytes)`; `base45Decode(text)` returns the bytes or `null` for a text that is not Base45 (never trims or folds case). `BASE45_ALPHABET`.

```ts
import { base45Decode, base45Encode } from "@classytic/primitives/base45";

console.log(base45Encode(new TextEncoder().encode("AB")), base45Decode("BB8"));
```

## /csv
`escapeCsvCell(value)` is the one call for CSV export: it neutralizes spreadsheet formulas (a leading `=`, `+`, `-`, `@`, tab or CR gets a quote prefix, except a plain number such as `-5`) and applies RFC 4180 quoting. `neutralizeCsvFormula(value)` is the formula step alone; `null` and `undefined` become an empty cell.

```ts
import { escapeCsvCell } from "@classytic/primitives/csv";

console.log(["=SUM(A1)", "a,b", 'say "hi"', null].map(escapeCsvCell).join(","));
```

A whole table: `csvRecord(cells)` is one escaped, CRLF-terminated record; `csvLines({ header, rows }, { bom? })` is an async generator of records (UTF-8 BOM `CSV_BOM` first unless `bom: false`) that pulls each row only when the consumer reads, so `rows` can be a database cursor. It has no runtime dependency: on Node, `Readable.from(csvLines(table))`. XLSX is not here (it needs a workbook library).

```ts
import { csvLines } from "@classytic/primitives/csv";

async function* rows() { yield ["S1", "=HYPERLINK(\"x\")", 3]; }
for await (const line of csvLines({ header: ["Code", "Name", "Count"], rows: rows() })) console.log(line);
```

## /retention
`PurgeEvidence` is the record that a purge happened (not a retention policy and not a TTL).
- `createPurgeEvidence({ subject: { ref, model? }, scope, strategy, measuresRetained, processed, actor: { ref, kind }, reason, status?, legalBasis?, results?, verification?, occurredAt? })`. Strategies: `hard`, `soft`, `anonymize`. Status defaults to `completed`; `partial` and `failed` are allowed.
- `isPurgeEvidence(v)` guard and `assertPurgeEvidence(v)` assertion for stored or received records.

```ts
import { createPurgeEvidence } from "@classytic/primitives/retention";

const evidence = createPurgeEvidence({
  subject: { ref: "u1" },
  scope: "user-data",
  strategy: "anonymize",
  measuresRetained: false,
  processed: 3,
  actor: { ref: "system", kind: "system" },
  reason: "erasure request",
});
console.log(evidence.status, evidence.strategy);
```
