#!/usr/bin/env bash
# Disposable GitHub runner only. Never execute against a real deployment.
set -Eeuo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${CI:-} == true && $# == 1 && -n ${RUNNER_TEMP:-} ]] || exit 2
bundle=$(cd "$1" && pwd -P)
[[ "$bundle/" == "$RUNNER_TEMP/"* && "$(cat "$bundle/mode.txt")" == full ]] || exit 2
# Never reuse or delete an existing volume, even on a runner.
if docker volume inspect memo-offline-data >/dev/null 2>&1; then
  echo "Unexpected preexisting offline volume" >&2; exit 1
fi
work=$(mktemp -d "$RUNNER_TEMP/memo-upgrade.XXXXXX")
db=memo-transfer-upgrade-ci-db
writer=memo-transfer-upgrade-ci-writer
created_volume=false
created_db=false
created_writer=false
cleanup(){
  if [[ "$created_writer" == true ]]; then docker rm -f "$writer" >/dev/null || true; fi
  if [[ "$created_db" == true ]]; then docker rm -f "$db" >/dev/null || true; fi
  if [[ "$created_volume" == true ]]; then docker volume rm memo-offline-data >/dev/null || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
tag="memo-local/postgres:$(cat "$bundle/release.txt")"
printf 'select 1;\n' > "$work/skip-transfer.sql"
chmod 644 "$work/skip-transfer.sql"
# Simulate an existing 070 + 001 volume by masking both candidate init files.
docker volume create memo-offline-data >/dev/null
created_volume=true
docker run -d --pull=never --network none --name "$db" \
  --label com.docker.compose.project=memo-upgrade-ci --label com.docker.compose.service=postgres \
  -e POSTGRES_DB=memodb_preview -e POSTGRES_USER=memo_preview -e "POSTGRES_PASSWORD=$(openssl rand -hex 32)" \
  -v memo-offline-data:/var/lib/postgresql/data \
  -v "$work/skip-transfer.sql:/docker-entrypoint-initdb.d/20-spring-entry-transfer.sql:ro" \
  -v "$work/skip-transfer.sql:/docker-entrypoint-initdb.d/30-spring-counterpart-catalog.sql:ro" "$tag" >/dev/null
created_db=true
ready=false
for i in {1..90}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U memo_preview -d memodb_preview >/dev/null 2>&1; then ready=true; break; fi
  sleep 2
done
[[ "$ready" == true ]]
q=(docker exec -i "$db" psql -XAt -v ON_ERROR_STOP=1 -U memo_preview -d memodb_preview)
"${q[@]}" -c "select to_regprocedure('core.entry_transfer_links_enabled()') is null" | grep -qx t
"${q[@]}" <<'SQL'
insert into core.companies(id,name) values ('9c000000-0000-4000-8000-000000000001','CI transfer upgrade fixture');
insert into core.notes(id,note_number,note_number_normalized,note_number_value,note_year,note_type_id,company_id,writing_date,arrival_at,status,created_by,updated_by,attachment_file_name,attachment_content_type,attachment_data)
select x.id,x.num,x.num,x.num::bigint,2026,t.id,'9c000000-0000-4000-8000-000000000001','2026-12-01','2026-12-02','DRAFT',u.id,u.id,'fixture.pdf','application/pdf',decode('255044462d312e370a','hex')
from (values ('9c000000-0000-4000-8000-000000000002'::uuid,'991001','ENTRY'),('9c000000-0000-4000-8000-000000000003'::uuid,'991002','TRANSFER')) x(id,num,code)
join core.note_types t on t.code=x.code cross join auth.users u where u.username='admin';
SQL
snapshot="select string_agg(id::text||':'||md5(attachment_data),',' order by id) from core.notes where company_id='9c000000-0000-4000-8000-000000000001'"
before=$("${q[@]}" -c "$snapshot")
[[ "$before" == *9c000000-0000-4000-8000-000000000002* && "$before" == *9c000000-0000-4000-8000-000000000003* ]]
mkdir -m 700 "$work/backups"
docker run -d --pull=never --network none --name "$writer" --label com.docker.compose.project=memo-upgrade-ci --label com.docker.compose.service=memo-api --entrypoint sleep "$tag" 120 >/dev/null
created_writer=true
if bash "$bundle/upgrade-entry-transfer.sh" memo-upgrade-ci "$work/backups" --apply > "$work/rejected.log" 2>&1; then exit 1; fi
grep -q 'Stop memo-api' "$work/rejected.log"
docker rm -f "$writer" >/dev/null
created_writer=false
bash "$bundle/upgrade-entry-transfer.sh" memo-upgrade-ci "$work/backups" --apply
"${q[@]}" -c 'select core.entry_transfer_links_enabled()' | grep -qx t
[[ "$("${q[@]}" -c "$snapshot")" == "$before" ]]
shopt -s nullglob
backups=("$work/backups/"*.dump)
[[ ${#backups[@]} == 1 ]]
(cd "$work/backups" && sha256sum -c "$(basename "${backups[0]}").sha256")
# Prove the old dump restores into a separate disposable database; no production restore.
docker exec "$db" createdb -U memo_preview memo_upgrade_restore
docker exec -i "$db" pg_restore --exit-on-error -U memo_preview -d memo_upgrade_restore < "${backups[0]}"
restored=(docker exec -i "$db" psql -XAt -v ON_ERROR_STOP=1 -U memo_preview -d memo_upgrade_restore)
[[ "$("${restored[@]}" -c "$snapshot")" == "$before" ]]
"${restored[@]}" -c "select to_regprocedure('core.entry_transfer_links_enabled()') is null" | grep -qx t
"${q[@]}" -c "insert into core.note_links(source_note_id,related_note_id,created_by) select '9c000000-0000-4000-8000-000000000002','9c000000-0000-4000-8000-000000000003',id from auth.users where username='admin'"
"${q[@]}" -c "select reporting.fn_entry_mechanism_compliant('9c000000-0000-4000-8000-000000000002',null::date)" | grep -qx t
bash "$bundle/upgrade-entry-transfer.sh" memo-upgrade-ci "$work/backups" --apply | grep -q 'already installed'
echo "Existing 070 database upgrade, original attachment bytes, restore rehearsal and transfer compliance verified."

# Continue the same upgrade drill from 070 + 001 + 002 to catalog 003.
"${q[@]}" -c "select to_regclass('core.counterpart_types') is null" | grep -qx t
mkdir -m 700 "$work/catalog-backups"
bash "$bundle/upgrade-counterpart-catalog.sh" memo-upgrade-ci "$work/catalog-backups" --apply
"${q[@]}" -c "select to_regclass('core.counterpart_types') is not null and core.counterpart_mechanism_enabled()" | grep -qx t
[[ "$("${q[@]}" -c "$snapshot")" == "$before" ]]
"${q[@]}" -c "select reporting.fn_entry_mechanism_compliant('9c000000-0000-4000-8000-000000000002',null::date)" | grep -qx t
catalog_backups=("$work/catalog-backups/"*.dump)
[[ ${#catalog_backups[@]} == 1 ]]
(cd "$work/catalog-backups" && sha256sum -c "$(basename "${catalog_backups[0]}").sha256")
docker exec "$db" createdb -U memo_preview memo_catalog_restore
docker exec -i "$db" pg_restore --exit-on-error -U memo_preview -d memo_catalog_restore < "${catalog_backups[0]}"
catalog_restored=(docker exec -i "$db" psql -XAt -v ON_ERROR_STOP=1 -U memo_preview -d memo_catalog_restore)
[[ "$("${catalog_restored[@]}" -c "$snapshot")" == "$before" ]]
"${catalog_restored[@]}" -c "select to_regclass('core.counterpart_types') is null and to_regprocedure('core.counterpart_mechanism_enabled()') is null and core.entry_transfer_links_enabled()" | grep -qx t
"${catalog_restored[@]}" -c "select reporting.fn_entry_mechanism_compliant('9c000000-0000-4000-8000-000000000002',null::date)" | grep -qx t
bash "$bundle/upgrade-counterpart-catalog.sh" memo-upgrade-ci "$work/catalog-backups" --apply | grep -q 'already installed'
catalog_backups=("$work/catalog-backups/"*.dump)
[[ ${#catalog_backups[@]} == 1 ]]
echo "Catalog upgrade and isolated backup recovery preserved original notes, attachment bytes and transfer compliance."
