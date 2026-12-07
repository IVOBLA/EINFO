#!/usr/bin/env bash
set -euo pipefail
if [[ ${GITHUB_ACTIONS:-} != true || ${E2E_LOCAL_LOAD:-} == 1 ]]; then
  repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
  node --input-type=module -e 'const {isLocalLoadContainer}=await import(process.argv[1]); if (!isLocalLoadContainer()) process.exit(1)' "$repo/e2e/support/isolated-load-environment.mjs"
fi
umask 077
root="$(mktemp -d "$RUNNER_TEMP/einfo-transfer.XXXXXX")"
cleanup() {
  status=$?
  if (( status != 0 )) && [[ -f "$root/sshd.log" ]]; then
    sudo cat "$root/sshd.log" || true
  fi
  if [[ -f "$root/sshd.pid" ]]; then sudo kill "$(sudo cat "$root/sshd.pid")" || true; fi
  rm -rf "$root"
}
trap cleanup EXIT
mkdir "$root/gnupg"
export GNUPGHOME="$root/gnupg"
gpg --batch --passphrase '' --quick-generate-key 'EINFO isolated CI <einfo-ci@example.invalid>' rsa2048 encr 0
export EINFO_BACKUP_GPG_RECIPIENT="$(gpg --batch --with-colons --list-keys | awk -F: '$1=="fpr"{print $10;exit}')"
ssh-keygen -q -t ed25519 -N '' -f "$root/id"
ssh-keygen -q -t ed25519 -N '' -f "$root/host"
cp "$root/id.pub" "$root/authorized_keys"
printf '[127.0.0.1]:22222 %s\n' "$(cut -d' ' -f1-2 "$root/host.pub")" > "$root/known_hosts"
sudo install -d -m 755 /run/sshd
cat > "$root/sshd_config" <<CFG
Port 22222
ListenAddress 127.0.0.1
HostKey $root/host
PidFile $root/sshd.pid
AuthorizedKeysFile $root/authorized_keys
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
# Hosted runner users may have a locked password; PAM permits key-only login.
UsePAM yes
LogLevel VERBOSE
PermitRootLogin no
AllowUsers $USER
StrictModes no
Subsystem sftp internal-sftp
CFG
sudo /usr/sbin/sshd -t -f "$root/sshd_config"
sudo /usr/sbin/sshd -E "$root/sshd.log" -f "$root/sshd_config"
# Validate the fixture independently of application transfer code.
ssh -i "$root/id" -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=15 \
  -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$root/known_hosts" \
  -p 22222 -- "$USER@127.0.0.1" true
export EINFO_TRANSFER_TEST_DIR="$root"
if (($#)); then
  # Same real key-pinned SSH/GPG fixture for isolated load scenarios.
  "$@"
else
  export EINFO_RUN_TRANSFER_TEST=1
  node --test server/test/databaseTransferIntegration.test.mjs
fi
