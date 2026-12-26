#!/usr/bin/env bash
# Only a disposable GitHub-hosted Ubuntu runner. The real fullinstall modifies
# system packages, firewall, local PostgreSQL and systemd. Never run at a site.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_OS:-}" == Linux && "${GITHUB_WORKSPACE:-}" == "$PWD" ]]
[[ "$(lsb_release -rs)" == 24.04 ]]
[[ ! -e /home/bfkdo/kanban && ! -e /home/bfkdo/ESAS && ! -e /etc/einfo && ! -e /etc/systemd/system/kanban-server.service ]]
[[ ! -e /etc/sudoers.d/einfo-ci-fullsetup ]]
tmp="$(mktemp -d /var/tmp/einfo-fullsetup.XXXXXXXX)"
cleanup() {
  sudo rm -f /etc/sudoers.d/einfo-ci-fullsetup
  sudo rm -rf "$tmp"
}
trap cleanup EXIT
chmod 755 "$tmp"
git branch ci-fullsetup HEAD
git bundle create "$tmp/repo.bundle" refs/heads/ci-fullsetup
chmod 644 "$tmp/repo.bundle"
# No optional external data/model downloads. The installer still creates all
# three SQL DBs and provisions the actual service account and application.
install_args=(--repo "$tmp/repo.bundle" --branch ci-fullsetup -y --ohne-ki --ohne-geo --ohne-hydro --ohne-whisper)
optional="${EINFO_CI_OPTIONAL_FULLSETUP:-0}"
# Keep the combined profile available. Separate CI profiles isolate download/
# import failures from multi-hour CPU indexing without mocking any component.
case "$optional" in
  0) ;;
  1) install_args=(--repo "$tmp/repo.bundle" --branch ci-fullsetup -y --mit-ki --mit-geo --mit-whisper --whisper-model tiny --ki-profil minimal --chat-model qwen2.5:0.5b --sim-model qwen2.5:0.5b) ;;
  no-ki-full) install_args=(--repo "$tmp/repo.bundle" --branch ci-fullsetup -y --ohne-ki --mit-geo --mit-whisper --whisper-models tiny,base) ;;
  no-ki-whisper) install_args=(--repo "$tmp/repo.bundle" --branch ci-fullsetup -y --ohne-ki --ohne-geo --ohne-hydro --mit-whisper --whisper-models tiny,base) ;;
  geo-hydro) install_args=(--repo "$tmp/repo.bundle" --branch ci-fullsetup -y --ohne-ki --mit-geo --ohne-whisper) ;;
  ki-whisper) install_args=(--repo "$tmp/repo.bundle" --branch ci-fullsetup -y --mit-ki --ohne-geo --ohne-hydro --mit-whisper --whisper-model tiny --ki-profil minimal --chat-model qwen2.5:0.5b --sim-model qwen2.5:0.5b) ;;
  *) echo "Unknown optional fullsetup profile: $optional" >&2; exit 1 ;;
esac
region="${EINFO_CI_REGION:-default}"
case "$region" in
  default) expected_region=AT-2; hydro_bbox="12.6,46.36,15.2,47.18" ;;
  AT-8) expected_region=AT-8; hydro_bbox="9.4,46.7,10.3,47.7"; install_args+=(--bundesland AT-8) ;;
  *) echo "Unknown CI region: $region" >&2; exit 1 ;;
esac
# The regular disposable-runner acceptance uses a real nginx TLS connection
# with an isolated CA and hostname. No public DNS, ACME endpoint, production
# domain or certificate is modified; public ACME issuance remains separate.
base=http://127.0.0.1:4040
domain_args=()
if [[ "$optional" == 0 ]]; then
  ci_domain=einfo-ci.example.invalid
  cert_dir="/etc/letsencrypt/live/$ci_domain"
  sudo install -d -m 700 "$cert_dir"
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=EINFO isolated CI CA' \
    -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
    -keyout "$tmp/ca.key" -out "$tmp/ca.crt" 2>/dev/null
  openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$ci_domain" \
    -keyout "$tmp/tls.key" -out "$tmp/tls.csr" 2>/dev/null
  printf 'subjectAltName=DNS:%s\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n' "$ci_domain" > "$tmp/tls.ext"
  openssl x509 -req -in "$tmp/tls.csr" -CA "$tmp/ca.crt" -CAkey "$tmp/ca.key" \
    -CAcreateserial -days 2 -extfile "$tmp/tls.ext" -out "$tmp/tls.crt"
  sudo install -m 600 "$tmp/tls.key" "$cert_dir/privkey.pem"
  sudo install -m 644 "$tmp/tls.crt" "$cert_dir/fullchain.pem"
  sudo install -m 644 "$tmp/ca.crt" /usr/local/share/ca-certificates/einfo-ci.crt
  sudo update-ca-certificates
  printf 'ssl_protocols TLSv1.2 TLSv1.3;\n' | sudo tee /etc/letsencrypt/options-ssl-nginx.conf >/dev/null
  openssl genpkey -genparam -algorithm DH -pkeyopt group:ffdhe2048 -out "$tmp/dh.pem"
  sudo install -m 644 "$tmp/dh.pem" /etc/letsencrypt/ssl-dhparams.pem
  printf '127.0.0.1 %s\n' "$ci_domain" | sudo tee -a /etc/hosts >/dev/null
  # Manche GitHub-Runner belegen 127.0.0.2:443 mit einem eigenen Dienst (outbound-proxy). nginx kann
  # dann nicht auf allen Adressen lauschen. Der fremde Dienst bleibt unangetastet; nur hier bindet nginx
  # statt „listen 443“ allein 127.0.0.1:443. Installer, Vorlage und installierter Commit sind unverändert.
  port_owner="$(sudo ss -Htlnp 'sport = :443')"
  if [[ -n "$port_owner" ]]; then
    [[ "$port_owner" != *"127.0.0.1:443"* && "$port_owner" != *"0.0.0.0:443"* && "$port_owner" != *"*:443"* ]] ||
      { echo "Port 443 ist auf dem Runner belegt: $port_owner" >&2; exit 1; }
    echo "::warning::Port 443 auf dem Runner fremd belegt, nginx bindet nur 127.0.0.1:443: $port_owner"
    sudo install -d /etc/systemd/system/nginx.service.d
    sudo tee /etc/systemd/system/nginx.service.d/einfo-ci-port.conf >/dev/null <<'UNIT'
