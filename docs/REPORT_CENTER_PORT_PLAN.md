# MEMO-75 report center migration inventory

Original C# ReportsEndpoints.cs, ReportService.cs, ReportAccessPolicy.cs and CompanyReportEndpoints.cs, migrations 043/044.

| Route / key | Candidate state |
|---|---|
| GET /api/reports | Original three metadata records, authenticated roles |
| GET /api/reports/identity-settings | Original bilingual singleton, live role check |
| PUT /api/reports/identity-settings | ADMIN, CSRF, write gate, audit in same transaction, optional updatedAt revision |
| POST /api/reports/MemoLogExport/data | Implemented original GeneralNotes preview using reporting.vw_note_details and live ownership scope |
| POST /api/reports/Duplicates/data | Implemented incident preview using original reference direction and live ownership scope |
| CompanyDetailed and /api/dashboard/company-report.data | Implemented official company JSON document from canonical V4, identity and scoped secondary sections |
| HTML/PDF/XLSX/DOCX | Pending MEMO-75/76 |

In Spring mode catalog, identity, MemoLogExport preview, Duplicates preview and ADMIN company document are enabled at this stage. Unsupported data/print/export actions explicitly disabled; legacy frontend mode unchanged. Identity uses original 043/044 unchanged, all fourteen fields, original trimming, server-owned updater/revision, 500-character/control-character limit. Optional updatedAt preserves legacy compatibility; current UI supplies it. No save following load failure. Added missing level-three bilingual and issuing entity inputs.

Tests added: PostgreSQL original migrations, audit rollback, stale revision, actor spoofing, read-only gate; HTTP CSRF/session/catalog; disposable Docker browser read/save/reload/restore, stale rejection. CI not yet verified. Full-schema regression tests now enforce both report previews, original row shape, owner isolation, date basis/cutoff, deletion, incident direction and foreign counterpart redaction. HTTP contract tests added. C# output parity and browser preview acceptance, company document, role-scoped exports and printing remain. No production changes.

## Preview policy

Preview is capped at 10,000 rows (reject rather than silently truncate); refine scope to view larger data. Original C# DateOnly sentinels map to earliest date and Damascus operational today. GeneralNotes owner filter cannot be overridden by DATA_ENTRY. Duplicate incident scope follows affected note: created for duplicate-number, matched for resend. To avoid leaking other users' note data, DATA_ENTRY receives null foreign counterpart IDs/numbers and null raw incident metadata. This is a deliberate tightening of legacy output. Arabic captions are supplied for the UI; numeric note keys are serialized as strings to preserve 64-bit precision. Full workbook export remains separate.

Previous identity-only head 2560758: 6/7 workflows passed, including live Docker browser. Backend authorization test returned 403 from read-only gate in mock environment; test now mocks the gate explicitly, preserving production guard. Fresh CI required.

## Company document increment

- `/api/dashboard/company-report.data` reuses DashboardCompanyMetricsReader and its live ADMIN authorization; all sections are read in a repeatable-read transaction. Explicit company, period, basis and cutoff; reject extra factory/line/type/status filters as original official report does. Existing 069/070 migrations unchanged, and later transfer migration can update the same canonical function without report-specific formula duplication.
- The secondary field/factory/summary sections use the canonical V4 creation-date cutoff rather than the original secondary arrival cutoff, so totals stay coherent. Six-month trend intentionally ends on the selected report end date rather than including subsequent days of that month; trend can include months before the selected main period. These are explicit parity differences requiring acceptance. Full official company document restricted to ADMIN, consistent with Spring company metrics (tighter than original web endpoint).
- Preserve empty/null percentages and manual efficiency 0. No fabricated ministry or institution defaults. Spring React document uses scoped request cancellation and identity reload; file exports remain disabled. Added full-schema and HTTP regression tests. Browser acceptance and C# output parity still required.
- Prior report previews head 84f82e1 passed 6/7, including new full-schema tests and backend verification; Docker build failed before browser because Maven Central returned HTTP 429 for maven-jar-plugin. No tests bypassed.

