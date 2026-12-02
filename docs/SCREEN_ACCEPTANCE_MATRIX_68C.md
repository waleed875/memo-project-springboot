# MEMO-68C — Screen and API acceptance matrix

Task #72, C1–C2f. Original source baseline main `3bcb7cd4efc753fec0f52b2480a0229a0b91a744`.
This matrix reconciles verified preview read/account scope through merged PR #100 (`8919eb7435e9a55229d94c76b4bdbea0ad980b4a`) and historical evidence; it does not certify future changes or production. Live completion and final combined SHA evidence are tracked only in #72. Do not reopen denied legacy APIs in verification work.

## Evidence anchors

- B: [backend verification 46841802582](https://github.com/waleed875/memo-project-springboot/actions/runs/46841802582) on PR #90 head. Named test counts below come from its Maven log; 312 Surefire (29 skipped), 166 Failsafe (11 skipped), no failures or errors.
- F: [full legacy schema 46840069992](https://github.com/waleed875/memo-project-springboot/actions/runs/46840069992), all 40 gated cases executed and passed. Internal service evidence is not UI acceptance.
- D: [Docker smoke 46840069245](https://github.com/waleed875/memo-project-springboot/actions/runs/46840069245), successful retry on PR #88, original 68A/B HTTP smoke.
- W: [dashboard database and browser parity 46828710211](https://github.com/waleed875/memo-project-springboot/actions/runs/46828710211), five Chromium cases against the dedicated legacy React harness, not all screens of the Docker build.
- U: [frontend verification 46843167460](https://github.com/waleed875/memo-project-springboot/actions/runs/46843167460), PR #89 head, unit/build evidence only. [A: real Docker account browser acceptance 46843167238](https://github.com/waleed875/memo-project-springboot/actions/runs/46843167238) passed (1 lifecycle scenario, Retry-After respected); PR #89 merged at e20b4a729f419b2cf41c20c614d7516adb841b64.

- S: [system status and lifecycle 46845195680](https://github.com/waleed875/memo-project-springboot/actions/runs/46845195680), real Docker Chromium all five access states passed; merged PR #92 da10ebc7ac.
- M: [memo register React 46845431127](https://github.com/waleed875/memo-project-springboot/actions/runs/46845431127), 97/97 tests including six new memo read-state cases; PR #93 merged 272795e00d, [Docker 46845431072](https://github.com/waleed875/memo-project-springboot/actions/runs/46845431072) passed.

- H: [home pulse 46847664459](https://github.com/waleed875/memo-project-springboot/actions/runs/46847664459), 103/103 React, PR #95 merged 88bb1c916c; Docker 46847664582 passed.
- C: [master read-state 46849456215](https://github.com/waleed875/memo-project-springboot/actions/runs/46849456215), 106/106 React, PR #96 merged 30803b2966; Docker 46849456139 passed. Real catalog acceptance subsequently passed in K.

- O: [ownership and session lifecycle 46851170310](https://github.com/waleed875/memo-project-springboot/actions/runs/46851170310), real Docker Chromium full scenario passed (13.7s); [React 46851170307](https://github.com/waleed875/memo-project-springboot/actions/runs/46851170307) 108/108. PR #94 merged b2d12a06eb.
- G: [unified verification 46851466264](https://github.com/waleed875/memo-project-springboot/actions/runs/46851466264), seven gates and summary passed on PR merge SHA `3e7f1b58fc395cd634f785564e523b0c49478198`; #97 merged a0b6cf22a2. Final combined-revision verification remains open.

- K: [catalog browser 46852675943](https://github.com/waleed875/memo-project-springboot/actions/runs/46852675943), all five access states and non-admin write rejection passed in real Docker lifecycle (26.9s); PR #98 merged be6c3e0980; DB parity 46852675430 passed.

- L: [actual built analytics 46855876330](https://github.com/waleed875/memo-project-springboot/actions/runs/46855876330), Docker Chromium full lifecycle passed (24.5s), frontend 46855876339 and DB parity 46855876328 passed; PR #99 merged 779632a852.

- R: [review/home React 46856880377](https://github.com/waleed875/memo-project-springboot/actions/runs/46856880377), 111/111 in 22 files; [Docker browser 46856880434](https://github.com/waleed875/memo-project-springboot/actions/runs/46856880434), full lifecycle 1 passed (27.6s); DB parity 46856880437 passed. PR #100 merged 8919eb7435.

## Screen-to-contract inventory

| React screen / query | Exposed contract and restriction | Existing evidence | Remaining browser acceptance / work package |
|---|---|---|---|
| AdminLoginPage / startup | /api/admin/csrf, login, session, logout; /api/auth/change-password; public transport, credentials and CSRF enforced | B LegacyAuthControllerTest 7, IdentityPostgresIT 7; D | A: admin login, DATA_ENTRY/REVIEWER/VIEWER sessions, forced password rotation and re-login; explicit logout not separately exercised by the browser scenario |
| AdminConsolePage users / view=admin | GET users/roles, POST users, PUT users/{id}, POST users/{id}/reset-password; ADMIN only | B AdminUserControllerTest 6, IdentityPostgresIT 7; D; #90 | A: create/edit/disable/reactivate/reset, three non-admin role sessions, direct denial, sole-admin protection; #90 concurrency |
| MainPage / default | GET notes, approved filter, review-queue, companies/factories | B note/master cases below | H/R: seeded role-scoped counts and recent notes, no non-reviewer queue request; React failure/zero regression coverage |
| MemosPage / view=memos | GET notes, notes/{id}; all authenticated roles, DATA_ENTRY forced to own notes by NoteSearchService and NoteDetailsQueryService | B NoteSearchServiceTest 4, NoteSearchControllerTest 4, NoteSearchPostgresIT 5; NoteDetailsQueryServiceTest 4, NoteDetailsControllerTest 4, NoteDetailsPostgresIT 3 | O: search and detail, own/other notes, creator tampering and pagination across all four roles; guest denied. #73 remains for save/edit contract |
| MemoEditorModal / create/edit | legacy POST /api/notes and PUT /api/notes/{id} remain denied; internal create/edit/link/media are restricted separate contracts | F | unavailable legacy saves must not be called verified; #73, #75, #76; don't bypass guard |
| MemosPage / delete and sources | DELETE notes/{id}; GET/POST/DELETE notes/{id}/source; role and ownership guards in services | #9 and existing backend CI; F for internal link/media transaction only | verify authorized/denied cases, audit, source/link parity in #73–76 |
| ReviewQueuePage / view=review | GET notes/review-queue, POST notes/{id}/start-review, approve, return, release-review; queue ADMIN/REVIEWER per NoteReviewQueueService | B NoteReviewQueueServiceTest 2, NoteReviewQueueControllerTest 4, NoteReviewQueuePostgresIT 3; F review 7 | R: COMPLETE fixtures from two actors, self-exclusion, filtering, detail and role denial accepted; React retry/read-state tests passed; full mutation lifecycle #74 |
| IncompleteIndicatorsPage / view=incomplete | GET notes/incomplete-indicators explicitly denied; legacy complete command not exposed | security allowlist | R: explicitly labeled unavailable, no denied GET attempted; gap #74 |
| MasterDataPage / view=master | GET companies/{id}, companies, factories, production-lines, note-types, note-types/{id}/fields; reads allowed for authenticated roles (MasterDataQueryService); master writes ADMIN + writable gate; header shows screen ADMIN/REVIEWER | B MasterDataQueryServiceTest 2, MasterDataReadControllerTest 3, MasterDataPostgresIT 3; MasterDataCommandServiceTest 3, MasterDataWriteControllerTest 6, MasterDataWritePostgresIT 6; PRs #3–6 | K: verified real rows, selectors, hierarchy filters, field definitions, non-admin write denial and guest denial. Full CRUD/fields UI remains #77 |
| LegacyDashboard / view=analytics; CentralDashboard / view=central | GET dashboard/snapshot (ADMIN preview flag), lookups (ADMIN); other legacy paths not opened by this gate | B LegacyDashboardSnapshotControllerTest 4, DashboardLookupsControllerTest 4, DashboardLookupsPostgresIT 4; W; D | L: built React populated/empty company filters, recent notes, central tabs and all five role states accepted; analytical review and separate monthly-quality API explicitly unavailable; full remaining scope #78 |
| SystemStatusPage / systemStatus=1 | GET /api/system/health public, /api/admin/system-status ADMIN only | B SystemStatusControllerTest 5; D real health and schema 070 | S: guest public health only; ADMIN sees CONNECTED/070/CURRENT; other roles receive 403 with no private details; refresh, return and session preservation passed |
| ReportsHubPage / view=reports; CompanyReportPage / report=company | reports and company report legacy APIs denied by default; master lookup reads only | SecurityConfiguration default deny | gap #79–80; do not expose exports to pass acceptance |
| SetupPage / Spring startup | original setup routes not exposed; Docker controls database configuration | D | intentional replacement; #82 documentation and policy |
| AdminConsolePage audit/system tabs | audit-logs, audit-actions, system-mode not exposed | SecurityConfiguration default deny | gap #81; do not display a successful zero/normal state for an unavailable service |

## Cross-role acceptance design

A=ADMIN, R=REVIEWER, E=DATA_ENTRY, V=VIEWER, G=guest. These are the accepted status boundaries for the listed read paths as exercised by A/S/O/K/L/R; evidence is scoped to the tested preview and relevant rows above.

| API | A | R | E | V | G |
|---|---|---|---|---|---|
| /api/admin/users and roles | 200 | 403 | 403 | 403 | 401 |
| /api/master/companies, factories, production-lines | 200 | 200 | 200 | 200 | 401 |
| /api/notes list | 200 | 200 | 200 own only | 200 | 401 |
| /api/notes/review-queue | 200 | 200 | 403 | 403 | 401 |
| /api/dashboard/snapshot (preview enabled), lookups | 200 | 403 | 403 | 403 | 401 |
| /api/system/health | 200 | 200 | 200 | 200 | 200 |
| /api/admin/system-status | 200 | 403 | 403 | 403 | 401 |

Use real sessions and CSRF through Nginx; seed deterministic, non-empty fixtures on disposable CI PostgreSQL only. Assert JSON shapes and row identities, not status codes alone. Validate denied mutation requests and absence of side effects. Capture JUnit reports/trace on failure. Reuse existing account browser runner from merged PR #89; avoid duplicate bootstrap and respect Retry-After. No production DB or volume deletion.

C2b run 46846179927 reached the fixture setup but the default preview correctly rejected company creation with HTTP 409. The CI job now checks that exact default read-only behavior and absence of a persisted probe, then enables the three write-gate prerequisites only in its disposable PostgreSQL and CI Compose overlay. The normal preview/deployment configuration and application gate remain unchanged. CI verifies the database name/user/schema before the setting update; the container is recreated before browser sessions are established. Run 46847382492 confirmed default read-only probe and writable setup; rerun installed Playwright and created both drafts, and ADMIN list/pagination passed via HTTP. The real browser then failed to show the memo heading despite successful network responses. Shared authentication startup and browser exception/route diagnostics added. The next browser run passed, and final rerun 46851170310 passed on the latest PR #94 revision; merged b2d12a06eb. The prior UI failure's precise root cause was not conclusively isolated.

## Resolved findings and explicitly deferred gaps

1. Fixed in #95 (H): nullable failed counts, explicit partial failure, reviewer-only queue requests and role-scoped KPI navigation; real seeded browser acceptance subsequently passed in R.
2. Fixed in PR #93 (M): ADMIN-only creator lookup/filter; failures explicitly displayed instead of empty results, stale responses ignored. Real ownership acceptance passed in O; no permissions expanded.
3. Fixed in #99 (L): Spring analytics/central route and nav/card ADMIN-only, matching existing backend; central analytical review queue and separate monthly-quality endpoint explicitly unavailable; snapshot-derived monthly volume remains. Reports remain incomplete (#79–80); no APIs opened. Actual built browser evidence passed in L. Full analytics parity/features remain #78.
4. AdminConsolePage's audit/system tabs still call denied legacy endpoints; those are recorded in #81, not completed by account-management verification.

C2c accepted in K. Direct master read route remains available to authenticated roles; Header exposes it to ADMIN/REVIEWER. C2d accepted in L. C2f accepted in R: normal review queue read and self-exclusion (two COMPLETE notes), home pulse real role-scoped counts, explicit unavailable incomplete indicators, queue error/retry and stale detail regression tests. Do not count central analytical queue, separate monthly quality or reports as delivered. Final combined-revision gate and documentation merge remain required. C2b fixtures use internal authorized commands, not the denied legacy create route. No claim of full legacy save UI acceptance. Explicit logout browser interaction, full editor and review mutations, attachments/sources/links, reports, administrative audit/system mode and production/local Windows validation are not certified here. See #73–86 for remaining feature packages and README for Windows checks. Do not mark the parent task complete until final same-revision evidence is recorded.
