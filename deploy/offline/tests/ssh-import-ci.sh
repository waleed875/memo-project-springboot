#!/usr/bin/env bash
# CI-only integration test. Never start an SSH daemon or remove tags on a real deployment host.
set -Eeuo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${CI:-} == true && $# == 1 ]] || exit 2
[[ -n "${RUNNER_TEMP:-}" ]] || exit 2
root=$(cd "$(dirname "$0")/../../.." && pwd -P)
bundle=$(cd "$1" && pwd -P)
[[ "$bundle/" == "$RUNNER_TEMP/"* ]] || exit 2
cd "$bundle"
sha256sum -c SHA256SUMS
if ! test -x /usr/sbin/sshd; then
  sudo apt-get update -qq
  sudo apt-get install -y --no-install-recommends openssh-server
fi
work=$(mktemp -d "$RUNNER_TEMP/memo-ssh.XXXXXX")
password_user_created=false
password_user=memo-ci-ssh
cleanup(){
  if test -f "$work/sshd.pid"; then
    sudo kill "$(cat "$work/sshd.pid")" || true
  fi
  if [[ "$password_user_created" == true ]]; then sudo userdel -r "$password_user" >/dev/null 2>&1 || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
ssh-keygen -q -t ed25519 -N "" -f "$work/host_key"
ssh-keygen -q -t ed25519 -N "" -f "$work/client_key"
cp "$work/client_key.pub" "$work/authorized_keys"
port=22222
user=$(id -un)
password_users=
password_auth=no
if [[ "$(cat mode.txt)" == full ]]; then
  # Disposable runner-only account; never alter the runner user password.
  sudo useradd -m -s /bin/bash -G docker "$password_user"
  password_user_created=true
  password="$(openssl rand -hex 24)"
  printf '%s:%s\n' "$password_user" "$password" | sudo chpasswd
  password_users=" $password_user"
  password_auth=yes
fi
# Pin the locally generated host public key directly, never trust ssh-keyscan.
printf '[127.0.0.1]:%s %s\n' "$port" "$(cat "$work/host_key.pub")" > "$work/known_hosts"
cat > "$work/sshd_config" <<CONF
Port $port
ListenAddress 127.0.0.1
HostKey $work/host_key
PidFile $work/sshd.pid
AuthorizedKeysFile $work/authorized_keys
AllowUsers $user$password_users
PermitRootLogin no
PasswordAuthentication $password_auth
KbdInteractiveAuthentication no
PubkeyAuthentication yes
UsePAM yes
AllowTcpForwarding no
X11Forwarding no
Subsystem sftp internal-sftp
CONF
cat > "$work/ssh_config" <<CONF
Host 127.0.0.1
    Port $port
    IdentityFile $work/client_key
    UserKnownHostsFile $work/known_hosts
    GlobalKnownHostsFile /dev/null
    IdentitiesOnly yes
CONF
mkdir "$work/bin"
cat > "$work/bin/ssh" <<'SH'
#!/bin/sh
exec /usr/bin/ssh -F "$MEMO_CI_SSH_CONFIG" "$@"
SH
cat > "$work/bin/scp" <<'SH'
#!/bin/sh
exec /usr/bin/scp -F "$MEMO_CI_SSH_CONFIG" "$@"
SH
chmod 700 "$work/bin/ssh" "$work/bin/scp"
export MEMO_CI_SSH_CONFIG="$work/ssh_config"
export PATH="$work/bin:$PATH"
sudo install -d -m 0755 /run/sshd
sudo /usr/sbin/sshd -t -f "$work/sshd_config"
sudo /usr/sbin/sshd -f "$work/sshd_config" -E "$work/sshd.log"
target="$user@127.0.0.1"
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "$target" 'docker info --format "{{.OSType}}"' | grep -qx linux
upload="$root/deploy/offline/upload-images.sh"
release=$(cat release.txt)
[[ "$release" =~ ^fix-[0-9]{8}-[0-9]{6}-[0-9a-f]{12}$ ]] || exit 2
# Simulate a conflicting tag and prove the uploader refuses to overwrite it.
api_tag="memo-local/api:$release"
front_tag="memo-local/frontend:$release"
api_id=$(docker image inspect --format '{{.Id}}' "$api_tag")
front_id=$(docker image inspect --format '{{.Id}}' "$front_tag")
[[ "$api_id" != "$front_id" ]] || exit 2
docker image tag "$front_tag" "$api_tag"
if bash "$upload" "$bundle" "$target" > "$work/conflict.log" 2>&1; then
  echo "Upload unexpectedly accepted conflicting release tag" >&2
  exit 1
fi
grep -q 'Remote tag conflict' "$work/conflict.log"
test "$(docker image inspect --format '{{.Id}}' "$api_tag")" = "$front_id"
docker image rm "$api_tag"
while read -r tag id; do
  if docker image inspect "$tag" >/dev/null 2>&1; then docker image rm "$tag"; fi
done < image-ids.txt
# Archive is genuinely loaded through SSH transport (same ephemeral daemon).
bash "$upload" "$bundle" "$target"
while read -r tag id; do
  test "$(docker image inspect --format '{{.Id}}' "$tag")" = "$id"
done < image-ids.txt
# Verify real password authentication using a terminal, with no secret in argv.
if [[ "$password_user_created" == true ]]; then
  printf '%s\n' "$password" | python3 "$root/deploy/offline/tests/password-upload-ci.py" "$upload" "$bundle" "$password_user@127.0.0.1"
  unset password
fi
# Reject damaged metadata before a network connection or Docker mutation.
mkdir "$work/damaged"
for f in images.tar platform.txt commit.txt mode.txt image-ids.txt app-images.txt 002_entry_transfer_link_guard.sql upgrade-entry-transfer.sh 003_counterpart_types.sql upgrade-counterpart-catalog.sh SHA256SUMS; do
  ln -s "$bundle/$f" "$work/damaged/$f"
done
if [[ "$(cat mode.txt)" == full ]]; then
  for f in stack.yml stack.env.example bootstrap-admin.sh; do ln -s "$bundle/$f" "$work/damaged/$f"; done
fi
printf 'corrupt\n' > "$work/damaged/release.txt"
if bash "$upload" "$work/damaged" "$target" > "$work/damaged.log" 2>&1; then
  echo "Upload unexpectedly accepted corrupted bundle" >&2
  exit 1
fi
grep -q 'release.txt: FAILED' "$work/damaged.log"
echo "SSH transport, immutable tag guard and checksum rejection verified."
