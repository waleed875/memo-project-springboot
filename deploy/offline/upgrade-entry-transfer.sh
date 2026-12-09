#!/usr/bin/env bash
# Explicit maintenance operation for an already deployed offline stack.
set -Eeuo pipefail
umask 077
fail(){ echo "$*" >&2; exit 2; }
[[ $# == 3 && "$3" == --apply ]] || fail "Usage: bash upgrade-entry-transfer.sh STACK_NAME EXISTING_ABSOLUTE_BACKUP_DIR --apply"
stack=$1
[[ "$stack" =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]*$ ]] || fail "Invalid stack name"
[[ "$2" = /* && -d "$2" ]] || fail "Backup directory must already exist (absolute path)"
backup_dir=$(cd "$2" && pwd -P)
[[ "$(stat -c '%a' "$backup_dir")" == 700 && -O "$backup_dir" ]] || fail "Backup directory must be owned by the current user with mode 700"
dir=$(cd "$(dirname "$0")" && pwd -P)
sql="$dir/002_entry_transfer_link_guard.sql"
[[ -s "$sql" ]] || fail "Missing migration SQL beside the script"
mapfile -t dbids < <(docker ps -q --filter "label=com.docker.compose.project=$stack" --filter label=com.docker.compose.service=postgres)
[[ ${#dbids[@]} == 1 ]] || fail "Expected exactly one running postgres container for stack $stack"
db=${dbids[0]}
volume=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' "$db")
[[ "$volume" == memo-offline-data ]] || fail "Unexpected database volume: $volume"
# All application writers must be stopped manually before calling this script.
check_quiet(){
  local active
  active=$(docker ps -q --filter "label=com.docker.compose.project=$stack" --filter label=com.docker.compose.service=memo-api)
  [[ -z "$active" ]] || fail "Stop memo-api and all other database writers first"
  active=$(docker ps -q --filter "label=com.docker.compose.project=$stack" --filter label=com.docker.compose.service=memo-frontend)
  [[ -z "$active" ]] || fail "Stop memo-frontend first"
  active=$(docker exec "$db" psql -XAt -v ON_ERROR_STOP=1 -U memo_preview -d memodb_preview -c "select count(*) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and backend_type='client backend'")
  [[ "$active" == 0 ]] || fail "Other database clients are still connected"
}
psql=(docker exec -i "$db" psql -XAt -v ON_ERROR_STOP=1 -U memo_preview -d memodb_preview)
identity=$("${psql[@]}" -c "select current_database()||':'||current_user||':'||database_version||':'||(to_regclass('core.note_review_field_corrections') is not null)::text from system.database_settings where singleton")
[[ "$identity" == memodb_preview:memo_preview:070:true ]] || fail "Unsupported database identity/schema: $identity"
marker=$("${psql[@]}" -c "select to_regprocedure('core.entry_transfer_links_enabled()') is not null")
if [[ "$marker" == t ]]; then echo "ENTRY/TRANSFER migration already installed; no changes made."; exit 0; fi
[[ "$marker" == f ]] || fail "Unexpected migration marker"
check_quiet
# Keep the backup separate from the project and do not overwrite any prior backup.
backup=$(mktemp "$backup_dir/memo-before-transfer-$(date -u +%Y%m%d-%H%M%S).XXXXXXXX.dump")
echo "Creating protected database backup: $backup"
if ! docker exec "$db" pg_dump -U memo_preview -d memodb_preview -Fc > "$backup"; then
  echo "Backup failed; incomplete file: $backup" >&2
  exit 1
fi
test -s "$backup" || fail "Empty backup"
docker exec -i "$db" pg_restore --list < "$backup" >/dev/null
(cd "$backup_dir" && sha256sum "$(basename "$backup")" > "$(basename "$backup").sha256")
check_quiet
echo "Applying migration in one transaction; application remains stopped."
# Bound DDL lock waits. Roll back if another writer appears or SQL fails.
{
  printf '%s\n' "set local lock_timeout='10s';" "lock table core.notes, core.note_links, core.note_sources, core.note_source_exit_refs in access exclusive mode;"
  printf '%s\n' "do \$guard\$ begin if exists(select 1 from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and backend_type='client backend') then raise exception 'Other database clients are connected'; end if; end \$guard\$;"
  cat "$sql"
} | "${psql[@]}" --single-transaction --file=-
[[ "$("${psql[@]}" -c "select core.entry_transfer_links_enabled()")" == t ]] || fail "Migration marker verification failed"
echo "ENTRY/TRANSFER enabled. Backup: $backup"
echo "Start the same stack and verify links and reports before allowing users to write."
