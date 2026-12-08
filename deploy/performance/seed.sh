#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ "${MEMO_CONFIRM_ISOLATED_LOAD:-}" == YES ]] || { echo "Explicit isolated load confirmation required" >&2; exit 1; }
count="${1:-}"
output="${2:-}"
case "$count" in 1000|10000|100000|500000) ;; *) echo "Choose 1000, 10000, 100000 or 500000" >&2; exit 1;; esac
[[ "$output" == /* && ! -e "$output" && ! -L "$output" ]] || { echo "Use a new absolute private config path outside repository" >&2; exit 1; }
root="$(cd "$(dirname "$0")/../.." && pwd -P)"
parent="$(cd "$(dirname "$output")" && pwd -P)"
[[ "$parent/" != "$root/"* ]] || { echo "Config must be outside repository" >&2; exit 1; }
cd "$root"
compose=(-p memo-springboot-performance --env-file deploy/.env.performance -f deploy/compose.preview.yaml -f deploy/compose.frontend-preview.yaml -f deploy/compose.performance.yaml)
tmp="$(mktemp "$parent/.memo-perf-config.XXXXXX")"
trap 'rm -f -- "$tmp"' EXIT
docker compose "${compose[@]}" exec -T postgres psql -XqAt -v ON_ERROR_STOP=1 -v note_count="$count" -U memo_preview -d memodb_preview < deploy/performance/seed.sql > "$tmp"
# Hard link refuses to overwrite any existing file, including symlinks.
ln -- "$tmp" "$output"
echo "Synthetic fixture created: $count notes; credentials saved privately in $output" >&2
