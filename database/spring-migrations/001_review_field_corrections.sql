-- Spring-only additive migration; preserve the original 001-070 replay.
-- Apply in one transaction after the legacy schema exists. Do not run on
-- production until the upgrade procedure and acceptance tests are approved.
create unique index if not exists ux_review_history_id_action
    on core.note_review_history(id, action);

create table if not exists core.note_review_field_corrections (
    review_history_id uuid not null,
    history_action varchar(50) not null default 'RETURN_FOR_CORRECTION',
    field_id uuid not null,
    field_name_snapshot text not null,
    remark text not null,
    primary key (review_history_id, field_id),
    constraint ck_review_field_correction_action
        check (history_action = 'RETURN_FOR_CORRECTION'),
    constraint ck_review_field_correction_name
        check (length(btrim(field_name_snapshot)) > 0),
    constraint ck_review_field_correction_remark
        check (length(btrim(remark)) > 0),
    constraint fk_review_field_correction_history
        foreign key (review_history_id, history_action)
        references core.note_review_history(id, action) on delete cascade
);
-- The event owns the note, reviewer and timestamp. field_id/name are historical
-- snapshots: a later catalog rename or removal must not erase guidance.
-- The writer must validate field_id against the locked memo before inserting.
