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
    entry_id uuid;
    entry_source_type text;
    entry_loot boolean;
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
    entry_id := case when source_type = 'ENTRY' then new.source_note_id else new.related_note_id end;
    select n.is_loot, s.source_type into entry_loot, entry_source_type
    from core.notes n left join core.note_sources s on s.note_id=n.id
    where n.id=entry_id;
    if entry_loot or entry_source_type='LOOT' then
        raise exception using errcode='23514', message='Remove loot classification explicitly before linking an ENTRY note.';
    end if;
    if (source_type='EXIT' or related_type='EXIT') and entry_source_type in ('INVOICE','OTHER') then
        raise exception using errcode='23514', message='Change the ENTRY source explicitly before adding an EXIT link.';
    end if;
    return new;
end;
$function$;

-- A source can no longer become LOOT while a transfer relation exists.
create or replace function core.prevent_loot_source_with_transfer()
returns trigger language plpgsql as $function$
begin
    if new.source_type='LOOT' and exists (
        select 1 from core.note_links l
        join core.notes n on n.id=case when l.source_note_id=new.note_id then l.related_note_id else l.source_note_id end
        join core.note_types t on t.id=n.note_type_id
        where (l.source_note_id=new.note_id or l.related_note_id=new.note_id) and t.code='TRANSFER'
    ) then
        raise exception using errcode='23514', message='Unlink TRANSFER notes before setting a LOOT source.';
    end if;
    return new;
end;
$function$;
drop trigger if exists trg_transfer_loot_source_guard on core.note_sources;
create trigger trg_transfer_loot_source_guard before insert or update of source_type,note_id on core.note_sources
for each row execute function core.prevent_loot_source_with_transfer();

-- Legacy link triggers change source EXIT references directly. Advance the
-- source revision on each such mutation, including link removal and reordering.
create or replace function core.touch_source_exit_reference_revision()
returns trigger language plpgsql as $function$
begin
    if tg_op <> 'INSERT' then
        update core.note_sources set updated_at=greatest(clock_timestamp()::timestamp, updated_at+interval '1 microsecond')
        where id=old.source_id;
    end if;
    if tg_op='INSERT' or (tg_op='UPDATE' and new.source_id is distinct from old.source_id) then
        update core.note_sources set updated_at=greatest(clock_timestamp()::timestamp, updated_at+interval '1 microsecond')
        where id=new.source_id;
    end if;
    return null;
end;
$function$;
drop trigger if exists trg_source_exit_reference_revision on core.note_source_exit_refs;
create trigger trg_source_exit_reference_revision after insert or update or delete on core.note_source_exit_refs
for each row execute function core.touch_source_exit_reference_revision();

-- A single business predicate for active ENTRY notes. The caller retains its
-- own period/company/factory/line/status scope. Counterpart cutoff is arrival
-- date (as in 069), independent of the selected report date basis.
create or replace function reporting.fn_entry_mechanism_compliant(
    p_entry_id uuid, p_counterpart_cutoff date default null
)
returns boolean
language sql
stable
as $function$
select exists (
    select 1
    from core.notes entry
    join core.note_types entry_type on entry_type.id = entry.note_type_id
    where entry.id = p_entry_id and not entry.is_deleted and entry_type.code = 'ENTRY'
      and (
          coalesce(entry.is_loot, false)
          or exists (
              select 1 from core.note_sources s
              where s.note_id = entry.id and s.source_type = 'LOOT'
          )
          or exists (
              select 1 from core.v_note_links_compat l
              join core.notes counterpart
                on counterpart.id = case when l.source_note_id = entry.id
                                         then l.related_note_id else l.source_note_id end
              join core.note_types counterpart_type on counterpart_type.id = counterpart.note_type_id
              where (l.source_note_id = entry.id or l.related_note_id = entry.id)
                and not counterpart.is_deleted
                and counterpart.company_id = entry.company_id
                and counterpart_type.code in ('EXIT', 'TRANSFER')
                and (p_counterpart_cutoff is null or counterpart.arrival_at::date <= p_counterpart_cutoff)
          )
      )
);
$function$;

