#!/usr/bin/env bash
# Transfer images over verified SSH; never build, deploy, prune or touch DB on remote.
set -Eeuo pipefail
fail(){ echo "$*" >&2; exit 2; }
[[ $# == 2 ]] || fail "Usage: bash deploy/offline/upload-images.sh BUNDLE_DIRECTORY user@server"
bundle=$(cd "$1" && pwd -P)
target=$2
[[ "$target" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*@[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || fail "Use user@IPv4-or-DNS-name"
cd "$bundle"
sha256sum -c SHA256SUMS
release=$(cat release.txt)
platform=$(cat platform.txt)
[[ "$release" =~ ^[0-9a-f]{40}$ ]] || fail "Bad release"
case "$platform" in linux/amd64|linux/arm64) ;; *) fail "Bad platform";; esac
mapfile -t records < image-ids.txt
[[ ${#records[@]} == 3 ]] || fail "Expected three image records"
sshcmd=(ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=30 -o ServerAliveCountMax=3 "$target")
remote=$("${sshcmd[@]}" "docker info --format '{{.OSType}}/{{.Architecture}}'")
case "$remote" in linux/x86_64) remote=linux/amd64;; linux/aarch64) remote=linux/arm64;; esac
[[ "$remote" == "$platform" ]] || fail "Target platform $remote differs from release $platform"
i=0
for service in postgres api frontend; do
  read -r tag id extra <<< "${records[i]}"
  [[ "$tag" == "memo-local/$service:$release" && "$id" =~ ^sha256:[0-9a-f]{64}$ && -z "$extra" ]] || fail "Malformed image metadata"
  # Listing an absent exact tag returns empty output, but transport/daemon errors
  # must abort, not be mistaken for a missing image.
  existing=$("${sshcmd[@]}" "docker image ls --no-trunc --format '{{.ID}}' '$tag'")
  [[ -z "$existing" || "$existing" == "$id" ]] || fail "Remote tag conflict: $tag"
  ((i+=1))
done
# Docker load accepts compressed image archives; SSH transports stdin, no remote temporary archive.
"${sshcmd[@]}" 'docker image load' < images.tar.gz
for record in "${records[@]}"; do
  read -r tag id <<< "$record"
  actual=$("${sshcmd[@]}" "docker image inspect --format '{{.Id}}' '$tag'")
  [[ "$actual" == "$id" ]] || fail "Remote image ID mismatch: $tag"
done
echo "All three images imported and verified. Deploy/update stack in Portainer; no containers were modified."
