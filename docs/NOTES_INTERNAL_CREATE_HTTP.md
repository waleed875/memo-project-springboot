# Phase 38 — explicit internal note-create HTTP command

This is an **opt-in, restricted command interface**, not a replacement for
the legacy `POST /api/notes` JSON model. The legacy route remains denied.
It is bound to the existing authenticated session, Spring CSRF token, and
the existing DATA_ENTRY / ADMIN application authorization. JDBC checks the
actor's active database role again and performs the write atomically.

## Endpoint

`POST /api/internal/notes`, `Content-Type: application/json`.

```json
{
  "operationId": "8ecf7b38-5991-476c-aa47-c4b6b08e9405",
  "noteId": "444492db-d814-44e9-b344-63593aaf31f8",
  "candidate": {
    "noteNumber": "123",
    "companyId": "66fed04c-5bd6-41b2-b3c6-58c1a3977136",
    "noteTypeId": "a1ef3978-56d6-4c28-82eb-a61ff40852b8",
    "factoryId": null,
    "productionLineId": null,
    "writingDate": null,
    "arrivalAt": "2026-11-24",
    "saveAsDraft": true,
    "markAllIndicatorsCorrect": false,
    "fieldValues": [{"fieldId": "d99517ad-e783-4c18-afbd-a135deae80a1", "value": "Correct", "inactiveReason": "Optional comment"}]
  },
  "notes": "Sample",
  "relatedNoteIds": [],
  "duplicateResolution": null
}
```

All UUIDs must be nonzero; `operationId` and `noteId` are **client-generated
stable identifiers** to make retries deterministic through the existing JDBC
idempotency ledger. A retry of the same command should reuse both IDs.
The arrival date is mandatory; indicator enum spellings are case-sensitive.
Optional `inactiveReason` accepts a string or null and is stored with the indicator in the same transaction. Reasons for inactive or unmapped fields are rejected rather than silently discarded. Reasonless commands retain their original `note-create-core-2` fingerprint, while commands with reasons append the deterministic `indicator-reasons-v1` extension (including field identity and exact text). Changing or removing a reason on replay conflicts. This does not expose legacy save routes or implement reviewer-targeted correction comments.
The same SQL catalog/duplicate/required-field validations run under the
transaction, not on an earlier HTTP lookup.

All unknown fields are rejected recursively. Multipart attachment uploads,
invoice/loot/source fields, automatic note IDs, old `SaveNoteRequest`
envelopes, and the no-create duplicate classifications are deliberately
unsupported by this route. The optional explicit duplicate resolution may
only be `COMPANY_DUPLICATE_NUMBER` with `matchedNoteId`; the repository
re-checks the match under the original advisory lock.

## Response and security

- `200`: `{"id":"...","message":"تم حفظ المذكرة بنجاح."}`.
- `400`: invalid or unsupported command data.
- `401`: no valid authenticated server session.
- `403`: missing CSRF or insufficient role.
- `409`: duplicate/stale resolution, read-only mode, or operation replay conflict.

MockMvc covers mapping, CSRF, unauthorized and viewer rejection, unsupported
legacy input, invalid indicator/UUID, and forwarding the duplicate decision.
Existing PostgreSQL tests cover atomic create and idempotency. These HTTP
tests do **not** yet prove real-browser React compatibility or a public
production release.

## Gates before opening legacy POST

1. Reconcile the full C# `SaveNoteRequest.Note` object with Spring's persisted
   fields, including invoices, sources, files, timestamps and omitted flags.
2. Define a client-compatible idempotency key/operation-ID contract and test
   retry after timeout and old-client requests.
3. Cover authorization, CSRF, real Postgres rollback, duplicate incident
   transactions, upload limits, and browser E2E against the React client.
4. Verify existing historic-data behavior and old/new writer coexistence.

The original .NET repository was only read. No main merge, production rollout,
or Gitea deployment is part of this increment.


## MEMO-69B1 — restricted React creation

The Spring-mode new-note editor now maps its supported fields to this existing
command. The C# backend mode still uses its legacy client methods. Save as
draft and submit use the same command with different `saveAsDraft` values;
the server computes the status. The UI waits for the current note-type fields,
filters active definitions and encodes the numeric React values as exact enum
names. Unavailable or stale field definitions cannot be saved as an empty set.

The adapter refuses selected attachments, link selections, loot/invoice flags
and duplicate classifications before any create request. It does not transmit
client identity, timestamps, status or approval fields. The server's duplicate,
catalog, authorization, CSRF and write-mode checks remain authoritative.

For a retry of the same command after an uncertain response, the open editor
retains both UUIDs and the exact mapped payload. A changed payload cannot be
sent under that uncertain operation. A first explicit HTTP 400/401/403/409
rejection allows a corrected attempt. Closing the editor warns the user to
check the memo register first; the retry key is in memory only, not guaranteed
across reloads, browser crashes or tabs. The client verifies the returned
note ID before reporting success. No attachment bytes or notes are stored in
browser storage.

The normal read-only write gate remains unchanged; the existing isolated CI
fixture mode is used for writable browser acceptance in 69B2. This increment
does not open public legacy POST/PUT, support full duplicate decisions or
complete draft editing, and is not production approval. See issue #73 for
actual acceptance evidence.
