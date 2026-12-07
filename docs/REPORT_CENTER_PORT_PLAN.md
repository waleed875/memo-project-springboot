# MEMO-75 report center migration inventory

Original C# ReportsEndpoints.cs, ReportService.cs, ReportAccessPolicy.cs and CompanyReportEndpoints.cs, migrations 043/044.

| Route / key | Candidate state |
|---|---|
| GET /api/reports | Original three metadata records, authenticated roles |
| GET /api/reports/identity-settings | Original bilingual singleton, live role check |
| PUT /api/reports/identity-settings | ADMIN, CSRF, write gate, audit in same transaction, optional updatedAt revision |
| POST /api/reports/MemoLogExport/data | Pending GeneralNotes table with original role scope |
| POST /api/reports/Duplicates/data | Pending incident classifications and original reference direction and scope |
| CompanyDetailed and /api/dashboard/company-report.data | Pending company document |
| HTML/PDF/XLSX/DOCX | Pending MEMO-75/76 |

In Spring mode only catalog and identity are enabled at this stage. Unsupported data/print/export actions explicitly disabled; legacy frontend mode unchanged. Identity uses original 043/044 unchanged, all fourteen fields, original trimming, server-owned updater/revision, 500-character/control-character limit. Optional updatedAt preserves legacy compatibility; current UI supplies it. No save following load failure. Added missing level-three bilingual and issuing entity inputs.

Tests added: PostgreSQL original migrations, audit rollback, stale revision, actor spoofing, read-only gate; HTTP CSRF/session/catalog; disposable Docker browser read/save/reload/restore, stale rejection. CI not yet verified. Data queries, C# parity, role-scoped exports and printing remain. No production changes.
