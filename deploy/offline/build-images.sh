#!/usr/bin/env bash
# Build exactly one immutable release from the committed tree, not local secrets.
set -Eeuo pipefail
umask 077
fail(){ echo "$*" >&2; exit 2; }
[[ $# -ge 2 && $# -le 4 ]] || fail "Usage: bash deploy/offline/build-images.sh linux/amd64|linux/arm64 NEW_ABSOLUTE_OUTPUT_DIR [--app-only] [--offline]"
mode=full
offline=false
services=(postgres api frontend)
for option in "${@:3}"; do
  case "$option" in
    --app-only) [[ "$mode" == full ]] || fail "Duplicate --app-only"; mode=app-only; services=(api frontend);;
    --offline) [[ "$offline" == false ]] || fail "Duplicate --offline"; offline=true;;
    *) fail "Unknown option: $option";;
  esac
done
platform=$1
case "$platform" in linux/amd64|linux/arm64) ;; *) fail "Unsupported target platform";; esac
out=$2
[[ "$out" = /* && ! -e "$out" && ! -L "$out" ]] || fail "Output must be a new absolute directory"
root=$(cd "$(dirname "$0")/../.." && pwd -P)
parent=$(cd "$(dirname "$out")" && pwd -P)
[[ "$parent/" != "$root/"* ]] || fail "Output must be outside Git checkout"
out="$parent/$(basename "$out")"
cd "$root"
git diff --quiet HEAD -- || fail "Commit tracked changes before creating a release"
commit=$(git rev-parse HEAD)
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || fail "Invalid commit"
release="fix-$(date -u +%Y%m%d-%H%M%S)-${commit:0:12}"
if [[ "$offline" == true ]]; then
  source "$root/deploy/offline/cache-images.sh"
  memo_native_builder "$platform" || fail "Cannot use native prepared builder"
  memo_cache_refs "$platform" "$commit"
  memo_require_cache "$platform" "$mode" || fail "Prepared dependency images unavailable"
  memo_builder=("${memo_native[@]}" --pull=false --network none)
  echo "Builder: prepared local images; RUN network disabled"
else
  source "$root/deploy/offline/build-command.sh"
  select_memo_builder "$platform" || fail "Cannot build for requested platform"
fi
mkdir -- "$out"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
git archive "$commit" | tar -xf - -C "$work"
# Use explicit minimal PostgreSQL build context; migration assets are inside the image.
if [[ "$mode" == full ]]; then
  mkdir "$work/pg-context"
  cp "$work/deploy/offline/Postgres.Dockerfile" "$work/pg-context/Dockerfile"
  cp "$work/deploy/init-preview-database.sh" "$work/pg-context/"
  cp -r "$work/database/migrations" "$work/pg-context/"
  cp "$work/database/spring-migrations/001_review_field_corrections.sql" "$work/pg-context/"
  # PostgreSQL init SQL files do not implicitly share a transaction.
  { printf 'BEGIN;\n'; cat "$work/database/spring-migrations/002_entry_transfer_link_guard.sql"; printf '\nCOMMIT;\n'; } > "$work/pg-context/002_entry_transfer_link_guard.sql"
  { printf 'BEGIN;\n'; cat "$work/database/spring-migrations/003_counterpart_types.sql"; printf '\nCOMMIT;\n'; } > "$work/pg-context/003_counterpart_types.sql"
fi
for service in "${services[@]}"; do
  case "$service" in postgres) context="$work/pg-context";; api) context="$work/backend";; frontend) context="$work/frontend";; esac
  tag="memo-local/$service:$release"
  # Never overwrite an existing timestamped release.
  if docker image inspect "$tag" >/dev/null 2>&1; then fail "Tag already exists: $tag"; fi
  args=()
  if [[ "$offline" == true ]]; then
    case "$service" in
      api)
        cp "$work/deploy/offline/cache/api.Dockerfile" "$context/MemoOffline.Dockerfile"
        args=(-f "$context/MemoOffline.Dockerfile" --build-arg "MEMO_API_DEPS=$memo_api_deps" --build-arg "MEMO_API_RUNTIME=$memo_api_runtime");;
      frontend)
        cp "$work/deploy/offline/cache/frontend.Dockerfile" "$context/MemoOffline.Dockerfile"
        args=(-f "$context/MemoOffline.Dockerfile" --build-arg "MEMO_FRONTEND_DEPS=$memo_frontend_deps");;
    esac
  fi
  "${memo_builder[@]}" "${args[@]}" --tag "$tag" "$context"
  actual=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$tag")
  [[ "$actual" == "$platform" ]] || fail "Existing $tag has wrong platform: $actual"
done
printf '%s\n' "$release" > "$out/release.txt"
printf '%s\n' "$platform" > "$out/platform.txt"
printf '%s\n' "$commit" > "$out/commit.txt"
printf '%s\n' "$mode" > "$out/mode.txt"
: > "$out/image-ids.txt"
tags=()
for service in "${services[@]}"; do
  tag="memo-local/$service:$release"
  tags+=("$tag")
  printf '%s %s\n' "$tag" "$(docker image inspect --format '{{.Id}}' "$tag")" >> "$out/image-ids.txt"
done
docker image save -o "$out/images.tar" "${tags[@]}"
cp "$work/database/spring-migrations/002_entry_transfer_link_guard.sql" "$out/"
cp "$work/deploy/offline/upgrade-entry-transfer.sh" "$out/"
cp "$work/database/spring-migrations/003_counterpart_types.sql" "$out/"
cp "$work/deploy/offline/upgrade-counterpart-catalog.sh" "$out/"
files=(images.tar release.txt platform.txt commit.txt mode.txt image-ids.txt app-images.txt 002_entry_transfer_link_guard.sql upgrade-entry-transfer.sh 003_counterpart_types.sql upgrade-counterpart-catalog.sh)
if [[ "$mode" == full ]]; then
  sed "s/@BUILD_TAG@/$release/g" "$work/deploy/offline/stack.yml" > "$out/stack.yml"
  cp "$work/deploy/offline/.env.example" "$out/stack.env.example"
  cp "$work/deploy/offline/bootstrap-admin.sh" "$out/bootstrap-admin.sh"
  files+=(stack.yml stack.env.example bootstrap-admin.sh)
fi
printf 'image: memo-local/api:%s\nimage: memo-local/frontend:%s\n' "$release" "$release" > "$out/app-images.txt"
(cd "$out"; sha256sum "${files[@]}" > SHA256SUMS)
echo "Release $release ($mode) prepared in $out. No database contents or passwords included."
