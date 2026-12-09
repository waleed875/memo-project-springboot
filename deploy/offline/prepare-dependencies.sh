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
prepare_maven(){
  if docker image inspect "$memo_api_deps" >/dev/null 2>&1; then
    memo_require_image "$memo_api_deps" "$platform"
    echo "Reusing $memo_api_deps"
    return
  fi
  local context="$work/backend" export_dir="$work/maven-snapshot"
  cp "$work/deploy/offline/cache/api-dependencies.Dockerfile" "$context/MemoCache.Dockerfile"
  cp "$work/deploy/offline/cache/warm-maven.sh" "$context/MemoWarmMaven.sh"
  "${memo_native[@]}" --pull=false --target base -f "$context/MemoCache.Dockerfile" --tag "$memo_api_base" "$context"
  "${memo_native[@]}" --pull=false --target warm -f "$context/MemoCache.Dockerfile" --tag "$memo_api_warm" "$context"
  memo_require_image "$memo_api_base" "$platform"
  memo_require_image "$memo_api_warm" "$platform"
  # Keep the repository even if Maven fails or the operator cancels. The fixed
  # container name excludes simultaneous warm/export access to the same volume.
  docker volume create --label memo.role=build-cache "$memo_maven_volume" >/dev/null
  echo "Persistent Maven repository: $memo_maven_volume"
  echo "If interrupted, rerun preparation; completed dependency downloads are retained."
  docker run --rm --init --name "$memo_maven_container" \
    --mount "type=volume,source=$memo_maven_volume,target=/opt/memo-m2" \
    --entrypoint bash "$memo_api_warm" /usr/local/bin/memo-warm-maven
  echo "Freezing the local repository into a builder-only image."
  mkdir "$export_dir"
  docker run --rm --name "$memo_maven_container" --network none \
    --mount "type=volume,source=$memo_maven_volume,target=/opt/memo-m2,readonly" \
    --entrypoint tar "$memo_api_base" -C /opt/memo-m2 -cf - . > "$export_dir/m2.tar"
  cp "$work/deploy/offline/cache/api-snapshot.Dockerfile" "$export_dir/Dockerfile"
  "${memo_native[@]}" --pull=false --network none --build-arg "MEMO_API_BASE=$memo_api_base" --tag "$memo_api_deps" "$export_dir"
  memo_require_image "$memo_api_deps" "$platform"
}
prepare_maven
mkdir "$work/runtime"
prepare "$memo_api_runtime" api-runtime.Dockerfile "$work/runtime"
prepare "$memo_frontend_deps" frontend-dependencies.Dockerfile "$work/frontend"
for tag in nginx:1.27-alpine postgres:16-bookworm; do
  if ! docker image inspect "$tag" >/dev/null 2>&1; then docker pull --platform "$platform" "$tag"; fi
  memo_require_image "$tag" "$platform"
done
memo_require_cache "$platform" full
echo "Dependencies prepared locally. Use build-images.sh with --offline. No server connection was made."
