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
#     PostgreSQL/PostGIS (Pflicht: Core, Config und Geo; keine operative Altdatei)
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
APP_DIR=""
REPO_URL="https://github.com/IVOBLA/EINFO.git"
# Das Repository ist privat: GitHub-Token (fine-grained, nur "Contents: Read" für IVOBLA/EINFO).
# Übergabe bevorzugt per Datei (--token-file): steht nicht in History/Prozessliste und hängt nicht
# davon ab, ob sudo Umgebungsvariablen weiterreicht (sudo-rs < 0.2.7 kann kein --preserve-env=VAR).
# GH_TOKEN aus der Umgebung wird weiter unterstützt.
GH_TOKEN="${GH_TOKEN:-}"
TOKEN_FILE=""
BRANCH="main"
DOMAIN=""
FAIL2BAN_IGNORE=""    # zusätzliche Netze, die fail2ban nie sperrt (z. B. öffentliche IP des Feuerwehrhauses)
RECOVERY_PACKAGE=""
RECOVERY_BOOTSTRAP=""
RECOVERY_SHA256=""
RECOVERY_GIT_COMMIT=""
RECOVERY_STATE=/var/lib/einfo-recovery
RECOVERY_PHASE=""
RECOVERY_CANDIDATE=""
RECOVERY_ENVELOPE=""
BACKUP_RECOVERY_KEY="" # öffentlicher GPG-Recovery-Schlüssel (Datei) für den verschlüsselten Bootstrap der Systempakete
LAN_CIDRS=""          # ohne Domain: Netze, die Port APP_PORT erreichen dürfen (Standard: private Netze der Schnittstellen)
NODE_MAJOR="22"                 # Node 20 ist seit 04/2026 End-of-Life
NODE_MIN_MINOR="13"             # pdfjs-dist (PDF im Meldezettel-Scan) verlangt Node >= 22.13
APP_PORT="4040"
BENCHMARK_ACTION=""             # leer = unverändert, install/remove = optionaler Katalog
WITH_AI=""                      # "1" | "0" | "" (fragen)
WITH_GEO=""                     # "1" | "0" | "" (= wie WITH_AI)
WITH_HYDRO="1"
BUNDESLAND=""
WITH_DDCLIENT=""
DDCLIENT_CONFIG=""
PBF_PATH=""
# Geofabrik bietet für Österreich KEINE Bundesländer-Extrakte an (kaernten-latest.osm.pbf -> 404).
# Deshalb Österreich laden (~800 MB) und Kärnten per osmium ausschneiden.
PBF_URL="https://download.geofabrik.de/europe/austria-latest.osm.pbf"
PBF_BBOX="12.6,46.36,15.2,47.18"   # Regionsinitialwert für Karte, Wetter und Hydro; kein Ersatz für OSM-Landesgrenze
# KI-Modelle: werden passend zur Hardware über ein KI-Profil gewählt (siehe ki_profile_models).
# --chat-model / --sim-model überschreiben einzelne Modelle des Profils.
KI_PROFIL="auto"                # auto | gpu | gpu-klein | cpu | cpu-klein | minimal
CHAT_MODEL=""
SIM_MODEL=""
SUMMARY_MODEL=""
SCAN_MODEL=""
EMBED_MODEL="bge-m3"            # mehrsprachig; der mitgelieferte RAG-Index (mxbai-embed-large, Englisch) wird neu aufgebaut
# Ab dieser Version geprüft: Aufteilung von MoE-Modellen auf GPU und RAM, Denkmodus aus trotz JSON-Ausgabe (gemma4)
OLLAMA_MIN_VERSION="0.40.21"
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

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
info() { echo -e "${BLUE}[INFO]${NC} $*"; }
ok()   { echo -e "${GREEN}[OK]${NC} $*"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
die()  { echo -e "${RED}[FEHLER]${NC} $*" >&2; exit 1; }
as_app() { (cd "$APP_HOME" && sudo -u "$APP_USER" -H bash -c "$*"); }

usage() {
  sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'
  cat <<EOF
Optionen:
  --mit-ki | --ohne-ki     KI-Komponenten installieren oder nicht
  --mit-benchmark          Optionalen Benchmark-Katalog vor Dienststart installieren (nur Prüfstand)
  --ohne-benchmark         Modul-Tabellen/Dropin vor Dienststart vollständig entfernen
                           Ohne Option bleibt der Modulstatus unverändert; keine Benchmark-Ausführung.
  --mit-geo | --ohne-geo   PostGIS + OSM-Adressen/POI (Standard: wie KI-Auswahl)
  --install-dir PFAD       Installationsverzeichnis (neu: /home/bfkdo/ESAS; Nachrüstung: vorhandener Checkout)
  --bundesland AT-1..AT-9  OSM-/Hydro-Region (Standard: AT-2 Kärnten)
  --mit-ddns | --ohne-ddns  Dynamisches DNS einrichten oder überspringen
  --mit-ddclient | --ohne-ddclient  Aliase für DDNS
  --ddclient-config DATEI  vorhandene ddclient-Konfiguration (root, Modus 600)
  --ohne-hydro             Einzugsgebiete nicht laden (Standard: laden, auch ohne KI/Geo)
  --nur-hydro              Einzugsgebiete nachrüsten bzw. neu laden (bestehende Installation)
  --pbf PFAD               vorhandene OSM-PBF-Datei verwenden (sonst Download Österreich, gewähltes Bundesland wird ausgeschnitten)
  --domain NAME            nginx + Let's-Encrypt für diese Domain einrichten
  --lan CIDR[,CIDR]        ohne Domain: nur diese Netze dürfen Port 4040 erreichen
                           (Standard: private Netze der Netzwerkschnittstellen)
  --fail2ban-ignore CIDR[,CIDR]  Netze, die fail2ban nie sperrt (zusätzlich zu localhost und LAN)
  --backup-recovery-key DATEI  öffentlicher GPG-Recovery-Schlüssel (.asc); erzeugt den verschlüsselten
                           Bootstrap für System-/Vollpakete (privater Schlüssel bleibt außerhalb des Servers)
  --recovery-package DATEI  Vollpaket für die Notfallwiederherstellung
  --recovery-bootstrap DATEI  entschlüsselter Bootstrap (root, Modus 600)
  --recovery-sha256 SHA256  unabhängig verwahrte SHA-256 des Vollpakets
  --repo URL / --branch B  Quelle des Repositorys
  --token-file DATEI       GitHub-Token aus Datei lesen (empfohlen, z. B. /tmp/gh_token, Rechte 600)
  --token TOKEN            GitHub-Token direkt (nicht empfohlen: steht in der Prozessliste)
  --ki-profil NAME         auto (Standard) | gpu | gpu-klein | cpu | cpu-klein | minimal
                           auto = nach erkannter Hardware; ohne Angabe wird interaktiv gefragt
  --chat-model NAME        Chat-Modell des Profils überschreiben (z. B. gemma4:12b); im Profil gpu für alle Textaufgaben
  --sim-model NAME         eigenes Basismodell für Simulation/Lageanalyse (z. B. qwen2.5:7b)
  --nur-modelle            nur KI-Profil/Modelle neu wählen (bestehende Installation); aktualisiert bei Bedarf
                           Ollama, setzt die Werte der KI-Aufgaben auf das Profil und baut den RAG-Index neu auf
  --mit-whisper | --ohne-whisper   Spracheingabe (whisper.cpp, CPU) installieren oder nicht
  --whisper-model NAME     ein Whisper-Modell laden (bestehender Parameter)
  --whisper-models LISTE   Modelle durch Leerzeichen oder Komma getrennt; all = alle Modelle
  --nur-whisper            Whisper nachrüsten (bestehende Installation)
  --restore-operator-file DATEI   autorisierte DB-Restore-Operatoren aus root-geschützter ENV-Datei konfigurieren
  --nur-restore-operator          nur Restore-Operator für bestehende Installation konfigurieren (Dienstneustart)
  --restore-operator-off          mit --nur-restore-operator: verwalteten Operator wieder deaktivieren
  -y | --yes               keine Rückfragen
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mit-benchmark|--ohne-benchmark)
      [[ -z "$BENCHMARK_ACTION" ]] || die "Nur eine Benchmark-Installationsoption zulässig."
      if [[ "$1" == --mit-benchmark ]]; then BENCHMARK_ACTION=install; else BENCHMARK_ACTION=remove; fi
      shift ;;
    --mit-ki)      WITH_AI=1; shift ;;
    --ohne-ki)     WITH_AI=0; shift ;;
    --mit-geo)     WITH_GEO=1; shift ;;
    --ohne-geo)    WITH_GEO=0; shift ;;
    --ohne-hydro)  WITH_HYDRO=0; shift ;;
    --install-dir) APP_DIR="${2:?Installationsverzeichnis fehlt}"; shift 2 ;;
    --bundesland) BUNDESLAND="${2:?Bundesland fehlt}"; shift 2 ;;
    --mit-ddclient|--mit-ddns) WITH_DDCLIENT=1; shift ;;
    --ohne-ddclient|--ohne-ddns) WITH_DDCLIENT=0; shift ;;
    --ddclient-config) DDCLIENT_CONFIG="${2:?ddclient-Konfiguration fehlt}"; shift 2 ;;
    --pbf)         PBF_PATH="$2"; shift 2 ;;
    --domain)      DOMAIN="$2"; shift 2 ;;
    --lan)         LAN_CIDRS="$2"; shift 2 ;;
    --fail2ban-ignore) FAIL2BAN_IGNORE="${2:?Netzliste fehlt}"; shift 2 ;;
    --backup-recovery-key) BACKUP_RECOVERY_KEY="${2:?Schlüsseldatei fehlt}"; shift 2 ;;
    --recovery-package) RECOVERY_PACKAGE="${2:?Vollpaket fehlt}"; shift 2 ;;
    --recovery-bootstrap) RECOVERY_BOOTSTRAP="${2:?Recovery-Bootstrap fehlt}"; shift 2 ;;
    --recovery-sha256) RECOVERY_SHA256="${2:?Prüfsumme fehlt}"; shift 2 ;;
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
    --whisper-model|--whisper-models) WHISPER_MODEL="${2:?Whisper-Modellauswahl fehlt}"; WHISPER_ALL_MODELS=false; shift 2 ;;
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

