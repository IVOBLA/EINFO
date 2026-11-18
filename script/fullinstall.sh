#!/usr/bin/env bash
#===============================================================================
# ESAS/EINFO – Vollinstallation auf frischem Ubuntu 24.04 LTS
#
# Anleitung: docs/INSTALLATION.md (leeres Ubuntu Server 24.04 LTS)
#
# Aufruf (als root, Repository ist privat -> GitHub-Token über GH_TOKEN):
#   sudo GH_TOKEN="$GH_TOKEN" bash fullinstall.sh --mit-ki  [--domain einsatz.bfkdo-fe.at]
#   sudo GH_TOKEN="$GH_TOKEN" bash fullinstall.sh --ohne-ki [--domain einsatz.bfkdo-fe.at]
#   Ohne --mit-ki/--ohne-ki wird interaktiv gefragt.
#
# Komponenten:
#   Immer (Kernsystem, auch OHNE KI vollständig lauffähig):
#     Node.js, nginx, LibreOffice, Puppeteer-Abhängigkeiten, Git, Server+Client,
#     systemd-Dienste kanban-server + kanban-wms (Lagekarte),
#     PostgreSQL (Pflicht für das Modul "Kontakte"!)
#   --mit-geo  (Standard bei --mit-ki): PostGIS + OSM-Import (Adressen/POI) +
#              Einzugsgebiete (INSPIRE) -> Geo-Abfragen + Lagekarte-Layer
#   --mit-ki:  NVIDIA-Treiber, Ollama, Modelle, RAG-Index, KI-Chatbot
#   --ohne-ki: setzt EINFO_AI_ENABLED=0 -> keine KI-Prozesse, KI-Funktionen ausgeblendet
#
# Das Skript ist wiederholbar (idempotent): vorhandene Konfigurationen werden
# nicht überschrieben.
#===============================================================================
set -euo pipefail

# ------------------------------------------------------------------ Defaults --
APP_USER="bfkdo"
APP_HOME="/home/${APP_USER}"
APP_DIR="${APP_HOME}/kanban"
REPO_URL="https://github.com/IVOBLA/EINFO.git"
# Das Repository ist privat: GitHub-Token (fine-grained, nur "Contents: Read" für IVOBLA/EINFO).
# Übergabe per Umgebung (empfohlen, nicht in der Shell-History): sudo GH_TOKEN="$GH_TOKEN" bash fullinstall.sh ...
GH_TOKEN="${GH_TOKEN:-}"
BRANCH="main"
DOMAIN=""
NODE_MAJOR="22"                 # Node 20 ist seit 04/2026 End-of-Life
APP_PORT="4040"
WITH_AI=""                      # "1" | "0" | "" (fragen)
WITH_GEO=""                     # "1" | "0" | "" (= wie WITH_AI)
WITH_HYDRO="1"
PBF_PATH=""
PBF_URL="https://download.geofabrik.de/europe/austria/kaernten-latest.osm.pbf"
CHAT_MODEL="gemma4:26b"
EMBED_MODEL="mxbai-embed-large"
ASSUME_YES=false
DB_NAME="einfo_osm"
DB_USER="einfo"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
info() { echo -e "${BLUE}[INFO]${NC} $*"; }
ok()   { echo -e "${GREEN}[OK]${NC} $*"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
die()  { echo -e "${RED}[FEHLER]${NC} $*" >&2; exit 1; }
as_app() { sudo -u "$APP_USER" -H bash -c "$*"; }

usage() {
  sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'
  cat <<EOF
Optionen:
  --mit-ki | --ohne-ki     KI-Komponenten installieren oder nicht
  --mit-geo | --ohne-geo   PostGIS + OSM + Einzugsgebiete (Standard: wie KI-Auswahl)
  --ohne-hydro             Einzugsgebiete nicht laden
  --pbf PFAD               vorhandene OSM-PBF-Datei verwenden (sonst Download Kärnten)
  --domain NAME            nginx + Let's-Encrypt für diese Domain einrichten
  --repo URL / --branch B  Quelle des Repositorys
  --token TOKEN            GitHub-Token für das private Repository (besser: Umgebung GH_TOKEN)
  --chat-model NAME        Ollama-Modell für den Chat (Standard: ${CHAT_MODEL})
  -y | --yes               keine Rückfragen
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mit-ki)      WITH_AI=1; shift ;;
    --ohne-ki)     WITH_AI=0; shift ;;
    --mit-geo)     WITH_GEO=1; shift ;;
    --ohne-geo)    WITH_GEO=0; shift ;;
    --ohne-hydro)  WITH_HYDRO=0; shift ;;
    --pbf)         PBF_PATH="$2"; shift 2 ;;
    --domain)      DOMAIN="$2"; shift 2 ;;
    --repo)        REPO_URL="$2"; shift 2 ;;
    --token)       GH_TOKEN="$2"; shift 2 ;;
    --branch)      BRANCH="$2"; shift 2 ;;
    --chat-model)  CHAT_MODEL="$2"; shift 2 ;;
    -y|--yes)      ASSUME_YES=true; shift ;;
    -h|--help)     usage; exit 0 ;;
    *)             die "Unbekannte Option: $1 (siehe --help)" ;;
  esac
