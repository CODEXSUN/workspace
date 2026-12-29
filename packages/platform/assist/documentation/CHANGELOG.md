# Changelog

## Unreleased

## 1.1.0

- Added firm and membership records, server-verified session firm selection, and firm-role permissions.
- Added firm-scoped activity history and file storage metadata.

## 1.0.3

- Profile API lets a signed-in user change their own name and password; validates password changes, shares login failure limits, keeps the current session, revokes other sessions, and writes a password-free activity entry.

## 1.0.2

- Login: limit wrong passwords to five per email or 30 per caller address in 15 minutes; return 429 with Retry-After.
- Unknown emails run the same scrypt check as wrong passwords. Counts are bounded, cleaned in memory, and reset on restart.
- Forwarded caller addresses are accepted only from direct proxies listed in `TRUST_PROXY`; default is off.

## 1.0.1

- RBAC: cx_roles, cx_permissions, cx_role_permissions; permission check on every module route; /me returns permissions.
- History: cx_activity written in the same transaction; history, restore and /api/activity.
- Users get the common columns (003_cx_users_common); 8-char uuids.
- Users and sessions tables (cx_ prefix), scrypt passwords, login / logout / me with an httpOnly cookie, desk users seeded from .env.
