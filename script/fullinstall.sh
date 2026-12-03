#!/usr/bin/env bash
#===============================================================================
# ESAS/EINFO – Vollinstallation auf frischem Ubuntu 24.04 LTS
#
# Anleitung: docs/INSTALLATION.md (leeres Ubuntu Server 24.04 LTS)
#
# Aufruf (als root, Repository ist privat -> GitHub-Token als Datei, Rechte 600):
#   sudo bash fullinstall.sh --token-file /tmp/gh_token --mit-ki  [--domain einsatz.bfkdo-fe.at]
#   sudo bash fullinstall.sh --token-file /tmp/gh_token --ohne-ki [--domain einsatz.bfkdo-fe.at]
#   Ohne --mit-ki/--ohne-ki wird interaktiv gefragt.
#
# Komponenten:
#   Immer (Kernsystem, auch OHNE KI vollständig lauffähig):
#     Node.js, nginx, LibreOffice, Puppeteer-Abhängigkeiten, Git, Server+Client,
#     CUPS (Druck: Serverdruck, Auto-Druck, Zeilendrucker), openssh-client (externe Sicherung),
#     ffmpeg (Audiodateien -> Text, sobald Whisper installiert ist),
#     systemd-Dienste kanban-server + kanban-wms (Lagekarte),
#     PostgreSQL (Pflicht für das Modul "Kontakte"!)
#   --mit-geo  (Standard bei --mit-ki): PostGIS + OSM-Import (Adressen/POI) -> Geo-Abfragen
#   Einzugsgebiete (INSPIRE, Standard: immer, auch OHNE KI/Geo): PostGIS + Gewässer/
#              Einzugsgebiete -> Lagekarte-Layer + Gewässersuche. Abwählen: --ohne-hydro,
#              nachrüsten/neu laden: --nur-hydro
#   --mit-ki:  NVIDIA-Treiber, Ollama, Modelle, RAG-Index, KI-Chatbot
#   --ohne-ki: setzt EINFO_AI_ENABLED=0 -> keine KI-Prozesse, KI-Funktionen ausgeblendet
#   --mit-whisper (optional, unabhängig von der KI): whisper.cpp für die Spracheingabe (Diktat im
#              Protokoll); Dienst im Adminpanel an/aus, Freigabe je Rolle. Nachrüsten: --nur-whisper
#
# Das Skript ist wiederholbar (idempotent): vorhandene Konfigurationen werden
# nicht überschrieben.
#===============================================================================
set -euo pipefail
# psql nie interaktiv blättern lassen (sonst wartet die Installation auf "q", z. B. bei breiter
# Ausgabe von SELECT version()). Für sudo -u postgres zusätzlich -P pager=off, da sudo die Umgebung leert.
export PAGER=cat PSQL_PAGER=cat

# ------------------------------------------------------------------ Defaults --
APP_USER="bfkdo"
APP_HOME="/home/${APP_USER}"
APP_DIR="${APP_HOME}/kanban"
REPO_URL="https://github.com/IVOBLA/EINFO.git"
# Das Repository ist privat: GitHub-Token (fine-grained, nur "Contents: Read" für IVOBLA/EINFO).
# Übergabe bevorzugt per Datei (--token-file): steht nicht in History/Prozessliste und hängt nicht
# davon ab, ob sudo Umgebungsvariablen weiterreicht (sudo-rs < 0.2.7 kann kein --preserve-env=VAR).
# GH_TOKEN aus der Umgebung wird weiter unterstützt.
GH_TOKEN="${GH_TOKEN:-}"
TOKEN_FILE=""
BRANCH="main"
DOMAIN=""
LAN_CIDRS=""          # ohne Domain: Netze, die Port APP_PORT erreichen dürfen (Standard: private Netze der Schnittstellen)
NODE_MAJOR="22"                 # Node 20 ist seit 04/2026 End-of-Life
APP_PORT="4040"
WITH_AI=""                      # "1" | "0" | "" (fragen)
WITH_GEO=""                     # "1" | "0" | "" (= wie WITH_AI)
WITH_HYDRO="1"
PBF_PATH=""
# Geofabrik bietet für Österreich KEINE Bundesländer-Extrakte an (kaernten-latest.osm.pbf -> 404).
# Deshalb Österreich laden (~800 MB) und Kärnten per osmium ausschneiden.
PBF_URL="https://download.geofabrik.de/europe/austria-latest.osm.pbf"
PBF_BBOX="12.6,46.36,15.2,47.18"   # nur Rückfall, falls die Landesgrenze nicht gefunden wird (wie HYDRO_BBOX)
# KI-Modelle: werden passend zur Hardware über ein KI-Profil gewählt (siehe ki_profile_models).
# --chat-model / --sim-model überschreiben einzelne Modelle des Profils.
KI_PROFIL="auto"                # auto | gpu | gpu-klein | cpu | cpu-klein | minimal
CHAT_MODEL=""
SIM_MODEL=""
SUMMARY_MODEL=""
EMBED_MODEL="mxbai-embed-large"
ONLY_MODELS=false               # --nur-modelle: nur KI-Profil/Modelle neu wählen
WITH_WHISPER=""                 # "1" | "0" | "" (fragen) – Spracheingabe (whisper.cpp), unabhängig von der KI
WHISPER_MODEL="small"
WHISPER_ALL_MODELS=true         # Standard: alle mehrsprachigen Whisper-Modelle laden (~11 GB), im Adminpanel wählbar
ONLY_WHISPER=false              # --nur-whisper: nur Whisper nachrüsten
ONLY_HYDRO=false                # --nur-hydro: nur Einzugsgebiete nachrüsten / neu laden
ASSUME_YES=false
RESTORE_OPERATOR_FILE=""
ONLY_RESTORE_OPERATOR=false
RESTORE_OPERATOR_OFF=false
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
  --mit-geo | --ohne-geo   PostGIS + OSM-Adressen/POI (Standard: wie KI-Auswahl)
  --ohne-hydro             Einzugsgebiete nicht laden (Standard: laden, auch ohne KI/Geo)
  --nur-hydro              Einzugsgebiete nachrüsten bzw. neu laden (bestehende Installation)
  --pbf PFAD               vorhandene OSM-PBF-Datei verwenden (sonst Download Österreich, Kärnten wird ausgeschnitten)
  --domain NAME            nginx + Let's-Encrypt für diese Domain einrichten
  --lan CIDR[,CIDR]        ohne Domain: nur diese Netze dürfen Port 4040 erreichen
                           (Standard: private Netze der Netzwerkschnittstellen)
  --repo URL / --branch B  Quelle des Repositorys
  --token-file DATEI       GitHub-Token aus Datei lesen (empfohlen, z. B. /tmp/gh_token, Rechte 600)
  --token TOKEN            GitHub-Token direkt (nicht empfohlen: steht in der Prozessliste)
  --ki-profil NAME         auto (Standard) | gpu | gpu-klein | cpu | cpu-klein | minimal
                           auto = nach erkannter Hardware; ohne Angabe wird interaktiv gefragt
  --chat-model NAME        Chat-Modell des Profils überschreiben (z. B. gemma4:12b)
  --sim-model NAME         Basismodell für Simulation/Lageanalyse überschreiben (z. B. qwen2.5:7b)
  --nur-modelle            nur KI-Profil/Modelle neu wählen (bestehende Installation)
  --mit-whisper | --ohne-whisper   Spracheingabe (whisper.cpp, CPU) installieren oder nicht
  --whisper-model NAME     nur dieses Whisper-Modell laden statt aller (tiny | base | small | medium ...)
  --nur-whisper            Whisper nachrüsten (bestehende Installation)
  --restore-operator-file DATEI   autorisierten DB-Restore-Operator aus root-geschütztem JSON konfigurieren
  --nur-restore-operator          nur Restore-Operator für bestehende Installation konfigurieren
  --restore-operator-off          mit --nur-restore-operator: verwalteten Operator wieder deaktivieren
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
    --lan)         LAN_CIDRS="$2"; shift 2 ;;
    --repo)        REPO_URL="$2"; shift 2 ;;
    --token)       GH_TOKEN="$2"; shift 2 ;;
    --token-file)  TOKEN_FILE="$2"; shift 2 ;;
    --branch)      BRANCH="$2"; shift 2 ;;
    --chat-model)  CHAT_MODEL="$2"; shift 2 ;;
    --sim-model)   SIM_MODEL="$2"; shift 2 ;;
    --ki-profil)   KI_PROFIL="$2"; shift 2 ;;
    --nur-modelle) ONLY_MODELS=true; WITH_AI=1; shift ;;
    --mit-whisper) WITH_WHISPER=1; shift ;;
    --ohne-whisper) WITH_WHISPER=0; shift ;;
    --whisper-model) WHISPER_MODEL="$2"; WHISPER_ALL_MODELS=false; shift 2 ;;
    --nur-whisper) ONLY_WHISPER=true; WITH_WHISPER=1; shift ;;
    --nur-hydro)   ONLY_HYDRO=true; WITH_HYDRO=1; shift ;;
    --restore-operator-file) RESTORE_OPERATOR_FILE="${2:?Operator-Datei fehlt}"; shift 2 ;;
    --nur-restore-operator) ONLY_RESTORE_OPERATOR=true; shift ;;
    --restore-operator-off) RESTORE_OPERATOR_OFF=true; shift ;;
    -y|--yes)      ASSUME_YES=true; shift ;;
    -h|--help)     usage; exit 0 ;;
    *)             die "Unbekannte Option: $1 (siehe --help)" ;;
  esac