done

[[ $EUID -eq 0 ]] || die "Bitte als root ausführen: sudo bash $0 ..."
. /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || warn "Getestet für Ubuntu 24.04 – erkannt: ${PRETTY_NAME:-unbekannt}"

ask_yes_no() {  # $1=Frage -> 0=ja 1=nein
  local a; read -r -p "$1 [j/n] " a; [[ "$a" =~ ^[jJyY] ]]
}

if [[ -z "$WITH_AI" ]]; then
  if $ASSUME_YES; then die "Mit -y muss --mit-ki oder --ohne-ki angegeben werden."; fi
  if ask_yes_no "KI-Komponenten (Ollama, Modelle, Chatbot, Simulation) installieren?"; then WITH_AI=1; else WITH_AI=0; fi
fi
if [[ -z "$WITH_GEO" ]]; then
  if [[ "$WITH_AI" == 1 ]]; then WITH_GEO=1
  elif $ASSUME_YES; then WITH_GEO=0
  elif ask_yes_no "PostGIS + OSM-Adressen + Einzugsgebiete (Lagekarte-Layer) installieren?"; then WITH_GEO=1
  else WITH_GEO=0; fi
fi
[[ "$WITH_AI" == 1 && "$WITH_GEO" == 0 ]] && warn "KI ohne Geo-DB: Geo-Fragen im Chat sind dann nicht möglich."

info "Installation: KI=$WITH_AI  Geo=$WITH_GEO  Hydro=$WITH_HYDRO  Domain=${DOMAIN:-(keine)}"

# ------------------------------------------------------------- 1. Pakete --
install_base() {
  info "Systempakete installieren ..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q git curl ca-certificates gnupg build-essential openssl jq unzip gdal-bin \
    nginx certbot python3-certbot-nginx ufw \
    libreoffice-writer fonts-dejavu fonts-liberation \
    postgresql postgresql-contrib \
    libnss3 libatk-bridge2.0-0t64 libxkbcommon0 libgbm1 libasound2t64 libxcomposite1 \
    libxdamage1 libxrandr2 libpango-1.0-0 libcups2t64 libdrm2 \
    pciutils sudo
  ok "Systempakete installiert"
}

install_node() {
  if command -v node >/dev/null && [[ "$(node -p 'process.versions.node.split(".")[0]')" -ge "$NODE_MAJOR" ]]; then
    ok "Node.js $(node --version) vorhanden"; return
  fi
  info "Node.js ${NODE_MAJOR} LTS installieren ..."
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y -q nodejs
  ok "Node.js $(node --version)"
}

