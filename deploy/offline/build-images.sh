#!/usr/bin/env bash
# Build exactly one immutable release from the committed tree, not local secrets.
set -Eeuo pipefail
umask 077
fail(){ echo "$*" >&2; exit 2; }
[[ $# == 2 ]] || fail "Usage: bash deploy/offline/build-images.sh linux/amd64|linux/arm64 NEW_ABSOLUTE_OUTPUT_DIR"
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
release=$(git rev-parse HEAD)
[[ "$release" =~ ^[0-9a-f]{40}$ ]] || fail "Invalid commit"
mkdir -- "$out"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
git archive "$release" | tar -xf - -C "$work"
# Use explicit minimal PostgreSQL build context; migration assets are inside the image.
mkdir "$work/pg-context"
cp "$work/deploy/offline/Postgres.Dockerfile" "$work/pg-context/Dockerfile"
cp "$work/deploy/init-preview-database.sh" "$work/pg-context/"
cp -r "$work/database/migrations" "$work/pg-context/"
cp "$work/database/spring-migrations/001_review_field_corrections.sql" "$work/pg-context/"
for service in postgres api frontend; do
  case "$service" in postgres) context="$work/pg-context";; api) context="$work/backend";; frontend) context="$work/frontend";; esac
  tag="memo-local/$service:$release"
  # A commit tag is not overwritten. Reuse an already built local tag only if its platform matches.
  if ! docker image inspect "$tag" >/dev/null 2>&1; then
    docker build --platform "$platform" --tag "$tag" "$context"
  fi
  actual=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$tag")
  [[ "$actual" == "$platform" ]] || fail "Existing $tag has wrong platform: $actual"
done
printf '%s\n' "$release" > "$out/release.txt"
printf '%s\n' "$platform" > "$out/platform.txt"
: > "$out/image-ids.txt"
for service in postgres api frontend; do
  tag="memo-local/$service:$release"
  printf '%s %s\n' "$tag" "$(docker image inspect --format '{{.Id}}' "$tag")" >> "$out/image-ids.txt"
done
docker image save "memo-local/postgres:$release" "memo-local/api:$release" "memo-local/frontend:$release" | gzip -c > "$out/images.tar.gz"
cp "$work/deploy/offline/stack.yml" "$out/stack.yml"
sed "s/^MEMO_RELEASE=$/MEMO_RELEASE=$release/;s/^MEMO_DB_RELEASE=$/MEMO_DB_RELEASE=$release/" "$work/deploy/offline/.env.example" > "$out/stack.env.example"
cp "$work/deploy/offline/bootstrap-admin.sh" "$out/bootstrap-admin.sh"
(cd "$out"; sha256sum images.tar.gz release.txt platform.txt image-ids.txt stack.yml stack.env.example bootstrap-admin.sh > SHA256SUMS)
echo "Release $release prepared in $out. No database contents or passwords included."
