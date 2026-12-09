-- Spring-only additive candidate. Apply after legacy 070 + Spring 001/002
-- in a transaction, only after API, UI and deployment acceptance.
-- This is a catalog, NOT a note type or a synthetic counterpart memo.
create table if not exists core.counterpart_types (
    id uuid primary key default gen_random_uuid(),
    name_ar varchar(150) not null,
    is_active boolean not null default true,
    revision bigint not null default 1,
    created_by uuid not null references auth.users(id),
    updated_by uuid not null references auth.users(id),
    created_at timestamptz not null default current_timestamp,
    updated_at timestamptz not null default current_timestamp,
    constraint ck_counterpart_type_name check (
        name_ar = btrim(name_ar) and length(name_ar) > 0
    ),
    constraint ck_counterpart_type_revision check (revision > 0)
);
create unique index if not exists ux_counterpart_types_name
    on core.counterpart_types (lower(name_ar));
-- No initial values, no changes to existing source rows, no change to
-- reporting eligibility. Disable rather than delete referenced catalog rows.