-- Preserve the original report signatures, all other metric calculations,
-- filters and no-denominator conventions. Only link eligibility changes.
create or replace function reporting.fn_company_advanced_metrics(
    p_company_id uuid,
    p_from date,
    p_to date
)
returns table(
    row_kind text,
    period_label text,
    written_count int,
    total_notes int,
    on_time_notes int,
    late_notes int,
    duplicate_notes int,
    entry_notes int,
    unlinked_entry_notes int,
    memo_items_efficiency_index numeric,
    time_stability_index numeric,
    recurrence_rate_index numeric,
    mechanism_efficiency_index numeric,
    overall_general_efficiency_index numeric
)
language sql
stable
as $function$
with scoped_notes as (
    select n.id,
           n.note_type_id,
           n.writing_date,
           n.arrival_at,
           nt.code as note_type_code,
           coalesce(n.is_loot, false) as is_loot,
           coalesce(q.inactive_count, 0)::int as inactive_count
    from core.notes n
    join core.note_types nt on nt.id = n.note_type_id
    left join (
        select n2.id as note_id,
               count(nfv.field_id) filter (where nfv.field_value between 2 and 6)::int as inactive_count
        from core.notes n2
        join core.note_type_fields ntf
          on ntf.note_type_id = n2.note_type_id
         and ntf.is_active
         and not ntf.is_deleted
        join core.note_fields nf
          on nf.id = ntf.field_id
         and nf.is_active
         and not nf.is_deleted
        left join core.note_field_values nfv
          on nfv.note_id = n2.id
         and nfv.field_id = ntf.field_id
        group by n2.id
    ) q on q.note_id = n.id
    where n.company_id = p_company_id
      and n.is_deleted = false
      and n.arrival_at::date between p_from and p_to
),
item_values as (
    select
        count(nfv.field_id)::int as total_items,
        count(nfv.field_id) filter (where nfv.field_value between 2 and 6)::int as error_items
    from scoped_notes s
    join core.note_type_fields ntf
      on ntf.note_type_id = s.note_type_id
     and ntf.is_active
     and not ntf.is_deleted
    join core.note_fields nf
      on nf.id = ntf.field_id
     and nf.is_active
     and not nf.is_deleted
    left join core.note_field_values nfv
      on nfv.note_id = s.id
     and nfv.field_id = ntf.field_id
),
aggregate_values as (
    select
        count(*)::int as total_notes,
        count(*) filter (
            where writing_date is not null
              and arrival_at::date >= writing_date
              and arrival_at::date - writing_date between 0 and 5
        )::int as on_time_notes,
        count(*) filter (
            where writing_date is not null
              and arrival_at::date - writing_date > 5
        )::int as late_notes,
        count(*) filter (
            where inactive_count = 0
        )::int as clean_notes,
        count(*) filter (where note_type_code = 'ENTRY')::int as entry_notes,
        count(*) filter (
            where note_type_code = 'ENTRY'
              and not reporting.fn_entry_mechanism_compliant(scoped_notes.id, null::date)
        )::int as unlinked_entry_notes
    from scoped_notes
),
duplicate_values as (
    select count(*)::int as duplicate_notes
    from core.duplicate_incidents di
    join core.notes duplicate_note
      on duplicate_note.id = coalesce(di.created_note_id, di.matched_note_id)
    where di.company_id = p_company_id
      and duplicate_note.is_deleted = false
      and duplicate_note.arrival_at::date between p_from and p_to
)
select
    'metrics'::text as row_kind,
    null::text as period_label,
    0::int,
    a.total_notes,
    a.on_time_notes,
    a.late_notes,
    d.duplicate_notes,
    a.entry_notes,
    a.unlinked_entry_notes,
    round(coalesce(
        (iv.total_items - iv.error_items)::numeric * 100 / nullif(iv.total_items, 0),
        0
    ), 2),
    round(coalesce(
        (a.on_time_notes::numeric * 0.9 + a.late_notes::numeric * 0.1)
        * 100 / nullif(a.total_notes, 0), 0), 2),
    round(coalesce(d.duplicate_notes::numeric * 100 / nullif(a.total_notes, 0), 0), 2),
    round(coalesce(
        (a.entry_notes - a.unlinked_entry_notes)::numeric * 100 / nullif(a.entry_notes, 0),
        0
    ), 2),
    round(coalesce(
        (
            (iv.total_items - iv.error_items)::numeric * 100 / nullif(iv.total_items, 0)
            + (a.entry_notes - a.unlinked_entry_notes)::numeric * 100 / nullif(a.entry_notes, 0)
        ) / 3.0,
        0
    ), 2)
from aggregate_values a
cross join item_values iv
cross join duplicate_values d;
$function$;