if [[ -n "$BENCHMARK_ACTION" ]] && { $ONLY_HYDRO || $ONLY_MODELS || $ONLY_WHISPER || $ONLY_RESTORE_OPERATOR || [[ -n "$RECOVERY_PACKAGE" || -n "$RECOVERY_BOOTSTRAP" || -n "$RECOVERY_SHA256" ]]; }; then
  die "Benchmark-Lifecycle nicht mit Nachrüst-/Recovery-Modus kombinieren; separat offline ausführen."
fi
[[ $EUID -eq 0 ]] || die "Bitte als root ausführen: sudo bash $0 ..."
if [[ -n "$BENCHMARK_ACTION" ]]; then
  # Reject a live or transitional installation before fullsetup can change
  # anything. The privileged optional installer checks again under its locks.
  for unit in kanban-server.service kanban-wms.service chatbot.service; do
    load="$(systemctl show -p LoadState --value "$unit" 2>/dev/null)" || [[ "$load" == not-found ]] ||
      die "Dienststatus für Benchmark-Lifecycle nicht bestätigt."
    [[ "$load" == not-found ]] && continue
    [[ "$load" == loaded || "$load" == masked ]] || die "Dienststatus für Benchmark-Lifecycle nicht bestätigt."
    state="$(systemctl show -p ActiveState --value "$unit")" || die "Dienststatus nicht bestätigt."
    pid="$(systemctl show -p MainPID --value "$unit")" || die "Dienststatus nicht bestätigt."
    [[ ( "$state" == inactive || "$state" == failed ) && "$pid" == 0 ]] ||
      die "Benchmark-Lifecycle erfordert zuvor gestoppte ESAS-Dienste."
  done
fi
[[ "$REPO_URL" != *://*@* ]] || die "Repository-URL ohne Zugangsdaten verwenden; Token per --token-file übergeben."
# Fullsetup always uses ESAS. Existing-installation operations must not guess
# between two checkouts or require a directory rename.
resolve_install_dir() {
  if [[ -z "$APP_DIR" ]]; then
    {
      local dir service_dir candidate duplicate
      local -a candidates=()
      # An existing service may point at a custom checkout. Never silently
      # create a second installation when its actual path cannot be verified.
      if ! service_dir="$(systemctl show -p WorkingDirectory --value kanban-server.service 2>/dev/null)"; then
        [[ ! -e /etc/systemd/system/kanban-server.service ]] || die "Bestehender Dienst nicht prüfbar; --install-dir PFAD angeben."
        service_dir=""
      fi
      if [[ -n "$service_dir" ]]; then
        [[ "$service_dir" == */server ]] || die "Dienstpfad nicht erkannt; --install-dir PFAD angeben."
        service_dir="$(realpath -m -- "${service_dir%/server}")"
        [[ "$service_dir" == "$APP_HOME/"* && -d "$service_dir/.git" ]] || die "Dienst-Checkout nicht erkannt; --install-dir PFAD angeben."
      fi
      for dir in "$APP_HOME/ESAS" "$APP_HOME/kanban" "$service_dir"; do
        [[ -n "$dir" && -d "$dir/.git" ]] || continue
        dir="$(realpath -m -- "$dir")"
        [[ "$dir" == "$APP_HOME/"* ]] || die "Checkout außerhalb von $APP_HOME; --install-dir PFAD angeben."
        duplicate=false
        for candidate in "${candidates[@]}"; do
          [[ "$candidate" != "$dir" ]] || duplicate=true
        done
        $duplicate || candidates+=("$dir")
      done
      case ${#candidates[@]} in
        0) APP_DIR="$APP_HOME/ESAS" ;;
        1) APP_DIR="${candidates[0]}" ;;
        *) die "Mehrere Installationen gefunden; --install-dir PFAD eindeutig angeben." ;;
      esac
    }
  fi
  [[ "$APP_DIR" =~ ^/[A-Za-z0-9_./-]+$ && "$APP_DIR" != / && "$APP_DIR" != "$APP_HOME" ]] || die "Ungültiger Installationspfad"
  APP_DIR="$(realpath -m -- "$APP_DIR")"
  [[ "$APP_DIR" == "$APP_HOME/"* ]] || die "Installationspfad muss innerhalb von $APP_HOME liegen"
  if $ONLY_HYDRO || $ONLY_MODELS || $ONLY_WHISPER || $ONLY_RESTORE_OPERATOR; then
    [[ -d "$APP_DIR/.git" ]] || die "Keine bestehende Installation in $APP_DIR."
  fi
}
resolve_install_dir
if [[ -n "$BENCHMARK_ACTION" && -e /etc/einfo/database/bootstrap.json ]]; then
  bash "$APP_DIR/script/checkDeployStab.sh" || die "Stabsstatus für Benchmark-Lifecycle aktiv oder unbekannt."
fi

recovery_phase() {
  local phase="$1" temp
  temp="$(mktemp "$RECOVERY_STATE/.phase.XXXXXXXX")"
  printf '%s\n' "$phase" > "$temp"
  sync "$temp"
  mv -fT -- "$temp" "$RECOVERY_STATE/phase"
  sync "$RECOVERY_STATE"
  RECOVERY_PHASE="$phase"
  printf '%s %s\n' "$(date -u +%FT%TZ)" "$phase" >> "$RECOVERY_STATE/progress.log"
  sync "$RECOVERY_STATE/progress.log"
  info "Recovery: $phase"
}

prepare_recovery() {
  local recovery_identity current_hash
  [[ "$RECOVERY_SHA256" =~ ^[a-fA-F0-9]{64}$ && -f "$RECOVERY_PACKAGE" && ! -L "$RECOVERY_PACKAGE" ]] ||
    die "Recovery benötigt ein Vollpaket und dessen unabhängig verwahrte SHA-256."
  [[ -f "$RECOVERY_BOOTSTRAP" && ! -L "$RECOVERY_BOOTSTRAP" &&
     "$(stat -c '%u:%a' -- "$RECOVERY_BOOTSTRAP")" == 0:600 ]] ||
    die "Recovery benötigt einen entschlüsselten Bootstrap (root, Modus 600)."
  local bootstrap_size
  bootstrap_size="$(stat -c %s -- "$RECOVERY_BOOTSTRAP")"
  (( bootstrap_size > 0 && bootstrap_size <= 32768 )) || die "Recovery-Bootstrap hat eine ungültige Größe."
  RECOVERY_SHA256="${RECOVERY_SHA256,,}"
  if $ONLY_HYDRO || $ONLY_MODELS || $ONLY_WHISPER || $ONLY_RESTORE_OPERATOR; then
    die "Recovery benötigt eine vollständige Neuinstallation."
  fi
  # The host-level lock precedes both first-run and retry checks. It is not
  # inherited by the restore service or used as the durable phase marker.
  [[ ! -L /run/lock/einfo-recovery.lock ]] || die "Unsicherer Recovery-Sperrpfad."
  exec {RECOVERY_LOCK}>/run/lock/einfo-recovery.lock
  flock -n "$RECOVERY_LOCK" || die "Wiederherstellung läuft bereits."
  [[ ! -L "$RECOVERY_STATE" ]] || die "Unsicherer Recovery-Statuspfad."
  install -d -o root -g root -m 700 "$RECOVERY_STATE"
  [[ "$(stat -c '%u:%a' "$RECOVERY_STATE")" == 0:700 ]] || die "Ungeschützter Recovery-Statuspfad."
  current_hash="$(sha256sum < "$RECOVERY_PACKAGE")"
  [[ "${current_hash%% *}" == "$RECOVERY_SHA256" ]] || die "Prüfsumme des Vollpakets stimmt nicht."
  recovery_identity="$(printf '%s\n' "$RECOVERY_SHA256" "$APP_DIR" "$REPO_URL" "$BRANCH")"
  if [[ -f "$RECOVERY_STATE/bootstrap.sha256" ]]; then
    [[ "$(sha256sum < "$RECOVERY_BOOTSTRAP")" == "$(cat "$RECOVERY_STATE/bootstrap.sha256")" ]] ||
      die "Recovery-Bootstrap weicht vom bereits geprüften Bootstrap ab."
  fi
  if [[ -f "$RECOVERY_STATE/target" ]]; then
    [[ "$(cat -- "$RECOVERY_STATE/target")" == "$recovery_identity" ]] || die "Recovery-Status gehört zu einem anderen Auftrag."
    RECOVERY_PHASE="$(cat "$RECOVERY_STATE/phase" 2>/dev/null || true)"
    case "$RECOVERY_PHASE" in
      ""|vorbereitet|paket-geprueft|datenbank-bereit|daten-wiederhergestellt|funktion-geprueft) ;;
      fertig) die "Diese Wiederherstellung ist bereits abgeschlossen." ;;
      *) die "Unbekannte Recovery-Phase." ;;
    esac
  else
    [[ ! -e "$APP_DIR" && ! -e "$APP_HOME/ESAS" && ! -e "$APP_HOME/kanban" &&
       ! -e /etc/einfo/database && ! -e /etc/systemd/system/kanban-server.service &&
       ! -e /etc/systemd/system/kanban-wms.service ]] ||
       die "Bestehende EINFO-Installation gefunden. Separaten leeren Server verwenden."
    printf '%s\n' "$recovery_identity" > "$RECOVERY_STATE/.target"
    sync "$RECOVERY_STATE/.target"
    mv -fT "$RECOVERY_STATE/.target" "$RECOVERY_STATE/target"
    sync "$RECOVERY_STATE"
  fi
  [[ -n "$RECOVERY_PHASE" ]] || recovery_phase vorbereitet
  # Retain Geo and Hydro from the dump, even when KI is requested.
  WITH_GEO=0
  WITH_HYDRO=0
}

