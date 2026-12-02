# MEMO-68C — Full-schema verification baseline

References #72. Baseline main: d30284d9264989cc50693c88e909bf2bf450fc0d.

## Actual historical execution evidence

[Backend run 46828710342](https://github.com/waleed875/memo-project-springboot/actions/runs/46828710342): Surefire 312 reported, 29 skipped; Failsafe 163 reported, 11 skipped. 435 executed successfully. All 40 skips belong to seven classes guarded by @EnabledIfEnvironmentVariable(named = "MEMO_FULL_LEGACY_SCHEMA", matches = "true").

| Class | Previously skipped | Scope |
|---|---:|---|
| LegacyFullSchemaSpringSourceLinkLockTest | 2 | source/link concurrent writers |
| LegacyFullSchemaSharedLockProtocolTest | 2 | cooperative locks |
| LegacyFullSchemaNoteCreateParityTest | 10 | create, duplicates, idempotency, audit rollback |
| LegacyFullSchemaNoteLinkSyncTest | 8 | link triggers and stale snapshots |
| LegacyFullSchemaReviewAuditParityTest | 7 | review transitions, audit and concurrent claims |
| LegacyFullSchemaOwnerDraftMediaLinksIT | 7 | draft resubmission, attachments, links and metadata |
| LegacyFullSchemaAdminApprovedMetadataEditIT | 4 | approved metadata, authorization and rollback |

The existing legacy-migrations-ci.yml runs these seven classes explicitly with the required environment variable. Its former path filters omitted ordinary backend changes, so a green default backend run was insufficient to establish these cases passed on the tested revision. The dedicated gate now runs for backend/migration changes and supports manual/reusable invocation; uses the vendored migrations on the same checkout; and checks each Surefire XML for the expected minimum count, zero skipped/failure/error. It uploads reports even on failure.

The test service is a disposable GitHub-hosted PostgreSQL instance only; never enable this test flag against production or a local database containing data.

**Status:** classification and execution complete: [PR #88 full-schema run 46840069992](https://github.com/waleed875/memo-project-springboot/actions/runs/46840069992) confirmed 40/40 executed with zero skips/failures/errors; merged `4081a11105d128e09fd377cd12dbc456f2e09718`. This does not open legacy note APIs or certify React behavior.

## Next work

The dedicated full-schema gate is included in the unified workflow from PR #97 (seven gates passed in run 46851466264). Re-run all gates on the final combined revision; inspect reports and record the exact SHA in #72. Full-schema success is not legacy editor UI acceptance.
