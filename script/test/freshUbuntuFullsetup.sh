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
  rm -rf "$tmp"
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
  geo-hydro) install_args=(--repo "$tmp/repo.bundle" --branch ci-fullsetup -y --ohne-ki --mit-geo --ohne-whisper) ;;
  ki-whisper) install_args=(--repo "$tmp/repo.bundle" --branch ci-fullsetup -y --mit-ki --ohne-geo --ohne-hydro --mit-whisper --whisper-model tiny --ki-profil minimal --chat-model qwen2.5:0.5b --sim-model qwen2.5:0.5b) ;;
  *) echo "Unknown optional fullsetup profile: $optional" >&2; exit 1 ;;
esac
sudo bash script/deploy.sh --fullsetup "${install_args[@]}"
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
base=http://127.0.0.1:4040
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
if [[ "$optional" == 1 || "$optional" == ki-whisper ]]; then
  sudo systemctl is-active --quiet ollama
  curl -fsS "$base/api/chatbot/available" | jq -e '.aiEnabled == true'
  ollama list | awk 'NR > 1 {print $1}' | grep -Fx 'qwen2.5:0.5b'
  ollama list | awk 'NR > 1 {print $1}' | grep -Fx 'einfo-balanced:latest'
  ollama list | awk 'NR > 1 {print $1}' | grep -Fx 'einfo-analysis:latest'
  curl -fsS -b "$tmp/cookies" "$base/api/admin/llm-tasks" | jq -e '.tasks.chat.model == "qwen2.5:0.5b"'
fi
if [[ "$optional" == 1 || "$optional" == ki-whisper || "$optional" == no-ki-full ]]; then
  sudo test -x /home/bfkdo/whisper.cpp/build/bin/whisper-server
  sudo test -s /home/bfkdo/whisper.cpp/models/ggml-tiny.bin
  if [[ "$optional" == no-ki-full ]]; then
    sudo test -s /home/bfkdo/whisper.cpp/models/ggml-base.bin
    ! sudo systemctl is-active --quiet ollama
    curl -fsS "$base/api/chatbot/available" | jq -e '.aiEnabled == false'
  fi
  curl -fsS -b "$tmp/cookies" "$base/api/admin/speech" | jq -e '.ok == true and .status.ffmpeg == true'
fi
if [[ "$optional" == 1 || "$optional" == geo-hydro || "$optional" == no-ki-full ]]; then
  [[ "$(sudo -u postgres psql -X -Atd einfo_geo -c 'SELECT count(*) > 0 FROM einfo.municipalities')" == t ]]
  [[ "$(sudo -u postgres psql -X -Atd einfo_geo -c 'SELECT count(*) > 0 FROM einfo.addr_src')" == t ]]
  [[ "$(sudo bash /home/bfkdo/ESAS/script/databaseSetup.sh geo status)" =~ ^[1-9][0-9]*$ ]]
  [[ "$(sudo -u postgres psql -X -Atd einfo_geo -c 'SELECT count(*) > 0 FROM einfo.poi_src')" == t ]]
fi
if [[ "$optional" != 0 ]]; then
  # Repeated install and update are exercised in the basic CI job independently.
  exit 0
fi
before="$(sudo sha256sum /etc/einfo/database/bootstrap.json)"
# Repeat the same fullsetup: existing bootstrap and operational rows retained.
sudo bash script/deploy.sh --fullsetup "${install_args[@]}"
[[ "$(sudo sha256sum /etc/einfo/database/bootstrap.json)" == "$before" ]]
curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster == true'
[[ "$(sudo -u postgres psql -X -Atd einfo_core -c "SELECT count(*) FROM public.incidents WHERE title='CI Ubuntu SQL smoke'")" == 1 ]]
sudo systemctl stop kanban-wms kanban-server
sudo bash script/checkDeployStab.sh
sudo systemctl start kanban-server kanban-wms
rm -f "$tmp/map.png"
for i in $(seq 1 60); do
  if curl -fsS "$base/api/user/master/state" 2>/dev/null | jq -e '.hasMaster == true' >/dev/null &&
     curl -fsS -o "$tmp/map.png" 'http://127.0.0.1:8090/wms?SERVICE=WMS&REQUEST=GetMap&LAYERS=lage:all&CRS=EPSG:3857&BBOX=0,0,100,100&WIDTH=16&HEIGHT=16&FORMAT=image/png' 2>/dev/null; then break; fi
  sleep 2
done
curl -fsS "$base/api/user/master/state" | jq -e '.hasMaster == true'
[[ "$(od -An -tx1 -N8 "$tmp/map.png" | tr -d ' \n')" == 89504e470d0a1a0a ]]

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
(cd /tmp && sudo -u bfkdo -H bash /home/bfkdo/ESAS/script/deploy.sh --skip-hydro)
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

rm -f "$tmp/map.png"
for i in $(seq 1 60); do
  if curl -fsS -o "$tmp/map.png" 'http://127.0.0.1:8090/wms?SERVICE=WMS&REQUEST=GetMap&LAYERS=lage:all&CRS=EPSG:3857&BBOX=0,0,100,100&WIDTH=16&HEIGHT=16&FORMAT=image/png' 2>/dev/null; then break; fi
  sleep 2
done
[[ "$(od -An -tx1 -N8 "$tmp/map.png" | tr -d ' \n')" == 89504e470d0a1a0a ]]
