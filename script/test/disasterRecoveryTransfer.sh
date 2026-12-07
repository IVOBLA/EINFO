#!/usr/bin/env bash
# Executed only by the isolated SSH/SFTP fixture on the recovery test runner.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${EINFO_TRANSFER_TEST_DIR:-}" == "$RUNNER_TEMP/einfo-transfer."* ]]
[[ "${EINFO_RECOVERY_TEST_PACKAGE:-}" =~ ^[a-f0-9-]{36}$ ]]
local_api=http://127.0.0.1:4040/api/admin/backup
remote="$EINFO_TRANSFER_TEST_DIR/einfo-restored"
mkdir -m 700 "$remote"
api() {
  local response status endpoint="${@: -1}"
  response="$(curl --fail-with-body -sS -b "$EINFO_RECOVERY_TEST_COOKIE" "$@")" || {
    status=$?
    printf 'Recovery-Sicherung: Anfrage an %s fehlgeschlagen.\n' "${endpoint#"$local_api"}" >&2
    jq -c '{error,code}' <<< "$response" >&2 || true
    return "$status"
  }
  printf '%s\n' "$response"
}
api "$local_api" | jq -e '(.externalSetup.recoveryPending and (.externalSetup.keyReady|not))'
settings="$(jq -nc --arg target "$remote" --arg user "$USER" '{external:{host:"127.0.0.1",port:22222,user:$user,remoteDir:$target,gpgEnabled:false}}')"
api -X PUT -H 'Content-Type: application/json' -d "$settings" "$local_api/config" >/dev/null
api -X POST "$local_api/external/ssh/key" | jq -er '.identity.publicKey' >> "$EINFO_TRANSFER_TEST_DIR/authorized_keys"
host_sha="$(ssh-keygen -lf "$EINFO_TRANSFER_TEST_DIR/host.pub" | awk '{print $2}')"
host="$(jq -nc --arg sha "$host_sha" '{host:"127.0.0.1",port:22222,fingerprint:$sha,confirmed:true}')"
api -X POST -H 'Content-Type: application/json' -d "$host" "$local_api/external/ssh/host/confirm" | jq -e '.ok'
api -X POST "$local_api/external/test" | jq -e '.ok and .testedAt'
api "$local_api" | jq -e '.externalSetup.recoveryPending==false'
api -X POST "$local_api/database/packages/$EINFO_RECOVERY_TEST_PACKAGE/external" >/dev/null
for attempt in $(seq 1 180); do
  status="$(api "$local_api/database/packages" | jq -er --arg id "$EINFO_RECOVERY_TEST_PACKAGE" '.packages[] | select(.id==$id) | .external.status')"
  [[ "$status" == running ]] || break
  sleep 1
done
[[ "$status" == completed ]]
api "$local_api/external/inventory" | jq -e '.ok and (.archives|length>0)'
