#!/usr/bin/env bash
# Retired entry point: an independent tar of server/data is not a SQL backup.
# Keep a fail-closed marker so an old cron job cannot silently create a
# misleading "successful" backup of obsolete JSON or CSV authority.
set -euo pipefail
cat >&2 <<'MESSAGE'
Dieser Offline-Dateibackup-Aufruf wurde mit der SQL-Core-Umschaltung stillgelegt.
Systempaket (Core + Config + referenzierte Dateien): Adminpanel > Sicherung.
Geschützten Bootstrap vorbereiten: sudo bash script/backupBootstrap.sh <GPG-Fingerprint> <Dienstgruppe>
Alte Cron-Einträge für script/backup.sh entfernen. Es wurden keine Daten gelesen oder verändert.
MESSAGE
exit 1
