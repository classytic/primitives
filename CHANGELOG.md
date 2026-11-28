# Changelog

## Unreleased

## 0.39.0 — 2026-11-28

- Added `./hash-chain` (`hashLink`, `appendLink`, `verifyChain` + sync twins, `genesisHash`, `chainHead`), `canonicalJson({ omitUndefinedProperties })`, and a sparse-array hole now throws `CanonicalizeError`; consumers: no action unless you relied on `[1,,3]` serialising. These first shipped in 0.38.0; 0.39.0 types the default `verifyChain` payload reader without a cast and trims comments (no behaviour change).
