# Phase 39 — opt-in internal note edit commands

The original legacy `PUT /api/notes/{id}` stays blocked until complete
`SaveNoteRequest` and React parity testing. This phase exposes two narrower
commands backed by existing transaction-tested application services.

## Owner draft / returned-for-correction

`PUT /api/internal/notes/{id}/draft` (JSON), role **DATA_ENTRY** only.

```json
{
  "expectedUpdatedAt": "2026-11-24T10:20:30",
  "notes": "Corrected memo",
  "saveAsDraft": true,
  "markAllIndicatorsCorrect": false,
  "fieldValues": [
    {"fieldId": "aa2f9fe0-248b-4686-870a-f3476cbfc79a", "value": "Correct", "inactiveReason": null}
  ]
}
```

- All five base root keys are required, including `notes` (explicit `null` may clear
  optional text). `fieldValues` must supply the desired full current set:
  the transactional repository removes no-longer-supplied indicator values.
- This path **preserves** existing attachments, links and note identity metadata.
  Media, links and source changes are rejected rather than silently dropped.
  An optional restricted metadata object is documented below.
- The repository rechecks live actor role, ownership, status (DRAFT /
  RETURNED_FOR_CORRECTION), exact `updated_at`, indicator definitions,
  workflow transitions, audit and post-save revision inside the transaction.
  `saveAsDraft=false` may submit the updated note for review. On an already
  returned note, `saveAsDraft=true` retains the returned state and reason.
- Times are PostgreSQL local timestamps in ISO-8601 form, without `Z`
  or timezone offsets. Clients must use the unmodified precision returned
  from the server, not a rounded or timezone-shifted timestamp.

Successful response: `{"id":"uuid","status":"DRAFT","updatedAt":"...","message":"..."}`.

## Administrator-only text edit

`PUT /api/internal/notes/{id}/admin/text` (JSON), role **ADMIN** only.

```json
{"expectedUpdatedAt":"2026-11-24T10:20:30","notes":"Updated text"}
```

The `notes` key is always required and may be explicitly `null`.
Approval status, reviewer, other note fields and review history are not writable
through this endpoint. The existing repository uses pessimistic locking, an
optimistic timestamp check, a fresh DB role check and audit logging in one TX.

## HTTP security and errors

- Missing active application session: 401.
- Missing CSRF / insufficient active role / owner mismatch: 403.
- Invalid input or unknown fields anywhere in the JSON payload: 400.
- Outdated revision, invalid status or read-only gate: 409.
- Other unexpected errors: framework 500, no attempt to coerce into 200.

No endpoint accepts actor/reviewer identity from the body. Request CSRF remains
mandatory. MockMvc HTTP tests include role separation, data mapping, unknown
legacy fields, missing keys, version conflicts and original PUT denial.

## Exclusions and release checks

This is **not** the full original C# update contract. It does not implement a
public controller for admin indicator edits, metadata changes, attachment
replacement/removal, source transitions, LOOT/invoice variants, or atomic
multi-operation legacy PUT behavior. Tests for full legacy React payloads,
real-browser CSRF/cookies, old/runtime coexistence, large payload sizes,
concurrency and schema parity are still necessary before production use.

Branch and draft PR only; the .NET source repository, main, production DB and
Docker deployment are not changed.


## MEMO-69C1 — owner text and indicator editor (candidate)

The Spring-mode memo register and detail window only offer the restricted
owner editor to DATA_ENTRY for that actor's DRAFT or RETURNED_FOR_CORRECTION
note. The editor reloads the note and its active definitions and checks
ownership and status again; the API/transaction remain authoritative.
Links, sources, flags and attachments are preserved, not writable by this editor.
Number, dates, explicit facility changes and compatible draft type correction
are supported by the optional metadata object described below. Administrator edit and
full legacy metadata editing remain separate acceptance gaps.

The command includes only the exact server revision (no Date conversion),
notes, flags and full current active indicator set. Missing indicators
start as Unreviewed rather than Correct; original comments are preserved
when changing a value. If a loaded historical value is outside the active
definitions, the editor refuses to save rather than silently lose it.
On conflict or uncertain response, it requires explicit reload before
further writes.

