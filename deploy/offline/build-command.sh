#!/usr/bin/env bash
# Select the build command before starting; never retry a failed build using a different builder.
select_memo_builder() {
  local platform=$1 native
  if docker buildx version >/dev/null 2>&1 && docker buildx build --help >/dev/null 2>&1; then
    memo_builder=(docker buildx build --progress=plain --platform "$platform" --load)
    echo "Builder: Docker Buildx" >&2
    return 0
  fi
  native=$(docker info --format '{{.OSType}}/{{.Architecture}}') || return 1
  case "$native" in linux/x86_64) native=linux/amd64;; linux/aarch64) native=linux/arm64;; esac
  if [[ "$native" != "$platform" ]]; then
    echo "Buildx is required for cross-platform builds (Docker host: $native; requested: $platform)." >&2
    return 1
  fi
  # Legacy Docker builder loads the resulting image directly. Use only the host
  # architecture; do not pass Buildx-only flags to older Docker installations.
  if ! DOCKER_BUILDKIT=0 docker build --help >/dev/null 2>&1; then
    echo "Neither Buildx nor the classic Docker build command is available. Install the matching Buildx plugin." >&2
    return 1
  fi
  memo_builder=(env DOCKER_BUILDKIT=0 docker build)
  echo "Builder: classic Docker build (native $native; Buildx unavailable)" >&2
}
