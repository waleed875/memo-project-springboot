-- Run only through seed.sh on a fresh dedicated sandbox. Never replay on an existing database.
\set ON_ERROR_STOP on
begin;
do $guard$
begin
  perform pg_advisory_xact_lock(875162);
  if current_database() <> 'memodb_preview' or current_user <> 'memo_preview'
     or to_regclass('system.memo_performance_fixture_guard') is null then
    raise exception 'Performance sandbox required';
  end if;
  if not exists(select 1 from system.memo_performance_fixture_guard where marker='SYNTHETIC-ONLY-MEMO-PERF-V1')
     or exists(select 1 from core.notes)
     or exists(select 1 from core.companies)
     or exists(select 1 from auth.users where username<>'admin') then
    raise exception 'Fresh empty synthetic sandbox required; refusing to append or replace';
  end if;
end $guard$;
create temp table perf_config as select :note_count::int as note_count;
do $check$
begin
  if (select note_count from perf_config) not in (1000,10000,100000,500000) then
    raise exception 'Unsupported fixture size';
  end if;
end $check$;
create temp table perf_users as
select i, gen_random_uuid() as id, 'perf_user_'||lpad(i::text,2,'0') as username,
       encode(gen_random_bytes(24),'hex') as secret,
       case when i=1 then 'ADMIN' when i<=3 then 'REVIEWER' else 'DATA_ENTRY' end as role
from generate_series(1,10) i;
insert into auth.users(id,username,password_hash,full_name,role_id,must_change_password,is_active,is_deleted)
select u.id,u.username,crypt(u.secret,gen_salt('bf',10)),'Synthetic performance '||u.i,r.id,false,true,false
from perf_users u join auth.roles r on r.code=u.role;
create temp table perf_sites as
select i,gen_random_uuid() as company_id,gen_random_uuid() as factory_id,gen_random_uuid() as line_id
from generate_series(1,20) i;
insert into core.companies(id,name) select company_id,'شركة اختبار '||i from perf_sites;
insert into core.factories(id,name,company_id) select factory_id,'مصنع اختبار '||i,company_id from perf_sites;
insert into core.production_lines(id,name,factory_id) select line_id,'خط اختبار '||i,factory_id from perf_sites;
create temp table perf_types as
select row_number() over(order by code)::int as i,id from core.note_types
where code in ('ENTRY','EXIT','DELIVERY','TRANSFER') and is_active and not is_deleted;
do $types$
begin
  if (select count(*) from perf_types)<>4 or (select count(*) from perf_users)<>10 then
    raise exception 'Unexpected catalog';
  end if;
end $types$;
create temp table perf_notes as
select gen_random_uuid() as id,g as seq,t.id as note_type_id,s.company_id,s.factory_id,s.line_id,u.id as owner,
       date '2025-01-01'+(g%700) as writing_date,
       date '2025-01-01'+(g%700)+(g%18) as arrival_at,
       case when g%10=0 then 'DRAFT' when g%10<4 then 'NEEDS_REVIEW' else 'COMPLETE' end as status
from generate_series(1,(select note_count from perf_config)) g
join perf_sites s on s.i=1+((g-1)%20)
join perf_types t on t.i=1+(((g-1)/20)%4)
join perf_users u on u.i=4+((g-1)%7);
insert into core.notes(id,note_number,note_number_normalized,note_number_value,note_year,note_type_id,
                       company_id,factory_id,production_line_id,writing_date,arrival_at,status,
                       created_by,updated_by,created_at,updated_at,notes)
select id,seq::text,seq::text,seq,extract(year from writing_date)::int,note_type_id,
       company_id,factory_id,line_id,writing_date,arrival_at,status,owner,owner,
       arrival_at::timestamp,arrival_at::timestamp,'SYNTHETIC ONLY'
from perf_notes;
insert into core.note_field_values(note_id,field_id,field_value,inactive_reason,created_by,updated_by)
select n.id,f.field_id,(case when n.status='DRAFT' then 0 when (n.seq+f.sort_order)%17=0 then 2
                             when (n.seq+f.sort_order)%23=0 then 3 else 1 end)::smallint,
       null,n.owner,n.owner
from perf_notes n join core.note_type_fields f on f.note_type_id=n.note_type_id
join core.note_fields nf on nf.id=f.field_id
where f.is_active and not f.is_deleted and nf.is_active and not nf.is_deleted;
-- Small real raster fixture for metadata paths, not representative of scan disk size.
create temp table perf_image as select decode('iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAAP0lEQVR4nO3OIQHAIAAAQSDeKqDpX2F+5iUTdwlu7vOMP1m3A19CRagIFaEiVISKUBEqQkWoCBWhIlSEilB5ASqYAUrDe5aOAAAAAElFTkSuQmCC','base64') as data;
update core.notes n set attachment_file_name='synthetic.png',attachment_content_type='image/png',attachment_data=i.data
from perf_notes p cross join perf_image i where n.id=p.id and p.seq%20=0;
insert into core.note_attachments(note_id,file_name,content_type,file_data,file_size,created_by)
select p.id,'synthetic.png','image/png',i.data,octet_length(i.data),p.owner
from perf_notes p cross join perf_image i where p.seq%20=0;
do $verify$
begin
  if (select count(*) from core.notes)<>(select note_count from perf_config)
     or (select count(distinct created_by) from core.notes)<>7
     or (select count(*) from core.note_attachments)<>(select note_count/20 from perf_config)
     or exists(select 1 from core.notes n where not exists(select 1 from core.note_field_values f where f.note_id=n.id)) then
    raise exception 'Synthetic fixture verification failed';
  end if;
end $verify$;
commit;
analyze core.notes;
analyze core.note_field_values;
analyze core.note_attachments;
-- The only stdout record; contains generated secrets, so redirect to a private file.
select json_build_object('baseURL','http://127.0.0.1:8086','iterations',20,
  'from','2025-01-01','to','2026-12-31','accounts',
  (select json_agg(json_build_object('username',username,'password',secret) order by i) from perf_users));
