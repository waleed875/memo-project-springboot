#!/usr/bin/env bash
# Optional one-command build and transfer. Portainer deployment remains manual.
set -Eeuo pipefail
[[ $# == 2 ]] || { echo "Usage: bash deploy/offline/build-upload.sh linux/amd64|linux/arm64 user@server" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd -P)
platform=$1
target=$2
[[ "$target" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*@[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || exit 2
out="$HOME/memo-release-$(date -u +%Y%m%d-%H%M%S)"
bash "$here/build-images.sh" "$platform" "$out"
bash "$here/upload-images.sh" "$out" "$target"
printf 'Portainer files: %s/stack.yml and %s/app-images.txt\n' "$out" "$out"