done

[[ $EUID -eq 0 ]] || die "Bitte als root ausführen: sudo bash $0 ..."
# --nur-hydro: keine Rückfragen zu KI/Geo/Whisper (werden nicht angefasst)
if $ONLY_HYDRO; then WITH_AI="${WITH_AI:-0}"; WITH_GEO="${WITH_GEO:-0}"; WITH_WHISPER="${WITH_WHISPER:-0}"; fi
if $ONLY_RESTORE_OPERATOR; then
  if $ONLY_HYDRO || $ONLY_MODELS || $ONLY_WHISPER; then die "Restore-Operator-Nachrüstung nicht mit anderen Nachrüstmodi kombinieren"; fi
  WITH_AI=0; WITH_GEO=0; WITH_WHISPER=0
  if [[ -z "$RESTORE_OPERATOR_FILE" ]] && ! $RESTORE_OPERATOR_OFF; then die "--restore-operator-file DATEI oder --restore-operator-off benötigt"; fi
elif $RESTORE_OPERATOR_OFF; then
  die "--restore-operator-off benötigt --nur-restore-operator"
elif [[ -n "$RESTORE_OPERATOR_FILE" ]] && { $ONLY_HYDRO || $ONLY_MODELS || $ONLY_WHISPER; }; then
  die "Restore-Operator-Nachrüstung nicht mit anderen Nachrüstmodi kombinieren"
fi
if $RESTORE_OPERATOR_OFF && [[ -n "$RESTORE_OPERATOR_FILE" ]]; then die "Operator-Datei und Deaktivierung schließen einander aus"; fi
if [[ -n "$TOKEN_FILE" ]]; then
  [[ -r "$TOKEN_FILE" ]] || die "Token-Datei nicht lesbar: $TOKEN_FILE"
  # erste Zeile, ohne Leerzeichen/CR (z. B. aus Windows-Editor kopiert)
  GH_TOKEN="$(head -n 1 "$TOKEN_FILE" | tr -d '[:space:]')"
  [[ -n "$GH_TOKEN" ]] || die "Token-Datei ist leer: $TOKEN_FILE"
fi
. /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || warn "Getestet für Ubuntu 24.04 – erkannt: ${PRETTY_NAME:-unbekannt}"

ask_yes_no() {  # $1=Frage -> 0=ja 1=nein
  local a; read -r -p "$1 [j/n] " a; [[ "$a" =~ ^[jJyY] ]]
}

# ------------------------------------------------------ Hardware & KI-Profil --
detect_hardware() {
  RAM_GB="$(awk '/MemTotal/ {printf "%d", $2/1024/1024 + 0.5}' /proc/meminfo)"
  CPU_CORES="$(nproc)"
  DISK_FREE_GB="$(df -BG --output=avail /home 2>/dev/null | tail -1 | tr -dc '0-9')"
  GPU_NAME=""; VRAM_GB=0; VRAM_KNOWN=false
  if command -v lspci >/dev/null; then
    # ohne NVIDIA liefert grep Status 1 -> unter set -e/pipefail nicht abbrechen
    GPU_NAME="$(lspci 2>/dev/null | grep -iE 'vga|3d|display' | grep -i nvidia | head -1 | sed -E 's/^[^:]+: //' || true)"
  fi
  if [[ -n "$GPU_NAME" ]] && command -v nvidia-smi >/dev/null \
     && nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits >/dev/null 2>&1; then
    VRAM_GB="$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits | head -1 | awk '{printf "%d", $1/1024 + 0.5}')"
    VRAM_KNOWN=true
  fi
}

# Empfehlung: NVIDIA mit >= 8 GB VRAM und >= 32 GB RAM -> gpu (Referenz: NUC, RTX 4070 8 GB)
recommend_profile() {
  if [[ -n "$GPU_NAME" ]]; then
    if { ! $VRAM_KNOWN || [[ $VRAM_GB -ge 8 ]]; } && [[ $RAM_GB -ge 30 ]]; then echo gpu; else echo gpu-klein; fi
  elif [[ $RAM_GB -ge 30 ]]; then echo cpu
  elif [[ $RAM_GB -ge 15 ]]; then echo cpu-klein
  else echo minimal; fi
}

