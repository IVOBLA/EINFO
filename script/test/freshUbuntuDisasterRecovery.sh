#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_OS:-}" == Linux && "${GITHUB_WORKSPACE:-}" == "$PWD" ]]
[[ "$(lsb_release -rs)" == 24.04 && ! -e /etc/einfo && ! -e /home/bfkdo/ESAS ]]
[[ ! -e /etc/systemd/system/kanban-server.service && ! -e /var/lib/einfo-recovery ]]
fixture="${1:?Fixture-Verzeichnis fehlt}"
transport_key="${2:?Synthetischer Transportschlüssel fehlt}"
source script/test/disasterRecoveryFixture.sh
scratch="$(mktemp -d /var/tmp/einfo-dr-ci.XXXXXXXX)"
bootstrap="$(sudo mktemp -d /run/einfo-dr-ci.XXXXXXXX)"
cleanup() {
  sudo rm -rf -- "$bootstrap"
  rm -rf -- "$scratch"
}
trap cleanup EXIT
chmod 755 "$scratch"
git branch ci-recovery HEAD
git bundle create "$scratch/repo.bundle" refs/heads/ci-recovery
chmod 644 "$scratch/repo.bundle"
umask 077
mkdir "$scratch/gnupg"
GNUPGHOME="$scratch/gnupg" gpg --batch --pinentry-mode loopback --passphrase-fd 3 --decrypt "$fixture/bootstrap-transport.gpg" 3<"$transport_key" |
  sudo tee "$bootstrap/bootstrap.json" >/dev/null
sudo chmod 600 "$bootstrap/bootstrap.json"
sudo jq '.EINFO_DB_INSTALLATION_ID="00000000-0000-4000-8000-000000000001"' "$bootstrap/bootstrap.json" |
  sudo tee "$bootstrap/wrong.json" >/dev/null
sudo chmod 600 "$bootstrap/wrong.json"
sha="$(cat "$fixture/sha256")"
options=(--fullsetup --repo "$scratch/repo.bundle" --branch ci-recovery -y --ohne-ki --ohne-whisper --recovery-package "$fixture/full.tar")
cp -- "$fixture/full.tar" "$scratch/damaged.tar"
truncate -s -1 "$scratch/damaged.tar"
if sudo bash script/deploy.sh "${options[@]}" --recovery-package "$scratch/damaged.tar" \
  --recovery-sha256 "$sha" --recovery-bootstrap "$bootstrap/bootstrap.json"; then
  echo "Ein Paket mit falscher Prüfsumme wurde akzeptiert." >&2
  exit 1
fi
sudo test ! -e /etc/einfo/database/bootstrap.json
if sudo bash script/deploy.sh "${options[@]}" --recovery-sha256 "$sha" --recovery-bootstrap "$bootstrap/wrong.json"; then
  echo "Ein unpassender Bootstrap wurde akzeptiert." >&2
  exit 1
