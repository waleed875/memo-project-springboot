#!/usr/bin/env bash
# Optional one-command build and transfer. Portainer deployment remains manual.
set -Eeuo pipefail
[[ $# == 2 || $# == 3 ]] || { echo "Usage: bash deploy/offline/build-upload.sh linux/amd64|linux/arm64 user@server [--app-only]" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd -P)
platform=$1
target=$2
[[ "$target" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*@[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || exit 2
out="$HOME/memo-release-$(date -u +%Y%m%d-%H%M%S)"
options=()
if [[ $# == 3 ]]; then
  [[ "$3" == --app-only ]] || exit 2
  options+=(--app-only)
fi
bash "$here/build-images.sh" "$platform" "$out" "${options[@]}"
bash "$here/upload-images.sh" "$out" "$target"
if [[ -f "$out/stack.yml" ]]; then printf 'Initial Portainer stack: %s/stack.yml\n' "$out"; fi
printf 'Application image tags: %s/app-images.txt\n' "$out"
cat "$out/app-images.txt"
