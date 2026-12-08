#!/usr/bin/env bash
# Restore a trusted preview archive into a new disposable, network-isolated cluster.
set -euo pipefail
umask 077
fail() { printf '%s\n' "$*" >&2; exit 2; }
[[ $# == 1 ]] || fail "Usage: bash deploy/restore-preview-drill.sh TRUSTED_BACKUP_DIRECTORY"
[[ -d "$1" ]] || fail "Missing backup directory."
archive=$(cd -- "$1" && pwd -P)
root=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
[[ -f "$archive/database.dump" && -f "$archive/SHA256SUMS" && -f "$archive/manifest.txt" ]] || fail "Incomplete backup."
grep -qx 'format=memo-preview-logical-v1' "$archive/manifest.txt" || fail "Unrecognized backup format."
grep -qx 'database=memodb_preview' "$archive/manifest.txt" || fail "Unexpected database."
grep -qx 'schema_version=070' "$archive/manifest.txt" || fail "Unexpected schema version."
# Do not execute arbitrary filenames from an untrusted checksum list.
expected=$(cat "$archive/SHA256SUMS")
[[ "$expected" =~ ^[a-f0-9]{64}[[:space:]][[:space:]]database[.]dump$ ]] || fail "Malformed checksum file."
actual=$(sha256sum "$archive/database.dump")
[[ "${actual%% *}" == "${expected%% *}" ]] || fail "Archive checksum mismatch."
docker image inspect postgres:16-bookworm >/dev/null 2>&1 || fail "Load the PostgreSQL 16 image locally first."
id=''
trap 'if [[ -n "$id" ]]; then docker rm -f -v "$id" >/dev/null; fi' EXIT
# No host port, no external network, no source volume or bind mounts.
# Trust is restricted to this isolated throwaway container.
id=$(docker run --pull=never -d --network none --label memo.restore-drill=true \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=memo_preview -e POSTGRES_DB=memodb_preview postgres:16-bookworm)
[[ "$id" =~ ^[a-f0-9]{64}$ ]] || fail "Invalid disposable container ID."
ready=false
for ((attempt=0;attempt<90;attempt++)); do
  # TCP localhost avoids connecting during the temporary init server.
  if docker exec "$id" pg_isready -h 127.0.0.1 -U memo_preview -d memodb_preview >/dev/null 2>&1; then ready=true; break; fi
  sleep 2
done
[[ "$ready" == true ]] || fail "Disposable restore cluster did not start."
docker exec -i "$id" pg_restore -U memo_preview -d memodb_preview --exit-on-error --single-transaction --no-owner --no-acl < "$archive/database.dump"
identity=$(docker exec "$id" psql -XAt -v ON_ERROR_STOP=1 -U memo_preview -d memodb_preview -c "select current_database() || ':' || current_user || ':' || database_version from system.database_settings where singleton is true")
[[ "$identity" == memodb_preview:memo_preview:070 ]] || fail "Restored database identity/version mismatch."
# Only checksums and counts are written to stdout, for comparison with a
# quiescent source fixture. Do not publish this output for real data.
diagnostics=off
if [[ ${GITHUB_ACTIONS:-} == true && ${CI:-} == true && ${MEMO_CI_SCHEMA_DIAGNOSTICS:-} == 1 ]]; then diagnostics=on; fi
docker exec -i "$id" psql -XAtq -v ON_ERROR_STOP=1 -v ci_schema_diagnostics="$diagnostics" -U memo_preview -d memodb_preview < "$root/deploy/tests/backup-fingerprint.sql"
