# Changelog

## Unreleased

- Resource clients can suspend records; `ApiError` exposes server error codes and reference usage counts.
- Added firm membership roles and session-selected firm fields to auth user contracts.
- Added `field.lines()` for ordered child rows with optional minimum counts.

## 1.0.1

- `field.*` rules (pair with `column.*`), `toOptions`, `resourceClient` (typed API of a module).
- First version: BaseRecord, defineSchema, ListQuery/ListResult, Problem, AuthUser/roles, permissions, ActivityEntry.
