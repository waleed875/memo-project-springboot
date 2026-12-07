#!/usr/bin/env bash
# Local preview only. Password is read from the terminal and sent via stdin.
set +x
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
case "${1:-}" in
  --acceptance)
    [[ $# -eq 1 ]] || { echo 'Usage: bash deploy/bootstrap-preview-admin.sh [--acceptance]' >&2; exit 2; }
    env_file=deploy/.env.acceptance
    compose=(docker compose -p memo-springboot-acceptance --env-file "$env_file" -f deploy/compose.preview.yaml -f deploy/compose.frontend-preview.yaml -f deploy/compose.acceptance.yaml)
    ;;
  '')
    [[ $# -eq 0 ]] || exit 2
    env_file=deploy/.env.preview
    compose=(docker compose -p memo-springboot-preview --env-file "$env_file" -f deploy/compose.preview.yaml -f deploy/compose.frontend-preview.yaml)
    ;;
  *) echo 'Usage: bash deploy/bootstrap-preview-admin.sh [--acceptance]' >&2; exit 2 ;;
esac
[[ -f "$env_file" ]] || { echo "Missing $env_file" >&2; exit 1; }
command -v docker >/dev/null || { echo 'Docker is required.' >&2; exit 1; }
"${compose[@]}" config --quiet
# The server independently verifies DB identity, version, untouched admin and zero notes.
echo 'One-time activation of an unused local preview administrator only.'
unset password confirmation
trap 'unset password confirmation' EXIT
IFS= read -r -s -p 'New admin password (12-72 characters, at most 72 UTF-8 bytes): ' password </dev/tty
printf '\n' >/dev/tty
IFS= read -r -s -p 'Confirm admin password: ' confirmation </dev/tty
printf '\n' >/dev/tty
[[ "$password" == "$confirmation" ]] || { echo 'Passwords do not match.' >&2; exit 1; }
bytes=$(LC_ALL=C printf '%s' "$password" | wc -c)
[[ ${#password} -ge 12 && "$bytes" -le 72 && "$password" =~ [^[:space:]] ]] || { echo 'Password must contain 12 or more characters, at most 72 bytes, and not be blank.' >&2; exit 1; }
printf '%s\n' "$password" | "${compose[@]}" run --rm -T --no-deps \
  -e SPRING_PROFILES_ACTIVE=preview-admin-bootstrap \
  -e SPRING_MAIN_WEB_APPLICATION_TYPE=none \
  -e MEMO_PREVIEW_BOOTSTRAP_STDIN=true memo-api
