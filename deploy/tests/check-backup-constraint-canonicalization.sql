-- Verify only the two observed cast forms compare equal; every semantic
-- mutation must remain distinct. No persistent objects are created.
WITH fixture(id,definition) AS (VALUES
 (1,$d$CHECK (((status)::text = ANY ((ARRAY['DRAFT'::character varying, 'COMPLETE'::character varying])::text[])))$d$),
 (2,$d$CHECK (((status)::text = ANY (ARRAY[('DRAFT'::character varying)::text, ('COMPLETE'::character varying)::text])))$d$),
 (3,$d$CHECK (((status)::text = ANY (ARRAY[('DRAFT'::character varying)::text, ('APPROVED'::character varying)::text])))$d$),
 (4,$d$CHECK (((other)::text = ANY (ARRAY[('DRAFT'::character varying)::text, ('COMPLETE'::character varying)::text])))$d$),
 (5,$d$CHECK (((status)::text <> ANY (ARRAY[('DRAFT'::character varying)::text, ('COMPLETE'::character varying)::text])))$d$),
 (6,$d$CHECK (((status)::text = ANY (ARRAY[('DRAFT'::character varying)::text, ('COMPLETE'::character varying)::text]))) NO INHERIT$d$),
 (7,$d$CHECK (((status)::text = ANY (ARRAY[('DRAFT'::character varying)::text])))$d$)
), canonical AS (SELECT id, CASE
  WHEN definition ~ $membership$^CHECK \(\(\(([a-z_][a-z_0-9]*)\)::text = ANY \(\(ARRAY\[('[A-Za-z0-9_]+'::character varying(?:, '[A-Za-z0-9_]+'::character varying)*)\]\)::text\[\]\)\)\)$$membership$
    THEN 'varchar-membership-v1:' || regexp_replace(definition,$membership$^CHECK \(\(\(([a-z_][a-z_0-9]*)\)::text = ANY \(\(ARRAY\[('[A-Za-z0-9_]+'::character varying(?:, '[A-Za-z0-9_]+'::character varying)*)\]\)::text\[\]\)\)\)$$membership$,$replacement$\1|\2$replacement$)
  WHEN definition ~ $membership$^CHECK \(\(\(([a-z_][a-z_0-9]*)\)::text = ANY \(ARRAY\[(\('[A-Za-z0-9_]+'::character varying\)::text(?:, \('[A-Za-z0-9_]+'::character varying\)::text)*)\]\)\)\)$$membership$
    THEN 'varchar-membership-v1:' || regexp_replace(
        regexp_replace(definition,$membership$^CHECK \(\(\(([a-z_][a-z_0-9]*)\)::text = ANY \(ARRAY\[(\('[A-Za-z0-9_]+'::character varying\)::text(?:, \('[A-Za-z0-9_]+'::character varying\)::text)*)\]\)\)\)$$membership$,$replacement$\1|\2$replacement$),
        $item$\(('[A-Za-z0-9_]+'::character varying)\)::text$item$,$replacement$\1$replacement$,'g')
  ELSE 'exact-v1:' || definition
END AS value FROM fixture)
SELECT (SELECT value FROM canonical WHERE id=1) = (SELECT value FROM canonical WHERE id=2)
 AND (SELECT count(DISTINCT value) FROM canonical) = 6;
