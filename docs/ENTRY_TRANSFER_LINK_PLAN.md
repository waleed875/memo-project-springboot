# MEMO-72: ENTRY ↔ TRANSFER linking (candidate)

## Evidence
- Original seed migration 004 defines TRANSFER / مذكرة مناقلة as a distinct note type; migrations 027/035 extend its material-code fields.
- Original C# NotesEndpoints link-candidates restricts ENTRY↔EXIT.
- Migration 063 replaces core.validate_note_link and limits links to same-company ENTRY↔EXIT. Migration 070 synchronizes only ENTRY↔EXIT with note_source_exit_refs.
- Migration 070's advanced metrics count any compatibility link, while fn_company_metrics_v2 explicitly filters counterpart_type.code = 'EXIT'. Merely enabling TRANSFER would make efficiency disagree between report families.

## Proposed extension (not existing C# parity)
- Keep the exact original 001–070 files unchanged. Candidate Spring-only 002 extends the same-company, non-deleted pair guard to ENTRY↔TRANSFER in either direction; no EXIT↔TRANSFER or TRANSFER↔TRANSFER.
- Preserve existing undirected pair uniqueness. Candidate allows multiple distinct relations; no new single-transfer cardinality is assumed. Do not treat a transfer as an EXIT source or rewrite invoice, loot or other source payloads.
- Before enabling, decide the compliance/efficiency meaning of a transfer link consistently across reports and dashboard facts. Candidate currently has no reporting changes and must not be deployed.
- Next: share the pair policy across create, candidate search, admin sync, owner edit, metadata-change validation and React. Keep existing ownership, loot exemptions, revision guards, deterministic locking and audit behavior. Verify source changes cannot silently remove or reinterpret transfer links.
- Add end-to-end PostgreSQL and Chromium tests: both directions, mixed exit/transfer links, independent unlink, rejected cross-company/deleted/unsupported pairs, unauthorized writer, concurrent edits and unchanged source payload.
- Rollout: test additive upgrade and rollback on staging with an existing DB, without deleting volumes. No production changes without user approval.

The full-schema regression applies the candidate function inside a rollback-only transaction; original parity tests continue using pinned 001–070. The candidate is not wired into the deployment scripts.