create or replace function reporting.fn_company_metrics_v2(
    p_company_id uuid,
    p_from date,
    p_to date
)
returns table(
    total_notes int,
    expected_items int,
    reviewed_items int,
    unreviewed_items int,
    applicable_reviewed_items int,
    correct_items int,
    error_items int,
    not_applicable_items int,
    review_coverage_percentage numeric,
    item_quality_percentage numeric,
    errors_per_100_checked numeric,
    clean_reviewed_notes int,
    error_notes int,
    incomplete_review_notes int,
    time_eligible_notes int,
    on_time_notes int,
    late_notes int,
    late_6_to_10_notes int,
    late_11_to_20_notes int,
    late_over_20_notes int,
    missing_writing_date_notes int,
    invalid_date_order_notes int,
    average_late_days numeric,
    median_late_days numeric,
    p90_late_days numeric,
    maximum_late_days int,
    average_excess_delay_days numeric,
    duplicate_number_incidents int,
    company_resend_incidents int,
    duplicate_incidents int,
    affected_notes int,
    incidents_per_100_notes numeric,
    affected_note_rate_percentage numeric,
    duplicate_free_percentage numeric,
    entry_notes int,
    linked_entry_notes int,
    unlinked_entry_notes int,
    link_efficiency_percentage numeric
)
language sql
stable
as $function$
with scoped_notes as (
    select n.id,
           n.company_id,
           n.note_type_id,
           n.writing_date,
           n.arrival_at,
           coalesce(n.is_loot, false) as is_loot
    from core.notes n
    where n.company_id = p_company_id
      and not n.is_deleted
      and n.arrival_at between p_from and p_to
),
note_quality as (
    select
        n.id as note_id,
        count(f.field_id)::int as expected_items,
        count(f.field_id) filter (where f.is_reviewed)::int as reviewed_items,
        count(f.field_id) filter (where f.is_unreviewed)::int as unreviewed_items,
        count(f.field_id) filter (where f.is_applicable_reviewed)::int as applicable_reviewed_items,
        count(f.field_id) filter (where f.is_correct)::int as correct_items,
        count(f.field_id) filter (where f.is_error)::int as error_items,
        count(f.field_id) filter (where f.is_not_applicable)::int as not_applicable_items
    from scoped_notes n
    left join reporting.vw_note_indicator_facts_v2 f on f.note_id = n.id
    group by n.id
),
quality_totals as (
    select
        count(*)::int as total_notes,
        coalesce(sum(q.expected_items), 0)::int as expected_items,
        coalesce(sum(q.reviewed_items), 0)::int as reviewed_items,
        coalesce(sum(q.unreviewed_items), 0)::int as unreviewed_items,
        coalesce(sum(q.applicable_reviewed_items), 0)::int as applicable_reviewed_items,
        coalesce(sum(q.correct_items), 0)::int as correct_items,
        coalesce(sum(q.error_items), 0)::int as error_items,
        coalesce(sum(q.not_applicable_items), 0)::int as not_applicable_items,
        count(*) filter (
            where q.expected_items > 0
              and q.unreviewed_items = 0
              and q.error_items = 0
              and q.applicable_reviewed_items > 0
        )::int as clean_reviewed_notes,
        count(*) filter (where q.error_items > 0)::int as error_notes,
        count(*) filter (where q.unreviewed_items > 0)::int as incomplete_review_notes
    from note_quality q
),
delay_facts as (
    select
        n.id,
        n.writing_date,
        n.arrival_at,
        case
            when n.writing_date is not null and n.arrival_at >= n.writing_date
                then n.arrival_at - n.writing_date
            else null
        end as delay_days
    from scoped_notes n
),
time_totals as (
    select
        count(*) filter (where writing_date is not null and arrival_at >= writing_date)::int as time_eligible_notes,
        count(*) filter (where delay_days between 0 and 5)::int as on_time_notes,
        count(*) filter (where delay_days > 5)::int as late_notes,
        count(*) filter (where delay_days between 6 and 10)::int as late_6_to_10_notes,
        count(*) filter (where delay_days between 11 and 20)::int as late_11_to_20_notes,
        count(*) filter (where delay_days > 20)::int as late_over_20_notes,
        count(*) filter (where writing_date is null)::int as missing_writing_date_notes,
        count(*) filter (where writing_date is not null and arrival_at < writing_date)::int as invalid_date_order_notes,
        round(avg(delay_days) filter (where delay_days > 5), 2) as average_late_days,
        round((percentile_cont(0.5) within group (order by delay_days)
            filter (where delay_days > 5))::numeric, 2) as median_late_days,
        round((percentile_cont(0.9) within group (order by delay_days)
            filter (where delay_days > 5))::numeric, 2) as p90_late_days,
        max(delay_days) filter (where delay_days > 5)::int as maximum_late_days,
        round(avg(delay_days - 5) filter (where delay_days > 5), 2) as average_excess_delay_days
    from delay_facts
),
duplicate_references as (
    select
        di.id,
        di.classification,
        case di.classification
            when 'COMPANY_DUPLICATE_NUMBER' then di.created_note_id
            when 'COMPANY_RESEND' then di.matched_note_id
            else null
        end as reference_note_id
    from core.duplicate_incidents di
    where di.company_id = p_company_id
),
scoped_incidents as (
    select d.id, d.classification, d.reference_note_id
    from duplicate_references d
    join scoped_notes n on n.id = d.reference_note_id
),
duplicate_totals as (
    select
        count(*) filter (where classification = 'COMPANY_DUPLICATE_NUMBER')::int as duplicate_number_incidents,
        count(*) filter (where classification = 'COMPANY_RESEND')::int as company_resend_incidents,
        count(*)::int as duplicate_incidents,
        count(distinct reference_note_id)::int as affected_notes
    from scoped_incidents
),
scoped_entries as (
    select n.id, n.company_id, n.is_loot
    from scoped_notes n
    join core.note_types nt on nt.id = n.note_type_id
    where nt.code = 'ENTRY'
),
compliant_entries as (
    select e.id
    from scoped_entries e
    where reporting.fn_entry_mechanism_compliant(e.id, null::date)
),
link_totals as (
    select
        (select count(*)::int from scoped_entries) as entry_notes,
        (select count(*)::int from compliant_entries) as linked_entry_notes
)
select
    q.total_notes,
    q.expected_items,
    q.reviewed_items,
    q.unreviewed_items,
    q.applicable_reviewed_items,
    q.correct_items,
    q.error_items,
    q.not_applicable_items,
    round(q.reviewed_items::numeric * 100 / nullif(q.expected_items, 0), 2),
    round(q.correct_items::numeric * 100 / nullif(q.applicable_reviewed_items, 0), 2),
    round(q.error_items::numeric * 100 / nullif(q.applicable_reviewed_items, 0), 2),
    q.clean_reviewed_notes,
    q.error_notes,
    q.incomplete_review_notes,
    t.time_eligible_notes,
    t.on_time_notes,
    t.late_notes,
    t.late_6_to_10_notes,
    t.late_11_to_20_notes,
    t.late_over_20_notes,
    t.missing_writing_date_notes,
    t.invalid_date_order_notes,
    t.average_late_days,
    t.median_late_days,
    t.p90_late_days,
    t.maximum_late_days,
    t.average_excess_delay_days,
    d.duplicate_number_incidents,
    d.company_resend_incidents,
    d.duplicate_incidents,
    d.affected_notes,
    round(d.duplicate_incidents::numeric * 100 / nullif(q.total_notes, 0), 2),
    round(d.affected_notes::numeric * 100 / nullif(q.total_notes, 0), 2),
    round(100 - d.affected_notes::numeric * 100 / nullif(q.total_notes, 0), 2),
    l.entry_notes,
    l.linked_entry_notes,
    l.entry_notes - l.linked_entry_notes,
    round(l.linked_entry_notes::numeric * 100 / nullif(l.entry_notes, 0), 2)
