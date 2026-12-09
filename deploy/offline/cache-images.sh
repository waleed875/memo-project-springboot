#!/usr/bin/env bash
# Sourced helpers; require a local native Docker daemon for guaranteed local FROM resolution.
memo_native_builder() {
  local platform=$1 actual
  actual=$(docker info --format '{{.OSType}}/{{.Architecture}}') || return 1
  case "$actual" in linux/x86_64) actual=linux/amd64;; linux/aarch64) actual=linux/arm64;; esac
  [[ "$actual" == "$platform" ]] || { echo "Prepared builds require native Docker platform $platform, found $actual." >&2; return 1; }
  memo_native=(env DOCKER_BUILDKIT=0 docker build)
}
memo_cache_refs() {
  local platform=$1 commit=$2 arch="${1#linux/}" key
  # Git tree entries are stable across checkout paths and timestamps. Separate
  # keys mean npm changes do not invalidate Maven, and vice versa.
  key=$(git ls-tree "$commit" -- backend/pom.xml deploy/offline/cache/api-dependencies.Dockerfile deploy/offline/cache/api-snapshot.Dockerfile deploy/offline/cache/warm-maven.sh | sha256sum | cut -d' ' -f1)
  memo_api_deps="memo-local/cache-api-deps:$arch-$key"
  memo_api_base="memo-local/cache-api-base:$arch-$key"
  memo_api_warm="memo-local/cache-api-warm:$arch-$commit"
  memo_maven_volume="memo-offline-maven-cache-$arch"
  memo_maven_container="memo-offline-maven-prepare-$arch"
  key=$(git ls-tree "$commit" -- deploy/offline/cache/api-runtime.Dockerfile | sha256sum | cut -d' ' -f1)
  memo_api_runtime="memo-local/cache-api-runtime:$arch-$key"
  key=$(git ls-tree "$commit" -- frontend/package.json frontend/package-lock.json deploy/offline/cache/frontend-dependencies.Dockerfile | sha256sum | cut -d' ' -f1)
  memo_frontend_deps="memo-local/cache-frontend-deps:$arch-$key"
}
memo_require_image() {
  local tag=$1 platform=$2 actual
  actual=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$tag" 2>/dev/null) || { echo "Missing local image $tag. Run prepare-dependencies.sh first." >&2; return 1; }
  [[ "$actual" == "$platform" ]] || { echo "Wrong platform for $tag: $actual" >&2; return 1; }
}
memo_require_cache() {
  local platform=$1 mode=$2 tag
  for tag in "$memo_api_deps" "$memo_api_runtime" "$memo_frontend_deps" nginx:1.27-alpine; do
    memo_require_image "$tag" "$platform" || return 1
  done
  if [[ "$mode" == full ]]; then memo_require_image postgres:16-bookworm "$platform" || return 1; fi
}
