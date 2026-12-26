# Changelog

## Unreleased

- Added firm and membership records, server-verified session firm selection, and firm-role permissions.
- Added firm-scoped activity history and file storage metadata.

## 1.0.1

- RBAC: cx_roles, cx_permissions, cx_role_permissions; permission check on every module route; /me returns permissions.
- History: cx_activity written in the same transaction; history, restore and /api/activity.
- Users get the common columns (003_cx_users_common); 8-char uuids.
- Users and sessions tables (cx_ prefix), scrypt passwords, login / logout / me with an httpOnly cookie, desk users seeded from .env.
