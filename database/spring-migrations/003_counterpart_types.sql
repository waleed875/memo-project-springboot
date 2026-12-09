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

-- Keep the saved OTHER description as a historical label, not a live join.
alter table core.note_sources add column if not exists counterpart_type_id uuid
    references core.counterpart_types(id);
-- Existing source commands can still deliberately replace the source. Clear
-- the catalog reference if their update changes its type or historical text.
create or replace function core.clear_replaced_counterpart_reference()
returns trigger language plpgsql as $function$
begin
    if new.source_type <> 'OTHER' or
       (new.counterpart_type_id is not distinct from old.counterpart_type_id
        and new.other_description is distinct from old.other_description) then
        new.counterpart_type_id := null;
    end if;
    return new;
end;
$function$;
drop trigger if exists trg_clear_replaced_counterpart_reference on core.note_sources;
create trigger trg_clear_replaced_counterpart_reference before update of source_type,other_description
on core.note_sources for each row execute function core.clear_replaced_counterpart_reference();

-- A structured alternative and a physical memo link are mutually exclusive.
-- Legacy free-text OTHER sources retain their existing TRANSFER semantics.
create or replace function core.reject_link_with_alternative_counterpart()
returns trigger language plpgsql as $function$
begin
    if exists (select 1 from core.note_sources s
               where s.note_id in (new.source_note_id,new.related_note_id)
                 and s.counterpart_type_id is not null) then
        raise exception using errcode='23514', message='Remove the alternative counterpart explicitly before linking notes.';
    end if;
    return new;
end;
$function$;
drop trigger if exists trg_reject_link_with_alternative_counterpart on core.note_links;
create trigger trg_reject_link_with_alternative_counterpart before insert or update of source_note_id,related_note_id
on core.note_links for each row execute function core.reject_link_with_alternative_counterpart();

create or replace function core.validate_alternative_counterpart_reference()
returns trigger language plpgsql as $function$
begin
    if new.counterpart_type_id is not null and (
        new.source_type <> 'OTHER'
        or exists (select 1 from core.note_links l where l.source_note_id=new.note_id or l.related_note_id=new.note_id)
    ) then
        raise exception using errcode='23514', message='An alternative counterpart cannot coexist with a physical link.';
    end if;
    return new;
end;
$function$;
drop trigger if exists trg_validate_alternative_counterpart_reference on core.note_sources;
create trigger trg_validate_alternative_counterpart_reference before insert or update of counterpart_type_id
on core.note_sources for each row execute function core.validate_alternative_counterpart_reference();