Returned notes display the stored return reason. A saveAsDraft=true command
on a returned note now saves correction progress while preserving both
RETURNED_FOR_CORRECTION and return_reason in the same locked transaction.
This is an intentional refinement of the previous draft transition, which
cleared the return state. The note stays out of the review queue; explicit
resubmission computes the status and clears the current reason, while the
original RETURN_FOR_CORRECTION history event remains. The existing SAVE_DRAFT
history action records progress. No schema or role changes. Field-specific
reviewer remarks and end-to-end return acceptance still belong to #73/#74.
No browser acceptance or release claimed until CI evidence and predecessor
#105 are accepted.


## MEMO-69C2a — number and dates (candidate)

Optional additional root key `metadata` on the existing owner draft command:

```json
{
  "noteNumber": "٨١٢٣",
  "companyId": "aa2f9fe0-248b-4686-870a-f3476cbfc79a",
  "noteTypeId": "b12f9fe0-248b-4686-870a-f3476cbfc79a",
  "factoryId": null,
  "productionLineId": null,
  "writingDate": null,
  "arrivalAt": "2026-11-24"
}
```

Omit this object when no number/date changes are requested. If present,
all seven keys must exist (nullable factory/line/writing date are explicit).
The catalog IDs are the original locked-note snapshot, not permission to
change catalog identity; the controller sets the server-only restriction
and the repository checks it against the locked row. Unknown keys, null
metadata, invalid types and invalid dates are rejected. Existing internal
seven-argument metadata constructors retain their previous wider behavior;
no public legacy PUT, additional role or schema changes.

The existing duplicate lock/normalized-number check, date ordering,
operational-date boundary, active catalog/hierarchy checks, version,
ownership, audit and transaction remain in force. Arabic digit spelling
is retained; numeric comparison uses the normalized number. Metadata
updates preserve current attachment bytes, links and sources. Returned
notes retain their reason on temporary save. The explicit facility-change extension below permits company/factory/line
correction; type changes and wider legacy updates remain separate work.
This is still a draft pending new CI evidence and the blocked #105 browser
integration; earlier green runs do not establish acceptance for this change.


## MEMO-69C2b1 — facility correction (candidate)

The same optional metadata object accepts an additional Boolean key
`changeFacility: true`. Omit it or use false for number/date-only edits.
The existing seven keys remain mandatory. With true, the server may change
company, factory and production line after checking the actual hierarchy.
The server-generated preserveNoteType policy rejects changes to the type
under the note row lock. The existing transaction rejects company changes
when links or sources exist; the UI also prevents changing a linked note's
company. The active indicator ID set must exactly match the submitted set
and contain all persisted historical field IDs. Changed definitions cause
a conflict before mutation rather than silently discarding history.
All ownership, role, write gate, CSRF, revision, date, duplicate and audit
checks are unchanged. No public legacy route is enabled.

The optional editor loads the existing read-only catalogs, lists active
companies and filters factories by selected company and lines by selected
factory. Parent changes clear dependent selections; failed or cancelled
lookups cannot be used for a write. Cancel facility editing to retain the
original values. Indicator values and remarks remain editable and the
returned status/reason are preserved during temporary saves.
Type correction is covered by the compatible-history-only extension below; wider
changes that would discard historical values remain deferred. Actual browser acceptance and merge
remain blocked by #105; see #73 for CI evidence.


## MEMO-69C2b2 — compatible draft type correction (candidate)

The optional metadata object accepts Boolean `changeType: true`, mutually
exclusive with `changeFacility: true`. All seven base metadata keys remain
required. The server permits only a DRAFT owned by the authenticated
DATA_ENTRY actor, unchanged company/factory/line, no loot/invoice flags,
and no links or sources. The selected type must be active. Under existing
transaction locks the exact submitted active indicator IDs must match
the target type and contain every persisted historical field ID.
Incompatible mappings are rejected, never silently deleted. The original
full internal metadata constructors remain compatible; other HTTP
metadata contracts retain their restrictions.

The editor loads active types on request, keeps common values and remarks,
and initializes newly introduced fields as Unreviewed. It rejects removal
of historical fields or locally entered non-default values/comments and
does not replace the visible form on failure. Facility changes must be
saved separately. Returned notes cannot change type in this increment;
their return reason and review context are not migrated. Wider type changes
requiring historical archival/migration are intentionally outside this
candidate. No public legacy route, schema or permissions change.

New tests cover explicit request mapping, combined-change rejection,
successful compatible type change with retained comments/media, rejection
of incompatible/linked/classified/returned notes, and React retention and
failure behavior. Real Chromium acceptance remains blocked by #105 and
CI must pass on the exact candidate before merge.
