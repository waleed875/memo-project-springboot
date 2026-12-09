#!/usr/bin/env bash
# Connected preparation only. No release archive, SSH, credentials or deployment.
set -Eeuo pipefail
umask 077
[[ $# == 1 ]] || { echo "Usage: bash deploy/offline/prepare-dependencies.sh linux/amd64|linux/arm64" >&2; exit 2; }
platform=$1
case "$platform" in linux/amd64|linux/arm64) ;; *) exit 2;; esac
root=$(cd "$(dirname "$0")/../.." && pwd -P)
cd "$root"
git diff --quiet HEAD -- || { echo "Commit tracked changes before preparing dependencies" >&2; exit 2; }
commit=$(git rev-parse HEAD)
source "$root/deploy/offline/cache-images.sh"
memo_native_builder "$platform"
memo_cache_refs "$platform" "$commit"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
git archive "$commit" | tar -xf - -C "$work"
prepare(){
  local tag=$1 recipe=$2 context=$3
  if docker image inspect "$tag" >/dev/null 2>&1; then
    memo_require_image "$tag" "$platform"
    echo "Reusing $tag"
    return
  fi
  cp "$work/deploy/offline/cache/$recipe" "$context/MemoCache.Dockerfile"
  "${memo_native[@]}" --pull=false -f "$context/MemoCache.Dockerfile" --tag "$tag" "$context"
  memo_require_image "$tag" "$platform"
}
prepare "$memo_api_deps" api-dependencies.Dockerfile "$work/backend"
mkdir "$work/runtime"
prepare "$memo_api_runtime" api-runtime.Dockerfile "$work/runtime"
prepare "$memo_frontend_deps" frontend-dependencies.Dockerfile "$work/frontend"
for tag in nginx:1.27-alpine postgres:16-bookworm; do
  if ! docker image inspect "$tag" >/dev/null 2>&1; then docker pull --platform "$platform" "$tag"; fi
  memo_require_image "$tag" "$platform"
done
memo_require_cache "$platform" full
echo "Dependencies prepared locally. Use build-images.sh with --offline. No server connection was made."