# ------------------------------------------------- 2. Benutzer + Repository --
# Liefert die Clone-URL mit Token (nur für github.com-HTTPS-URLs ohne eigene Zugangsdaten)
auth_repo_url() {
  if [[ -n "$GH_TOKEN" && "$REPO_URL" =~ ^https://github\.com/ ]]; then
    echo "https://x-access-token:${GH_TOKEN}@${REPO_URL#https://}"
  else
    echo "$REPO_URL"
  fi
}

ensure_repo_access() {
  # Ohne Zugangsdaten prüfen; schlägt das fehl (privates Repo), Token verlangen
  if GIT_TERMINAL_PROMPT=0 git ls-remote --heads "$(auth_repo_url)" "$BRANCH" >/dev/null 2>&1; then
    return
  fi
  if [[ -z "$GH_TOKEN" ]] && ! $ASSUME_YES; then
    warn "Repository nicht ohne Zugangsdaten erreichbar (privat)."
    read -r -s -p "GitHub-Token (Eingabe unsichtbar): " GH_TOKEN; echo
  fi
  GIT_TERMINAL_PROMPT=0 git ls-remote --heads "$(auth_repo_url)" "$BRANCH" >/dev/null 2>&1 \
    || die "Kein Zugriff auf $REPO_URL (Branch $BRANCH). Token/Branch prüfen (siehe docs/INSTALLATION.md, Abschnitt 1)."
}

setup_user() {
  # Normaler Benutzer mit sudo-Rechten – so erwartet es deploy.sh (sudo für nginx/chown,
  # systemctl restart per polkit). Ein Systembenutzer ohne Passwort könnte keine Updates einspielen.
  if ! id "$APP_USER" >/dev/null 2>&1; then
    adduser --disabled-password --gecos "ESAS/EINFO" "$APP_USER"
    ok "Benutzer $APP_USER angelegt"
  fi
  usermod -aG sudo "$APP_USER"
  if passwd -S "$APP_USER" 2>/dev/null | awk '{print $2}' | grep -qE '^(L|NP)$'; then
    if $ASSUME_YES; then
      warn "Benutzer $APP_USER hat noch kein Passwort – vor dem ersten Update setzen: sudo passwd $APP_USER"
    else
      info "Passwort für $APP_USER festlegen (wird für Updates mit deploy.sh benötigt):"
      passwd "$APP_USER"
    fi
  fi
}

setup_app() {
  setup_user
  if [[ ! -d "$APP_DIR/.git" ]]; then
    ensure_repo_access
    info "Repository klonen ($BRANCH) ..."
    as_app "GIT_TERMINAL_PROMPT=0 git clone --branch '$BRANCH' '$(auth_repo_url)' '$APP_DIR'"
    # Token nicht in .git/config liegen lassen – deploy.sh setzt ihn aus deploy.conf (chmod 600)
    as_app "git -C '$APP_DIR' remote set-url origin '$REPO_URL'"
  else
    ok "Repository vorhanden: $APP_DIR (Update später mit script/deploy.sh)"
  fi
  info "Abhängigkeiten installieren und Client bauen ..."
  as_app "cd '$APP_DIR' && npm ci --workspaces --no-audit --no-fund && npm run build"
  ok "Server + Client gebaut"
}

# ------------------------------------------------------------- 3. .env --
set_env() {  # $1=KEY $2=VALUE  (setzt oder ergänzt in server/.env)
  local f="$APP_DIR/server/.env"
  if grep -qE "^#?\s*$1=" "$f"; then
    sed -i -E "s|^#?\s*$1=.*|$1=$2|" "$f"
  else
    echo "$1=$2" >> "$f"
  fi
}

setup_env() {
  local f="$APP_DIR/server/.env"
  if [[ ! -f "$f" ]]; then
    cp "$APP_DIR/script/dot.env.linux" "$f"
    ok "server/.env aus Vorlage erstellt"
  fi
  set_env PORT "$APP_PORT"
  set_env DATA_DIR "$APP_DIR/server/data"
  set_env EINFO_AI_ENABLED "$WITH_AI"
  [[ -n "$DOMAIN" ]] && set_env KANBAN_COOKIE_SECURE 1
  chown "$APP_USER:$APP_USER" "$f"; chmod 600 "$f"
  ok "server/.env: PORT=$APP_PORT, EINFO_AI_ENABLED=$WITH_AI"
}

# ------------------------------------------------- 4. PostgreSQL (Kontakte) --
setup_postgres() {
  systemctl enable --now postgresql
  local pass_file="$APP_HOME/.einfo_db_pass"
  local pass
  if [[ -s "$pass_file" ]]; then
    pass="$(cat "$pass_file")"
  else
    pass="$(openssl rand -hex 24)"
    echo -n "$pass" > "$pass_file"
    chown "$APP_USER:$APP_USER" "$pass_file"; chmod 600 "$pass_file"
  fi
  sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" | grep -q 1 \
    || sudo -u postgres psql -c "CREATE ROLE ${DB_USER} WITH LOGIN PASSWORD '${pass}';"
  sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1 \
    || sudo -u postgres psql -c "CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};"

  # Verbindung für Server (Kontakte, Hydro) und Chatbot (Geo): server/data/conf/postgis.json
  local conf="$APP_DIR/server/data/conf/postgis.json"
  if [[ ! -f "$conf" ]]; then
    mkdir -p "$(dirname "$conf")"
    jq -n --arg p "$pass" --arg d "$DB_NAME" --arg u "$DB_USER" \
      '{host:"127.0.0.1", port:5432, database:$d, user:$u, password:$p, schema:"public", sslMode:"disabled"}' > "$conf"
    chown "$APP_USER:$APP_USER" "$conf"; chmod 600 "$conf"
    ok "PostgreSQL-Verbindung in server/data/conf/postgis.json eingetragen"
  else
    ok "postgis.json vorhanden – nicht verändert"
  fi
  DB_PASS="$pass"
}

# ------------------------------------------- 5. Geo: PostGIS, OSM, Hydro --
setup_geo() {
  local pipe="$APP_DIR/feldkirchen-adressen/postgis_pipeline"
  local pbf="$PBF_PATH"
  if [[ -z "$pbf" ]]; then
    pbf="$pipe/tmp/kaernten-latest.osm.pbf"
    if [[ ! -s "$pbf" ]]; then
      info "OSM-Daten Kärnten herunterladen ..."
      mkdir -p "$pipe/tmp"
      curl -fL --retry 2 -o "$pbf" "$PBF_URL"
    fi
  fi
  info "PostGIS-Pipeline (Import dauert 5–15 min) ..."
  if (cd "$pipe" && EINFO_DB_PASS="$DB_PASS" EINFO_DB_NAME="$DB_NAME" EINFO_DB_USER="$DB_USER" \
        WITH_HYDRO="$WITH_HYDRO" bash ./run_all.sh --pbf "$pbf"); then
    GEO_STATUS="installiert"
  else
    GEO_STATUS="FEHLER – Pipeline abgebrochen (Log oben prüfen, Kernsystem läuft trotzdem)"
    warn "PostGIS-Pipeline mit Fehler beendet."
  fi
  # Tatsächlichen Stand prüfen statt nur den Exit-Code zu melden
  if [[ "$WITH_HYDRO" == 1 ]]; then
    if PGPASSWORD="$DB_PASS" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -Atc \
         "SELECT count(*) > 0 FROM einfo.hydro_basins" 2>/dev/null | grep -q t; then
      HYDRO_STATUS="geladen"
    else
      HYDRO_STATUS="FEHLT – Lagekarte-Layer/KI-Einzugsgebiete nicht verfügbar"
      warn "Einzugsgebiete nicht geladen (Download/Spaltennamen prüfen, siehe docs/INSTALLATION.md)."
    fi
  fi
  chown -R "$APP_USER:$APP_USER" "$pipe"
}

# ------------------------------------------------------------- 6. KI --
setup_ai() {
  if lspci 2>/dev/null | grep -qi nvidia; then
    if ! command -v nvidia-smi >/dev/null; then
      info "NVIDIA-Treiber installieren (Neustart danach nötig) ..."
      apt-get install -y -q ubuntu-drivers-common
      ubuntu-drivers install || warn "Treiberinstallation fehlgeschlagen – Ollama läuft dann auf CPU"
      NEED_REBOOT=true
    fi
  else
    warn "Keine NVIDIA-GPU erkannt – KI läuft auf CPU (sehr langsam)"
  fi

  if ! command -v ollama >/dev/null; then
    info "Ollama installieren ..."
    curl -fsSL https://ollama.com/install.sh | sh
  fi
  # Ollama nur lokal erreichbar; Chat- und Simulationsmodell dürfen gleichzeitig geladen sein
  mkdir -p /etc/systemd/system/ollama.service.d
  cat > /etc/systemd/system/ollama.service.d/einfo.conf <<EOF
[Service]
Environment=OLLAMA_HOST=127.0.0.1:11434
Environment=OLLAMA_MAX_LOADED_MODELS=2
Environment=OLLAMA_KEEP_ALIVE=30m
EOF
  systemctl daemon-reload
  systemctl enable --now ollama
  sleep 3

  info "Modelle laden (mehrere GB) ..."
  ollama pull "$EMBED_MODEL"
  ollama pull "$CHAT_MODEL"
  # Simulationsmodelle (einfo-balanced / einfo-analysis auf Basis qwen2.5:14b)
  bash "$APP_DIR/chatbot/setup_kanban_models.sh" || warn "setup_kanban_models.sh fehlgeschlagen – Simulation prüfen"

  # Gewähltes Chat-Modell in der Task-Konfiguration eintragen (Chat + Situationsfragen;
  # die Simulation bleibt unverändert). numGpu null = Ollama verteilt selbst.
  # Ziel ist die LOKALE, nicht eingecheckte task-config.local.json -> überlebt deploy.sh
  # (die eingecheckte task-config.json würde beim git pull zurückgesetzt).
  local tdir="$APP_DIR/chatbot/server/data"
  local tlocal="$tdir/task-config.local.json"
  local tbase="$tdir/task-config.json"
  [[ -f "$tlocal" ]] && tbase="$tlocal"
  if [[ -f "$tbase" ]]; then
    local tmp; tmp="$(mktemp)"
    jq --arg m "$CHAT_MODEL" '
      .tasks.chat = ((.tasks.chat // {}) + {model:$m, numGpu:null})
      | .tasks["situation-question"] = ((.tasks["situation-question"] // {}) + {model:$m, numGpu:null})
    ' "$tbase" > "$tmp" && mv "$tmp" "$tlocal"
    chown "$APP_USER:$APP_USER" "$tlocal"
    ok "Chat-Modell $CHAT_MODEL in task-config.local.json eingetragen"
  fi

  info "RAG-Index aufbauen ..."
  as_app "cd '$APP_DIR/chatbot' && npm run build-index" || warn "RAG-Index konnte nicht gebaut werden"
}

# ------------------------------------------------------- 7. systemd --
setup_service() {
  cat > /etc/systemd/system/kanban-server.service <<EOF
[Unit]
Description=ESAS/EINFO Server
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}/server
EnvironmentFile=${APP_DIR}/server/.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/node ${APP_DIR}/server/server.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
EOF
  # WMS-Dienst (volle Variante wms-board.mjs, Port WMS_PORT=8090). Die Lagekarte bindet
  # Einsätze/Fahrzeuge über /api/wms ein; server.js leitet nur dorthin weiter.
  # Die Lite-Variante beantwortet GetMap nicht und reicht für die Lagekarte NICHT.
  cat > /etc/systemd/system/kanban-wms.service <<EOF
[Unit]
Description=ESAS/EINFO WMS (Einsätze/Fahrzeuge für die Lagekarte)
After=network-online.target kanban-server.service
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}/server
EnvironmentFile=${APP_DIR}/server/.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/node ${APP_DIR}/server/wms-board.mjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --now kanban-server
  systemctl enable --now kanban-wms
  ok "Dienste kanban-server (Port $APP_PORT) und kanban-wms (Port 8090) aktiv"

  # deploy.conf für spätere Updates
  if [[ ! -f "$APP_HOME/deploy.conf" ]]; then
    sed -e "s|^GIT_REPO_URL=.*|GIT_REPO_URL=\"$(auth_repo_url)\"|" \
        -e "s|^GIT_BRANCH=.*|GIT_BRANCH=\"$BRANCH\"|" \
        -e "s|^PORT=.*|PORT=\"$APP_PORT\"|" \
        "$APP_DIR/script/deploy.conf.example" > "$APP_HOME/deploy.conf"
    chown "$APP_USER:$APP_USER" "$APP_HOME/deploy.conf"; chmod 600 "$APP_HOME/deploy.conf"
  fi
}

# ------------------------------------------------- 8. nginx + Firewall --
# Ältere Installationen proxyten auf Port 4000 – Upstream auf APP_PORT angleichen,
# sonst liefert nginx 502, obwohl Konfiguration und Zertifikat gültig sind.
reconcile_upstream() {
  local conf="$1"
  [[ -f "$conf" ]] || return 0
  if grep -qE 'proxy_pass http://127\.0\.0\.1:[0-9]+' "$conf" \
     && ! grep -qE "proxy_pass http://127\.0\.0\.1:${APP_PORT}[;/]" "$conf"; then
    cp "$conf" "${conf}.bak-$(date +%Y%m%d%H%M%S)"
    sed -i -E "s#proxy_pass http://127\.0\.0\.1:(4000|4040)([;/])#proxy_pass http://127.0.0.1:${APP_PORT}\2#g" "$conf"
    if nginx -t >/dev/null 2>&1; then
      systemctl reload nginx
      ok "nginx-Upstream auf Port ${APP_PORT} angeglichen"
    else
      warn "nginx-Konfiguration nach Anpassung ungültig – bitte prüfen: sudo nginx -t"
    fi
  fi
}

# HTTPS gilt nur als eingerichtet, wenn die Konfiguration existiert, nginx sie akzeptiert
# und alle darin genannten Zertifikatsdateien vorhanden sind (ein früher gescheiterter
# Domain-Lauf kann eine Konfiguration ohne gültiges Zertifikat hinterlassen).
https_proxy_ok() {
  local conf="$1" cert
  [[ -f "$conf" ]] || return 1
  nginx -t >/dev/null 2>&1 || return 1
  local found=0
  while read -r cert; do
    [[ -n "$cert" ]] || continue
    found=1
    [[ -f "$cert" ]] || return 1
  done < <(sed -nE 's/^\s*ssl_certificate(_key)?\s+([^;]+);.*/\2/p' "$conf")
  [[ $found -eq 1 ]] && systemctl is-active --quiet nginx || return 1
  # Upstream muss tatsächlich antworten (sonst 502 trotz gültiger Konfiguration)
  curl -fsS -o /dev/null --max-time 5 "http://127.0.0.1:${APP_PORT}/api/chatbot/available"
}

setup_web() {
  ufw allow OpenSSH >/dev/null; ufw allow 'Nginx Full' >/dev/null; ufw --force enable >/dev/null
  local nginx_conf="/etc/nginx/sites-enabled/einsatz.conf"
  reconcile_upstream "$nginx_conf"
  if [[ -z "$DOMAIN" ]] && https_proxy_ok "$nginx_conf"; then
    # Erneuter Lauf (z. B. KI nachrüsten) auf einer funktionierenden HTTPS-Installation:
    # Port $APP_PORT NICHT öffnen, Zertifikat/Konfiguration unverändert lassen.
    ok "HTTPS-Proxy aktiv ($nginx_conf) – keine Änderung an Firewall/SSL"
    return
  fi
  if [[ -z "$DOMAIN" ]]; then
    # Ohne Domain kein nginx-Proxy: Server direkt im LAN über Port $APP_PORT erreichbar machen
    ufw allow "${APP_PORT}/tcp" >/dev/null
    # Secure-Cookies (von einem früheren Domain-Lauf) würden über HTTP verworfen -> Login unmöglich
    if grep -qE '^KANBAN_COOKIE_SECURE=1' "$APP_DIR/server/.env"; then
      set_env KANBAN_COOKIE_SECURE 0
      systemctl restart kanban-server
      warn "KANBAN_COOKIE_SECURE auf 0 gesetzt (Betrieb über HTTP)."
    fi
    warn "Keine Domain angegeben – Zugriff per http://<server-ip>:${APP_PORT} (Port in ufw freigegeben)."
    warn "HTTPS später: NGINX_DOMAIN=<domain> bash script/deploy.sh -s -n -x, danach: sudo ufw delete allow ${APP_PORT}/tcp"
    return
  fi
  if [[ ! -d "/etc/letsencrypt/live/$DOMAIN" ]]; then
    certbot certonly --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email \
      || warn "Zertifikat konnte nicht erstellt werden (DNS/Port 80 prüfen)"
  fi
  # deploy.sh -x schreibt nach /etc/nginx (braucht root). -s = kein git pull, -n = kein Build.
  (cd "$APP_DIR" && NGINX_DOMAIN="$DOMAIN" NGINX_CONF_PATH="/etc/nginx/sites-enabled/einsatz.conf" \
     bash script/deploy.sh -s -n -x) || warn "nginx-Setup prüfen: sudo nginx -t"
  chown -R "$APP_USER:$APP_USER" "$APP_DIR"   # deploy.sh lief als root (npm ci)
}

# -------------------------------------------------------------- Ablauf --
NEED_REBOOT=false
DB_PASS=""
GEO_STATUS="nicht installiert (Kontakte laufen mit PostgreSQL)"
HYDRO_STATUS="nicht geladen"
install_base
install_node
setup_app
setup_env
setup_postgres
[[ "$WITH_GEO" == 1 ]] && setup_geo
[[ "$WITH_AI" == 1 ]] && setup_ai
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
setup_service
setup_web

echo ""
ok "Installation abgeschlossen."
echo "  KI:            $([[ $WITH_AI == 1 ]] && echo "installiert (Chatbot im Admin-Panel starten)" || echo "deaktiviert (EINFO_AI_ENABLED=0)")"
echo "  Geo/PostGIS:   $GEO_STATUS"
echo "  Einzugsgebiete: $HYDRO_STATUS"
echo "  Ersteinrichtung: https://${DOMAIN:-<server>}/user-firststart"
echo "  DB-Passwort:     $APP_HOME/.einfo_db_pass"
[[ "$WITH_AI" == 1 ]] && echo "  Websuche (optional): server/data/conf/web_sources.json -> enabled:true + ollamaApiKey"
echo "  Aufräumen:       ein temporärer Checkout (z. B. /tmp/einfo) enthält den Token -> rm -rf /tmp/einfo"
echo "  Nächste Schritte: docs/INSTALLATION.md, Abschnitt 5 und 6"
$NEED_REBOOT && warn "NVIDIA-Treiber installiert – bitte jetzt neu starten: sudo reboot"
exit 0
