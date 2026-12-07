-- Candidate migration: do not apply to production or preview until application,
-- source semantics, reporting parity and rollout are approved together.
-- Keep pinned 001-070 unchanged. Existing source synchronization intentionally
-- remains EXIT-only; a TRANSFER link does not overwrite an invoice/loot source.
create or replace function core.validate_note_link()
returns trigger language plpgsql as $function$
declare
    source_company uuid;
    related_company uuid;
    source_type varchar(50);
    related_type varchar(50);
begin
    select n.company_id, nt.code into source_company, source_type
    from core.notes n join core.note_types nt on nt.id = n.note_type_id
    where n.id = new.source_note_id and not n.is_deleted;
    select n.company_id, nt.code into related_company, related_type
    from core.notes n join core.note_types nt on nt.id = n.note_type_id
    where n.id = new.related_note_id and not n.is_deleted;
    if source_company is null or related_company is null then
        raise exception using errcode = '23503', message = 'Both notes in a link must exist and be active.';
    end if;
    if source_company <> related_company then
        raise exception using errcode = '23514', message = 'Linked notes must belong to the same company.';
    end if;
    if not ((source_type = 'ENTRY' and related_type in ('EXIT', 'TRANSFER'))
         or (source_type in ('EXIT', 'TRANSFER') and related_type = 'ENTRY')) then
        raise exception using errcode = '23514',
            message = 'A link is allowed only between ENTRY and EXIT or TRANSFER notes.';
    end if;
    return new;
end;
$function$;

-- Capability marker: application stays on legacy rules unless this candidate
-- has been explicitly installed. Never activate before report parity approval.
create or replace function core.entry_transfer_links_enabled()
returns boolean language sql immutable as 'select true';