if [[ -n "$RECOVERY_PACKAGE$RECOVERY_BOOTSTRAP$RECOVERY_SHA256" ]]; then
  prepare_recovery
elif [[ -e "$RECOVERY_STATE/target" && "$(cat "$RECOVERY_STATE/phase" 2>/dev/null || true)" != fertig ]]; then
  die "Notfallwiederherstellung läuft. Dieselben Recovery-Parameter erneut angeben."
fi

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

# Setzt CHAT/SIM/SUMMARY/SCAN-Modell, Mindest-RAM, Download-Größe und Ollama-Parallelität je Profil.
# Gemma 4 26B ist ein MoE-Modell (nur ~4B Parameter je Token aktiv) und läuft deshalb auch
# ohne GPU noch brauchbar, braucht aber ~18 GB RAM. Im Profil gpu übernimmt es alle Textaufgaben: Zwei große
# Modelle passen nicht gleichzeitig in 8 GB VRAM + 32 GB RAM und würden sich bei jedem Aufgabenwechsel verdrängen.
ki_profile_models() {
  P_SCAN=""                     # leer = kein Vision-Modell laden, Aufgabe „Scan“ unverändert lassen
  case "$1" in
    gpu)       P_CHAT="gemma4:26b"; P_SIM="gemma4:26b";  P_SUMMARY="";            P_MIN_RAM=30; P_DL=27; P_LOADED=2
               P_SCAN="qwen3-vl:8b"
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
  # Profil mit einem gemeinsamen Modell: --chat-model gilt dann auch für Simulation und Lageanalyse
  if [[ "$P_SIM" == "$P_CHAT" ]]; then P_SIM="$CHAT_MODEL"; fi
  SIM_MODEL="${SIM_MODEL:-$P_SIM}"
  SUMMARY_MODEL="$P_SUMMARY"
  SCAN_MODEL="$P_SCAN"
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
  elif ask_yes_no "Spracheingabe (Whisper, Diktat im Protokoll) installieren?"; then WITH_WHISPER=1
  else WITH_WHISPER=0; fi
fi

if [[ "$WITH_WHISPER" == 1 ]]; then
  if $WHISPER_ALL_MODELS && ! $ASSUME_YES; then
    echo "Whisper-Modelle: tiny, tiny-q5_1, tiny-q8_0, base, base-q5_1, base-q8_0, small, small-q5_1, small-q8_0,"
    echo "medium, medium-q5_0, medium-q8_0, large-v3-turbo, large-v3-turbo-q5_0, large-v3-turbo-q8_0, large-v3, large-v3-q5_0"
    read -r -p "Gewünschte Modelle (Komma/Leerzeichen), oder all [all]: " WHISPER_MODEL
    WHISPER_MODEL="${WHISPER_MODEL:-all}"
    WHISPER_ALL_MODELS=false
  fi
  if ! $WHISPER_ALL_MODELS; then
    if [[ "$WHISPER_MODEL" == all ]]; then WHISPER_ALL_MODELS=true
    else
      WHISPER_MODEL="${WHISPER_MODEL//,/ }"
      read -r -a selected_models <<< "$WHISPER_MODEL"
      (( ${#selected_models[@]} > 0 )) || die "Keine Whisper-Modelle angegeben."
      for model in "${selected_models[@]}"; do
        [[ "$model" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "Ungültiger Whisper-Modellname: $model"
      done
      WHISPER_MODEL="${selected_models[*]}"
    fi
  fi
fi
# Skript aus server/scripts mit Datenbankzugang ausführen: eingeschränkter Anwendungsbenutzer, Zugangsdaten nur aus der
# root-eigenen Laufzeitumgebung, nie als Argument.
app_db_script() {
  systemd-run --quiet --wait --collect --pipe \
    --property="User=$APP_USER" --property="WorkingDirectory=$APP_DIR/server" \
    --property="EnvironmentFile=/etc/einfo/database/runtime.env" \
    /usr/bin/node "$APP_DIR/server/scripts/$1" "${@:2}"
}
geo_region_config() { app_db_script geoRegionConfig.mjs "$@"; }
if ! $ONLY_MODELS && ! $ONLY_WHISPER && ! $ONLY_RESTORE_OPERATOR && [[ -z "$BUNDESLAND" && -f "$APP_DIR/server/scripts/geoRegionConfig.mjs" && -s /etc/einfo/database/runtime.env ]]; then
  BUNDESLAND="$(geo_region_config get)" || die "Gespeicherte Importregion konnte nicht gelesen werden."
fi
if [[ -z "$BUNDESLAND" ]]; then
  if ! $ASSUME_YES && ! $ONLY_HYDRO && ! $ONLY_MODELS && ! $ONLY_WHISPER && ! $ONLY_RESTORE_OPERATOR && [[ "$WITH_GEO" == 1 || "$WITH_HYDRO" == 1 ]]; then
    echo "Bundesland: 1 Burgenland, 2 Kärnten, 3 Niederösterreich, 4 Oberösterreich, 5 Salzburg, 6 Steiermark, 7 Tirol, 8 Vorarlberg, 9 Wien"
    read -r -p "Bundesland [2]: " BUNDESLAND
  fi
  BUNDESLAND="${BUNDESLAND:-2}"
fi
case "${BUNDESLAND,,}" in
  1|at-1|burgenland) BUNDESLAND=AT-1 ;;
  2|at-2|kaernten|kärnten) BUNDESLAND=AT-2 ;;
  3|at-3|niederoesterreich|niederösterreich) BUNDESLAND=AT-3 ;;
  4|at-4|oberoesterreich|oberösterreich) BUNDESLAND=AT-4 ;;
  5|at-5|salzburg) BUNDESLAND=AT-5 ;;
  6|at-6|steiermark) BUNDESLAND=AT-6 ;;
  7|at-7|tirol) BUNDESLAND=AT-7 ;;
  8|at-8|vorarlberg) BUNDESLAND=AT-8 ;;
  9|at-9|wien) BUNDESLAND=AT-9 ;;
esac
case "$BUNDESLAND" in
  AT-1) REGION_NAME="Burgenland"; PBF_BBOX="15.9,46.8,17.2,48.2" ;;
  AT-2) REGION_NAME="Kärnten" ;;
  AT-3) REGION_NAME="Niederösterreich"; PBF_BBOX="14.4,47.3,17.2,49.1" ;;
  AT-4) REGION_NAME="Oberösterreich"; PBF_BBOX="12.7,47.4,15.0,48.9" ;;
  AT-5) REGION_NAME="Salzburg"; PBF_BBOX="12.0,46.8,14.1,48.1" ;;
  AT-6) REGION_NAME="Steiermark"; PBF_BBOX="13.4,46.5,16.3,48.0" ;;
  AT-7) REGION_NAME="Tirol"; PBF_BBOX="10.0,46.5,13.0,47.8" ;;
  AT-8) REGION_NAME="Vorarlberg"; PBF_BBOX="9.4,46.7,10.3,47.7" ;;
  AT-9) REGION_NAME="Wien"; PBF_BBOX="16.1,48.0,16.7,48.4" ;;
  *) die "Ungültiges Bundesland: $BUNDESLAND (AT-1 bis AT-9)" ;;