# Setzt CHAT/SIM/SUMMARY-Modell, Mindest-RAM, Download-Größe und Ollama-Parallelität je Profil.
# Gemma 4 26B ist ein MoE-Modell (nur ~4B Parameter je Token aktiv) und läuft deshalb auch
# ohne GPU noch brauchbar, braucht aber ~18 GB RAM.
ki_profile_models() {
  case "$1" in
    gpu)       P_CHAT="gemma4:26b"; P_SIM="qwen2.5:14b"; P_SUMMARY="llama3.1:8b"; P_MIN_RAM=30; P_DL=40; P_LOADED=2
               P_DESC="NVIDIA ≥ 8 GB VRAM, ≥ 32 GB RAM (Referenz-NUC)" ;;
    gpu-klein) P_CHAT="gemma4:12b"; P_SIM="qwen2.5:7b";  P_SUMMARY="llama3.1:8b"; P_MIN_RAM=15; P_DL=25; P_LOADED=1
               P_DESC="NVIDIA mit wenig VRAM oder 16–31 GB RAM" ;;
    cpu)       P_CHAT="gemma4:26b"; P_SIM="qwen2.5:7b";  P_SUMMARY="";            P_MIN_RAM=30; P_DL=25; P_LOADED=1
               P_DESC="ohne GPU, ≥ 32 GB RAM (langsamer, Antworten 1–3 min)" ;;
    cpu-klein) P_CHAT="gemma4:e4b"; P_SIM="qwen2.5:7b";  P_SUMMARY="";            P_MIN_RAM=15; P_DL=16; P_LOADED=1
               P_DESC="ohne GPU, 16–31 GB RAM (einfachere Antworten, langsam)" ;;
    minimal)   P_CHAT="gemma4:e2b"; P_SIM="qwen2.5:3b";  P_SUMMARY="";            P_MIN_RAM=8;  P_DL=11; P_LOADED=1
               P_DESC="< 16 GB RAM – nur zum Testen, Simulation unzuverlässig" ;;
    *) return 1 ;;
  esac
}

choose_ki_profile() {
  detect_hardware
  local rec; rec="$(recommend_profile)"
  echo ""
  info "Erkannte Hardware: ${RAM_GB} GB RAM, ${CPU_CORES} CPU-Kerne, ${DISK_FREE_GB:-?} GB frei unter /home"
  if [[ -n "$GPU_NAME" ]]; then
    info "GPU: $GPU_NAME ($($VRAM_KNOWN && echo "${VRAM_GB} GB VRAM" || echo "VRAM unbekannt – Treiber noch nicht geladen"))"
  else
    info "GPU: keine NVIDIA-GPU – KI läuft auf der CPU"
  fi
  if [[ "$KI_PROFIL" == "auto" ]]; then
    if $ASSUME_YES; then
      KI_PROFIL="$rec"
    else
      echo ""
      echo "  KI-Profile (Chat-Modell / Simulation, Mindest-RAM, Download):"
      local p
      for p in gpu gpu-klein cpu cpu-klein minimal; do
        ki_profile_models "$p"
        printf "   %-10s %-12s / %-12s  ≥%2s GB RAM  ~%2s GB  %s%s\n" "$p" "$P_CHAT" "$P_SIM" "$P_MIN_RAM" "$P_DL" "$P_DESC" \
          "$([[ $p == "$rec" ]] && echo '  <- empfohlen')"
      done
      local a; read -r -p "Profil wählen [${rec}]: " a
      KI_PROFIL="${a:-$rec}"
    fi
  fi
  ki_profile_models "$KI_PROFIL" || die "Unbekanntes KI-Profil: $KI_PROFIL (gpu | gpu-klein | cpu | cpu-klein | minimal)"
  CHAT_MODEL="${CHAT_MODEL:-$P_CHAT}"
  SIM_MODEL="${SIM_MODEL:-$P_SIM}"
  SUMMARY_MODEL="$P_SUMMARY"
  OLLAMA_LOADED="$P_LOADED"
  if [[ "$KI_PROFIL" == gpu* && -z "$GPU_NAME" ]]; then
    warn "Profil $KI_PROFIL gewählt, aber keine NVIDIA-GPU erkannt – die Modelle laufen auf der CPU und sind dafür zu groß/langsam."
    $ASSUME_YES || ask_yes_no "Trotzdem fortfahren?" || die "Abgebrochen – für Geräte ohne GPU: --ki-profil cpu oder cpu-klein."
  fi
  if [[ $RAM_GB -lt $P_MIN_RAM ]]; then
    warn "Profil $KI_PROFIL braucht ≥ ${P_MIN_RAM} GB RAM, vorhanden: ${RAM_GB} GB – Modelle können abstürzen oder sehr langsam sein."
    $ASSUME_YES || ask_yes_no "Trotzdem fortfahren?" || die "Abgebrochen – kleineres Profil wählen (--ki-profil)."
  fi
  if [[ -n "${DISK_FREE_GB:-}" && $DISK_FREE_GB -lt $((P_DL + 10)) ]]; then
    warn "Wenig Speicherplatz: ~${P_DL} GB Modelle + Reserve, frei: ${DISK_FREE_GB} GB"
  fi
  ok "KI-Profil: $KI_PROFIL  (Chat: $CHAT_MODEL, Simulation/Analyse: $SIM_MODEL)"
}

if [[ -z "$WITH_AI" ]]; then
  if $ASSUME_YES; then
    # KI ist optional: ohne ausdrückliche Wahl wird das Kernsystem ohne KI installiert
    WITH_AI=0
    info "Keine KI-Option angegeben – Installation OHNE KI (nachrüsten: --mit-ki oder --nur-modelle)."
  else
    detect_hardware
    hint=""
    if [[ $RAM_GB -lt 15 ]]; then hint=" (bei ${RAM_GB} GB RAM nicht empfohlen)"; fi
    if ask_yes_no "KI-Komponenten (Chatbot, Simulation, Lageanalyse) installieren?${hint}"; then WITH_AI=1; else WITH_AI=0; fi
  fi
fi
if [[ "$WITH_AI" == 1 ]]; then
  command -v lspci >/dev/null || { apt-get update -q && apt-get install -y -q pciutils; }
  choose_ki_profile
fi
if [[ -z "$WITH_GEO" ]]; then
  if [[ "$WITH_AI" == 1 ]]; then WITH_GEO=1
  elif $ASSUME_YES; then WITH_GEO=0
  elif ask_yes_no "PostGIS + OSM-Adressen + Einzugsgebiete (Lagekarte-Layer) installieren?"; then WITH_GEO=1
  else
    WITH_GEO=0
    # "Nein" gilt auch für die Einzugsgebiete – außer sie werden hier ausdrücklich gewählt
    # (Einzugsgebiete brauchen nur PostGIS + Gewässerdaten, keine OSM-Adressen).
    if [[ "$WITH_HYDRO" == 1 ]] && ! ask_yes_no "Nur Einzugsgebiete (PostGIS + Gewässerdaten, ohne OSM-Adressen) installieren?"; then
      WITH_HYDRO=0
    fi
  fi
