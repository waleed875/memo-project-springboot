# MEMO-75 report center migration inventory

Original C# ReportsEndpoints.cs, ReportService.cs, ReportAccessPolicy.cs and CompanyReportEndpoints.cs, migrations 043/044.

| Route / key | Candidate state |
|---|---|
| GET /api/reports | Original three metadata records, authenticated roles |
| GET /api/reports/identity-settings | Original bilingual singleton, live role check |
| PUT /api/reports/identity-settings | ADMIN, CSRF, write gate, audit in same transaction, optional updatedAt revision |
| POST /api/reports/MemoLogExport/data | Implemented original GeneralNotes preview using reporting.vw_note_details and live ownership scope |
| POST /api/reports/Duplicates/data | Implemented incident preview using original reference direction and live ownership scope |
| CompanyDetailed and /api/dashboard/company-report.data | Pending company document |
| HTML/PDF/XLSX/DOCX | Pending MEMO-75/76 |

In Spring mode catalog, identity, MemoLogExport preview and Duplicates preview are enabled at this stage. Unsupported data/print/export actions explicitly disabled; legacy frontend mode unchanged. Identity uses original 043/044 unchanged, all fourteen fields, original trimming, server-owned updater/revision, 500-character/control-character limit. Optional updatedAt preserves legacy compatibility; current UI supplies it. No save following load failure. Added missing level-three bilingual and issuing entity inputs.

Tests added: PostgreSQL original migrations, audit rollback, stale revision, actor spoofing, read-only gate; HTTP CSRF/session/catalog; disposable Docker browser read/save/reload/restore, stale rejection. CI not yet verified. Full-schema regression tests now enforce both report previews, original row shape, owner isolation, date basis/cutoff, deletion, incident direction and foreign counterpart redaction. HTTP contract tests added. C# output parity and browser preview acceptance, company document, role-scoped exports and printing remain. No production changes.

## Preview policy

Preview is capped at 10,000 rows (reject rather than silently truncate); refine scope to view larger data. Original C# DateOnly sentinels map to earliest date and Damascus operational today. GeneralNotes owner filter cannot be overridden by DATA_ENTRY. Duplicate incident scope follows affected note: created for duplicate-number, matched for resend. To avoid leaking other users' note data, DATA_ENTRY receives null foreign counterpart IDs/numbers and null raw incident metadata. This is a deliberate tightening of legacy output. Arabic captions are supplied for the UI; numeric note keys are serialized as strings to preserve 64-bit precision. Full workbook export remains separate.

Previous identity-only head 2560758: 6/7 workflows passed, including live Docker browser. Backend authorization test returned 403 from read-only gate in mock environment; test now mocks the gate explicitly, preserving production guard. Fresh CI required.