from quality_totals q
cross join time_totals t
cross join duplicate_totals d
cross join link_totals l;
$function$;

create or replace function reporting.fn_company_metrics_snapshot_v4(
    p_company_id uuid,
    p_from date,
    p_to date,
    p_entry_cutoff_date date default null::date,
    p_date_basis text default 'WritingDate'::text
)
returns table(
    total_notes integer,
    expected_items integer,
    reviewed_items integer,
    unreviewed_items integer,
    applicable_reviewed_items integer,
    correct_items integer,
    error_items integer,
    not_applicable_items integer,
    review_coverage_percentage numeric,
    item_quality_percentage numeric,
    errors_per_100_checked numeric,
    quality_eligible_note_count integer,
    clean_reviewed_notes integer,
    error_notes integer,
    incomplete_review_notes integer,
    all_not_applicable_note_count integer,
    no_expected_items_note_count integer,
    clean_reviewed_note_percent numeric,
    time_eligible_notes integer,
    on_time_notes integer,
    late_notes integer,
    late_6_to_10_notes integer,
    late_11_to_20_notes integer,
    late_over_20_notes integer,
    missing_writing_date_notes integer,
    invalid_date_order_notes integer,
    time_compliance_percentage numeric,
    average_late_days numeric,
    median_late_days numeric,
    p90_late_days numeric,
    maximum_late_days integer,
    average_excess_delay_days numeric,
    duplicate_number_incidents integer,
    company_resend_incidents integer,
    duplicate_incidents integer,
    affected_notes integer,
    incidents_per_100_notes numeric,
    affected_note_rate_percentage numeric,
    duplicate_free_percentage numeric,
    entry_notes integer,
    linked_entry_notes integer,
    unlinked_entry_notes integer,
    link_efficiency_percentage numeric
)
language sql
stable
as $function$
with scoped_notes as (
    select n.id,
           n.company_id,
           n.note_type_id,
           n.created_at,
           n.writing_date,
           n.arrival_at,
           coalesce(n.is_loot, false) as is_loot
    from core.notes n
    where (p_company_id is null or n.company_id = p_company_id)
      and not n.is_deleted
      and (p_from is null or case when p_date_basis = 'WritingDate' then n.writing_date else n.arrival_at::date end >= p_from)
      and (p_to is null or case when p_date_basis = 'WritingDate' then n.writing_date else n.arrival_at::date end <= p_to)
      and (p_entry_cutoff_date is null
           or n.created_at < (p_entry_cutoff_date + 1)::timestamp)
),
note_quality_counts as (
    select
        n.id as note_id,
        count(f.field_id)::int as expected_items,
        count(f.field_id) filter (where f.is_reviewed)::int as reviewed_items,
        count(f.field_id) filter (where f.is_unreviewed)::int as unreviewed_items,
        count(f.field_id) filter (where f.is_applicable_reviewed)::int as applicable_reviewed_items,
        count(f.field_id) filter (where f.is_correct)::int as correct_items,
        count(f.field_id) filter (where f.is_error)::int as error_items,
        count(f.field_id) filter (where f.is_not_applicable)::int as not_applicable_items
    from scoped_notes n
    left join reporting.vw_note_indicator_facts_v3 f on f.note_id = n.id
    group by n.id
),
note_quality as (
    select q.*,
           case
               when q.expected_items = 0 then 'NO_EXPECTED_ITEMS'
               when q.error_items > 0 then 'ERROR'
               when q.unreviewed_items > 0 then 'INCOMPLETE'
               when q.applicable_reviewed_items > 0 then 'CLEAN_REVIEWED'
               when q.not_applicable_items = q.expected_items then 'ALL_NOT_APPLICABLE'
               else 'NO_EXPECTED_ITEMS'
           end as note_quality_classification
    from note_quality_counts q
),
quality_totals as (
    select
        count(*)::int as total_notes,
        coalesce(sum(q.expected_items), 0)::int as expected_items,
        coalesce(sum(q.reviewed_items), 0)::int as reviewed_items,
        coalesce(sum(q.unreviewed_items), 0)::int as unreviewed_items,
        coalesce(sum(q.applicable_reviewed_items), 0)::int as applicable_reviewed_items,
        coalesce(sum(q.correct_items), 0)::int as correct_items,
        coalesce(sum(q.error_items), 0)::int as error_items,
        coalesce(sum(q.not_applicable_items), 0)::int as not_applicable_items,
        count(*) filter (where q.note_quality_classification = 'CLEAN_REVIEWED')::int as clean_reviewed_notes,
        count(*) filter (where q.note_quality_classification = 'ERROR')::int as error_notes,
        count(*) filter (where q.note_quality_classification = 'INCOMPLETE')::int as incomplete_review_notes,
        count(*) filter (where q.note_quality_classification = 'ALL_NOT_APPLICABLE')::int as all_not_applicable_note_count,
        count(*) filter (where q.note_quality_classification = 'NO_EXPECTED_ITEMS')::int as no_expected_items_note_count
    from note_quality q
),
delay_facts as (
    select
        n.id,
        n.writing_date,
        n.arrival_at,
        case
            when n.writing_date is not null and n.arrival_at >= n.writing_date
                then n.arrival_at - n.writing_date
            else null
        end as delay_days
    from scoped_notes n
),
time_totals as (
    select
        count(*) filter (where writing_date is not null and arrival_at >= writing_date)::int as time_eligible_notes,
        count(*) filter (where delay_days between 0 and 5)::int as on_time_notes,
        count(*) filter (where delay_days > 5)::int as late_notes,
        count(*) filter (where delay_days between 6 and 10)::int as late_6_to_10_notes,
        count(*) filter (where delay_days between 11 and 20)::int as late_11_to_20_notes,
        count(*) filter (where delay_days > 20)::int as late_over_20_notes,
        count(*) filter (where writing_date is null)::int as missing_writing_date_notes,
        count(*) filter (where writing_date is not null and arrival_at < writing_date)::int as invalid_date_order_notes,
        round(avg(delay_days) filter (where delay_days > 5), 2) as average_late_days,
        round((percentile_cont(0.5) within group (order by delay_days)
            filter (where delay_days > 5))::numeric, 2) as median_late_days,
        round((percentile_cont(0.9) within group (order by delay_days)
            filter (where delay_days > 5))::numeric, 2) as p90_late_days,
        max(delay_days) filter (where delay_days > 5)::int as maximum_late_days,
        round(avg(delay_days - 5) filter (where delay_days > 5), 2) as average_excess_delay_days
    from delay_facts
),
duplicate_references as (
    select
        di.id,
        di.classification,
        case di.classification
            when 'COMPANY_DUPLICATE_NUMBER' then di.created_note_id
            when 'COMPANY_RESEND' then di.matched_note_id
            else null
        end as reference_note_id
    from core.duplicate_incidents di
    where (p_company_id is null or di.company_id = p_company_id)
),
scoped_incidents as (
    select d.id, d.classification, d.reference_note_id
    from duplicate_references d
    join scoped_notes n on n.id = d.reference_note_id
),
duplicate_totals as (
    select
        count(*) filter (where classification = 'COMPANY_DUPLICATE_NUMBER')::int as duplicate_number_incidents,
        count(*) filter (where classification = 'COMPANY_RESEND')::int as company_resend_incidents,
        count(*)::int as duplicate_incidents,
        count(distinct reference_note_id)::int as affected_notes
    from scoped_incidents
),
scoped_entries as (
    select n.id, n.company_id, n.is_loot
    from scoped_notes n
    join core.note_types nt on nt.id = n.note_type_id
    where nt.code = 'ENTRY'
),
compliant_entries as (
    select e.id
    from scoped_entries e
    where reporting.fn_entry_mechanism_compliant(e.id, p_entry_cutoff_date)
),
link_totals as (
    select
        (select count(*)::int from scoped_entries) as entry_notes,
        (select count(*)::int from compliant_entries) as linked_entry_notes
)
select
    q.total_notes,
    q.expected_items,
    q.reviewed_items,
    q.unreviewed_items,
    q.applicable_reviewed_items,
    q.correct_items,
    q.error_items,
    q.not_applicable_items,
    round(q.reviewed_items::numeric * 100 / nullif(q.expected_items, 0), 2),
    round(q.correct_items::numeric * 100 / nullif(q.applicable_reviewed_items, 0), 2),
    round(q.error_items::numeric * 100 / nullif(q.applicable_reviewed_items, 0), 2),
    (q.clean_reviewed_notes + q.error_notes)::int,
    q.clean_reviewed_notes,
    q.error_notes,
    q.incomplete_review_notes,
    q.all_not_applicable_note_count,
    q.no_expected_items_note_count,
    round(q.clean_reviewed_notes::numeric * 100 / nullif(q.clean_reviewed_notes + q.error_notes, 0), 2),
    t.time_eligible_notes,
    t.on_time_notes,
    t.late_notes,
    t.late_6_to_10_notes,
    t.late_11_to_20_notes,
    t.late_over_20_notes,
    t.missing_writing_date_notes,
    t.invalid_date_order_notes,
    round(t.on_time_notes::numeric * 100 / nullif(t.time_eligible_notes, 0), 2),
    t.average_late_days,
    t.median_late_days,
    t.p90_late_days,
    t.maximum_late_days,
    t.average_excess_delay_days,
    d.duplicate_number_incidents,
    d.company_resend_incidents,
    d.duplicate_incidents,
    d.affected_notes,
    round(d.duplicate_incidents::numeric * 100 / nullif(q.total_notes, 0), 2),
    round(d.affected_notes::numeric * 100 / nullif(q.total_notes, 0), 2),
    round(100 - d.affected_notes::numeric * 100 / nullif(q.total_notes, 0), 2),
    l.entry_notes,
    l.linked_entry_notes,
    l.entry_notes - l.linked_entry_notes,
    round(l.linked_entry_notes::numeric * 100 / nullif(l.entry_notes, 0), 2)