esac
export HYDRO_BBOX="${HYDRO_BBOX:-${PBF_BBOX//,/ }}"
if ! $ONLY_HYDRO && ! $ONLY_MODELS && ! $ONLY_WHISPER && ! $ONLY_RESTORE_OPERATOR; then
  if [[ -z "$DOMAIN" ]] && ! $ASSUME_YES; then
    read -r -p "Domain für HTTPS (leer = nur LAN): " DOMAIN
  fi
  if [[ -n "$DOMAIN" ]]; then
    DOMAIN="${DOMAIN,,}"
    [[ ${#DOMAIN} -le 253 && "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || die "Ungültige Domain (nur Hostname ohne https:// oder Pfad)."
  fi
  if [[ -z "$WITH_DDCLIENT" ]]; then
    if [[ -n "$DDCLIENT_CONFIG" ]]; then WITH_DDCLIENT=1
    elif ! $ASSUME_YES && ask_yes_no "Wird ein DDNS-Client benötigt?"; then WITH_DDCLIENT=1
    else WITH_DDCLIENT=0; fi
  fi
  if [[ "$WITH_DDCLIENT" == 1 ]]; then
    if [[ -n "$DDCLIENT_CONFIG" ]]; then
      [[ -f "$DDCLIENT_CONFIG" && -r "$DDCLIENT_CONFIG" && "$(stat -c '%u:%a' "$DDCLIENT_CONFIG")" == 0:600 ]] || die "ddclient-Konfiguration muss root gehören und Modus 600 haben"
    elif $ASSUME_YES; then
      die "--mit-ddclient mit -y erfordert --ddclient-config DATEI"
    fi
  fi
fi
info "Bundesland: $REGION_NAME ($BUNDESLAND)"
info "Installation: KI=$WITH_AI  Geo=$WITH_GEO  Hydro=$WITH_HYDRO  Whisper=$WITH_WHISPER  Domain=${DOMAIN:-(keine)}"

# ------------------------------------------------------------- 1. Pakete --
install_base() {
  info "Systempakete installieren ..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q git curl ca-certificates gnupg build-essential openssl jq unzip gdal-bin \
    nginx certbot python3-certbot-nginx ufw fail2ban python3-systemd \
    libreoffice-writer fonts-dejavu fonts-liberation \
    cups cups-client openssh-client ffmpeg \
    postgresql postgresql-contrib postgresql-postgis postgis \
    libnss3 libatk-bridge2.0-0t64 libxkbcommon0 libgbm1 libasound2t64 libxcomposite1 \
    libxdamage1 libxrandr2 libpango-1.0-0 libcups2t64 libdrm2 \
    pciutils sudo
  # CUPS: lp/lpstat für Serverdruck, Auto-Druck und Zeilendrucker. Lauscht standardmäßig nur auf localhost:631.
  systemctl enable --now cups >/dev/null 2>&1 || warn "CUPS-Dienst konnte nicht gestartet werden – Drucken prüfen"
  ok "Systempakete installiert"
}

install_node() {
  # Mindestens ${NODE_MAJOR}.${NODE_MIN_MINOR} (pdfjs-dist für das PDF-Einlesen im Meldezettel-Scan)
  if [[ -x /usr/bin/node && -x /usr/bin/npm ]] && /usr/bin/node -e '
      const [ma, mi] = process.versions.node.split(".").map(Number), need = Number(process.argv[1]), min = Number(process.argv[2]);
      process.exit(ma > need || (ma === need && mi >= min) ? 0 : 1)' "$NODE_MAJOR" "$NODE_MIN_MINOR"; then
    ok "Node.js $(node --version) vorhanden"; return
  fi
  info "Node.js ${NODE_MAJOR} LTS installieren ..."
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y -q nodejs
  ok "Node.js $(node --version)"
}

# ------------------------------------------------- 2. Benutzer + Repository --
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
  # A root-only caller CWD is not accessible after the UID switch (git
  # index-pack may otherwise fail before reading even a valid clone URL).
  (cd "$dir" && sudo -u "$run_user" -H env GIT_ASKPASS="$dir/askpass" GIT_TERMINAL_PROMPT=0 \
    git -c credential.helper= "$@") || rc=$?
  rm -rf "$dir"
  return $rc
}

ensure_repo_access() {
  if [[ -z "$GH_TOKEN" && "$REPO_URL" == "https://github.com/IVOBLA/EINFO.git" ]]; then
    GH_TOKEN="$(sudo -u "$APP_USER" -H bash -c 'f="$HOME/.einfo-github-token"; [[ -f "$f" && ! -L "$f" && "$(stat -c %a "$f")" == 600 ]] && cat "$f"' || true)"
  fi
  # Ohne Zugangsdaten prüfen; schlägt das fehl (privates Repo), Token verlangen
  if GIT_TERMINAL_PROMPT=0 git -c credential.helper= ls-remote --exit-code --heads "$REPO_URL" "$BRANCH" >/dev/null 2>&1; then
    return
  fi
  if [[ -z "$GH_TOKEN" ]] && ! $ASSUME_YES; then
    warn "Repository nicht ohne Zugangsdaten erreichbar (privat)."
    read -r -s -p "GitHub-Token (Eingabe unsichtbar): " GH_TOKEN; echo
  fi
  if [[ -z "$GH_TOKEN" ]]; then
    die "Kein GitHub-Token (weder --token-file noch GH_TOKEN; GH_TOKEN gilt nur in der Shell, in der er exportiert wurde, und ältere sudo-rs-Versionen reichen ihn nicht weiter). Token-Datei anlegen und mit --token-file übergeben (docs/INSTALLATION.md, Abschnitt 3.1) oder ohne -y starten – dann fragt das Skript danach."
  fi
  git_as_with_token root ls-remote --exit-code --heads "$REPO_URL" "$BRANCH" >/dev/null 2>&1 \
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

read_recovery_software() {
  local manifest
  # The independent outer hash was checked in prepare_recovery. Send only the
  # fixed, small manifest member to stdout. Full structural checks follow.
  if ! manifest="$(tar -xOf "$RECOVERY_PACKAGE" -- ./package-manifest.json 2>/dev/null | head -c 262145)"; then
    manifest="$(tar -xOf "$RECOVERY_PACKAGE" -- package-manifest.json 2>/dev/null | head -c 262145)" ||
      die "Sicherungsmanifest fehlt oder ist nicht lesbar."
  fi
  (( ${#manifest} <= 262144 )) || die "Sicherungsmanifest ist zu groß."
  RECOVERY_GIT_COMMIT="$(jq -er 'if has("software") then .software.gitCommit | select(type=="string" and test("^[a-f0-9]{40}$")) else "" end' <<<"$manifest")" ||
    die "Sicherungsmanifest enthält keinen gültigen Softwarestand."
}

setup_app() {
  setup_user
  if [[ ! -d "$APP_DIR/.git" ]]; then
    ensure_repo_access
    info "Repository klonen ($BRANCH) ..."
    # URL ohne Token -> .git/config bleibt frei; Token separat in geschützter Datei
    git_as_with_token "$APP_USER" clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
    # Only this newly cloned checkout is disposable. Keep static map assets and
    # dictionaries, never seed production data from old tracked test fixtures.
    local data="$APP_DIR/server/data"
    rm -f -- "$data"/{board,protocol,vehicles_gps,vehicles-availability,group-availability,stab_messages_in,last_analysis_status,llm_action_history,list_filtered,Aufg_board_LTSTB,Aufg_board_LTSTBSTV,Aufg_board_S1,Aufg_board_S2,Aufg_board_S3,Aufg_board_S4,Aufg_board_S5,Aufg_board_S6}.json
    rm -f -- "$data/conf"/{group-alerted,group-availability,vehicles}.json "$data/initial/"*.json
  else
    if [[ -n "$GH_TOKEN" ]]; then ensure_repo_access; fi
    ok "Repository vorhanden: $APP_DIR (Update später mit script/deploy.sh)"
  fi
  if [[ -n "$RECOVERY_GIT_COMMIT" ]]; then
    as_app "git -C '$APP_DIR' merge-base --is-ancestor '$RECOVERY_GIT_COMMIT' 'refs/remotes/origin/$BRANCH'" ||
      die "Gesicherter Softwarestand $RECOVERY_GIT_COMMIT ist in der Historie des gewählten Branches nicht verfügbar. Passenden --repo und --branch angeben."
    as_app "git -C '$APP_DIR' checkout --detach '$RECOVERY_GIT_COMMIT'" ||
      die "Gesicherter Softwarestand konnte nicht ausgecheckt werden."
  fi
  info "Abhängigkeiten installieren und Client bauen ..."
  if [[ -n "$GH_TOKEN" && "$REPO_URL" == "https://github.com/IVOBLA/EINFO.git" ]]; then
    # Write as the application user; an atomic rename avoids following a symlink.
    printf '%s\n' "$GH_TOKEN" | sudo -u "$APP_USER" -H bash -c 'set -eu; umask 077; f=$(mktemp "$HOME/.einfo-token.XXXXXXXX"); trap "rm -f -- \"$f\"" EXIT; cat > "$f"; mv -fT -- "$f" "$HOME/.einfo-github-token"'
  fi
  as_app "cd '$APP_DIR' && npm ci --workspaces --no-audit --no-fund && VITE_APP_VERSION=\"\$(git describe --tags --always --match 'ESASV*' --match 'ELIS_*')\" VITE_GIT_SHA=\"\$(git rev-parse --short HEAD)\" VITE_BUILD_TIME=\"\$(date -u +%Y-%m-%dT%H:%M:%SZ)\" npm run build"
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

# -------------------------------------- 4. Drei PostgreSQL-Datenbanken --
setup_postgres() {
  [[ ! -e "$APP_HOME/.einfo_db_pass" && ! -e "$APP_DIR/server/data/conf/postgis.json" || -s /etc/einfo/database/bootstrap.json ]] ||
    die "Alte Datenbankkonfiguration gefunden. Keine automatische Umstellung."
  systemctl enable --now postgresql
  if [[ -n "$RECOVERY_CANDIDATE" ]]; then
    bash "$APP_DIR/script/databaseSetup.sh" recovery "$RECOVERY_CANDIDATE" || die "Recovery-Datenbanksetup fehlgeschlagen."
  else
    bash "$APP_DIR/script/databaseSetup.sh" install || die "Drei-Datenbank-Setup fehlgeschlagen."
  fi
  if [[ -n "$RESTORE_OPERATOR_FILE" ]]; then
    bash "$APP_DIR/script/configureRestoreOperator.sh" "$RESTORE_OPERATOR_FILE" || die "Restore-Operatorprüfung fehlgeschlagen."
    rm -f /etc/einfo/database/restore.disabled
  fi
  ok "Core, Config und Geo initialisiert und geprüft"
}

# Only the explicitly requested fullinstall operation activates the new
# credentials; the standalone configuration helper never restarts services.
activate_restore_operator() {
  bash "$APP_DIR/script/installRestoreWorker.sh" "$APP_USER" || return $?
  systemctl restart kanban-server
}

# ------------------------------------------- 5. Geo: PostGIS, OSM, Hydro --
# Select an unambiguous administrative polygon. Prefer official ISO codes;
# an exact name is allowed only when the source has no ISO code for it.
# Never silently import a rectangle covering neighboring Bundesländer.
select_region_boundary() {
  jq -ce --arg region "$BUNDESLAND" --arg name "$REGION_NAME" '
    def boundary: .properties.admin_level=="4";
    [.features[] | select(boundary)] as $all
    | [$all[] | select(.properties["ISO3166-2"] == $region)] as $iso
    | (if ($iso|length)>0 then $iso
       else [$all[] | select((.properties["ISO3166-2"] // "") == "" and .properties.name == $name)]
       end)
    | select(length == 1)
    | select(.[0].geometry.type == "Polygon" or .[0].geometry.type == "MultiPolygon")
    | select((.[0].geometry.coordinates | type) == "array" and (.[0].geometry.coordinates | length)>0)
    | {type:"FeatureCollection",features:.}' "$1"
}

# Lädt Österreich (Geofabrik) und schneidet das gewählte Bundesland aus. $1 = tmp-Ordner, $2 = Ziel-PBF.
# Gibt != 0 zurück statt abzubrechen, damit das Kernsystem trotzdem fertig installiert wird.
fetch_region_pbf() {
  local tmp="$1" out="$2" src="$1/austria-latest.osm.pbf"
  mkdir -p "$tmp"
  if [[ ! -s "$src" ]]; then
    info "OSM-Daten Österreich herunterladen (ca. 800 MB) ..."
    # .part: ein abgebrochener Download bleibt nicht als "vorhanden" liegen
    curl -fL --retry 5 --retry-connrefused --connect-timeout 20 --retry-max-time 180 -o "$src.part" "$PBF_URL" && mv -f "$src.part" "$src" \
      || { rm -f "$src.part"; warn "Download fehlgeschlagen: $PBF_URL"; return 1; }
  fi
  command -v osmium >/dev/null || apt-get install -y osmium-tool >/dev/null \
    || { warn "osmium-tool konnte nicht installiert werden"; return 1; }
  # Exakte Landesgrenze statt Rechteck: Die Bounding-Box enthält auch Lienz, Murau, Tamsweg …,
  # und die Pipeline importiert alles im PBF ohne Kärnten-Filter (Adressen/Gemeinden).
  # Grenze aus denselben Daten holen (admin_level=4, ISO3166-2=AT-2 bzw. Name "Kärnten…").
  local poly="$tmp/${BUNDESLAND}_grenze.geojson"
  info "Landesgrenze $REGION_NAME aus den OSM-Daten bestimmen ..."
  if ! osmium tags-filter "$src" r/admin_level=4 --overwrite -o "$tmp/adm4.osm.pbf" \
     || ! osmium export "$tmp/adm4.osm.pbf" --geometry-types=polygon --overwrite -o "$tmp/adm4.geojson" \
     || ! select_region_boundary "$tmp/adm4.geojson" > "$poly"; then
    rm -f "$tmp/adm4.osm.pbf" "$tmp/adm4.geojson" "$poly"
    warn "Eindeutige Landesgrenze $REGION_NAME fehlt. Kein ungenauer Rechteckimport; OSM-Quelle prüfen oder --pbf für einen geprüften Ausschnitt angeben."
    return 1
  fi
  info "$REGION_NAME ausschneiden (Landesgrenze) ..."
  rm -f "$tmp/adm4.osm.pbf" "$tmp/adm4.geojson"
  osmium extract -p "$poly" --strategy=complete_ways --overwrite -f pbf -o "$out.part" "$src" \
    && mv -f "$out.part" "$out" \
    || { rm -f "$out.part"; warn "osmium extract fehlgeschlagen"; return 1; }
  rm -f "$poly"
  rm -f "$src"   # nur der Ausschnitt wird gebraucht (spart ~800 MB)
  ok "OSM-Ausschnitt $REGION_NAME: $(du -h "$out" | cut -f1)"
}

setup_geo() {
  local pipe="$APP_DIR/feldkirchen-adressen/postgis_pipeline"
  local pbf="$PBF_PATH"
  if [[ -z "$pbf" ]]; then
    pbf="$pipe/tmp/${BUNDESLAND}-latest.osm.pbf"
    if [[ ! -s "$pbf" ]] && ! fetch_region_pbf "$pipe/tmp" "$pbf"; then
      GEO_STATUS="FEHLER – OSM-Daten nicht verfügbar (Download/Ausschnitt, Log oben prüfen; Kernsystem läuft trotzdem)"
      warn "OSM-Daten konnten nicht geladen werden – Geo-Import übersprungen. Später: --pbf PFAD"
      chown -R "$APP_USER:$APP_USER" "$pipe"
      # Einzugsgebiete hängen nicht von OSM ab -> trotzdem laden
      [[ "$WITH_HYDRO" == 1 ]] && setup_hydro
      return 0
    fi
  fi
  info "PostGIS-Pipeline (Import dauert 5–15 min) ..."
  if WITH_HYDRO="$WITH_HYDRO" bash "$APP_DIR/script/databaseSetup.sh" geo osm --pbf "$pbf"; then
    GEO_STATUS="installiert"
    if [[ "$WITH_HYDRO" == 1 ]]; then
      check_hydro_status
      [[ "$HYDRO_STATUS" == geladen* ]] && record_hydro_build_hash
    fi
  else
    GEO_STATUS="FEHLER – Pipeline abgebrochen (Log oben prüfen, Kernsystem läuft trotzdem)"
    warn "PostGIS-Pipeline mit Fehler beendet."
    [[ "$WITH_HYDRO" != 1 ]] || HYDRO_STATUS="FEHLER – kombinierter Geo-/Hydro-Import nicht bestätigt"
  fi
  chown -R "$APP_USER:$APP_USER" "$pipe"
}

# ------------------------------- 5b. Einzugsgebiete ohne OSM-Import (INSPIRE) --
# Läuft, wenn Geo abgewählt ist (sonst erledigt run_all.sh das mit WITH_HYDRO=1).
# Braucht nur PostGIS + gdal-bin, keine KI, kein OSM. Download ca. 100 MB, 2–5 min.
# Geo credentials are root-only and never passed as process arguments.
setup_hydro() {
  local pipe="$APP_DIR/feldkirchen-adressen/postgis_pipeline"
  local log
  log="$(mktemp /var/tmp/einfo-hydro.XXXXXXXX)"
  chmod 600 "$log"
  info "Einzugsgebiete (INSPIRE) laden ..."
  if bash "$APP_DIR/script/databaseSetup.sh" geo hydro >"$log" 2>&1; then
    record_hydro_build_hash
    check_hydro_status
  else
    HYDRO_STATUS="FEHLER – Import nicht bestätigt"
    warn "Einzugsgebiete: Import mit Fehler beendet (Log: $log)"
  fi
  chown -R "$APP_USER:$APP_USER" "$pipe"
}

record_hydro_build_hash() {
  bash "$APP_DIR/script/databaseSetup.sh" geo record >/dev/null 2>&1 ||
    warn "Hydro-Buildstand konnte nicht gespeichert werden."
}

check_hydro_status() {
  local n
  n="$(bash "$APP_DIR/script/databaseSetup.sh" geo status 2>/dev/null || true)"
  if [[ "$n" =~ ^[1-9][0-9]*$ ]]; then
    HYDRO_STATUS="geladen ($n Gewässer)"
  else
    HYDRO_STATUS="FEHLT – Lagekarte-Layer/KI-Einzugsgebiete nicht verfügbar (nachholen: --nur-hydro)"
    warn "Einzugsgebiete nicht geladen (Download/Spaltennamen prüfen, siehe docs/INSTALLATION.md)."
  fi
}

# ------------------------------------------------------------- 6. KI --
ollama_outdated() {
  local version
  version="$(ollama --version 2>/dev/null | grep -oE '[0-9]+(\.[0-9]+){2}' | head -n 1 || true)"
  [[ -n "$version" && "$(printf '%s\n' "$OLLAMA_MIN_VERSION" "$version" | sort -V | head -n 1)" != "$OLLAMA_MIN_VERSION" ]]
}

# Ollama nur lokal erreichbar; Chat- und Embedding-Modell dürfen gleichzeitig geladen sein
ollama_service_config() {
  cat <<EOF
[Service]
Environment=OLLAMA_HOST=127.0.0.1:11434
Environment=OLLAMA_MAX_LOADED_MODELS=${OLLAMA_LOADED}
Environment=OLLAMA_NUM_PARALLEL=1
EOF
  if [[ "$KI_PROFIL" == gpu && "$SIM_MODEL" == "$CHAT_MODEL" ]]; then
    # Ein Modell für alle Textaufgaben: dauerhaft geladen lassen. Der Kontext in q8_0 braucht halb so viel VRAM,
    # dadurch passen mehr Modellschichten auf die GPU (setzt Flash Attention voraus).
    cat <<EOF
Environment=OLLAMA_KEEP_ALIVE=-1
Environment=OLLAMA_FLASH_ATTENTION=1
Environment=OLLAMA_KV_CACHE_TYPE=q8_0
EOF
  else
    echo "Environment=OLLAMA_KEEP_ALIVE=30m"
  fi
}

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
  elif ollama_outdated; then
    info "Ollama aktualisieren (mindestens ${OLLAMA_MIN_VERSION} nötig) ..."
    curl -fsSL https://ollama.com/install.sh | sh || warn "Ollama-Update fehlgeschlagen – KI-Modelle laufen eventuell langsamer oder gar nicht"
  fi
  mkdir -p /etc/systemd/system/ollama.service.d
  ollama_service_config > /etc/systemd/system/ollama.service.d/einfo.conf
  systemctl daemon-reload
  systemctl enable --now ollama
  systemctl restart ollama          # neue Profil-Einstellungen übernehmen
  sleep 3

  info "Modelle laden (Profil $KI_PROFIL, ca. ${P_DL} GB) ..."
  ollama pull "$EMBED_MODEL"
  ollama pull "$CHAT_MODEL"
  if [[ "$SIM_MODEL" != "$CHAT_MODEL" || -n "$RECOVERY_PACKAGE" ]]; then
    # Simulationsmodelle einfo-balanced / einfo-analysis auf Basis des Profil-Modells. Bei einer Notfall-
    # wiederherstellung immer: Die wiederhergestellte Konfiguration kann sie noch verwenden.
    SIM_BASE_MODEL="$SIM_MODEL" SUMMARY_MODEL="$SUMMARY_MODEL" \
      bash "$APP_DIR/chatbot/setup_kanban_models.sh" || warn "setup_kanban_models.sh fehlgeschlagen – Simulation prüfen"
  elif [[ -n "$SUMMARY_MODEL" ]]; then
    ollama pull "$SUMMARY_MODEL"
  fi
  if [[ -n "$SCAN_MODEL" ]] && ! ollama pull "$SCAN_MODEL"; then
    warn "Vision-Modell $SCAN_MODEL nicht geladen – Aufgabe „Scan“ bleibt unverändert"
    SCAN_MODEL=""
  fi

  # Wiederhergestellte Konfiguration behält ihre Modelle
  if [[ -z "$RECOVERY_PACKAGE" ]]; then
    app_db_script applyLlmProfile.mjs "$KI_PROFIL" "$CHAT_MODEL" "${SUMMARY_MODEL:-$CHAT_MODEL}" "$SIM_MODEL" "$SCAN_MODEL"
    ok "Config-Datenbank: KI-Profil $KI_PROFIL, Chat-Modell $CHAT_MODEL"
  fi

  # Embeddings auf der CPU rechnen: kurze Texte, und der Grafikspeicher bleibt dem Chat-Modell
  set_env LLM_EMBED_MODEL "$EMBED_MODEL"
  set_env LLM_EMBED_NUM_GPU 0
  info "RAG-Index mit $EMBED_MODEL aufbauen (einige Minuten) ..."
  app_db_script buildKnowledgeIndex.mjs ||
    warn "RAG-Index nicht aufgebaut – Wissenssuche nur über Stichworte. Nachholen: Adminpanel → Knowledge-Basis (RAG) → „Ingest starten“"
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
EnvironmentFile=/etc/einfo/database/runtime.env
Environment=EINFO_DB_RESTORE_SOCKET=/run/einfo-restore.sock
Environment=EINFO_BACKUP_BOOTSTRAP_ENVELOPE=/var/lib/einfo-backup/bootstrap.gpg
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
EnvironmentFile=/etc/einfo/database/wms.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/node ${APP_DIR}/server/wms-board.mjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  if [[ -n "$BENCHMARK_ACTION" ]]; then
    bash "$APP_DIR/modules/ki-benchmark/install.sh" "$BENCHMARK_ACTION" ||
      die "Optionaler Benchmark-Lifecycle fehlgeschlagen; ESAS-Dienste bleiben gestoppt."
  fi
  if [[ -n "$RECOVERY_PACKAGE" ]]; then
    systemctl start kanban-server kanban-wms
  else
    systemctl enable --now kanban-server
    systemctl enable --now kanban-wms
  fi
  verify_core_services
  ok "Dienste kanban-server (Port $APP_PORT) und kanban-wms (Port 8090) bereit"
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
          GIT_REPO_URL=*) printf 'GIT_REPO_URL="%s"\n' "$REPO_URL" ;;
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

# Verify the actual local HTTPS endpoint, including hostname and trust chain.
# Never infer HTTPS readiness from a certificate file or a plain HTTP response.
verify_https_domain() {
  local domain="$1"
  [[ ${#domain} -le 253 && "$domain" =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]] || return 1
  # nginx reload is asynchronous; allow a brief listener/upstream startup.
  # curl still verifies the CA and hostname and never retries invalid certificates.
  local attempt curl_status
  for attempt in 1 2 3; do
    if curl -fsS --noproxy '*' --max-time 15 --retry 4 --retry-delay 1 --retry-max-time 15 --retry-connrefused --resolve "$domain:443:127.0.0.1" "https://$domain/api/user/master/state" |
        jq -e '.hasMaster | type == "boolean"' >/dev/null; then
      return 0
    else
      curl_status="${PIPESTATUS[0]}"
    fi
    # Only the fresh deployment path can retry a refused TCP connection.
    # A reload signal does not guarantee that the new worker is listening.
    [[ "${2:-}" == after-deploy && "$attempt" != 3 && "$curl_status" == 7 ]] || return 1
    nginx -t && systemctl is-active --quiet nginx || return 1
    if [[ "$attempt" == 1 ]]; then
      warn "HTTPS-Port nach Deployment nicht erreichbar. Prüfe nginx und lade die Konfiguration einmal neu."
      systemctl reload nginx || return 1
    else
      # A running master can keep its old configuration although the reload was
      # accepted. The port is closed, so a restart interrupts no HTTPS service.
      warn "HTTPS-Port auch nach dem Neuladen geschlossen. Starte nginx einmal neu. Letzte Meldungen:"
      tail -n 10 /var/log/nginx/error.log >&2 2>/dev/null || true
      # „Address already in use“ ohne lauschenden Prozess: Auch eine ausgehende Verbindung kann den Port belegen.
      warn "Belegung von Port 443 (Zustand, Gegenstelle, Prozess):"
      ss -tanp 'sport = :443' >&2 2>/dev/null || true
      systemctl restart nginx || return 1
    fi
  done
  return 1
}

# Return an actually verified configured hostname (also for historical
# installations which did not persist NGINX_DOMAIN in deploy.conf).
existing_https_domain() {
  local conf="$1" domain
  [[ -f "$conf" ]] || return 1
  nginx -t >/dev/null 2>&1 && systemctl is-active --quiet nginx || return 1
  while IFS= read -r domain; do
    if verify_https_domain "$domain"; then
      printf '%s\n' "$domain"
      return 0
    fi
  done < <(awk '/^[[:space:]]*server_name[[:space:]]/ {sub(/^[[:space:]]*server_name[[:space:]]+/, ""); sub(/;.*/, ""); for (i=1;i<=NF;i++) print $i}' "$conf" | sort -u)
  return 1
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

# fail2ban: sshd immer; mit Domain zusätzlich nginx-botsearch, einfo-login und
# einfo-scan auf dem nginx-Zugriffsprotokoll. Sperre über ufw. localhost, das LAN
# des Stabs und --fail2ban-ignore werden nie gesperrt. Idempotent (Neuinstallation
# und erneuter Lauf), Konfigurationstest vor dem Neustart, Erfolg wird geprüft.
setup_fail2ban() {
  info "fail2ban einrichten ..."
  command -v fail2ban-client >/dev/null || die "fail2ban ist nicht installiert."
  local ignore="127.0.0.1/8 ::1" c nginx=false net
  while read -r c; do [[ -n "$c" ]] && ignore+=" $c"; done < <(lan_cidrs 2>/dev/null)
  for c in ${FAIL2BAN_IGNORE//,/ }; do
    net="$(python3 -c 'import ipaddress,sys;print(ipaddress.ip_network(sys.argv[1],strict=False))' "$c" 2>/dev/null)" ||
      die "--fail2ban-ignore: ungültiges Netz: $c"
    ignore+=" $net"
  done
  if [[ -n "$DOMAIN" ]] && command -v nginx >/dev/null; then
    nginx=true
    install -d -m 755 /var/log/nginx
    [[ -e /var/log/nginx/access.log ]] || install -m 640 -o www-data -g adm /dev/null /var/log/nginx/access.log
  fi
  install -m 644 "$APP_DIR/script/fail2ban/filter.d/einfo-login.conf" /etc/fail2ban/filter.d/einfo-login.conf
  install -m 644 "$APP_DIR/script/fail2ban/filter.d/einfo-scan.conf" /etc/fail2ban/filter.d/einfo-scan.conf
  local tmp; tmp="$(mktemp)"
  sed -e "s|@IGNOREIP@|$ignore|" -e "s|@NGINX@|$nginx|g" "$APP_DIR/script/fail2ban/jail.local.template" > "$tmp"
  install -m 644 "$tmp" /etc/fail2ban/jail.d/einfo.local; rm -f "$tmp"
  fail2ban-client -t >/dev/null 2>&1 || die "fail2ban-Konfiguration ungültig (sudo fail2ban-client -t)."
  systemctl enable fail2ban >/dev/null 2>&1
  systemctl restart fail2ban
  local i jails
  for ((i=0;i<20;i++)); do fail2ban-client ping >/dev/null 2>&1 && break; sleep 1; done
  jails="$(fail2ban-client status 2>/dev/null | sed -n 's/.*Jail list:[[:space:]]*//p')"
  [[ "$jails" == *sshd* ]] || die "fail2ban läuft nicht oder ohne sshd-Jail."
  if $nginx; then
    for c in nginx-botsearch einfo-login einfo-scan; do [[ "$jails" == *"$c"* ]] || die "fail2ban-Jail $c fehlt."; done
  fi
  ok "fail2ban aktiv (Jails: $jails; nie gesperrt: $ignore)"
}

# Verschlüsselter Bootstrap für SQL-Systempakete. Nur mit ausdrücklich übergebenem
# öffentlichem Recovery-Schlüssel – der private Schlüssel gehört nicht auf den Server.
setup_backup_bootstrap() {
  if [[ -z "$BACKUP_RECOVERY_KEY" ]]; then
    [[ -s /var/lib/einfo-backup/bootstrap.gpg ]] ||
      warn "Recovery-Bootstrap fehlt. Schlüssel mit --backup-recovery-key oder backupBootstrap.sh einrichten."
    return 0
  fi
  [[ -f "$BACKUP_RECOVERY_KEY" && -r "$BACKUP_RECOVERY_KEY" ]] || die "Recovery-Schlüssel nicht lesbar: $BACKUP_RECOVERY_KEY"
  local fprs secret
  fprs="$(gpg --batch --with-colons --import-options show-only --import "$BACKUP_RECOVERY_KEY" 2>/dev/null | awk -F: '$1=="pub"{p=1;next} p&&$1=="fpr"{print $10;p=0}')"
  secret="$(gpg --batch --with-colons --import-options show-only --import "$BACKUP_RECOVERY_KEY" 2>/dev/null | awk -F: '$1=="sec"' | wc -l)"
  [[ "$secret" == 0 ]] || die "Recovery-Datei enthält einen privaten Schlüssel – nur den öffentlichen Schlüssel übergeben."
  [[ "$(wc -w <<<"$fprs")" == 1 && "$fprs" =~ ^[A-F0-9]{40,64}$ ]] || die "Recovery-Datei muss genau einen öffentlichen GPG-Schlüssel enthalten."
  gpg --batch --import "$BACKUP_RECOVERY_KEY" >/dev/null 2>&1 || die "Recovery-Schlüssel konnte nicht importiert werden."
  bash "$APP_DIR/script/backupBootstrap.sh" "$fprs" "$APP_USER" >/dev/null || die "Verschlüsselter Bootstrap konnte nicht erzeugt werden."
  ok "Verschlüsselter Bootstrap für Systempakete erzeugt (Recovery-Schlüssel $fprs)"
}

# nginx-Version nicht preisgeben (Header "Server", Fehlerseiten). Nur ergänzen, wenn
# server_tokens nirgends aktiv gesetzt ist; ungültige Konfiguration wird zurückgenommen.
harden_nginx() {
  local snippet=/etc/nginx/conf.d/einfo-hardening.conf
  if [[ ! -f "$snippet" ]] && nginx -T 2>/dev/null | grep -Eq '^[[:space:]]*server_tokens[[:space:]]'; then
    ok "nginx: server_tokens bereits gesetzt – unverändert"
    return 0
  fi
  printf '%s\n' '# EINFO (fullsetup): keine nginx-Version in Header/Fehlerseiten' 'server_tokens off;' > "$snippet.tmp"
  install -m 644 "$snippet.tmp" "$snippet"; rm -f "$snippet.tmp"
  if nginx -t >/dev/null 2>&1; then
    systemctl reload nginx
  else
    rm -f "$snippet"; warn "nginx: server_tokens off nicht anwendbar – unverändert gelassen."
  fi
}

setup_web() {
  ufw allow OpenSSH >/dev/null; ufw allow 'Nginx Full' >/dev/null; ufw --force enable >/dev/null
  local nginx_conf="/etc/nginx/sites-enabled/einsatz.conf"
  # Package installation may leave nginx stopped (policy-rc.d on clean
  # Ubuntu runners/servers). Certbot and deploy.sh reload a running master.
  if [[ -n "$DOMAIN" || -f "$nginx_conf" ]]; then
    nginx -t && systemctl enable --now nginx && systemctl is-active --quiet nginx ||
      die "nginx konnte nicht gestartet werden."
    harden_nginx
  fi
  reconcile_upstream "$nginx_conf"
  if [[ -z "$DOMAIN" && -f "$nginx_conf" ]] && grep -Eq '^[[:space:]]*ssl_certificate[[:space:]]' "$nginx_conf"; then
    # Keep existing HTTPS installations on HTTPS. A failed certificate or
    # proxy check must never silently enable direct LAN access.
    DOMAIN="$(existing_https_domain "$nginx_conf")" ||
      die "Vorhandener HTTPS-Proxy oder Zertifikat nicht funktionsfähig; kein HTTP-Fallback."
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
    # DDNS runs first; wait briefly for DNS propagation before asking Certbot.
    local attempt
    for ((attempt=0;attempt<30;attempt++)); do
      if getent ahosts "$DOMAIN" >/dev/null; then break; fi
      sleep 5
    done
    getent ahosts "$DOMAIN" >/dev/null || die "DNS-Auflösung für $DOMAIN fehlt. DNS/DDNS prüfen; Zertifikat wurde nicht angefordert."
    certbot certonly --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email \
      || die "Zertifikat konnte nicht erstellt werden (DNS/Port 80 prüfen)"
  fi
  # deploy.sh -x schreibt nach /etc/nginx (braucht root). -s = kein git pull, -n = kein Build.
  if (cd "$APP_DIR" && CONFIG_FILE="$APP_HOME/deploy.conf" NGINX_DOMAIN="$DOMAIN" NGINX_CONF_PATH="$nginx_conf" \
      bash script/deploy.sh -s -n -x); then
    # Persist the domain actually configured, not a default or a failed attempt.
    if sudo -u "$APP_USER" -H bash "$APP_DIR/script/persistNginxDeployment.sh" "$APP_HOME/deploy.conf" "$DOMAIN" "$nginx_conf"; then
      ok "nginx-Domain und Konfigurationspfad für spätere Deployments gespeichert"
    else
      die "NGINX_DOMAIN und NGINX_CONF_PATH konnten nicht in deploy.conf gespeichert werden."
    fi
  else
    die "nginx-Setup fehlgeschlagen: sudo nginx -t"
  fi
  chown -R "$APP_USER:$APP_USER" "$APP_DIR"   # deploy.sh lief als root (npm ci)
  # deploy.sh restarts the upstream. Type=simple may report active before
  # HTTP is ready; don't race that restart with the first HTTPS request.
  verify_core_services
  # Verify the local proxy with TLS/hostname validation even if public NAT loopback is absent.
  verify_https_domain "$DOMAIN" after-deploy || die "HTTPS-Proxy oder Zertifikat nicht funktionsfähig."
}

# systemd Type=simple reports "active" before database connection / HTTP
# readiness. Never report a successful full installation on that evidence alone.
verify_core_services() {
  local attempt state image
  image="$(mktemp)"
  for ((attempt=0;attempt<60;attempt++)); do
    if systemctl is-active --quiet kanban-server kanban-wms &&
       state="$(curl -fsS --max-time 5 "http://127.0.0.1:${APP_PORT}/api/user/master/state" 2>/dev/null)" &&
       jq -e '.hasMaster | type == "boolean"' <<<"$state" >/dev/null &&
       curl -fsS --max-time 8 -o "$image" 'http://127.0.0.1:8090/wms?SERVICE=WMS&REQUEST=GetMap&LAYERS=lage:all&CRS=EPSG:3857&BBOX=0,0,100,100&WIDTH=16&HEIGHT=16&FORMAT=image/png' 2>/dev/null &&
       [[ "$(od -An -tx1 -N8 "$image" | tr -d ' \n')" == 89504e470d0a1a0a ]]; then
      rm -f "$image"; return 0
    fi
    sleep 2
  done
  rm -f "$image"
  die "SQL-Server oder SQL-WMS nicht bereit. systemctl status kanban-server kanban-wms und journalctl prüfen."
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
GEO_STATUS="nicht installiert (Kontakte laufen mit PostgreSQL)"
HYDRO_STATUS="nicht geladen"
if $ONLY_RESTORE_OPERATOR; then
  [[ -d "$APP_DIR/.git" ]] || die "--nur-restore-operator braucht eine bestehende Installation in $APP_DIR"
  if $RESTORE_OPERATOR_OFF; then
    rm -f /etc/einfo/database/restore.env
    install -o root -g root -m 600 /dev/null /etc/einfo/database/restore.disabled
    ok "Restore-Operator deaktiviert."
  else
    bash "$APP_DIR/script/configureRestoreOperator.sh" "$RESTORE_OPERATOR_FILE" || die "Restore-Operatorprüfung fehlgeschlagen."
    rm -f /etc/einfo/database/restore.disabled
  fi
  activate_restore_operator || die "Restore-Operator-Aktivierung fehlgeschlagen."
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
  apt-get install -y -q gdal-bin unzip jq curl postgresql-client gnupg >/dev/null
  [[ -s /etc/einfo/database/import.env ]] || die "Keine neue Geo-Installation vorhanden. Keine Altdatenmigration."
  setup_hydro
  systemctl restart kanban-server || true
  [[ "$HYDRO_STATUS" == geladen* ]] || die "Einzugsgebiete: $HYDRO_STATUS"
  geo_region_config set "$BUNDESLAND" "$REGION_NAME" "$PBF_BBOX" || die "Importregion konnte nicht in der Config-Datenbank gespeichert werden."
  ok "Einzugsgebiete: $HYDRO_STATUS"
  exit 0
fi
if $ONLY_WHISPER; then
  [[ -d "$APP_DIR/.git" ]] || die "--nur-whisper braucht eine bestehende Installation in $APP_DIR"
  setup_whisper
  chown -R "$APP_USER:$APP_USER" "$APP_DIR"
  [[ "$WHISPER_STATUS" == installiert* ]] || die "Whisper: $WHISPER_STATUS"
  ok "Whisper: $WHISPER_STATUS"
  exit 0
fi
install_base
install_node
if [[ -n "$RECOVERY_PACKAGE" ]]; then
  [[ "$BRANCH" =~ ^[a-zA-Z0-9_./-]+$ && "$BRANCH" != -* ]] || die "Ungültiger Recovery-Branch."
  read_recovery_software
fi
setup_app
if [[ -n "$RECOVERY_PACKAGE" ]]; then
  cleanup_recovery() {
    local rc=$?
    [[ -z "$RECOVERY_CANDIDATE" ]] || rm -f -- "$RECOVERY_CANDIDATE"
    [[ -z "$RECOVERY_ENVELOPE" ]] || rm -f -- "$RECOVERY_ENVELOPE"
    if [[ "$RECOVERY_PHASE" != fertig ]]; then
      systemctl disable --now kanban-server kanban-wms >/dev/null 2>&1 || true
    fi
    return "$rc"
  }
  trap cleanup_recovery EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  setup_env
  set_env EINFO_RECOVERED_INSTALLATION 1
  case "$RECOVERY_PHASE" in
    vorbereitet|paket-geprueft|datenbank-bereit)
      # No application services are enabled while data is being reconstructed.
      [[ ! -e "$APP_DIR/server/data/conf/postgres-restore-recovery.json" ]] ||
        die "Rücksicherung unterbrochen. Wiederaufnahmeprotokoll prüfen, Dienste bleiben gesperrt."
      umask_before="$(umask)"
      umask 077
      RECOVERY_CANDIDATE="$(mktemp /run/einfo-bootstrap.XXXXXXXX)"
      RECOVERY_ENVELOPE="$(mktemp /run/einfo-envelope.XXXXXXXX)"
      umask "$umask_before"
      node "$APP_DIR/server/scripts/disasterRecovery.mjs" preflight \
        "$RECOVERY_PACKAGE" "$RECOVERY_SHA256" "$RECOVERY_BOOTSTRAP" "$RECOVERY_STATE" "$RECOVERY_ENVELOPE" "$RECOVERY_CANDIDATE" ||
        die "Vollpaket konnte nicht für die Wiederherstellung vorbereitet werden."
      sha256sum < "$RECOVERY_BOOTSTRAP" > "$RECOVERY_STATE/.bootstrap.sha256"
      sync "$RECOVERY_STATE/.bootstrap.sha256"
      mv -fT "$RECOVERY_STATE/.bootstrap.sha256" "$RECOVERY_STATE/bootstrap.sha256"
      recovery_phase paket-geprueft
      setup_postgres
      rm -f -- "$RECOVERY_CANDIDATE"
      RECOVERY_CANDIDATE=""
      recovery_phase datenbank-bereit
      systemd-run --quiet --wait --collect --pipe \
        --property="User=$APP_USER" --property="WorkingDirectory=$APP_DIR/server" \
        --property="EnvironmentFile=/etc/einfo/database/runtime.env" \
        --setenv=EINFO_DB_RESTORE_SOCKET=/run/einfo-restore.sock \
        /usr/bin/node "$APP_DIR/server/scripts/disasterRecovery.mjs" restore \
        "$RECOVERY_SHA256" "$(stat -c %s -- "$RECOVERY_PACKAGE")" "$APP_DIR/server/data" < "$RECOVERY_PACKAGE" ||
        die "Datenwiederherstellung fehlgeschlagen. Wiederaufnahmeprotokoll prüfen."
      if [[ -s "$RECOVERY_ENVELOPE" ]]; then
        install -d -o root -g "$APP_USER" -m 750 /var/lib/einfo-backup
        install -o root -g "$APP_USER" -m 640 "$RECOVERY_ENVELOPE" /var/lib/einfo-backup/bootstrap.gpg
      fi
      recovery_phase daten-wiederhergestellt
      ;;
  esac
  GEO_STATUS="aus Vollpaket wiederhergestellt"
  HYDRO_STATUS="aus Vollpaket wiederhergestellt"
else
  setup_postgres
  setup_env
  geo_region_config set "$BUNDESLAND" "$REGION_NAME" "$PBF_BBOX" || die "Importregion konnte nicht in der Config-Datenbank gespeichert werden."
fi
[[ "$WITH_GEO" == 1 ]] && setup_geo
[[ "$WITH_GEO" != 1 && "$WITH_HYDRO" == 1 ]] && setup_hydro
[[ "$WITH_AI" == 1 ]] && setup_ai
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
if [[ -n "$RECOVERY_PACKAGE" ]]; then
  for recovery_service in kanban-server kanban-wms; do
    dropin="/etc/systemd/system/$recovery_service.service.d"
    install -d -o root -g root -m 755 "$dropin"
    printf '[Service]\nEnvironment=EINFO_RECOVERY_LOOPBACK=1\n' > "$dropin/90-einfo-recovery-loopback.conf"
  done
fi
setup_service
if [[ -n "$RESTORE_OPERATOR_FILE" ]]; then activate_restore_operator || die "Restore-Operator-Aktivierung fehlgeschlagen."; fi
[[ "$WITH_WHISPER" == 1 ]] && setup_whisper
if [[ "$WITH_DDCLIENT" == 1 ]]; then
  DEBIAN_FRONTEND=noninteractive apt-get install -y ddclient
  if [[ -n "$DDCLIENT_CONFIG" ]]; then
    if [[ ! "$DDCLIENT_CONFIG" -ef /etc/ddclient.conf ]]; then
      install -o root -g root -m 600 "$DDCLIENT_CONFIG" /etc/ddclient.conf
    fi
  else
    echo "DDNS-Anbieter: 1 ALL-INKL/KAS (Standard), 2 anderer Anbieter (ddclient-Assistent)"
    read -r -p "Anbieter [1]: " ddns_provider
    case "${ddns_provider:-1}" in
      1)
        [[ -n "$DOMAIN" ]] || die "ALL-INKL-DDNS benötigt eine Domain (--domain)."
        read -r -p "KAS-DDNS-Benutzername: " ddns_user
        read -r -s -p "KAS-DDNS-Passwort: " ddns_password; echo
        # Reject config delimiters; custom provider configuration remains available for other credentials.
        [[ "$ddns_user" =~ ^[A-Za-z0-9_.@-]+$ && "$ddns_password" =~ ^[A-Za-z0-9_.@%+=:/!?-]+$ ]] ||
          die "DDNS-Zugangsdaten enthalten nicht unterstützte Zeichen. Geschützte --ddclient-config verwenden."
        # Write through a root-only temporary file, then replace atomically. No secrets in argv or logs.
        ddns_tmp="$(mktemp /etc/.ddclient.XXXXXXXX)"
        chmod 600 "$ddns_tmp"
        {
          printf '%s\n' 'daemon=300' 'ssl=yes' 'protocol=dyndns2' 'use=web, web=https://api.ipify.org' 'server=dyndns.kasserver.com'
          printf "login=%s\npassword='%s'\n%s\n" "$ddns_user" "$ddns_password" "$DOMAIN"
        } > "$ddns_tmp"
        mv -fT -- "$ddns_tmp" /etc/ddclient.conf
        unset ddns_user ddns_password
        ;;
      2) dpkg-reconfigure ddclient ;;
      *) die "Unbekannter DDNS-Anbieter." ;;
    esac
  fi
  chmod 600 /etc/ddclient.conf
  systemctl enable --now ddclient
  systemctl restart ddclient
  systemctl is-active --quiet ddclient || die "ddclient-Dienst nicht aktiv."
fi
if [[ -n "$RECOVERY_PACKAGE" ]]; then recovery_phase funktion-geprueft; fi
setup_web
setup_fail2ban
setup_backup_bootstrap
verify_core_services

verify_requested_components() {
  local failed=()
  if [[ "$WITH_GEO" == 1 && "$GEO_STATUS" != installiert ]]; then failed+=("Geo: $GEO_STATUS"); fi
  if [[ "$WITH_HYDRO" == 1 && "$HYDRO_STATUS" != geladen* ]]; then failed+=("Hydro: $HYDRO_STATUS"); fi
  if [[ "$WITH_WHISPER" == 1 && "$WHISPER_STATUS" != installiert* ]]; then failed+=("Whisper: $WHISPER_STATUS"); fi
  if (( ${#failed[@]} )); then
    printf '%s\n' "${failed[@]}" >&2
    die "Kernsystem läuft, aber angeforderte Komponenten fehlen. Installation nicht vollständig abgeschlossen."
  fi
}
verify_requested_components
if [[ -n "$RECOVERY_PACKAGE" ]]; then
  for recovery_service in kanban-server kanban-wms; do
    rm -f -- "/etc/systemd/system/$recovery_service.service.d/90-einfo-recovery-loopback.conf"
  done
  systemctl daemon-reload
  systemctl restart kanban-server kanban-wms
  verify_core_services
  systemctl enable kanban-server kanban-wms
  recovery_phase fertig
fi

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
  access_url="https://${DOMAIN}"
else
  access_url="http://<server-ip>:${APP_PORT}"
fi
echo ""
echo "  Anmeldung:       ${access_url}/user-login"
if curl -fsS --max-time 5 "http://127.0.0.1:${APP_PORT}/api/user/master/state" | jq -e '.hasMaster == false' >/dev/null; then
  echo "  WICHTIG – Ersteinrichtung erforderlich:"
  echo "    1. Im Browser ${access_url}/user-firststart öffnen."
  echo "    2. Master-Key, Administrator-Benutzernamen und Administrator-Passwort festlegen."
  echo "    3. Master setzen & Admin anlegen bestätigen."
  echo "    4. Unter ${access_url}/user-login mit dem Administrator-Passwort anmelden."
  echo "    Es gibt keinen voreingestellten Admin und kein Standardpasswort."
  echo "    Ersteinrichtung umgehend abschließen; Master-Key sicher aufbewahren."
fi
echo "  DB-Bootstrap:   /etc/einfo/database (root-geschützt)"
[[ "$WITH_AI" == 1 ]] && echo "  Websuche (optional): Admin-Panel (Config) + OLLAMA_API_KEY in der geschützten Dienstumgebung"
echo "  Aufräumen:       rm -rf /tmp/einfo /tmp/askpass /tmp/gh_token"
echo "  Nächste Schritte: docs/INSTALLATION.md, Abschnitt 5 und 6"
# Mikrofon (Spracheingabe) gibt der Browser nur über HTTPS frei
[[ -z "$DOMAIN" ]] \
  && warn "Ohne HTTPS (--domain) blockiert der Browser das Mikrofon – Spracheingabe nur über eine Domain mit Zertifikat."
$NEED_REBOOT && warn "NVIDIA-Treiber installiert – bitte jetzt neu starten: sudo reboot"
exit 0
