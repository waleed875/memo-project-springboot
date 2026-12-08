-- Disposable/small staging verification only: full table scans, no raw rows emitted.
\set ON_ERROR_STOP on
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
COMMIT;