from quality_totals q
cross join time_totals t
cross join duplicate_totals d
cross join link_totals l;
$function$;

create or replace function reporting.fn_company_metrics_snapshot_v4_filtered(
    p_company_id uuid,
    p_from date,
    p_to date,
    p_factory_id uuid,
    p_production_line_id uuid,
    p_note_type_id uuid,
    p_status text,
    p_entry_cutoff_date date default null::date,
    p_date_basis text default 'WritingDate'::text
)
returns table(
    total_notes integer,
    expected_items integer,
    reviewed_items integer,
    unreviewed_items integer,
    applicable_reviewed_items integer,
    correct_items integer,
    error_items integer,
    not_applicable_items integer,
    review_coverage_percentage numeric,
    item_quality_percentage numeric,
    errors_per_100_checked numeric,
    quality_eligible_note_count integer,
    clean_reviewed_notes integer,
    error_notes integer,
    incomplete_review_notes integer,
    all_not_applicable_note_count integer,
    no_expected_items_note_count integer,
    clean_reviewed_note_percent numeric,
    time_eligible_notes integer,
    on_time_notes integer,
    late_notes integer,
    late_6_to_10_notes integer,
    late_11_to_20_notes integer,
    late_over_20_notes integer,
    missing_writing_date_notes integer,
    invalid_date_order_notes integer,
    time_compliance_percentage numeric,
    average_late_days numeric,
    median_late_days numeric,
    p90_late_days numeric,
    maximum_late_days integer,
    average_excess_delay_days numeric,
    duplicate_number_incidents integer,
    company_resend_incidents integer,
    duplicate_incidents integer,
    affected_notes integer,
    incidents_per_100_notes numeric,
    affected_note_rate_percentage numeric,
    duplicate_free_percentage numeric,
    entry_notes integer,
    linked_entry_notes integer,
    unlinked_entry_notes integer,
    link_efficiency_percentage numeric
)
language sql
stable
as $function$
with scoped_notes as (
    select n.id,
           n.company_id,
           n.note_type_id,
           n.created_at,
           n.writing_date,
           n.arrival_at,
           coalesce(n.is_loot, false) as is_loot
    from core.notes n
    where (p_company_id is null or n.company_id = p_company_id)
      and not n.is_deleted
      and (p_factory_id is null or n.factory_id = p_factory_id)
      and (p_production_line_id is null or n.production_line_id = p_production_line_id)
      and (p_note_type_id is null or n.note_type_id = p_note_type_id)
      and (p_status is null or n.status = p_status)
      and (p_from is null or case when p_date_basis = 'WritingDate' then n.writing_date else n.arrival_at::date end >= p_from)
      and (p_to is null or case when p_date_basis = 'WritingDate' then n.writing_date else n.arrival_at::date end <= p_to)
      and (p_entry_cutoff_date is null
           or n.created_at < (p_entry_cutoff_date + 1)::timestamp)
),
note_quality_counts as (
    select
        n.id as note_id,
        count(f.field_id)::int as expected_items,
        count(f.field_id) filter (where f.is_reviewed)::int as reviewed_items,
        count(f.field_id) filter (where f.is_unreviewed)::int as unreviewed_items,
        count(f.field_id) filter (where f.is_applicable_reviewed)::int as applicable_reviewed_items,
        count(f.field_id) filter (where f.is_correct)::int as correct_items,
        count(f.field_id) filter (where f.is_error)::int as error_items,
        count(f.field_id) filter (where f.is_not_applicable)::int as not_applicable_items
    from scoped_notes n
    left join reporting.vw_note_indicator_facts_v3 f on f.note_id = n.id
    group by n.id
),
note_quality as (
    select q.*,
           case
               when q.expected_items = 0 then 'NO_EXPECTED_ITEMS'
               when q.error_items > 0 then 'ERROR'
               when q.unreviewed_items > 0 then 'INCOMPLETE'
               when q.applicable_reviewed_items > 0 then 'CLEAN_REVIEWED'
               when q.not_applicable_items = q.expected_items then 'ALL_NOT_APPLICABLE'
               else 'NO_EXPECTED_ITEMS'
           end as note_quality_classification
    from note_quality_counts q
),
quality_totals as (
    select
        count(*)::int as total_notes,
        coalesce(sum(q.expected_items), 0)::int as expected_items,
        coalesce(sum(q.reviewed_items), 0)::int as reviewed_items,
        coalesce(sum(q.unreviewed_items), 0)::int as unreviewed_items,
        coalesce(sum(q.applicable_reviewed_items), 0)::int as applicable_reviewed_items,
        coalesce(sum(q.correct_items), 0)::int as correct_items,
        coalesce(sum(q.error_items), 0)::int as error_items,
        coalesce(sum(q.not_applicable_items), 0)::int as not_applicable_items,
        count(*) filter (where q.note_quality_classification = 'CLEAN_REVIEWED')::int as clean_reviewed_notes,
        count(*) filter (where q.note_quality_classification = 'ERROR')::int as error_notes,
        count(*) filter (where q.note_quality_classification = 'INCOMPLETE')::int as incomplete_review_notes,
        count(*) filter (where q.note_quality_classification = 'ALL_NOT_APPLICABLE')::int as all_not_applicable_note_count,
        count(*) filter (where q.note_quality_classification = 'NO_EXPECTED_ITEMS')::int as no_expected_items_note_count
    from note_quality q
),
delay_facts as (
    select
        n.id,
        n.writing_date,
        n.arrival_at,
        case
            when n.writing_date is not null and n.arrival_at >= n.writing_date
                then n.arrival_at - n.writing_date
            else null
        end as delay_days
    from scoped_notes n
),
time_totals as (
    select
        count(*) filter (where writing_date is not null and arrival_at >= writing_date)::int as time_eligible_notes,
        count(*) filter (where delay_days between 0 and 5)::int as on_time_notes,
        count(*) filter (where delay_days > 5)::int as late_notes,
        count(*) filter (where delay_days between 6 and 10)::int as late_6_to_10_notes,
        count(*) filter (where delay_days between 11 and 20)::int as late_11_to_20_notes,
        count(*) filter (where delay_days > 20)::int as late_over_20_notes,
        count(*) filter (where writing_date is null)::int as missing_writing_date_notes,
        count(*) filter (where writing_date is not null and arrival_at < writing_date)::int as invalid_date_order_notes,
        round(avg(delay_days) filter (where delay_days > 5), 2) as average_late_days,
        round((percentile_cont(0.5) within group (order by delay_days)
            filter (where delay_days > 5))::numeric, 2) as median_late_days,
        round((percentile_cont(0.9) within group (order by delay_days)
            filter (where delay_days > 5))::numeric, 2) as p90_late_days,
        max(delay_days) filter (where delay_days > 5)::int as maximum_late_days,
        round(avg(delay_days - 5) filter (where delay_days > 5), 2) as average_excess_delay_days
    from delay_facts
),
duplicate_references as (
    select
        di.id,
        di.classification,
        case di.classification
            when 'COMPANY_DUPLICATE_NUMBER' then di.created_note_id
            when 'COMPANY_RESEND' then di.matched_note_id
            else null
        end as reference_note_id
    from core.duplicate_incidents di
    where (p_company_id is null or di.company_id = p_company_id)
),
scoped_incidents as (
    select d.id, d.classification, d.reference_note_id
    from duplicate_references d
    join scoped_notes n on n.id = d.reference_note_id
),
duplicate_totals as (
    select
        count(*) filter (where classification = 'COMPANY_DUPLICATE_NUMBER')::int as duplicate_number_incidents,
        count(*) filter (where classification = 'COMPANY_RESEND')::int as company_resend_incidents,
        count(*)::int as duplicate_incidents,
        count(distinct reference_note_id)::int as affected_notes
    from scoped_incidents
),
scoped_entries as (
    select n.id, n.company_id, n.is_loot
    from scoped_notes n
    join core.note_types nt on nt.id = n.note_type_id
    where nt.code = 'ENTRY'
),
compliant_entries as (
    select e.id
    from scoped_entries e
    where reporting.fn_entry_mechanism_compliant(e.id, p_entry_cutoff_date)
),
link_totals as (
    select
        (select count(*)::int from scoped_entries) as entry_notes,
        (select count(*)::int from compliant_entries) as linked_entry_notes
)
select
    q.total_notes,
    q.expected_items,
    q.reviewed_items,
    q.unreviewed_items,
    q.applicable_reviewed_items,
    q.correct_items,
    q.error_items,
    q.not_applicable_items,
    round(q.reviewed_items::numeric * 100 / nullif(q.expected_items, 0), 2),
    round(q.correct_items::numeric * 100 / nullif(q.applicable_reviewed_items, 0), 2),
    round(q.error_items::numeric * 100 / nullif(q.applicable_reviewed_items, 0), 2),
    (q.clean_reviewed_notes + q.error_notes)::int,
    q.clean_reviewed_notes,
    q.error_notes,
    q.incomplete_review_notes,
    q.all_not_applicable_note_count,
    q.no_expected_items_note_count,
    round(q.clean_reviewed_notes::numeric * 100 / nullif(q.clean_reviewed_notes + q.error_notes, 0), 2),
    t.time_eligible_notes,
    t.on_time_notes,
    t.late_notes,
    t.late_6_to_10_notes,
    t.late_11_to_20_notes,
    t.late_over_20_notes,
    t.missing_writing_date_notes,
    t.invalid_date_order_notes,
    round(t.on_time_notes::numeric * 100 / nullif(t.time_eligible_notes, 0), 2),
    t.average_late_days,
    t.median_late_days,
    t.p90_late_days,
    t.maximum_late_days,
    t.average_excess_delay_days,
    d.duplicate_number_incidents,
    d.company_resend_incidents,
    d.duplicate_incidents,
    d.affected_notes,
    round(d.duplicate_incidents::numeric * 100 / nullif(q.total_notes, 0), 2),
    round(d.affected_notes::numeric * 100 / nullif(q.total_notes, 0), 2),
    round(100 - d.affected_notes::numeric * 100 / nullif(q.total_notes, 0), 2),
    l.entry_notes,
    l.linked_entry_notes,
    l.entry_notes - l.linked_entry_notes,
    round(l.linked_entry_notes::numeric * 100 / nullif(l.entry_notes, 0), 2)
from quality_totals q
cross join time_totals t
cross join duplicate_totals d
cross join link_totals l;
$function$;

-- Capability marker: application stays on legacy rules unless this candidate
-- has been explicitly installed. Apply the whole file in ONE transaction.
-- The marker is last, after the report definitions. Never activate before acceptance.
create or replace function core.entry_transfer_links_enabled()
returns boolean language sql immutable as 'select true';
