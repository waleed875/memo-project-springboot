#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname "$0")/../build-command.sh"
# Mock only Docker feature detection; no daemon required.
docker() {
  case "$*" in
    "buildx version"|"buildx build --help") [[ "$test_buildx" == yes ]];;
    "info --format {{.OSType}}/{{.Architecture}}") printf '%s\n' "$test_native";;
    "build --help") [[ "$test_classic" == yes ]];;
    *) return 99;;
  esac
}
test_buildx=yes test_native=linux/x86_64 test_classic=yes
select_memo_builder linux/arm64
[[ "${memo_builder[*]}" == "docker buildx build --progress=plain --platform linux/arm64 --load" ]]
test_buildx=no
select_memo_builder linux/amd64
[[ "${memo_builder[*]}" == "env DOCKER_BUILDKIT=0 docker build" ]]
if select_memo_builder linux/arm64; then echo "Cross-platform fallback must fail" >&2; exit 1; fi
test_native=linux/aarch64
select_memo_builder linux/arm64
[[ "${memo_builder[*]}" == "env DOCKER_BUILDKIT=0 docker build" ]]
test_classic=no
if select_memo_builder linux/arm64; then echo "Missing builder must fail" >&2; exit 1; fi
echo "Builder selection tests passed."