## MEMO-76 first export increment

- Fixed full-schema report error: legacy arrival_at is DATE; cast max(arrival_at) to timestamp before JDBC LocalDateTime mapping. Previously 63/64 full-schema cases passed, one company document case errored on this type conversion. Fresh CI required.
- CompanyDetailed XLSX and Duplicates XLSX endpoints now use the same authorized reader as JSON preview, with no-store, correct MIME and safe filenames. RTL OOXML using JDK ZIP and inline text, no formula evaluation, no new dependencies. Numeric counts/rates are numeric cells; long note identifiers remain text. Missing metrics not replaced by zero; manual 0 preserved. Company XLSX contains bilingual identity, issue details, KPI, month, error, factory sections. Browser print enabled for loaded official report; independent HTML/PDF/DOCX remain pending. Factory additional legacy columns and workbook output parity still need acceptance.
- MemoLogExport is deliberately NOT enabled for download yet. Original requires ENTRY/EXIT/TRANSFER/DELIVERY and derived business sheets (COMPANIES/SUMMARY/NOTES/ITEMS/AUDIT etc.), not just the preview table. Dedicated reader and workbook parity next.
- Tests: ZIP/XML structure, RTL, inline formula-like text, null cells, mechanism 10/3=70%, zero entries=null, composite, HTTP CSRF/MIME/download. CI pending. No database changes.

## MEMO-76 memo reconciliation workbook increment

Prior head 85e267c passed all seven CI workflows, including full-schema report tests and Docker preview. New candidate implements POST /api/reports/MemoLogExport/export/excel; reuses session authorization, live DB role/forced DATA_ENTRY ownership, read-only repeatable-read transaction and RTL OOXML. Ten legacy sheet labels/order: ملخص عام، الشركات، المذكرات، بنود المذكرات، نتائج التدقيق، الإحصاءات، الإدخال، الإخراج، المناقلة، التسليم. Active field mapping by UUID and type, sorted by order/UUID; correct value 1 -> follow-up flag 0; every other value or missing -> flag 1, matching the original reconciliation workbook (not V4 reviewed-item quality). Company, status, arrival-month statistics; zero-count companies included. Notes/fields and aggregates come from one scoped dataset. Explicit bounds: 10,000 notes and 200,000 field instances, reject overflow, no truncation; additional preview filters applied consistently to export; redact foreign owner's linked memo numbers for DATA_ENTRY, preserve loot label and compat links. Company grouping uses stable company ID rather than ambiguous identical names. These deliberate safety/scope changes from original are documented. Unit, HTTP CSRF/MIME/package and full original-schema tests added; dedicated real-browser download and cross-format visual parity remain. No DB schema/production changes. PDF/DOCX/standalone HTML remain.

## MEMO-76 standalone HTML increment

Prior head 4d9451a passed all seven workflows including PostgreSQL migration replay (47919304132) and Docker preview (47919304225). Standalone GET /api/dashboard/company-report.html and GET /api/reports/{key}/export/html now reuse the authorized document/table services and the same presentation rows as XLSX. Arabic RTL, bilingual identity, A4 print CSS, browser-native print/save PDF, no scripts or external resources, strict CSP, no-store and no-referrer. Explicit HTML escaping of all report values; unknown keys denied; official company ADMIN only; DATA_ENTRY ownership enforced by existing readers. Restored original Arabic duplicates workbook sheet name. UI preview opens in a new tab with noopener/noreferrer; filter labels accessible. Added HTTP escaping/authorization checks, original schema HTML regression and dedicated real Chromium preview and ten-sheet download acceptance in existing accounts suite. New CI pending. The standalone HTML layout is not yet visually identical to the original illustrated template: charts, exact fonts, logo/page fidelity and 24-column printed table layout require acceptance. Browser print to PDF is not server PDF export. Dedicated PDF and DOCX endpoints remain pending. No schema or production changes.