fi
[[ "$WITH_AI" == 1 && "$WITH_GEO" == 0 ]] && warn "KI ohne Geo-DB: Geo-Fragen im Chat sind dann nicht möglich."
if [[ -z "$WITH_WHISPER" ]]; then
  if $ASSUME_YES; then WITH_WHISPER=0
  elif ask_yes_no "Spracheingabe (Whisper, Diktat im Protokoll) installieren? (baut whisper.cpp + alle Modelle, ca. 20 Min., ~12 GB)"; then WITH_WHISPER=1
  else WITH_WHISPER=0; fi
fi

info "Installation: KI=$WITH_AI  Geo=$WITH_GEO  Hydro=$WITH_HYDRO  Whisper=$WITH_WHISPER  Domain=${DOMAIN:-(keine)}"

# ------------------------------------------------------------- 1. Pakete --
install_base() {
  info "Systempakete installieren ..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q git curl ca-certificates gnupg build-essential openssl jq unzip gdal-bin \
    nginx certbot python3-certbot-nginx ufw \
    libreoffice-writer fonts-dejavu fonts-liberation \
    cups cups-client openssh-client ffmpeg \
    postgresql postgresql-contrib \
    libnss3 libatk-bridge2.0-0t64 libxkbcommon0 libgbm1 libasound2t64 libxcomposite1 \
    libxdamage1 libxrandr2 libpango-1.0-0 libcups2t64 libdrm2 \
    pciutils sudo
  # CUPS: lp/lpstat für Serverdruck, Auto-Druck und Zeilendrucker. Lauscht standardmäßig nur auf localhost:631.
  systemctl enable --now cups >/dev/null 2>&1 || warn "CUPS-Dienst konnte nicht gestartet werden – Drucken prüfen"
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

# Git mit Token, ohne ihn in Prozessargumente (ps) oder .git/config zu schreiben.
# Der Token liegt nur in einer Datei im temporären Ordner (700, gehört $1) und wird
# danach gelöscht. Bewusst KEINE Übergabe per Umgebung über "sudo --preserve-env=…":
# sudo-rs (Standard ab Ubuntu 25.10/26.04) reicht solche Variablen je nach Version
# nicht weiter – dann fragt git GitHub ohne Token an ("Kein Zugriff").
# $1 = Benutzer, unter dem git läuft.
git_as_with_token() {
  local run_user="$1"; shift
  local dir rc=0
  dir="$(mktemp -d)"
  chmod 700 "$dir"
  ( umask 077; printf '%s\n' "$GH_TOKEN" > "$dir/token" )
  cat > "$dir/askpass" <<'ASKPASS'
#!/bin/sh
case "$1" in *[Uu]sername*) printf '%s\n' "x-access-token" ;; *) cat "$(dirname "$0")/token" ;; esac
ASKPASS
  chmod 700 "$dir/askpass"
  chown -R "$run_user" "$dir"
  # env setzt die Variablen NACH dem Benutzerwechsel -> unabhängig von sudo/sudo-rs.
  # Die Argumente enthalten nur den Pfad, nicht den Token.
  sudo -u "$run_user" -H env GIT_ASKPASS="$dir/askpass" GIT_TERMINAL_PROMPT=0 \
    git -c credential.helper= "$@" || rc=$?
  rm -rf "$dir"
  return $rc
}

ensure_repo_access() {
  # Ohne Zugangsdaten prüfen; schlägt das fehl (privates Repo), Token verlangen
  if GIT_TERMINAL_PROMPT=0 git -c credential.helper= ls-remote --heads "$REPO_URL" "$BRANCH" >/dev/null 2>&1; then
    return
  fi
  if [[ -z "$GH_TOKEN" ]] && ! $ASSUME_YES; then
    warn "Repository nicht ohne Zugangsdaten erreichbar (privat)."
    read -r -s -p "GitHub-Token (Eingabe unsichtbar): " GH_TOKEN; echo
  fi
  if [[ -z "$GH_TOKEN" ]]; then
    die "Kein GitHub-Token (weder --token-file noch GH_TOKEN; GH_TOKEN gilt nur in der Shell, in der er exportiert wurde, und ältere sudo-rs-Versionen reichen ihn nicht weiter). Token-Datei anlegen und mit --token-file übergeben (docs/INSTALLATION.md, Abschnitt 3.1) oder ohne -y starten – dann fragt das Skript danach."
  fi
  git_as_with_token root ls-remote --heads "$REPO_URL" "$BRANCH" >/dev/null 2>&1 \
    || die "Kein Zugriff auf $REPO_URL (Branch $BRANCH) mit dem angegebenen Token (${#GH_TOKEN} Zeichen). Token abgelaufen, falsch kopiert oder ohne Zugriff auf IVOBLA/EINFO? (docs/INSTALLATION.md, Abschnitt 1)"
}

