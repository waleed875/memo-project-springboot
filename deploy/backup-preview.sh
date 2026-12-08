#!/usr/bin/env bash
# Logical database backup for isolated Memo preview/acceptance only.
set -euo pipefail
umask 077
fail() { printf '%s\n' "$*" >&2; exit 2; }
[[ $# == 2 ]] || fail "Usage: bash deploy/backup-preview.sh preview|acceptance|ci EXISTING_OUTPUT_DIRECTORY"
mode=$1
destination=$2
[[ -d "$destination" ]] || fail "Create a private output directory first."
destination=$(cd -- "$destination" && pwd -P)
root=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
cd "$root"
files=(-f deploy/compose.preview.yaml -f deploy/compose.frontend-preview.yaml)
case "$mode" in
  preview) compose=(docker compose --env-file deploy/.env.preview -p memo-springboot-preview "${files[@]}");;
  acceptance) compose=(docker compose --env-file deploy/.env.acceptance -p memo-springboot-acceptance "${files[@]}" -f deploy/compose.acceptance.yaml);;
  ci)
    [[ ${GITHUB_ACTIONS:-} == true && ${CI:-} == true ]] || fail "CI mode is restricted to a disposable Actions runner."
    compose=(docker compose -p memo-springboot-preview "${files[@]}" -f deploy/compose.ci.yaml);;
  *) fail "Unknown mode; production targets are not supported.";;
esac
id=$("${compose[@]}" ps -q postgres)
[[ "$id" =~ ^[a-f0-9]{12,64}$ ]] || fail "Exactly one running preview PostgreSQL container is required."
db=("${compose[@]}" exec -T postgres)
identity=$("${db[@]}" psql -XAt -v ON_ERROR_STOP=1 -U memo_preview -d memodb_preview -c "select current_database() || ':' || current_user || ':' || database_version from system.database_settings where singleton is true")
[[ "$identity" == memodb_preview:memo_preview:070 ]] || fail "Unexpected database identity/version; refusing backup."
work=$(mktemp -d "$destination/memo-backup.XXXXXXXX")
complete=false
trap 'if [[ "$complete" != true ]]; then rm -f -- "$work/database.dump" "$work/SHA256SUMS" "$work/manifest.txt"; rmdir -- "$work" 2>/dev/null || true; fi' EXIT
# pg_dump uses a consistent MVCC snapshot, including bytea and large objects.
# Never log SQL rows or dump contents; exclude cluster roles and ACLs explicitly.
"${db[@]}" pg_dump -U memo_preview -d memodb_preview --format=custom --no-owner --no-acl --blobs > "$work/database.dump"
[[ -s "$work/database.dump" ]] || fail "Empty archive."
"${db[@]}" pg_restore --list < "$work/database.dump" >/dev/null
(
  cd "$work"
  sha256sum database.dump > SHA256SUMS
  printf 'format=memo-preview-logical-v1\nmode=%s\ndatabase=memodb_preview\nschema_version=070\ncreated_utc=%s\n' "$mode" "$(date -u +%FT%TZ)" > manifest.txt
)
complete=true
printf '%s\n' "$work"
