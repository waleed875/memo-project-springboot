-- Disposable/small staging verification only: full table scans, no raw rows emitted.
\set ON_ERROR_STOP on
\if :{?ci_schema_diagnostics}
\else
\set ci_schema_diagnostics off
\endif
-- Render object definitions with identical qualification on both databases.
SET search_path TO pg_catalog;
SET TIME ZONE 'UTC';
SET DateStyle TO 'ISO, YMD';
SET bytea_output TO 'hex';
SET extra_float_digits TO 3;
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT format(
  'SELECT %L, count(*), coalesce(md5(string_agg(md5(to_jsonb(t)::text), %L ORDER BY md5(to_jsonb(t)::text) COLLATE "C")), %L) FROM %I.%I t',
  n.nspname || '.' || c.relname, '', 'EMPTY', n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE c.relkind IN ('r','p') AND n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"
\gexec
SELECT format('SELECT %L,last_value,is_called FROM %I.%I',n.nspname || '.' || c.relname,n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE c.relkind='S' AND n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"
\gexec
SELECT 'large_objects',count(*),coalesce(md5(string_agg(md5(to_jsonb(t)::text),'' ORDER BY loid,pageno)),'EMPTY')
FROM pg_catalog.pg_largeobject t;
SELECT 'large_object_metadata',count(*),coalesce(md5(string_agg(oid::text,',' ORDER BY oid)),'EMPTY')
FROM pg_catalog.pg_largeobject_metadata;
-- Compare schema contracts too, not only stored values. OIDs and ownership
-- deliberately excluded because the target is a newly initialized cluster.
-- pg_dump/restore may rewrite a varchar[] -> text[] cast as individual
-- varchar -> text casts on constant array elements. Recognize ONLY the exact
-- scalar membership forms observed in the nine legacy CHECK constraints.
-- Keep column, literal values, order, and all other definitions unchanged.
WITH constraints AS (
  SELECT k.*,n.nspname,c.relname,pg_get_constraintdef(k.oid,false) AS definition
  FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
)
SELECT 'constraint',nspname,relname,conname,md5((CASE
  WHEN definition ~ $membership$^CHECK \(\(\(([a-z_][a-z_0-9]*)\)::text = ANY \(\(ARRAY\[('[A-Za-z0-9_]+'::character varying(?:, '[A-Za-z0-9_]+'::character varying)*)\]\)::text\[\]\)\)\)$membership$
    THEN 'varchar-membership-v1:' || regexp_replace(definition,$membership$^CHECK \(\(\(([a-z_][a-z_0-9]*)\)::text = ANY \(\(ARRAY\[('[A-Za-z0-9_]+'::character varying(?:, '[A-Za-z0-9_]+'::character varying)*)\]\)::text\[\]\)\)\)$membership$,$replacement$\1|\2$replacement$)
  WHEN definition ~ $membership$^CHECK \(\(\(([a-z_][a-z_0-9]*)\)::text = ANY \(ARRAY\[(\('[A-Za-z0-9_]+'::character varying\)::text(?:, \('[A-Za-z0-9_]+'::character varying\)::text)*)\]\)\)\)$membership$
    THEN 'varchar-membership-v1:' || regexp_replace(
        regexp_replace(definition,$membership$^CHECK \(\(\(([a-z_][a-z_0-9]*)\)::text = ANY \(ARRAY\[(\('[A-Za-z0-9_]+'::character varying\)::text(?:, \('[A-Za-z0-9_]+'::character varying\)::text)*)\]\)\)\)$membership$,$replacement$\1|\2$replacement$),
        $item$\(('[A-Za-z0-9_]+'::character varying)\)::text$item$,$replacement$\1$replacement$,'g')
  ELSE 'exact-v1:' || definition
END) || ':' || convalidated::text || ':' || connoinherit::text),
       case when :'ci_schema_diagnostics' = 'on' and contype='c' then replace(encode(convert_to(definition,'UTF8'),'base64'),E'\n','') else '' end
FROM constraints
ORDER BY nspname COLLATE "C",relname COLLATE "C",conname COLLATE "C";
SELECT 'index',n.nspname,c.relname,md5(pg_get_indexdef(c.oid))
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE c.relkind='i' AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C";
SELECT 'view',n.nspname,c.relname,md5(pg_get_viewdef(c.oid,true))
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE c.relkind IN ('v','m') AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C";
SELECT 'routine',n.nspname,p.proname,pg_get_function_identity_arguments(p.oid),md5(pg_get_functiondef(p.oid))
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE p.prokind IN ('f','p') AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
ORDER BY n.nspname COLLATE "C",p.proname COLLATE "C",pg_get_function_identity_arguments(p.oid) COLLATE "C";
COMMIT;
