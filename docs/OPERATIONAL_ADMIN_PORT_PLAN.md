# MEMO-77 operational administration

Issue #81. Do not repeat account CRUD, bootstrap or health already implemented on main.

## First increment: audit trail

Original contract: AdminEndpoints.cs, AuditService in DataServices.cs, legacy audit.logs and indexes 029. Implemented GET /api/admin/audit-logs and /api/admin/audit-actions. Session and repeatable-read live ADMIN validation, bound SQL, original user/action/classification/company/normalized-number/duplicate-attempt/date filters, historical deleted notes and JSON metadata fallback for attempted duplicates that created no note. Additional table filter matches current React controls. Date interval includes the final calendar day, ordering created_at/id descending and stable count/page within transaction. Page size 1–200, requested page clamps to last existing page. Safe DTO omits old/new JSON and represents bigint IDs as strings to avoid JS precision loss; literal case-insensitive description substring instead of SQL wildcard interpretation. Query is read-only; no edit/delete endpoint. Existing updates.audit_log authentication event destination is separate and not combined with original audit.logs contract.

React administration audit tab uses UUID user/company selectors and original filters, reset on change, cancellable scoped results, retry/error distinct from empty, note/company context. Added MockMvc role/filter/shape tests, real PostgreSQL fixture tests and existing Docker account flow audit checks using persisted notes. Fresh CI required. Testcontainers audit fixture is derived from original schema, full-schema/C# parity still to be checked.

## Remaining

- system-mode: reuse existing JdbcMasterDataWriteGate; distinguish configured deployment write permission and DB APP_MODE, ensure every business write is blocked and safe mode recovery is audited. Never expose a way to override deployment read-only configuration.
- database-status: adapt existing status diagnostics to the original frontend contract without secrets, no automatic migrations.
- acceptance, full-schema parity, performance, integration with pending PRs and main merge.

Prior report/Word head 50e0d51 passed 7/7 (full-stack 47927138871). Visual Word/LibreOffice acceptance and exact original report layout remain. No production changes.