[Service]
ExecStartPre=-/bin/sh -c "sed -i --follow-symlinks 's/listen 443 ssl/listen 127.0.0.1:443 ssl/' /etc/nginx/sites-enabled/*"
ExecReload=
ExecReload=-/bin/sh -c "sed -i --follow-symlinks 's/listen 443 ssl/listen 127.0.0.1:443 ssl/' /etc/nginx/sites-enabled/*"
ExecReload=/usr/sbin/nginx -s reload
UNIT
    sudo systemctl daemon-reload
  fi
  domain_args=(--domain "$ci_domain")
  base="https://$ci_domain"
fi
# Recovery key exactly as at a site: only the PUBLIC key is handed to the
# installer; the private key stays outside the installed system (here: $tmp).
install -d -m 700 "$tmp/recovery-gpg"
GNUPGHOME="$tmp/recovery-gpg" gpg --batch --pinentry-mode loopback --passphrase '' --quick-generate-key 'EINFO CI recovery' default default 1d
GNUPGHOME="$tmp/recovery-gpg" gpg --batch --armor --export > "$tmp/recovery.asc"
chmod 644 "$tmp/recovery.asc"
install_args+=(--backup-recovery-key "$tmp/recovery.asc" --fail2ban-ignore 198.51.100.0/24)
sudo bash script/deploy.sh --fullsetup "${install_args[@]}" "${domain_args[@]}"
# fail2ban: active, sshd always, nginx jails with a domain; localhost/LAN/extra nets never banned.
check_fail2ban() {
  # Capture outputs first: with pipefail, "cmd | grep -q" can fail via SIGPIPE.
  local out jails ts i
  sudo systemctl is-active --quiet fail2ban
  out="$(sudo ufw status)"; [[ "$out" == *"Status: active"* ]]
  out="$(sudo fail2ban-client status)"; jails="${out##*Jail list:}"
  [[ "$jails" == *sshd* ]]
  out="$(sudo fail2ban-client get sshd ignoreip)"
  [[ "$out" == *127.0.0.0/8* && "$out" == *198.51.100.0/24* ]]
  if (( ${#domain_args[@]} )); then
    for i in nginx-botsearch einfo-login einfo-scan; do [[ "$jails" == *"$i"* ]]; done
    printf '%s\n' \
      '203.0.113.8 - - [05/Dec/2026:21:31:00 +0100] "POST /api/user/login HTTP/2.0" 401 31 "-" "Mozilla/5.0"' \
      '203.0.113.9 - - [05/Dec/2026:21:31:05 +0100] "POST /api/user/login HTTP/2.0" 200 210 "-" "Mozilla/5.0"' \
      '203.0.113.7 - - [05/Dec/2026:21:30:01 +0100] "GET /.env HTTP/1.1" 404 162 "-" "curl/8"' > "$tmp/f2b.log"
    out="$(sudo fail2ban-regex "$tmp/f2b.log" /etc/fail2ban/filter.d/einfo-login.conf)"
    [[ "$out" == *"Lines: 3 lines, 0 ignored, 1 matched"* ]]
    out="$(sudo fail2ban-regex "$tmp/f2b.log" /etc/fail2ban/filter.d/einfo-scan.conf)"
    [[ "$out" == *"Lines: 3 lines, 0 ignored, 1 matched"* ]]
    out="$(sudo fail2ban-client get einfo-scan logpath)"; [[ "$out" == */var/log/nginx/access.log* ]]
    # Real ban through ufw: a scan burst (45 x 404) from a documentation address.
    ts="$(LC_ALL=C date '+%d/%b/%Y:%H:%M:%S %z')"
    for i in $(seq 1 45); do printf '203.0.113.50 - - [%s] "GET /scan%s HTTP/1.1" 404 162 "-" "ci"\n' "$ts" "$i"; done |
      sudo tee -a /var/log/nginx/access.log >/dev/null
    for i in $(seq 1 30); do out="$(sudo fail2ban-client status einfo-scan)"; [[ "$out" == *203.0.113.50* ]] && break; sleep 1; done
    [[ "$out" == *203.0.113.50* ]] || { echo "fail2ban: Scan-IP nicht gesperrt" >&2; echo "$out" >&2; return 1; }
    # fail2ban reports the ban before the ufw action has finished: wait for the rule.
    for i in $(seq 1 20); do out="$(sudo ufw status)"; [[ "$out" == *203.0.113.50* ]] && break; sleep 1; done
    [[ "$out" == *203.0.113.50* ]] || { echo "ufw: keine Sperrregel" >&2; echo "$out" >&2; return 1; }
    sudo fail2ban-client set einfo-scan unbanip 203.0.113.50 >/dev/null
    for i in $(seq 1 20); do out="$(sudo ufw status)"; [[ "$out" != *203.0.113.50* ]] && break; sleep 1; done
    [[ "$out" != *203.0.113.50* ]] || { echo "ufw: Sperrregel nach Freigabe noch vorhanden" >&2; return 1; }
  fi
  echo "fail2ban geprüft: $jails"
}
check_fail2ban
# Encrypted bootstrap from the installer: root-owned, service-group readable,
# and decryptable only with the recovery private key kept outside the server.
[[ "$(sudo stat -c '%U:%G:%a' /var/lib/einfo-backup/bootstrap.gpg)" == root:bfkdo:640 ]]
sudo cat /var/lib/einfo-backup/bootstrap.gpg | GNUPGHOME="$tmp/recovery-gpg" gpg --batch --quiet --decrypt > "$tmp/bootstrap.json"
sudo cmp -s "$tmp/bootstrap.json" /etc/einfo/database/bootstrap.json
rm -f "$tmp/bootstrap.json"
if [[ "$optional" == 0 ]]; then
  curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster == false'
  [[ "$(curl -sS -o /dev/null -w '%{http_code}' "http://$ci_domain/api/user/master/state")" == 301 ]]
  # Security headers through nginx/HTTPS; no framework or nginx version disclosed.
  headers="$(curl -fsS -D - -o /dev/null "$base/api/user/master/state" | tr -d '\r' | tr 'A-Z' 'a-z')"
  for expected in 'x-content-type-options: nosniff' 'x-frame-options: sameorigin' 'referrer-policy: same-origin' 'strict-transport-security: max-age=15552000'; do
    [[ "$headers" == *"$expected"* ]] || { echo "Header fehlt: $expected" >&2; echo "$headers" >&2; exit 1; }
  done
  [[ "$headers" != *x-powered-by* && "$headers" != *"server: nginx/"* ]] || { echo "Versionsangabe im Header" >&2; exit 1; }
  if curl -fsS --resolve 'wrong.example.invalid:443:127.0.0.1' 'https://wrong.example.invalid/api/user/master/state'; then
    echo "TLS unexpectedly accepted wrong hostname" >&2; exit 1
  else
    [[ $? == 60 ]]
  fi
fi
(cd /tmp && sudo -u bfkdo git -C /home/bfkdo/ESAS rev-parse HEAD) | grep -Fx "$GITHUB_SHA"
for service in kanban-server kanban-wms postgresql; do sudo systemctl is-active --quiet "$service"; done
for file in board.json protocol.json Aufg_board_S2.json vehicles_gps.json; do
  [[ ! -e "/home/bfkdo/ESAS/server/data/$file" ]]
done
for file in bootstrap.json runtime.env import.env wms.env; do
  [[ "$(sudo stat -c '%u:%a' "/etc/einfo/database/$file")" == 0:600 ]]
done
! sudo grep -q 'EINFO_DB_.*PASSWORD' /etc/einfo/database/wms.env
for role in core config geo; do
  sudo -u postgres psql -X -Atd "einfo_$role" -c 'SELECT logical_role FROM einfo_meta.database_identity' | grep -Fx "$role"
done
# Assert the persisted selection independently of the installer's console output.
check_region() {
  [[ "$(sudo -u postgres psql -X -Atd einfo_config -c "SELECT settings->>'region' FROM public.module_settings WHERE module='postgisOptions'")" == "$expected_region" ]]
  if [[ "$expected_region" == AT-8 ]]; then
    [[ "$(sudo -u postgres psql -X -Atd einfo_config -c "SELECT settings#>>'{area,name}' FROM public.module_settings WHERE module='weather'")" == Vorarlberg ]]
    [[ "$(sudo -u postgres psql -X -Atd einfo_config -c "SELECT settings#>>'{area,gridSpacingKm}' FROM public.module_settings WHERE module='weather'")" == 10 ]]
    [[ "$(sudo -u postgres psql -X -Atd einfo_config -c "SELECT settings->'source' FROM public.module_settings WHERE module='pegel'")" == '["ehyd-wfs"]' ]]
  fi
}
check_region
curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster == false'
curl -fsS -H 'Content-Type: application/json' -d '{"password":"CI-fullsetup-master-123","adminUser":"ci-admin","adminPass":"CI-fullsetup-admin-123"}' "$base/api/user/master/setup" | jq -e '.ok == true'
curl -fsS -c "$tmp/cookies" -H 'Content-Type: application/json' -d '{"username":"ci-admin","password":"CI-fullsetup-admin-123"}' "$base/api/user/login" >/dev/null
curl -fsS -b "$tmp/cookies" -D "$tmp/headers" "$base/api/board" | jq -e '.columns.neu.items == []'
scope="$(sed -n 's/^[Xx]-[Ee][Ii][Nn][Ff][Oo]-[Oo][Pp][Ee][Rr][Aa][Tt][Ii][Oo][Nn][Aa][Ll]-[Ss][Cc][Oo][Pp][Ee]: *//p' "$tmp/headers" | tr -d '\r')"
[[ -n "$scope" ]]
curl -fsS -b "$tmp/cookies" -H "X-EINFO-Operational-Scope: $scope" -H 'Content-Type: application/json' -d '{"title":"CI Ubuntu SQL smoke","columnId":"neu","latitude":46.6,"longitude":14.2}' "$base/api/cards" | jq -e '.card.content == "CI Ubuntu SQL smoke"'
[[ "$(sudo -u postgres psql -X -Atd einfo_core -c "SELECT count(*) FROM public.incidents WHERE title='CI Ubuntu SQL smoke'")" == 1 ]]
# The WMS needs the real authorized Core snapshot, not just static capabilities.
curl -fsS -o "$tmp/map.png" 'http://127.0.0.1:8090/wms?SERVICE=WMS&REQUEST=GetMap&LAYERS=lage:all&CRS=EPSG:3857&BBOX=0,0,100,100&WIDTH=16&HEIGHT=16&FORMAT=image/png'
[[ "$(od -An -tx1 -N8 "$tmp/map.png" | tr -d ' \n')" == 89504e470d0a1a0a ]]
sudo bash script/checkDeployStab.sh
# The normal installation must enable PostgreSQL restore directly from the
# Admin API, without an operator ENV file or manual PostgreSQL role grants.
check_restore_worker() {
  sudo systemctl is-active --quiet einfo-restore.socket
  [[ "$(sudo stat -c '%u:%a' /run/einfo-restore.sock)" == 0:660 ]]
  sudo test ! -e /etc/einfo/database/restore.env
  [[ "$(sudo stat -Lc '%u:%a' /usr/local/lib/einfo-restore/current)" == 0:750 ]]
  sudo -u bfkdo test ! -w /usr/local/lib/einfo-restore/current/server/scripts/restoreWorker.mjs
  local pid
  pid="$(sudo systemctl show -p MainPID --value kanban-server)"
  ! sudo cat "/proc/$pid/environ" | tr '\0' '\n' | grep -E '^EINFO_DB_RESTORE_(CORE|CONFIG|GEO)_(PASSWORD|USER)=' >/dev/null
  if ! curl -fsS -b "$tmp/cookies" "$base/api/admin/backup/database/restore-target" |
    jq -e '(.targets | length == 3 and all(.enabled == true)) and .system.enabled == true'; then
    sudo -u bfkdo -H node --input-type=module -e 'import {requestRestoreWorker} from "/home/bfkdo/ESAS/server/services/restoreWorkerProtocol.mjs"; try { console.log(await requestRestoreWorker({request:{operation:"status"}})); } catch(e) { console.error("worker status",e.status,e.message); }'
    sudo systemctl status einfo-restore.socket --no-pager || true
    sudo journalctl -u 'einfo-restore@*.service' -n 100 --no-pager || true
    sudo cat /var/lib/einfo-restore/logs/technical/POSTGRES_RESTORE.log 2>/dev/null || true
    return 1
  fi
}
restore_request_to() {
  local output="$1" method="$2" endpoint="$3" http_status attempt
  shift 3
  for attempt in $(seq 1 11); do
    http_status="$(curl -sS -b "$tmp/cookies" -X "$method" -o "$output" -w '%{http_code}' "$@" "$base$endpoint")" || return
    if [[ "$http_status" == 2?? ]]; then
      return 0
    fi
    printf '%s %s returned HTTP %s\n' "$method" "${endpoint%%\?*}" "$http_status" >&2
    jq -c '{error,code}' "$output" >&2 || true
    # This code is returned before the operation starts, at reservation.
    if [[ "$http_status" != 409 || "$attempt" == 11 ]] ||
      ! jq -e '.code == "EINFO_BACKUP_BUSY"' "$output" >/dev/null; then
      return 1
    fi
    sleep 1
  done
}
restore_request() {
  local output="$tmp/restore-response.json"
  restore_request_to "$output" "$@" || return
  cat "$output"
}
restore_login() {
  curl -fsS -c "$tmp/cookies" -H 'Content-Type: application/json' -d '{"username":"ci-admin","password":"CI-fullsetup-admin-123"}' "$base/api/user/login" >/dev/null
}
db_oid() { sudo -u postgres psql -X -Atd postgres -c "SELECT oid FROM pg_database WHERE datname='einfo_$1'"; }
check_restore_worker
if [[ "$optional" == 0 ]]; then
  for role in core config geo; do
    id="$(restore_request POST /api/admin/backup/database/jobs -H 'Content-Type: application/json' -d "{\"target\":\"$role\"}" | jq -er '.job.id')"
    for i in $(seq 1 180); do
      status="$(curl -fsS -b "$tmp/cookies" "$base/api/admin/backup/database/jobs" | jq -er --arg id "$id" '.jobs[] | select(.id==$id) | .status')"
      [[ "$status" == running ]] || break
      sleep 1
    done
    [[ "$status" == completed ]]
    restore_request_to "$tmp/$role.dump" GET "/api/admin/backup/database/jobs/$id/download"
    echo "Managed single database restore: $role"
    before_oid="$(db_oid "$role")"
    restore_request POST "/api/admin/backup/database/restore?role=$role&target=einfo_$role&confirm=true&trusted=true" \
      --max-time 300 -H 'Content-Type: application/octet-stream' --data-binary @"$tmp/$role.dump" | jq -e '.ok == true'
    [[ "$(db_oid "$role")" != "$before_oid" ]]
    restore_login
    check_restore_worker
  done
  if [[ -n "${EINFO_RECOVERY_FIXTURE_DIR:-}" ]]; then
    source script/test/disasterRecoveryFixture.sh
    seed_recovery_fixture
  fi
  # The encrypted envelope was created by the installer (--backup-recovery-key);
  # NO manual bootstrap, restore role or restore credentials.
  id="$(restore_request POST /api/admin/backup/database/packages -H 'Content-Type: application/json' -d '{"type":"full","confirmMaintenance":true}' | jq -er '.job.id')"
  for i in $(seq 1 180); do
    status="$(sudo jq -er '.status' "/home/bfkdo/ESAS/server/data/backups/packages/$id/job.json")"
    [[ "$status" == running ]] || break
    sleep 1
  done
  [[ "$status" == completed ]]
  restore_request_to "$tmp/full.tar" GET "/api/admin/backup/database/packages/$id/download" -D "$tmp/package-headers"
  sha="$(sed -n 's/^[Xx]-[Ee][Ii][Nn][Ff][Oo]-[Bb][Aa][Cc][Kk][Uu][Pp]-[Ss][Hh][Aa]256: *//p' "$tmp/package-headers" | tr -d '\r')"
  [[ "$sha" =~ ^[a-f0-9]{64}$ && "$(sha256sum "$tmp/full.tar" | awk '{print $1}')" == "$sha" ]]
  if [[ -n "${EINFO_RECOVERY_FIXTURE_DIR:-}" ]]; then
    export_recovery_fixture
  fi
  # Both iterations must use the installed, socket-activated worker rather
  # than the in-process test operator. Reuse the very same downloaded package.
  for iteration in 1 2; do
    echo "Managed system restore round $iteration"
    before_core="$(db_oid core)"; before_config="$(db_oid config)"; before_geo="$(db_oid geo)"
    restore_request POST "/api/admin/backup/database/restore?role=system&target=einfo_system&confirm=true&trusted=true&sha256=$sha" \
      --max-time 300 -H 'Content-Type: application/octet-stream' --data-binary @"$tmp/full.tar" |
      jq -e '.ok == true and .restoredRoles == ["core","config","geo"]'
    [[ "$(db_oid core)" != "$before_core" && "$(db_oid config)" != "$before_config" && "$(db_oid geo)" != "$before_geo" ]]
    [[ "$(sudo -u postgres psql -X -Atd postgres -c "SELECT count(*) FROM pg_database WHERE datname LIKE 'einfo_old_%' OR datname LIKE 'einfo_restore_%'")" == 0 ]]
    sudo test ! -e /home/bfkdo/ESAS/server/data/conf/postgres-restore-recovery.json
    restore_login
    check_restore_worker
    [[ "$(sudo -u postgres psql -X -Atd einfo_core -c "SELECT count(*) FROM public.incidents WHERE title='CI Ubuntu SQL smoke'")" == 1 ]]
  done
fi
if [[ "$optional" == 1 || "$optional" == ki-whisper ]]; then
  sudo systemctl is-active --quiet ollama
  curl -fsS "$base/api/chatbot/available" | jq -e '.aiEnabled == true'
  ollama list | awk 'NR > 1 {print $1}' | grep -Fx 'qwen2.5:0.5b'
  ollama list | awk 'NR > 1 {print $1}' | grep -Fx 'bge-m3:latest'
  # Chat- und Simulationsmodell sind gleich: Die Simulation läuft direkt darauf, ohne einfo-balanced/einfo-analysis.
  curl -fsS -b "$tmp/cookies" "$base/api/admin/llm-tasks" | jq -e '.tasks.chat.model == "qwen2.5:0.5b" and .tasks.operations.model == "qwen2.5:0.5b"'
  sudo test -s /home/bfkdo/ESAS/chatbot/data/knowledge_index/embeddings.json
fi
if [[ "$optional" == 1 || "$optional" == ki-whisper || "$optional" == no-ki-full || "$optional" == no-ki-whisper ]]; then
  sudo test -x /home/bfkdo/whisper.cpp/build/bin/whisper-server
  sudo test -s /home/bfkdo/whisper.cpp/models/ggml-tiny.bin
  if [[ "$optional" == no-ki-full || "$optional" == no-ki-whisper ]]; then
    sudo test -s /home/bfkdo/whisper.cpp/models/ggml-base.bin
    ! sudo systemctl is-active --quiet ollama
    curl -fsS "$base/api/chatbot/available" | jq -e '.aiEnabled == false'
  fi
  curl -fsS -b "$tmp/cookies" "$base/api/admin/speech" | jq -e '.ok == true and .status.ffmpeg == true'
  if [[ "$optional" == no-ki-full || "$optional" == no-ki-whisper ]]; then
    # Verify the selected models through the real Admin API and the actual
    # whisper.cpp service (rather than merely checking model filenames).
    role="$(sudo -u postgres psql -X -Atd einfo_config -c "SELECT role_id FROM public.user_roles JOIN public.users ON users.id=user_roles.user_id WHERE username='ci-admin' ORDER BY role_id LIMIT 1")"
    [[ -n "$role" ]]
    sudo -u bfkdo ffmpeg -nostdin -v error -i /home/bfkdo/whisper.cpp/samples/jfk.wav -t 10 -ar 16000 -ac 1 -c:a pcm_s16le -f wav pipe:1 > "$tmp/speech.wav"
    # Rewrite the container header to a proper finite-length WAV.
    ffmpeg -nostdin -v error -i "$tmp/speech.wav" -ar 16000 -ac 1 -c:a pcm_s16le "$tmp/speech-fixed.wav"
    for model in tiny base; do
      jq -n --arg model "$model" --arg role "$role" '{whisper:{enabled:true,model:$model,language:"en",threads:2},roles:{($role):{whisper:true}}}' > "$tmp/speech-config.json"
      curl -fsS --max-time 150 -b "$tmp/cookies" -H 'Content-Type: application/json' -X PUT --data-binary @"$tmp/speech-config.json" "$base/api/admin/speech/config" |
        jq -e '.ok == true and .startError == null and .status.status == "running"'
      curl -fsS --max-time 180 -b "$tmp/cookies" -H 'Content-Type: audio/wav' --data-binary @"$tmp/speech-fixed.wav" "$base/api/speech/transcribe" |
        jq -e '.ok == true and (.text | type == "string" and length > 0)'
    done
    curl -fsS -b "$tmp/cookies" -H 'Content-Type: application/json' -X PUT -d '{"whisper":{"enabled":false}}' "$base/api/admin/speech/config" |
      jq -e '.ok == true and .status.status == "stopped"'
  fi
fi
if [[ "$optional" == 1 || "$optional" == geo-hydro || "$optional" == no-ki-full ]]; then
  [[ "$(sudo -u postgres psql -X -Atd einfo_geo -c 'SELECT count(*) > 0 FROM einfo.municipalities')" == t ]]
  [[ "$(sudo -u postgres psql -X -Atd einfo_geo -c 'SELECT count(*) > 0 FROM einfo.addr_src')" == t ]]
  [[ "$(sudo bash /home/bfkdo/ESAS/script/databaseSetup.sh geo status)" =~ ^[1-9][0-9]*$ ]]
  [[ "$(sudo -u postgres psql -X -Atd einfo_geo -c 'SELECT count(*) > 0 FROM einfo.poi_src')" == t ]]
  # Simulate the pre-PR1006 Geo schema on this disposable CI installation.
  geo_snapshot() { sudo -u postgres psql -X -Atd einfo_geo -c "SELECT (SELECT count(*) FROM einfo.municipalities),(SELECT count(*) FROM einfo.addr_src),(SELECT count(*) FROM einfo.poi_src),(SELECT count(*) FROM einfo_local.web_places)"; }
  snapshot="$(geo_snapshot)"
  sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d einfo_geo -c 'DROP TABLE IF EXISTS einfo.districts'
  sudo bash /home/bfkdo/ESAS/script/databaseSetup.sh geo districts
  [[ "$(sudo -u postgres psql -X -Atd einfo_geo -c 'SELECT count(*) > 0 FROM einfo.districts')" == t ]]
  [[ "$(geo_snapshot)" == "$snapshot" ]]
  district_count="$(sudo -u postgres psql -X -Atd einfo_geo -c 'SELECT count(*) FROM einfo.districts')"
  sudo bash /home/bfkdo/ESAS/script/databaseSetup.sh geo districts
  [[ "$(sudo -u postgres psql -X -Atd einfo_geo -c 'SELECT count(*) FROM einfo.districts')" == "$district_count" ]]
  [[ "$(geo_snapshot)" == "$snapshot" ]]
  # Geo-Sichten nachrüsten: zweimal hintereinander, danach mit fehlerhafter SQL-Datei (alte Sicht bleibt bestehen).
  sudo bash /home/bfkdo/ESAS/script/databaseSetup.sh geo views
  [[ -z "$(sudo bash /home/bfkdo/ESAS/script/databaseSetup.sh geo views)" ]]
  [[ "$(geo_snapshot)" == "$snapshot" ]]
  views=/home/bfkdo/ESAS/feldkirchen-adressen/postgis_pipeline/06_create_views.sql
  sudo cp -p "$views" "$tmp/views.sql"
  echo 'SELECT 1/0;' | sudo tee -a "$views" >/dev/null
  if sudo bash /home/bfkdo/ESAS/script/databaseSetup.sh geo views; then exit 1; fi
  sudo cp -p "$tmp/views.sql" "$views"
  [[ "$(geo_snapshot)" == "$snapshot" ]]
  [[ -z "$(sudo bash /home/bfkdo/ESAS/script/databaseSetup.sh geo views)" ]]
  curl -fsS -b "$tmp/cookies" "$base/api/hydro/status" | jq -e '.ok == true and .data.basins > 0'
  curl -fsS -b "$tmp/cookies" "$base/api/hydro/basins?bbox=$hydro_bbox&limit=10" | jq -e '.type == "FeatureCollection" and (.features | length > 0)'
fi
before="$(sudo sha256sum /etc/einfo/database/bootstrap.json)"
if [[ "$optional" == 0 ]]; then
  # Repeat the basic fullsetup. Optional profiles also exercise a real update
  # below but do not redundantly download/import all external data.
  # Omit --domain deliberately to test verified preservation of HTTPS.
  # The repeat also installs the optional benchmark before the service start
  # (needs stopped services); its execution must stay locked.
  sudo systemctl stop kanban-wms kanban-server
  sudo bash script/deploy.sh --fullsetup "${install_args[@]}" --mit-benchmark
  [[ "$(sudo -u postgres psql -X -Atd einfo_core -c 'SELECT version FROM public.ki_benchmark_core_version')" == 5 ]]
  [[ "$(sudo -u postgres psql -X -Atd einfo_config -c 'SELECT version FROM public.ki_benchmark_config_version')" == 3 ]]
  [[ "$(sudo -u postgres psql -X -Atd einfo_config -c 'SELECT enabled FROM public.ki_benchmark_settings')" == f ]]
  sudo test -f /etc/systemd/system/kanban-server.service.d/50-einfo-ki-benchmark.conf
  [[ "$(sudo sha256sum /etc/einfo/database/bootstrap.json)" == "$before" ]]
  curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster == true'
  [[ "$(sudo -u postgres psql -X -Atd einfo_core -c "SELECT count(*) FROM public.incidents WHERE title='CI Ubuntu SQL smoke'")" == 1 ]]
fi
sudo systemctl stop kanban-wms kanban-server
sudo bash script/checkDeployStab.sh
if [[ "$optional" == 0 ]]; then
  # Optional addon acceptance on the real disposable installed host. No
  # models or load test; normal application data and bootstrap stay intact.
  benchmark=/home/bfkdo/ESAS/modules/ki-benchmark/install.sh
  sudo bash /home/bfkdo/ESAS/script/deploy.sh --mit-benchmark
  sudo bash "$benchmark" install
  # Offline execution grant: enable only with stopped services, disable always;
  # both logged in Config and shown read-only by inspect and the admin panel.
  sudo bash "$benchmark" enable | grep -F '"enabled":true'
  sudo bash "$benchmark" inspect | grep -F '"execution":{"installed":true,"enabled":true'
  sudo bash "$benchmark" disable | grep -F '"enabled":false'
  sudo systemctl start kanban-server kanban-wms
  for i in $(seq 1 60); do
    if curl -fsS "$base/api/user/master/state" 2>/dev/null | jq -e '.hasMaster == true' >/dev/null; then break; fi
    sleep 2
  done
  curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster == true'
  restore_login
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark" | jq -e '.installed == true and .enabled == false and .executionAvailable == false'
  # Read-only preflight (3.7): reports while the server runs and changes
  # nothing; not ready without grant. EINFO_EXTERNAL_WRITERS is no longer
  # required (confirmation in the start dialog), only "1" would block.
  preflight_rc=0
  sudo bash "$benchmark" preflight >"$tmp/preflight.json" || preflight_rc=$?
  [[ $preflight_rc == 2 ]]
  jq -e '.ready == false and ([.checks[]|select(.id=="kanban-server")][0].status=="ok") and
    ([.checks[]|select(.id=="execution-grant")][0].status=="fehler") and
    ([.checks[]|select(.id=="external-writers")][0].status=="ok") and
    ([.checks[]|select(.id=="staff-inactive")][0].status=="ok")' "$tmp/preflight.json"
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark" | jq -e '.installed == true and .enabled == false'
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark" | jq -e '.execution.granted == false and .execution.lastChange.enabled == false and (.execution.lastChange.user|length) > 0'
  # enable stops the running services itself and starts them again (#1044).
  sudo bash "$benchmark" enable | grep -F '"enabled":true'
  systemctl is-active --quiet kanban-server && systemctl is-active --quiet kanban-wms
  for _ in {1..60}; do curl -fsS "$base/api/user/master/state" >/dev/null 2>&1 && break; sleep 1; done
  curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster == true'
  restore_login
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark" | jq -e '.execution.granted == true'
  sudo bash "$benchmark" disable | grep -F '"enabled":false'
  curl -fsS -b "$tmp/cookies" -H 'Content-Type: application/json' -d '{"password":"CI-fullsetup-master-123"}' "$base/api/user/master/unlock" | jq -e '.ok == true'
  # Admin panel grant (Config revision 3): logged with tool adminpanel and ESAS user.
  curl -fsS -b "$tmp/cookies" -X PUT -H 'Content-Type: application/json' -d '{"enabled":true}' "$base/api/admin/ki-benchmark/execution-grant" | jq -e '.enabled == true and .execution.lastChange.tool == "adminpanel" and (.execution.lastChange.esasUser|length) > 0'
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark" | jq -e '.execution.granted == true and .execution.adminPanel == true and .executionAvailable == true'
  curl -fsS -b "$tmp/cookies" -X PUT -H 'Content-Type: application/json' -d '{"enabled":false}' "$base/api/admin/ki-benchmark/execution-grant" | jq -e '.enabled == false'
  [[ "$(sudo -u postgres psql -X -Atd einfo_config -c "SELECT count(*) FROM public.ki_benchmark_execution_log WHERE tool='adminpanel'")" == 2 ]]
  curl -fsS -b "$tmp/cookies" -H 'Content-Type: application/json' -d '{"task":"chat","prompt":"CI Modulprüfung","criterion":"CI Antwort"}' "$base/api/admin/ki-benchmark/cases" | jq -e '.id and .version'
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark/catalog" | jq -e '(.standard|length)==420 and (.custom|length)==1 and .custom[0].definition.prompt=="CI Modulprüfung"'
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark/runs" | jq -e '.runs == []'
  # An installed module may expose completed synthetic results, but never
  # grant itself model execution. Verify the actual reverse proxy and session.
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark/execution" | jq -e '.active == null and has("maintenance")'
  [[ "$(curl -sS -b "$tmp/cookies" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{}' "$base/api/admin/ki-benchmark/prepare")" == 409 ]]
  review_id=7f52f063-7999-4247-a37a-bf103740c164
  sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d einfo_core -v run="$review_id" <<'SQL'
INSERT INTO public.ki_benchmark_runs(id,status,plan,next_index,catalog_version,created_by)
VALUES(:'run','completed','[{"fixture":{"id":"fixture","task":"chat","version":"ci","prompt":"Frage","criterion":"Beleg"}}]',1,'ci','CI');
INSERT INTO public.ki_benchmark_results(run_id,case_index,result)
VALUES(:'run',0,'{"caseId":"fixture","task":"chat","catalogVersion":"ci","modelName":"fixture","raw":"PRIVATE_CI_ANSWER","evaluation":{"completed":true,"qualityPassed":null}}');
SQL
  review_url="$base/api/admin/ki-benchmark/runs/$review_id/reviews/0"
  review_body='{"revision":0,"score":1,"factsValid":true,"contextValid":false,"note":"PRIVATE_CI_NOTE"}'
  curl -fsS -b "$tmp/cookies" "$review_url" | jq -e '.answer=="PRIVATE_CI_ANSWER" and .revision==0'
  curl -fsS -b "$tmp/cookies" -H 'Content-Type: application/json' -d "$review_body" "$review_url" | jq -e '.revision==1'
  [[ "$(curl -sS -b "$tmp/cookies" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "$review_body" "$review_url")" == 409 ]]
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark/runs/$review_id/export/json" |
    jq -e '.results[0].reviewerKind=="mensch" and .results[0].score==1 and .results[0].qualityPassed==false and (tostring|contains("PRIVATE_CI_")|not)'
  # Delete one stored run through the real proxy, session and runtime role.
  curl -fsS -b "$tmp/cookies" -X DELETE "$base/api/admin/ki-benchmark/runs/$review_id" | jq -e '.deleted==true'
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark/runs" | jq -e '.runs==[] and .deletable==true'
  # The regular worker config response advertises the module, so clients need
  # no optional endpoint probe. Toggling it must retain cases and deny execution.
  module_header(){
    curl -fsS -b "$tmp/cookies" -D "$tmp/worker-headers" "$base/api/user/admin/worker/config" | jq -e '.ok == true'
    tr -d '\r' <"$tmp/worker-headers" | grep -iq "^X-ESAS-KI-Benchmark: $1$"
  }
  module_header available
  curl -fsS -b "$tmp/cookies" -X PUT -H 'Content-Type: application/json' -d '{"disabled":true}' "$base/api/admin/ki-benchmark/disabled" | jq -e '.disabled == true and .executionAvailable == false'
  module_header disabled
  [[ "$(curl -sS -b "$tmp/cookies" -o /dev/null -w '%{http_code}' "$base/api/admin/ki-benchmark/catalog")" == 409 ]]
  curl -fsS -b "$tmp/cookies" -X PUT -H 'Content-Type: application/json' -d '{"disabled":false}' "$base/api/admin/ki-benchmark/disabled" | jq -e '.disabled == false and .executionAvailable == false'
  module_header available
  curl -fsS -b "$tmp/cookies" "$base/api/admin/ki-benchmark/catalog" | jq -e '(.custom|length)==1 and .custom[0].definition.prompt=="CI Modulprüfung"'

  sudo systemctl stop kanban-wms kanban-server
  # Crash between reserving the databases and starting the first worker.
  # The queue stays intact, no Ollama endpoint or operational edit is needed.
  run_id="$(cat /proc/sys/kernel/random/uuid)"
  lease_id="$(cat /proc/sys/kernel/random/uuid)"
  sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d einfo_core -v run="$run_id" -v lease="$lease_id" <<'SQL'
INSERT INTO public.ki_benchmark_runs(id,status,plan,catalog_version,created_by)
  VALUES(:'run','queued','[{"index":0}]'::jsonb,'ci','ci');
INSERT INTO public.exclusive_maintenance(operation_id,lease_id,purpose,actor_id)
  VALUES(:'run',:'lease','ki-benchmark','ci');
SQL
  for db in einfo_config einfo_geo; do
    [[ "$(sudo -u postgres psql -X -Atv ON_ERROR_STOP=1 -d "$db" -c "SELECT einfo_meta.switch_maintenance_lease('$lease_id',true)")" == t ]]
  done
  sudo bash "$benchmark" inspect | grep -F "$lease_id"
  if sudo bash "$benchmark" remove; then echo "Removal during maintenance accepted" >&2; exit 1; fi
  if sudo bash "$benchmark" recover "$run_id" "$run_id"; then echo "Wrong generation accepted" >&2; exit 1; fi
  sudo bash "$benchmark" recover "$run_id" "$lease_id" | grep -F '"recovered":true'
  [[ "$(sudo -u postgres psql -X -Atd einfo_core -c "SELECT status FROM public.ki_benchmark_runs WHERE id='$run_id'")" == queued ]]
  [[ "$(sudo -u postgres psql -X -Atd einfo_geo -c "SELECT has_database_privilege('einfo_geo_importer',current_database(),'CONNECT')")" == t ]]
  sudo bash /home/bfkdo/ESAS/script/deploy.sh --ohne-benchmark
  sudo bash "$benchmark" remove
  sudo test ! -e /etc/systemd/system/kanban-server.service.d/50-einfo-ki-benchmark.conf
  for db in einfo_core einfo_config; do
    [[ "$(sudo -u postgres psql -X -Atd "$db" -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relname LIKE 'ki_benchmark_%'")" == 0 ]]
    [[ "$(sudo -u postgres psql -X -Atd "$db" -c "SELECT count(*) FROM pg_proc WHERE proname LIKE 'ki_benchmark_%'")" == 0 ]]
  done
  [[ "$(sudo sha256sum /etc/einfo/database/bootstrap.json)" == "$before" ]]
  [[ "$(sudo -u postgres psql -X -Atd einfo_core -c "SELECT count(*) FROM public.incidents WHERE title='CI Ubuntu SQL smoke'")" == 1 ]]
fi
sudo systemctl start kanban-server kanban-wms
rm -f "$tmp/map.png"
for i in $(seq 1 60); do
  if curl -fsS "$base/api/user/master/state" 2>/dev/null | jq -e '.hasMaster == true' >/dev/null &&
     curl -fsS -o "$tmp/map.png" 'http://127.0.0.1:8090/wms?SERVICE=WMS&REQUEST=GetMap&LAYERS=lage:all&CRS=EPSG:3857&BBOX=0,0,100,100&WIDTH=16&HEIGHT=16&FORMAT=image/png' 2>/dev/null; then break; fi
  sleep 2
done
curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster == true'
[[ "$(od -An -tx1 -N8 "$tmp/map.png" | tr -d ' \n')" == 89504e470d0a1a0a ]]

if [[ "$optional" == 0 ]]; then
  restore_login
  [[ "$(curl -sS -b "$tmp/cookies" -o /dev/null -w '%{http_code}' "$base/api/admin/ki-benchmark")" == 404 ]]
  curl -fsS -b "$tmp/cookies" -D "$tmp/worker-headers" "$base/api/user/admin/worker/config" | jq -e '.ok == true'
  if grep -iq '^X-ESAS-KI-Benchmark:' "$tmp/worker-headers"; then echo "Unexpected benchmark header after removal" >&2; exit 1; fi
fi

# Test the ordinary update path as the actual application user. A synthetic
# child commit has exactly the tested tree, but forces a real Git update.
# This authentication exception exists only on this disposable CI runner.
next="$(git -c user.name=EINFO-CI -c user.email=ci@example.invalid commit-tree HEAD^{tree} -p HEAD -m 'CI: exercise installed update path')"
git update-ref refs/heads/ci-fullsetup "$next" "$GITHUB_SHA"
git bundle create "$tmp/next.bundle" refs/heads/ci-fullsetup
chmod 644 "$tmp/next.bundle"
mv "$tmp/next.bundle" "$tmp/repo.bundle"
test ! -e /etc/sudoers.d/einfo-ci-fullsetup
printf 'bfkdo ALL=(ALL) NOPASSWD: ALL\n' > "$tmp/sudoers"
sudo visudo -cf "$tmp/sudoers"
sudo install -o root -g root -m 0440 "$tmp/sudoers" /etc/sudoers.d/einfo-ci-fullsetup
payload=/home/bfkdo/ESAS/server/data/ci-update-payload.txt
printf 'CI-only payload\n' | sudo -u bfkdo tee "$payload" >/dev/null
payload_hash="$(sudo sha256sum "$payload")"
if [[ "$optional" == 0 || "$optional" == no-ki-whisper ]]; then
  (cd /tmp && sudo -u bfkdo -H bash /home/bfkdo/ESAS/script/deploy.sh --skip-hydro)
else
  (cd /tmp && sudo -u bfkdo -H bash /home/bfkdo/ESAS/script/deploy.sh)
fi
check_region
[[ "$(sudo sha256sum "$payload")" == "$payload_hash" ]]
(cd /tmp && sudo -u bfkdo git -C /home/bfkdo/ESAS rev-parse HEAD) | grep -Fx "$next"
[[ "$(sudo sha256sum /etc/einfo/database/bootstrap.json)" == "$before" ]]
for service in kanban-server kanban-wms postgresql; do sudo systemctl is-active --quiet "$service"; done
[[ "$(sudo -u postgres psql -X -Atd einfo_core -c "SELECT count(*) FROM public.incidents WHERE title='CI Ubuntu SQL smoke'")" == 1 ]]
for file in board.json protocol.json Aufg_board_S2.json vehicles_gps.json; do
  [[ ! -e "/home/bfkdo/ESAS/server/data/$file" ]]
done
for i in $(seq 1 60); do
  if curl -fsS "$base/api/user/master/state" 2>/dev/null | jq -e '.hasMaster == true' >/dev/null; then break; fi
  sleep 2
done
curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster == true'
restore_login
check_restore_worker

rm -f "$tmp/map.png"
for i in $(seq 1 60); do
  if curl -fsS -o "$tmp/map.png" 'http://127.0.0.1:8090/wms?SERVICE=WMS&REQUEST=GetMap&LAYERS=lage:all&CRS=EPSG:3857&BBOX=0,0,100,100&WIDTH=16&HEIGHT=16&FORMAT=image/png' 2>/dev/null; then break; fi
  sleep 2
done
[[ "$(od -An -tx1 -N8 "$tmp/map.png" | tr -d ' \n')" == 89504e470d0a1a0a ]]

if [[ "$optional" == no-ki-full || "$optional" == no-ki-whisper ]]; then
  # Login and recheck the imported regional dataset and installed models on the
  # updated application, not only the previous installer process.
  curl -fsS -c "$tmp/cookies" -H 'Content-Type: application/json' -d '{"username":"ci-admin","password":"CI-fullsetup-admin-123"}' "$base/api/user/login" >/dev/null
  if [[ "$optional" == no-ki-full ]]; then
    curl -fsS -b "$tmp/cookies" "$base/api/hydro/basins?bbox=$hydro_bbox&limit=10" | jq -e '.type == "FeatureCollection" and (.features | length > 0)'
  fi
  sudo test -s /home/bfkdo/whisper.cpp/models/ggml-tiny.bin
  sudo test -s /home/bfkdo/whisper.cpp/models/ggml-base.bin
  ! sudo systemctl is-active --quiet ollama
fi