setup_user() {
  # Normaler Benutzer mit sudo-Rechten – so erwartet es deploy.sh (sudo für nginx/chown,
  # systemctl restart per polkit). Ein Systembenutzer ohne Passwort könnte keine Updates einspielen.
  if ! id "$APP_USER" >/dev/null 2>&1; then
    adduser --disabled-password --gecos "ESAS/EINFO" "$APP_USER"
    ok "Benutzer $APP_USER angelegt"
  fi
  usermod -aG sudo "$APP_USER"
  # lpadmin: Drucker in CUPS einrichten/verwalten (lpadmin, http://localhost:631) ohne root
  getent group lpadmin >/dev/null && usermod -aG lpadmin "$APP_USER"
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
    # URL ohne Token -> .git/config bleibt frei; Token nur in deploy.conf (chmod 600)
    git_as_with_token "$APP_USER" clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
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
  sudo -u postgres psql -P pager=off -tc "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" | grep -q 1 \
    || sudo -u postgres psql -P pager=off -c "CREATE ROLE ${DB_USER} WITH LOGIN PASSWORD '${pass}';"
  sudo -u postgres psql -P pager=off -tc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1 \
    || sudo -u postgres psql -P pager=off -c "CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};"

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

# Separate authorization explicitly provided by the DB administrator. No role DDL,
# no privilege grants, no password in the repository, data backup or command line.
setup_restore_operator() {
  local private_dir=/etc/einfo/restore-operator
  local env_file="$private_dir/operator.env"
  local unit_dir=/etc/systemd/system/kanban-server.service.d
  local dropin="$unit_dir/90-postgres-restore.conf"
  local restore_data_root
  if $RESTORE_OPERATOR_OFF || [[ -n "$RESTORE_OPERATOR_FILE" ]]; then
    # Use the running service's environment and actual path resolver, never an
    # assumed server/data or config from a different installation.
    # shellcheck source=script/restoreOperatorDataRoot.sh
    source "$APP_DIR/script/restoreOperatorDataRoot.sh" || die "Restore-Datenpfad-Helfer fehlt."
    restore_data_root="$(resolve_restore_data_root)" || die "Aktiven Datenpfad von kanban-server nicht eindeutig ermittelbar; Dienst und Konfiguration prüfen, ggf. kontrolliert neu starten."
    [[ ! -e "$restore_data_root/conf/postgres-restore-recovery.json" ]] || die "Restore-Recovery aktiv; zuerst Datenbankzustand prüfen."
  fi
  if $RESTORE_OPERATOR_OFF; then
    rm -f -- "$dropin" "$env_file"
    ok "Vom Fullsetup verwalteter Restore-Operator deaktiviert; DB-Rechte unverändert."
    return
  fi
  if [[ -z "$RESTORE_OPERATOR_FILE" ]]; then
    if [[ -f "$env_file" && -f "$dropin" ]]; then
      info "Vorhandene Restore-Operator-Konfiguration bleibt erhalten; Rechte beim Restore erneut geprüft."
    else
      warn "PostgreSQL-Restore benötigt einen bereits autorisierten separaten Operator (CREATEDB, Eigentümer-/Extension-Rechte)."
      warn "Nachrüstung: sudo bash script/fullinstall.sh --nur-restore-operator --restore-operator-file DATEI"
    fi
    return
  fi
  local source="$RESTORE_OPERATOR_FILE" owner mode tmp tmp_unit source_fd
  [[ -f "$source" && ! -L "$source" ]] || die "Operator-Datei muss eine reguläre Datei sein."
  exec {source_fd}< "$source"
  read -r owner mode < <(stat -Lc '%u %a' "/proc/$$/fd/$source_fd")
  [[ -f "/proc/$$/fd/$source_fd" && "$owner" == 0 && ( "$mode" == 600 || "$mode" == 400 ) ]] || die "Operator-Datei muss root gehören (Modus 400 oder 600)."
  [[ ! -L "$private_dir" && ! -L "$unit_dir" ]] || die "Unsicherer Operator-Konfigurationspfad."
  install -d -o root -g root -m 700 "$private_dir"
  install -d -o root -g root -m 755 "$unit_dir"
  tmp="$(mktemp "$private_dir/operator.XXXXXX")"
  if ! sudo -u "$APP_USER" -H node "$APP_DIR/server/scripts/checkRestoreOperator.mjs" \
      "$restore_data_root/conf/postgis.json" <&"$source_fd" > "$tmp"; then
    exec {source_fd}<&-
    rm -f -- "$tmp"
    die "Restore-Operator nicht übernommen; bestehende Konfiguration unverändert."
  fi
  exec {source_fd}<&-
  tmp_unit="$(mktemp "$unit_dir/.restore.XXXXXX")"
  printf '[Service]\nEnvironmentFile=%s\n' "$env_file" > "$tmp_unit"
  chmod 644 "$tmp_unit"
  mv -fT -- "$tmp" "$env_file"
  mv -fT -- "$tmp_unit" "$dropin"
  ok "Separater PostgreSQL-Restore-Operator geprüft und nur für kanban-server konfiguriert."
}

# Reload unit definitions after the managed drop-in is created or removed.
# Both installation modes must use the same activation sequence.
activate_restore_operator() {
  systemctl daemon-reload || return 1
  systemctl restart kanban-server
}

# ------------------------------------------- 5. Geo: PostGIS, OSM, Hydro --
# Lädt Österreich (Geofabrik) und schneidet Kärnten aus. $1 = tmp-Ordner, $2 = Ziel-PBF.
# Gibt != 0 zurück statt abzubrechen, damit das Kernsystem trotzdem fertig installiert wird.
fetch_kaernten_pbf() {
  local tmp="$1" out="$2" src="$1/austria-latest.osm.pbf"
  mkdir -p "$tmp"
  if [[ ! -s "$src" ]]; then
    info "OSM-Daten Österreich herunterladen (ca. 800 MB) ..."
    # .part: ein abgebrochener Download bleibt nicht als "vorhanden" liegen
    curl -fL --retry 3 -o "$src.part" "$PBF_URL" && mv -f "$src.part" "$src" \
      || { rm -f "$src.part"; warn "Download fehlgeschlagen: $PBF_URL"; return 1; }
  fi
  command -v osmium >/dev/null || apt-get install -y osmium-tool >/dev/null \
    || { warn "osmium-tool konnte nicht installiert werden"; return 1; }
  # Exakte Landesgrenze statt Rechteck: Die Bounding-Box enthält auch Lienz, Murau, Tamsweg …,
  # und die Pipeline importiert alles im PBF ohne Kärnten-Filter (Adressen/Gemeinden).
  # Grenze aus denselben Daten holen (admin_level=4, ISO3166-2=AT-2 bzw. Name "Kärnten…").
  local poly="$tmp/kaernten_grenze.geojson" area_opt
  info "Landesgrenze Kärnten aus den OSM-Daten bestimmen ..."
  if osmium tags-filter "$src" r/admin_level=4 --overwrite -o "$tmp/adm4.osm.pbf" \
     && osmium export "$tmp/adm4.osm.pbf" --geometry-types=polygon --overwrite -o "$tmp/adm4.geojson" \
     && jq -c '{type:"FeatureCollection",features:([.features[]
          | select(.properties.admin_level=="4"
                   and ((.properties["ISO3166-2"] // "") == "AT-2"
                        or ((.properties.name // "") | startswith("Kärnten"))))])[0:1]}' \
          "$tmp/adm4.geojson" > "$poly" \
     && [[ "$(jq '.features | length' "$poly")" == 1 ]]; then
    area_opt=(-p "$poly")
    info "Kärnten ausschneiden (Landesgrenze) ..."
  else
    area_opt=(-b "$PBF_BBOX")
    warn "Landesgrenze Kärnten nicht gefunden – Ausschnitt per Bounding-Box $PBF_BBOX (enthält auch Randgebiete anderer Bundesländer)"
  fi
  rm -f "$tmp/adm4.osm.pbf" "$tmp/adm4.geojson"
  osmium extract "${area_opt[@]}" --strategy=complete_ways --overwrite -f pbf -o "$out.part" "$src" \
    && mv -f "$out.part" "$out" \
    || { rm -f "$out.part"; warn "osmium extract fehlgeschlagen"; return 1; }
  rm -f "$poly"
  rm -f "$src"   # nur der Ausschnitt wird gebraucht (spart ~800 MB)
  ok "OSM-Ausschnitt Kärnten: $(du -h "$out" | cut -f1)"
}

setup_geo() {
  local pipe="$APP_DIR/feldkirchen-adressen/postgis_pipeline"
  local pbf="$PBF_PATH"
  if [[ -z "$pbf" ]]; then
    pbf="$pipe/tmp/kaernten-latest.osm.pbf"
    if [[ ! -s "$pbf" ]] && ! fetch_kaernten_pbf "$pipe/tmp" "$pbf"; then
      GEO_STATUS="FEHLER – OSM-Daten nicht verfügbar (Download/Ausschnitt, Log oben prüfen; Kernsystem läuft trotzdem)"
      warn "OSM-Daten konnten nicht geladen werden – Geo-Import übersprungen. Später: --pbf PFAD"
      chown -R "$APP_USER:$APP_USER" "$pipe"
      # Einzugsgebiete hängen nicht von OSM ab -> trotzdem laden
      [[ "$WITH_HYDRO" == 1 ]] && setup_hydro
      return 0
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
  if [[ "$WITH_HYDRO" == 1 ]]; then
    check_hydro_status
    [[ "$HYDRO_STATUS" == geladen* ]] && record_hydro_build_hash
  fi
  chown -R "$APP_USER:$APP_USER" "$pipe"
}

# ------------------------------- 5b. Einzugsgebiete ohne OSM-Import (INSPIRE) --
# Läuft, wenn Geo abgewählt ist (sonst erledigt run_all.sh das mit WITH_HYDRO=1).
# Braucht nur PostGIS + gdal-bin, keine KI, kein OSM. Download ca. 100 MB, 2–5 min.
# Skripte laufen als $APP_USER, damit tmp/hydro nicht root gehört (sonst scheitert
# ein späterer Neuimport an "Permission denied").
setup_hydro() {
  local pipe="$APP_DIR/feldkirchen-adressen/postgis_pipeline"
  local log="/tmp/einfo_hydro.log"
  info "Einzugsgebiete (INSPIRE) laden ..."
  apt-get install -y -q postgis postgresql-postgis >/dev/null \
    || { HYDRO_STATUS="FEHLER – PostGIS-Paket nicht installierbar"; warn "$HYDRO_STATUS"; return 0; }
  # Erweiterung postgis + Schema einfo (idempotent; nutzt sudo -u postgres)
  if ! (cd "$pipe" && EINFO_DB_PASS="$DB_PASS" EINFO_DB_NAME="$DB_NAME" EINFO_DB_USER="$DB_USER" \
        bash ./02_init_db.sh) >"$log" 2>&1; then
    HYDRO_STATUS="FEHLER – Datenbank nicht vorbereitet (Log: $log)"; warn "$HYDRO_STATUS"; return 0
  fi
  chown -R "$APP_USER:$APP_USER" "$pipe"
  if runuser -u "$APP_USER" -- env EINFO_DB_PASS="$DB_PASS" EINFO_DB_NAME="$DB_NAME" EINFO_DB_USER="$DB_USER" \
       bash -c 'cd "$1" && bash ./09_load_hydro_static.sh \
         && PGPASSWORD="$EINFO_DB_PASS" psql -h 127.0.0.1 -U "$EINFO_DB_USER" -d "$EINFO_DB_NAME" \
              --single-transaction -v ON_ERROR_STOP=1 -v assume_digitized="${HYDRO_ASSUME_DIGITIZED:-0}" -f 10_build_hydro_catchments.sql \
         && PGPASSWORD="$EINFO_DB_PASS" psql -h 127.0.0.1 -U "$EINFO_DB_USER" -d "$EINFO_DB_NAME" \
              -f 11_check_hydro.sql' _ "$pipe" >>"$log" 2>&1; then
    record_hydro_build_hash
  else
    warn "Einzugsgebiete: Import mit Fehler beendet (Log: $log)"
  fi
  check_hydro_status
}

# Angewendeten Stand der Pipeline merken (sha256 von 10_build…sql in einfo.hydro_meta),
# damit deploy.sh nach der Installation nicht gleich erneut aufbaut. Für BEIDE Wege
# (setup_hydro und setup_geo/run_all.sh). Fehler sind unkritisch: dann baut der
# nächste Deploy einmal neu auf.
record_hydro_build_hash() {
  local sha
  sha="$(sha256sum "$APP_DIR/feldkirchen-adressen/postgis_pipeline/10_build_hydro_catchments.sql" | cut -d' ' -f1)" || return 0
  PGPASSWORD="$DB_PASS" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -q -v ON_ERROR_STOP=1 -c "
    CREATE TABLE IF NOT EXISTS einfo.hydro_meta (key text PRIMARY KEY, value text, updated_at timestamptz DEFAULT now());
    INSERT INTO einfo.hydro_meta (key, value) VALUES ('build_sql_sha256', '$sha')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();" >/dev/null 2>&1 || true
}

# Tatsächlichen Stand prüfen statt nur den Exit-Code zu melden
check_hydro_status() {
  if PGPASSWORD="$DB_PASS" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -Atc \
       "SELECT count(*) > 0 FROM einfo.hydro_basins" 2>/dev/null | grep -q t; then
    local n
    n="$(PGPASSWORD="$DB_PASS" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -Atc \
       "SELECT count(*) FROM einfo.hydro_waters" 2>/dev/null || echo "?")"
    HYDRO_STATUS="geladen ($n Gewässer)"
  else
    HYDRO_STATUS="FEHLT – Lagekarte-Layer/KI-Einzugsgebiete nicht verfügbar (nachholen: --nur-hydro)"
    warn "Einzugsgebiete nicht geladen (Download/Spaltennamen prüfen, siehe docs/INSTALLATION.md)."
  fi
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
    info "Keine NVIDIA-GPU – Ollama läuft auf der CPU (Profil $KI_PROFIL)"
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
Environment=OLLAMA_MAX_LOADED_MODELS=${OLLAMA_LOADED}
Environment=OLLAMA_NUM_PARALLEL=1
Environment=OLLAMA_KEEP_ALIVE=30m
EOF
  systemctl daemon-reload
  systemctl enable --now ollama
  systemctl restart ollama          # neue Profil-Einstellungen übernehmen
  sleep 3

  info "Modelle laden (Profil $KI_PROFIL, ca. ${P_DL} GB) ..."
  ollama pull "$EMBED_MODEL"
  ollama pull "$CHAT_MODEL"
  # Simulationsmodelle einfo-balanced / einfo-analysis auf Basis des Profil-Modells
  SIM_BASE_MODEL="$SIM_MODEL" SUMMARY_MODEL="$SUMMARY_MODEL" \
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
    # gpu: feste GPU-Layer der Referenz-Hardware beibehalten. Alle anderen Profile:
    #   numGpu null (Ollama verteilt selbst), auf der CPU längere Zeitlimits (x3, 10–30 min).
    # Zusammenfassungen: eigenes Modell nur im Profil gpu, sonst das Chat-Modell (bereits geladen).
    # Zeitlimits und GPU-Layer werden IMMER aus der eingecheckten task-config.json (bzw. den
    # Code-Standardwerten) abgeleitet, nicht aus der vorhandenen lokalen Datei – sonst würden
    # sich CPU-Zeitlimits bei jedem --nur-modelle vervielfachen, und ein Wechsel zurück auf
    # "gpu" behielte CPU-Werte. Andere Admin-Einstellungen der lokalen Datei bleiben erhalten.
    jq --arg m "$CHAT_MODEL" --arg p "$KI_PROFIL" --arg s "${SUMMARY_MODEL:-$CHAT_MODEL}" \
       --slurpfile base "$tdir/task-config.json" '
      ($base[0].tasks // {}) as $bt
      | {"situation-question": 240000, "summarization": 60000} as $dflt
      | (($p | startswith("cpu")) or $p == "minimal") as $cpu
      | .tasks.chat = ((.tasks.chat // {}) + {model:$m})
      | .tasks["situation-question"] = ((.tasks["situation-question"] // {}) + {model:$m})
      | .tasks.summarization = ((.tasks.summarization // {}) + {model:$s})
      | .tasks |= with_entries(
          (($bt[.key].timeout // $dflt[.key] // 120000)) as $t
          | .value.timeout = (if $cpu then ([([$t * 3, 600000] | max), 1800000] | min) else $t end)
          | .value.numGpu = (if $p == "gpu" and (.key != "chat" and .key != "situation-question")
                             then ($bt[.key].numGpu // null) else null end))
      | .kiProfil = $p
    ' "$tbase" > "$tmp" && mv "$tmp" "$tlocal"
    chown "$APP_USER:$APP_USER" "$tlocal"
    ok "task-config.local.json: Profil $KI_PROFIL, Chat-Modell $CHAT_MODEL"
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
  # deploy.sh darf die Dienste ohne Passwort neu starten (sonst hängt es an der polkit-Abfrage)
  bash "$APP_DIR/script/install_polkit_rule.sh" "$APP_USER" || warn "polkit-Regel nicht angelegt – Updates fragen beim Neustart nach dem Passwort"

  # deploy.conf für spätere Updates
  if [[ ! -f "$APP_HOME/deploy.conf" ]]; then
    # Nur Bash-Builtins (kein sed): der Token taucht in keinen Prozessargumenten auf
    local line
    ( umask 077
      while IFS= read -r line || [[ -n "$line" ]]; do
        line="${line%$'\r'}"   # Vorlage evtl. mit CRLF eingecheckt -> deploy.conf immer mit LF
        case "$line" in
          GIT_REPO_URL=*) printf 'GIT_REPO_URL="%s"\n' "$(auth_repo_url)" ;;
          GIT_BRANCH=*)   printf 'GIT_BRANCH="%s"\n' "$BRANCH" ;;
          PORT=*)         printf 'PORT="%s"\n' "$APP_PORT" ;;
          *)              printf '%s\n' "$line" ;;
        esac
      done < "$APP_DIR/script/deploy.conf.example" > "$APP_HOME/deploy.conf" )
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
    # Repository is present by this stage, including this shared helper.
    source "$APP_DIR/script/nginxConfigBackup.sh" || die "Zuerst Repository mit aktuellem Deploy-Skript aktualisieren"
    local backup
    backup=$(einfo_nginx_backup "$conf") || die "nginx-Backup fehlgeschlagen; keine Änderung"
    if sed --follow-symlinks -i -E "s#proxy_pass http://127\.0\.0\.1:(4000|4040)([;/])#proxy_pass http://127.0.0.1:${APP_PORT}\2#g" "$conf" &&
       nginx -t >/dev/null 2>&1 && systemctl reload nginx; then
      ok "nginx-Upstream auf Port ${APP_PORT} angeglichen (Backup: $backup)"
    else
      if einfo_nginx_restore "$conf" "$backup" && nginx -t >/dev/null 2>&1 && systemctl reload nginx; then
        warn "nginx-Upstream-Anpassung fehlgeschlagen; ursprüngliche Konfiguration wiederhergestellt."
        return 1
      fi
      die "nginx-Wiederherstellung fehlgeschlagen; Backup: $backup"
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

# Private IPv4-Netze, aus denen Port $APP_PORT erreichbar sein soll (eine CIDR pro Zeile).
# --lan hat Vorrang; sonst die Netze der Schnittstellen, aber nur private (RFC 1918 usw.).
lan_cidrs() {
  local raw
  if [[ -n "$LAN_CIDRS" ]]; then raw="${LAN_CIDRS//,/ }"
  else raw="$(ip -o -f inet addr show scope global 2>/dev/null | awk '{print $4}')"; fi
  # shellcheck disable=SC2086
  python3 - $raw <<'PYEOF'
import ipaddress, sys
seen = []
for a in sys.argv[1:]:
    try:
        net = ipaddress.ip_interface(a).network
    except ValueError:
        print(f"[WARN] ungültiges Netz ignoriert: {a}", file=sys.stderr); continue
    if not net.is_private or net.is_loopback or net.is_link_local:
        print(f"[WARN] kein privates Netz, nicht freigegeben: {net}", file=sys.stderr); continue
    if net not in seen:
        seen.append(net); print(net)
PYEOF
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
    # Ohne Domain kein nginx-Proxy: Server direkt im LAN über Port $APP_PORT erreichbar machen.
    # NUR für private Netze freigeben (nicht "from any"): Bis zur Ersteinrichtung ist
    # /user-firststart ohne Anmeldung erreichbar – aus dem Internet darf das niemand.
    ufw delete allow "${APP_PORT}/tcp" >/dev/null 2>&1 || true   # breite Regel älterer Versionen entfernen
    local cidrs=()
    mapfile -t cidrs < <(lan_cidrs)
    if [[ ${#cidrs[@]} -eq 0 ]]; then
      warn "Kein privates Netz erkannt – Port ${APP_PORT} bleibt gesperrt. Freigeben mit: --lan <CIDR> (z. B. 192.168.1.0/24)"
    else
      local c
      for c in "${cidrs[@]}"; do
        ufw allow from "$c" to any port "$APP_PORT" proto tcp >/dev/null
      done
      ok "Port ${APP_PORT} nur aus dem LAN freigegeben: ${cidrs[*]}"
    fi
    # Secure-Cookies (von einem früheren Domain-Lauf) würden über HTTP verworfen -> Login unmöglich
    if grep -qE '^KANBAN_COOKIE_SECURE=1' "$APP_DIR/server/.env"; then
      set_env KANBAN_COOKIE_SECURE 0
      systemctl restart kanban-server
      warn "KANBAN_COOKIE_SECURE auf 0 gesetzt (Betrieb über HTTP)."
    fi
    warn "Keine Domain angegeben – Zugriff aus dem LAN per http://<server-ip>:${APP_PORT}."
    warn "HTTPS später: NGINX_DOMAIN=<domain> bash script/deploy.sh -s -n -x, danach die Port-${APP_PORT}-Regeln entfernen (sudo ufw status numbered; sudo ufw delete <Nr>)"
    return
  fi
  if [[ ! -d "/etc/letsencrypt/live/$DOMAIN" ]]; then
    certbot certonly --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email \
      || warn "Zertifikat konnte nicht erstellt werden (DNS/Port 80 prüfen)"
  fi
  # deploy.sh -x schreibt nach /etc/nginx (braucht root). -s = kein git pull, -n = kein Build.
  if (cd "$APP_DIR" && CONFIG_FILE="$APP_HOME/deploy.conf" NGINX_DOMAIN="$DOMAIN" NGINX_CONF_PATH="$nginx_conf" \
      bash script/deploy.sh -s -n -x); then
    # Persist the domain actually configured, not a default or a failed attempt.
    if sudo -u "$APP_USER" -H bash "$APP_DIR/script/persistNginxDeployment.sh" "$APP_HOME/deploy.conf" "$DOMAIN" "$nginx_conf"; then
      ok "nginx-Domain und Konfigurationspfad für spätere Deployments gespeichert"
    else
      warn "NGINX_DOMAIN und NGINX_CONF_PATH konnten nicht in deploy.conf gespeichert werden."
    fi
  else
    warn "nginx-Setup prüfen: sudo nginx -t"
  fi
  chown -R "$APP_USER:$APP_USER" "$APP_DIR"   # deploy.sh lief als root (npm ci)
}

# ------------------------------------------- Spracheingabe (Whisper, optional) --
setup_whisper() {
  local opts=(--model "$WHISPER_MODEL") label="Modell $WHISPER_MODEL"
  if $WHISPER_ALL_MODELS; then opts=(--alle-modelle); label="alle Modelle, im Adminpanel wählbar"; fi
  if bash "$APP_DIR/script/install_whisper.sh" --user "$APP_USER" "${opts[@]}"; then
    WHISPER_STATUS="installiert ($label) – im Adminpanel aktivieren und Rollen freigeben"
  else
    WHISPER_STATUS="FEHLGESCHLAGEN – später nachholen: sudo bash script/install_whisper.sh"
    warn "Whisper-Installation fehlgeschlagen – das übrige System ist davon nicht betroffen."
  fi
}

# -------------------------------------------------------------- Ablauf --
NEED_REBOOT=false
WHISPER_STATUS="nicht installiert (nachrüsten: --nur-whisper)"
DB_PASS=""
GEO_STATUS="nicht installiert (Kontakte laufen mit PostgreSQL)"
HYDRO_STATUS="nicht geladen"
if $ONLY_RESTORE_OPERATOR; then
  [[ -d "$APP_DIR/.git" ]] || die "--nur-restore-operator braucht eine bestehende Installation in $APP_DIR"
  setup_restore_operator
  activate_restore_operator
  exit 0
fi
if $ONLY_MODELS; then
  [[ -d "$APP_DIR/.git" ]] || die "--nur-modelle braucht eine bestehende Installation in $APP_DIR"
  set_env EINFO_AI_ENABLED 1
  setup_ai
  chown -R "$APP_USER:$APP_USER" "$APP_DIR"
  systemctl restart kanban-server
  ok "KI-Modelle auf Profil $KI_PROFIL umgestellt. Chatbot im Admin-Panel neu starten."
  exit 0
fi
if $ONLY_HYDRO; then
  [[ -d "$APP_DIR/.git" ]] || die "--nur-hydro braucht eine bestehende Installation in $APP_DIR"
  apt-get install -y -q gdal-bin unzip jq curl postgresql-client >/dev/null
  if [[ -s "$APP_HOME/.einfo_db_pass" ]]; then
    setup_postgres                       # idempotent, liest das vorhandene Passwort
  elif [[ -n "${EINFO_DB_PASS:-}" ]]; then
    DB_PASS="$EINFO_DB_PASS"             # ältere Installation ohne Passwortdatei
  else
    die "Kein DB-Passwort: $APP_HOME/.einfo_db_pass fehlt – Aufruf mit EINFO_DB_PASS=... sudo -E bash $0 --nur-hydro"
  fi
  setup_hydro
  systemctl restart kanban-server || true
  ok "Einzugsgebiete: $HYDRO_STATUS"
  exit 0
fi
if $ONLY_WHISPER; then
  [[ -d "$APP_DIR/.git" ]] || die "--nur-whisper braucht eine bestehende Installation in $APP_DIR"
  setup_whisper
  chown -R "$APP_USER:$APP_USER" "$APP_DIR"
  ok "Whisper: $WHISPER_STATUS"
  exit 0
fi
install_base
install_node
setup_app
setup_env
setup_postgres
[[ "$WITH_GEO" == 1 ]] && setup_geo
[[ "$WITH_GEO" != 1 && "$WITH_HYDRO" == 1 ]] && setup_hydro
[[ "$WITH_AI" == 1 ]] && setup_ai
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
setup_service
setup_restore_operator
if [[ -n "$RESTORE_OPERATOR_FILE" ]]; then activate_restore_operator; fi
[[ "$WITH_WHISPER" == 1 ]] && setup_whisper
setup_web

echo ""
ok "Installation abgeschlossen."
echo "  KI:            $([[ $WITH_AI == 1 ]] && echo "installiert, Profil $KI_PROFIL (Chat: $CHAT_MODEL, Simulation: $SIM_MODEL) – Chatbot im Admin-Panel starten" || echo "nicht installiert (EINFO_AI_ENABLED=0) – nachrüsten: --mit-ki")"
echo "  Spracheingabe: $WHISPER_STATUS"
echo "  Geo/PostGIS:   $GEO_STATUS"
echo "  Einzugsgebiete: $HYDRO_STATUS"
if command -v lpstat >/dev/null; then
  if lpstat -e 2>/dev/null | grep -q .; then
    echo "  Drucker:       $(lpstat -e 2>/dev/null | tr '\n' ' ')"
  else
    echo "  Drucker:       CUPS installiert, noch kein Drucker eingerichtet (docs/INSTALLATION.md, Abschnitt 8.4)"
  fi
fi
if [[ -n "$DOMAIN" ]]; then
  echo "  Ersteinrichtung: https://${DOMAIN}/user-firststart"
else
  echo "  Ersteinrichtung: http://<server-ip>:${APP_PORT}/user-firststart"
fi
echo "  DB-Passwort:     $APP_HOME/.einfo_db_pass"
[[ "$WITH_AI" == 1 ]] && echo "  Websuche (optional): server/data/conf/web_sources.json -> enabled:true + ollamaApiKey"
echo "  Aufräumen:       rm -rf /tmp/einfo /tmp/askpass /tmp/gh_token"
echo "  Nächste Schritte: docs/INSTALLATION.md, Abschnitt 5 und 6"
# Mikrofon (Spracheingabe) gibt der Browser nur über HTTPS frei
[[ -z "$DOMAIN" ]] && ! https_proxy_ok "/etc/nginx/sites-enabled/einsatz.conf" \
  && warn "Ohne HTTPS (--domain) blockiert der Browser das Mikrofon – Spracheingabe nur über eine Domain mit Zertifikat."
$NEED_REBOOT && warn "NVIDIA-Treiber installiert – bitte jetzt neu starten: sudo reboot"
exit 0
