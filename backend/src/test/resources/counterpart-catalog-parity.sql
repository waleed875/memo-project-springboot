-- Run only after the candidate catalog migration in disposable CI.
-- The caller uses a transaction; this test rolls back its fixtures.
begin;
do $test$
declare
    actor uuid;
    original_types bigint;
    original_sources bigint;
    type_id uuid;
    updated_revision bigint;
begin
    select id into strict actor from auth.users where username='admin';
    select count(*) into original_types from core.note_types;
    select count(*) into original_sources from core.note_sources;
    insert into core.counterpart_types(name_ar, created_by, updated_by)
        values ('مياه', actor, actor) returning id into type_id;
    if not exists (select 1 from core.counterpart_types
                   where id=type_id and is_active and revision=1) then
        raise exception 'New counterpart defaults not correct';
    end if;
    begin
        insert into core.counterpart_types(name_ar, created_by, updated_by)
            values ('مياه', actor, actor);
        raise exception 'Duplicate name accepted';
    exception when unique_violation then null;
    end;
    begin
        insert into core.counterpart_types(name_ar, created_by, updated_by)
            values ('   ', actor, actor);
        raise exception 'Blank name accepted';
    exception when check_violation then null;
    end;
    begin
        insert into core.counterpart_types(name_ar, created_by, updated_by)
            values ('كهرباء ', actor, actor);
        raise exception 'Untrimmed name accepted';
    exception when check_violation then null;
    end;
    update core.counterpart_types set name_ar='مياه صناعية', revision=revision+1
        where id=type_id and revision=1 returning revision into updated_revision;
    if updated_revision is distinct from 2 then
        raise exception 'Catalog identity/revision lost';
    end if;
    update core.counterpart_types set is_active=false, revision=revision+1
        where id=type_id and revision=2;
    if not exists (select 1 from core.counterpart_types
                   where id=type_id and not is_active and name_ar='مياه صناعية' and revision=3) then
        raise exception 'Deactivation did not preserve identity';
    end if;
    if original_types <> (select count(*) from core.note_types)
       or original_sources <> (select count(*) from core.note_sources) then
        raise exception 'Catalog operations mutated legacy notes or sources';
    end if;
end;
$test$;
rollback;