fi
sudo test ! -e /etc/einfo/database/bootstrap.json
! sudo systemctl is-active --quiet kanban-server
# Send a real termination signal at a durable safe boundary. BASH_ENV is
# supplied only to this invocation on the disposable runner.
interruption="$scratch/interrupt-at-checkpoint.sh"
cat > "$interruption" <<'BASH'
trap 'if [[ "${RECOVERY_PHASE:-}" == paket-geprueft && "$BASH_COMMAND" == setup_postgres ]]; then kill -TERM "$BASHPID"; fi' DEBUG
BASH
set +e
sudo env BASH_ENV="$interruption" bash script/deploy.sh "${options[@]}" --recovery-sha256 "$sha" --recovery-bootstrap "$bootstrap/bootstrap.json"
interrupted=$?
set -e
[[ "$interrupted" == 143 ]]
[[ "$(sudo cat /var/lib/einfo-recovery/phase)" == paket-geprueft ]]
sudo test ! -e /etc/einfo/database/bootstrap.json
! sudo systemctl is-active --quiet kanban-server
sudo bash script/deploy.sh "${options[@]}" --recovery-sha256 "$sha" --recovery-bootstrap "$bootstrap/bootstrap.json"
sudo jq -e '.EINFO_DB_INSTALLATION_ID and .EINFO_DB_CONFIG_SECRET_KEY' /etc/einfo/database/bootstrap.json >/dev/null
cmp <(sudo jq -cS . "$bootstrap/bootstrap.json") <(sudo jq -cS . /etc/einfo/database/bootstrap.json)
recovery_snapshot "$scratch/snapshot"
cmp "$fixture/snapshot" "$scratch/snapshot"
base=http://127.0.0.1:4040
curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster==true'
[[ "$(sudo -u postgres psql -X -Atd einfo_config -c 'SELECT count(*) FROM public.user_sessions WHERE revoked_at IS NULL')" == 0 ]]
curl -fsS -c "$scratch/cookies" -H 'Content-Type: application/json' -d '{"username":"ci-admin","password":"CI-fullsetup-admin-123"}' "$base/api/user/login" | jq -e '.username=="ci-admin" and (.roles|index("Admin")!=null)'
curl -fsS -b "$scratch/cookies" "$base/api/files/download?path=recovery-file.txt" -o "$scratch/recovery-file.txt"
[[ "$(sha256sum < "$scratch/recovery-file.txt" | awk '{print $1}')" == "$(cat "$fixture/file-sha256")" ]]
curl -fsS -b "$scratch/cookies" "$base/api/admin/backup/database/packages/prerequisites" | jq -e '.bootstrapReady and .inactiveStaff'
curl -fsS -b "$scratch/cookies" "$base/api/admin/backup" | jq -e '.externalSetup.recoveryPending'
sudo systemctl restart postgresql
sudo systemctl restart kanban-server kanban-wms
for i in $(seq 1 60); do
  if curl -fsS "$base/api/user/master/state" 2>/dev/null | jq -e '.hasMaster==true' >/dev/null; then break; fi
  sleep 2
done
curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster==true'
curl -fsS 'http://127.0.0.1:8090/wms?SERVICE=WMS&REQUEST=GetMap&LAYERS=lage:all&CRS=EPSG:3857&BBOX=0,0,100,100&WIDTH=16&HEIGHT=16&FORMAT=image/png' -o "$scratch/map.png"
[[ "$(od -An -tx1 -N8 "$scratch/map.png" | tr -d ' \n')" == 89504e470d0a1a0a ]]
recovery_snapshot "$scratch/snapshot"
cmp "$fixture/snapshot" "$scratch/snapshot"

curl -fsS -c "$scratch/cookies" -H 'Content-Type: application/json' -d '{"username":"ci-admin","password":"CI-fullsetup-admin-123"}' "$base/api/user/login" | jq -e '.username=="ci-admin" and (.roles|index("Admin")!=null)'
for attempt in $(seq 1 11); do
  code="$(curl -sS -b "$scratch/cookies" -H 'Content-Type: application/json' -d '{"type":"full","confirmMaintenance":true}' \
    -o "$scratch/package-response.json" -w '%{http_code}' "$base/api/admin/backup/database/packages")"
  [[ "$code" == 202 ]] && break
  jq -e '.code=="EINFO_BACKUP_BUSY"' "$scratch/package-response.json" >/dev/null
  sleep 1
done
[[ "$code" == 202 ]]
job="$(jq -er '.job.id' "$scratch/package-response.json")"
for attempt in $(seq 1 180); do
  status="$(sudo jq -er '.status' "/home/bfkdo/ESAS/server/data/backups/packages/$job/job.json")"
  [[ "$status" == running ]] || break
  sleep 1
done
[[ "$status" == completed ]]
export EINFO_RECOVERY_TEST_COOKIE="$scratch/cookies"
export EINFO_RECOVERY_TEST_PACKAGE="$job"
bash script/test/isolatedTransferFixture.sh bash script/test/disasterRecoveryTransfer.sh
