# Changelog

## Version State

Current version: 1.0.1

## 1.0.1

### Changes

- Module stubs for D034: contract (shared/<m>/), module, service, migration with `column.*`, seed, test, typed web client.
- Select fields become const lists in the contract, reused by migration and form; `--routes`, `--repository`.
- Generated code is formatted by Biome before writing, so a Biome run no longer blocks `--force`.
- Initial deterministic app and page generators.
