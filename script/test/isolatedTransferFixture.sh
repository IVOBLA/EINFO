#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true ]] || exit 1
umask 077
root="$(mktemp -d "$RUNNER_TEMP/einfo-transfer.XXXXXX")"
trap 'if [[ -f "$root/sshd.pid" ]]; then sudo kill "$(sudo cat "$root/sshd.pid")" || true; fi; rm -rf "$root"' EXIT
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
PermitRootLogin no
AllowUsers $USER
StrictModes no
Subsystem sftp internal-sftp
CFG
sudo /usr/sbin/sshd -f "$root/sshd_config"
export EINFO_TRANSFER_TEST_DIR="$root" EINFO_RUN_TRANSFER_TEST=1
node --test server/test/databaseTransferIntegration.test.mjs
