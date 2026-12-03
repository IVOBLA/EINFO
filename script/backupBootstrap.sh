#!/usr/bin/env bash
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Root-Wartungszugang erforderlich" >&2; exit 1; }
recipient="${1:-}"
group="${2:-}"
[[ $recipient =~ ^[A-Fa-f0-9]{40,64}$ && $group =~ ^[a-zA-Z0-9_-]+$ ]] || { echo "GPG-Fingerprint und lokale Dienstgruppe erforderlich" >&2; exit 1; }
root=/etc/einfo/database
[[ -f "$root/bootstrap.json" && ! -L "$root/bootstrap.json" ]] || exit 1
[[ "$(stat -c '%u:%a' "$root/bootstrap.json")" == 0:600 ]] || exit 1
output=/var/lib/einfo-backup
install -d -m 0750 -o root -g "$group" "$output"
umask 077
temp="$(mktemp "$output/.bootstrap.XXXXXX")"
trap 'rm -f "$temp"' EXIT
gpg --batch --yes --trust-model always --recipient "$recipient" --output "$temp" --encrypt "$root/bootstrap.json"
chown root:"$group" "$temp"
chmod 0640 "$temp"
mv -f -- "$temp" "$output/bootstrap.gpg"
echo "Verschlüsselter Bootstrap bereit: $output/bootstrap.gpg"
