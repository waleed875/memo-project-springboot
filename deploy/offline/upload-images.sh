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
[[ "$release" =~ ^fix-[0-9]{8}-[0-9]{6}-[0-9a-f]{12}$ ]] || fail "Bad release"
case "$platform" in linux/amd64|linux/arm64) ;; *) fail "Bad platform";; esac
mode=$(cat mode.txt)
case "$mode" in full) services=(postgres api frontend);; app-only) services=(api frontend);; *) fail "Unknown bundle mode";; esac
mapfile -t records < image-ids.txt
[[ ${#records[@]} == ${#services[@]} ]] || fail "Wrong image record count"
sshcmd=(ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=30 -o ServerAliveCountMax=3 "$target")
remote=$("${sshcmd[@]}" "docker info --format '{{.OSType}}/{{.Architecture}}'")
case "$remote" in linux/x86_64) remote=linux/amd64;; linux/aarch64) remote=linux/arm64;; esac
[[ "$remote" == "$platform" ]] || fail "Target platform $remote differs from release $platform"
i=0
for service in "${services[@]}"; do
  read -r tag id extra <<< "${records[i]}"
  [[ "$tag" == "memo-local/$service:$release" && "$id" =~ ^sha256:[0-9a-f]{64}$ && -z "$extra" ]] || fail "Malformed image metadata"
  # Listing an absent exact tag returns empty output, but transport/daemon errors
  # must abort, not be mistaken for a missing image.
  existing=$("${sshcmd[@]}" "docker image ls --no-trunc --format '{{.ID}}' '$tag'")
  [[ -z "$existing" || "$existing" == "$id" ]] || fail "Remote tag conflict: $tag"
  ((i+=1))
done
# Stage a private archive with scp, verify it on the server, then load locally.
remote_dir=$("${sshcmd[@]}" 'umask 077; mktemp -d /tmp/memo-upload.XXXXXXXX')
[[ "$remote_dir" =~ ^/tmp/memo-upload\.[A-Za-z0-9]{8}$ ]] || fail "Unexpected remote staging directory"
cleanup(){ "${sshcmd[@]}" "rm -f -- '$remote_dir/images.tar'; rmdir -- '$remote_dir'" || echo "Remove staging directory manually: $remote_dir" >&2; }
trap cleanup EXIT
scp -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=30 -o ServerAliveCountMax=3 images.tar "$target:$remote_dir/images.tar"
archive_hash=$(sha256sum images.tar | cut -d' ' -f1)
[[ "$archive_hash" =~ ^[0-9a-f]{64}$ ]] || fail "Invalid archive hash"
"${sshcmd[@]}" "cd '$remote_dir' && printf '%s  images.tar\\n' '$archive_hash' | sha256sum -c - && docker image load -i images.tar"
for record in "${records[@]}"; do
  read -r tag id <<< "$record"
  actual=$("${sshcmd[@]}" "docker image inspect --format '{{.Id}}' '$tag'")
  [[ "$actual" == "$id" ]] || fail "Remote image ID mismatch: $tag"
done
echo "All ${#records[@]} images imported and verified. Deploy/update stack in Portainer; no containers were modified."
