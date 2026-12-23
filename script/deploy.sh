#!/usr/bin/env bash
#===============================================================================
# EINFO Deployment Script
#===============================================================================

set -euo pipefail

# Fullsetup is an installer mode, not an update. Dispatch before update-only
# locks, prerequisites and configuration (including user-owned deploy.conf).
# The existing installer owns root checks and all installation defaults.
if [[ "${1:-}" == --fullsetup ]]; then
    shift
    installer_dir="$(cd "$(dirname "$0")" && pwd)"
    installer_args=()
    while (( $# )); do
        case "$1" in
            -r|--repo|-b|--branch|--token|--token-file|--domain|--lan|--pbf|--install-dir|--bundesland|--ddclient-config|--ki-profil|--chat-model|--sim-model|--whisper-model|--whisper-models|--restore-operator-file|--fail2ban-ignore|--backup-recovery-key|--recovery-package|--recovery-bootstrap|--recovery-sha256)
                if (( $# < 2 )); then
                    echo "Fehlender Wert für $1" >&2
                    exit 1
                fi
                case "$1" in -r) installer_args+=(--repo);; -b) installer_args+=(--branch);; *) installer_args+=("$1");; esac
                installer_args+=("$2")
                shift 2 ;;
            *) installer_args+=("$1"); shift ;;
        esac
    done
    exec bash "$installer_dir/fullinstall.sh" "${installer_args[@]}"
fi

# Optional module lifecycle is a distinct, offline action. It must own the
# normal deployment lock itself; avoid recursively entering that same lock.
# No Git update, service management, or other deployment flags are implicit.
if [[ "${1:-}" == --mit-benchmark || "${1:-}" == --ohne-benchmark ||
      ( ( "${1:-}" == --dry-run || "${1:-}" == -d ) &&
        ( "${2:-}" == --mit-benchmark || "${2:-}" == --ohne-benchmark ) ) ]]; then
    benchmark_action=""
    benchmark_dry_run=false
    while (( $# )); do
        case "$1" in
            --mit-benchmark|--ohne-benchmark)
                [[ -z "$benchmark_action" ]] || { echo "Nur eine Benchmark-Installationsoption zulässig." >&2; exit 1; }
                if [[ "$1" == --mit-benchmark ]]; then benchmark_action=install; else benchmark_action=remove; fi ;;
            --dry-run|-d) benchmark_dry_run=true ;;
            *) echo "Benchmark-Moduländerung separat ausführen (optional --dry-run)." >&2; exit 1 ;;
        esac
        shift
    done
    module_dir="$(cd "$(dirname "$0")/../modules/ki-benchmark" && pwd -P)"
    [[ -f "$module_dir/install.sh" ]] || { echo "Benchmark-Installer fehlt." >&2; exit 1; }
    if $benchmark_dry_run; then
        printf 'DRY-RUN: KI-Benchmark %s; Stab muss beendet sein, laufende Dienste werden gestoppt und danach wieder gestartet. Keine Änderungen.\n' "$benchmark_action"
        exit 0
    fi
    exec bash "$module_dir/install.sh" "$benchmark_action"
fi

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

#===============================================================================
# KONFIGURATION
#===============================================================================

GIT_REPO_URL="${GIT_REPO_URL:-}"
SERVICE_NAME="${SERVICE_NAME:-kanban-server}"
CHATBOT_SERVICE_NAME="${CHATBOT_SERVICE_NAME:-chatbot}"
GIT_BRANCH="${GIT_BRANCH:-main}"
PORT="${PORT:-4040}"
SERVICE_USER="${SERVICE_USER:-bfkdo}"

NGINX_CONF_PATH="${NGINX_CONF_PATH:-}"
NGINX_DOMAIN="${NGINX_DOMAIN:-}"
WMS_SERVICE_NAME="${WMS_SERVICE_NAME:-kanban-wms}"
# Versions-Tags für die Anzeige (Login-Seite): Muster in Reihenfolge, der nächstgelegene Tag gewinnt.
# Neue Versionen heißen ESASV1.x, ältere ELIS_V1.x. Überschreibbar in deploy.conf.
VERSION_TAG_PATTERNS="${VERSION_TAG_PATTERNS:-ESASV* ELIS_*}"

# The Git update can replace this very script. Execute a private stable copy
# so Bash never resumes reading a different revision halfway through a deploy.
if [[ -z "${EINFO_DEPLOY_EXEC_SOURCE_DIR:-}" ]]; then
    source_dir="$(cd "$(dirname "$0")" && pwd)"
    (umask 077; mkdir -p -- "${HOME}/.cache/einfo-deploy-tmp")
    exec_dir="$(mktemp -d "${HOME}/.cache/einfo-deploy-tmp/deploy.XXXXXXXX")"
    trap 'rm -rf -- "$exec_dir"' EXIT
    cp -- "$0" "$exec_dir/deploy.sh"
    # Separate whole-deployment lock, also for --skip-git. --close prevents
    # long-running child processes from inheriting the lock descriptor.
    lock_dir="$(cd "$source_dir/.." && pwd)/.git"
    [[ -d "$lock_dir" ]] || lock_dir="${HOME}/.cache/einfo-deploy-tmp"
    rc=0
    EINFO_DEPLOY_EXEC_SOURCE_DIR="$source_dir" flock -n -E 75 --close "$lock_dir/einfo-deploy.lock" bash "$exec_dir/deploy.sh" "$@" || rc=$?
    if (( rc == 75 )); then echo "Ein anderes EINFO-Deployment läuft bereits." >&2; fi
    exit "$rc"
fi
SCRIPT_DIR="$EINFO_DEPLOY_EXEC_SOURCE_DIR"
unset EINFO_DEPLOY_EXEC_SOURCE_DIR
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-${HOME}/einfo-backups/deploy-$(date +%Y%m%d-%H%M%S)}"
# /tmp kann ein tmpfs mit eigener Quota sein. Auch Git-Askpass benötigt daher
# einen kleinen, privaten Arbeitsordner auf dem persistenten Dateisystem.
DEPLOY_TMP_DIR="${DEPLOY_TMP_DIR:-${HOME}/.cache/einfo-deploy-tmp}"
CONFIG_FILE="${CONFIG_FILE:-/home/bfkdo/deploy.conf}"

SKIP_GIT=false
SKIP_BUILD=false
RESTART_CHATBOT=false
DRY_RUN=false
SETUP_NGINX=false
HYDRO_MODE=auto        # auto = nur wenn sich die Hydro-Pipeline geändert hat | force | skip
OLD_HEAD=""
NEW_HEAD=""
HYDRO_LOG="/tmp/einfo-hydro-rebuild.log"
# Loaded before any Git changes, so the recovery trap remains available.
source "$SCRIPT_DIR/deployRuntimeData.sh"
DEPLOY_STOPPED_SERVICES=()
DEPLOY_GIT_TOUCHED=false

# nginx-Upload-Grenze: Audiodateien sind im Adminpanel bis 200 MB einstellbar (+ Reserve für den Formular-Rahmen)
NGINX_UPLOAD_MB=210
# Nur für den exakten PostgreSQL-Restore-Endpunkt, passend zum EINFO-Standard (20 GiB).
NGINX_DB_RESTORE_MAX_BYTES="${NGINX_DB_RESTORE_MAX_BYTES:-21474836480}"

#-------------------------------------------------------------------------------
# Hilfsfunktionen
#-------------------------------------------------------------------------------

# Entfernt Zugangsdaten aus einer URL: https://user:token@host/... -> https://host/...
strip_credentials() {
    printf '%s\n' "$1" | sed -E 's#^(https?://)[^/@]+@#\1#'
}

# Führt git mit den Zugangsdaten aus GIT_REPO_URL aus, OHNE dass der Token in
# Prozessargumenten (ps, /proc/<pid>/cmdline – für alle Benutzer lesbar) oder in
# .git/config landet: Übergabe per GIT_ASKPASS + Umgebungsvariablen (nur für den
# eigenen Benutzer lesbar). Credential-Helper sind abgeschaltet (kein ~/.git-credentials).
git_with_creds() {
    local auth="${GIT_REPO_URL#*://}"
    local user pass rc=0 dir
    local token_file="$(dirname "$CONFIG_FILE")/.einfo-github-token"
    if [[ "$GIT_REPO_URL" == "https://github.com/IVOBLA/EINFO.git" && -f "$token_file" && ! -L "$token_file" ]]; then
        [[ "$(stat -c %a "$token_file")" == 600 && -r "$token_file" ]] || { log_error "GitHub-Token-Datei muss lesbar und auf Modus 600 beschränkt sein."; return 1; }
        user="x-access-token"; pass="$(cat "$token_file")"
        [[ -n "$pass" ]] || { log_error "GitHub-Token-Datei ist leer."; return 1; }
    elif [[ "$GIT_REPO_URL" == *://*@* ]]; then
        # Preserve the historic explicit credential URL option.
        auth="${auth%%@*}"
        if [[ "$auth" == *:* ]]; then user="${auth%%:*}"; pass="${auth#*:}"; else user="x-access-token"; pass="$auth"; fi
    else
        GIT_TERMINAL_PROMPT=0 git -c credential.helper= "$@"
        return
    fi
    if ! (umask 077; mkdir -p -- "$DEPLOY_TMP_DIR"); then
        log_error "Deployment-Tempverzeichnis nicht beschreibbar: $DEPLOY_TMP_DIR"
        return 1
    fi
    if ! dir="$(mktemp -d "$DEPLOY_TMP_DIR/askpass.XXXXXXXX")"; then
        log_error "Git-Authentifizierungsverzeichnis konnte nicht erstellt werden: $DEPLOY_TMP_DIR"
        return 1
    fi
    if ! cat > "$dir/askpass" <<'ASKPASS'
#!/bin/sh
case "$1" in *[Uu]sername*) printf '%s\n' "$GIT_CRED_USER" ;; *) printf '%s\n' "$GIT_CRED_PASS" ;; esac
ASKPASS
    then
        rm -rf -- "$dir"
        log_error "Git-Authentifizierungsdatei konnte nicht geschrieben werden: $DEPLOY_TMP_DIR"
        return 1
    fi
    if ! chmod 700 "$dir/askpass"; then
        rm -rf -- "$dir"
        return 1
    fi
    GIT_ASKPASS="$dir/askpass" GIT_CRED_USER="$user" GIT_CRED_PASS="$pass" GIT_TERMINAL_PROMPT=0 \
        git -c credential.helper= "$@" || rc=$?
    rm -rf -- "$dir"
    return $rc
}

log_info()    { echo -e "${BLUE}[INFO]${NC} $1"; }
log_success() { echo -e "${GREEN}[OK]${NC} $1"; }
log_warn()    { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error()   { echo -e "${RED}[ERROR]${NC} $1"; }

load_config() {
    if [[ -f "$CONFIG_FILE" ]]; then
        log_info "Lade Konfiguration aus $CONFIG_FILE"
        # CR entfernen: eine unter Windows bearbeitete deploy.conf (CRLF) würde sonst
        # "$'\r': command not found" auslösen und Werte wie SERVICE_NAME="kanban-server\r" setzen.
        # shellcheck source=/dev/null
        source <(tr -d '\r' < "$CONFIG_FILE")
    fi
}

ensure_git_repo() {
    if [[ -d "$PROJECT_DIR/.git" ]]; then
        return
    fi

    [[ -n "$GIT_REPO_URL" ]] || { log_error "Erstinstallation benötigt GIT_REPO_URL oder --repo."; return 1; }
    log_warn "Kein Git-Repository in $PROJECT_DIR gefunden, führe Erstinstallation durch..."

    local target_dir="${HOME}/kanban"
    local ts
    ts="$(date +%Y%m%d-%H%M%S)"

    cd "$HOME"

    if [[ -d "$target_dir" ]]; then
        log_info "Sichere vorhandenes Verzeichnis nach ${target_dir}_backup_${ts}"
        mv "$target_dir" "${target_dir}_backup_${ts}"
    fi

    log_info "Klone Repository nach $target_dir (Branch: $GIT_BRANCH)"
    git_with_creds clone --branch "$GIT_BRANCH" --single-branch "$(strip_credentials "$GIT_REPO_URL")" "$target_dir"

    rsync -a "${target_dir}_backup_${ts}/server/data/" "$target_dir/server/data/" 2>/dev/null || true

    PROJECT_DIR="$target_dir"
    log_success "Repository neu geklont: $PROJECT_DIR"
}

show_help() {
    cat << EOF
Verwendung: $(basename "$0") [OPTIONEN]

EINFO Deployment Script - Aktualisiert und startet den Service neu.

Aktuelles Projektverzeichnis: $PROJECT_DIR

Optionen:
    --fullsetup [OPTIONEN]  Vollständige Ubuntu-Neuinstallation (als erster Parameter, mit sudo);
                           Installationsoptionen: deploy.sh --fullsetup --help
    --mit-benchmark     Optionalen Benchmark-Katalog offline installieren (eigener Aufruf mit sudo)
    --ohne-benchmark    Modul-Tabellen und eigenen Admin-Dropin offline entfernen (eigener Aufruf mit sudo)
                        Beide Optionen nur separat oder mit --dry-run; keine Modellfreigabe.
    -h, --help          Diese Hilfe anzeigen
    -r, --repo URL      Git Repository URL (für frische Installation)
    -b, --branch NAME   Git-Branch (Standard: main)
    -s, --skip-git      Git pull überspringen
    -n, --skip-build    Build überspringen (nur Restart)
    -c, --chatbot       Chatbot-Service auch neu starten
    --hydro             Einzugsgebiete auf jeden Fall neu aufbauen (aus den Rohdaten, ohne Download)
    --skip-hydro        Einzugsgebiete nicht neu aufbauen
                        (Standard: automatisch, wenn 10_build_hydro_catchments.sql neuer ist als der
                        zuletzt angewendete Stand in einfo.hydro_meta)
    -x, --setup-nginx   Nginx-Konfiguration für WebSocket prüfen/setzen
    -d, --dry-run       Nur anzeigen, was gemacht würde

Umgebungsvariablen:
    GIT_REPO_URL        Repository URL (Standard: Git origin bei vorhandenem Repository)
    GIT_BRANCH          Git Branch (Standard: $GIT_BRANCH)
    SERVICE_NAME        Systemd Service Name (Standard: $SERVICE_NAME)
    PORT                Server Port (Standard: $PORT)
    NGINX_CONF_PATH     Nginx Config (optional; sonst automatische Erkennung)
    NGINX_DOMAIN        Domain (optional; sonst eindeutiger lokaler EINFO-Upstream in der Konfigurationsdatei)
    NGINX_DB_RESTORE_MAX_BYTES  PostgreSQL-Restore-Limit (Standard: $NGINX_DB_RESTORE_MAX_BYTES)
    BACKUP_DIR          Datenbackup (Standard: $BACKUP_DIR)
    DEPLOY_TMP_DIR      Git-Authentifizierung (Standard: $DEPLOY_TMP_DIR)

Konfigurationsdatei:
    $CONFIG_FILE

Beispiele:
    sudo bash $(basename "$0") --fullsetup --ohne-ki  # Neuinstallation
    $(basename "$0")                  # Standard-Deployment
    $(basename "$0") -b develop       # Von develop-Branch
    $(basename "$0") -c               # Mit Chatbot-Restart
    $(basename "$0") -n -s            # Nur Service-Restart
    $(basename "$0") -x               # Mit Nginx-Setup/Prüfung
    $(basename "$0") -x -c            # Nginx + Chatbot

EOF
}

check_prerequisites() {
    log_info "Prüfe Voraussetzungen..."

    if [[ ! -f "$PROJECT_DIR/package.json" ]]; then
        log_error "package.json nicht gefunden in $PROJECT_DIR"
        exit 1
    fi

    if ! command -v node &> /dev/null; then
        log_error "Node.js ist nicht installiert"
        exit 1
    fi

    if ! command -v npm &> /dev/null; then
        log_error "npm ist nicht installiert"
        exit 1
    fi

    if ! command -v git &> /dev/null; then
        log_error "git ist nicht installiert"
        exit 1
    fi

    log_success "Alle Voraussetzungen erfüllt"
    log_info "Node.js: $(node --version)"
    log_info "npm: $(npm --version)"
}

backup_data() {
    log_info "Erstelle Backup der Daten..."

    if [[ -d "$PROJECT_DIR/server/data" ]]; then
        # Ein eigenes Verzeichnis je Deployment; keine vorhandene Sicherung überschreiben.
        if ! (umask 077; mkdir -p -- "$(dirname "$BACKUP_DIR")" && mkdir -- "$BACKUP_DIR" && cp -r -- "$PROJECT_DIR/server/data" "$BACKUP_DIR/"); then
            log_error "Datensicherung fehlgeschlagen (Pfad: $BACKUP_DIR). Git-Update abgebrochen; ggf. unvollständiges Backup prüfen."
            return 1
        fi
        log_success "Backup erstellt: $BACKUP_DIR"
    else
        log_warn "Kein data-Verzeichnis gefunden, überspringe Backup"
    fi
}

# Ein Code-Update als root hinterlässt root-eigene Dateien in .git und im
# Code; jedes spätere reguläre Update bricht dann mitten im Checkout ab.
# Daher vor Sicherung, Dienststopp und erstem Git-Schreibzugriff prüfen.
check_repo_writable() {
    [[ "$SKIP_GIT" == true ]] && return 0
    if [[ $EUID -eq 0 ]]; then
        log_error "Code-Update nicht als root ausführen: bash script/deploy.sh (ohne sudo) als $(stat -c '%U' "$PROJECT_DIR")."
        exit 1
    fi
    local foreign
    foreign="$(find "$PROJECT_DIR" -name node_modules -prune -o -path "$PROJECT_DIR/server/data" -prune -o \
        ! -uid "$(id -u)" -print -quit 2>/dev/null || true)"
    if [[ -n "$foreign" ]]; then
        log_error "Nicht $(id -un) gehörende Datei im Installationsverzeichnis: ${foreign#"$PROJECT_DIR"/}"
        log_error "Vermutlich früher mit sudo ausgeführt. Beheben: sudo chown -R $(id -un):$(id -gn) \"$PROJECT_DIR\""
        exit 1
    fi
}

git_pull() {
    if [[ "$SKIP_GIT" == true ]]; then
        log_warn "Git pull übersprungen (--skip-git)"
        return
    fi

    log_info "Hole neuesten Code von Git (Branch: $GIT_BRANCH)..."

    cd "$PROJECT_DIR"
    OLD_HEAD="$(git rev-parse HEAD 2>/dev/null || true)"

    # Token nur aus deploy.conf (chmod 600) verwenden, NICHT in .git/config ablegen:
    # origin zeigt immer auf die URL ohne Zugangsdaten (entfernt auch Token aus älteren
    # Deployments); fetch/pull holen den Token per git_with_creds (GIT_ASKPASS).
    local fetch_url="origin"
    if [[ -n "$GIT_REPO_URL" ]]; then
        fetch_url="$(strip_credentials "$GIT_REPO_URL")"
        git remote set-url origin "$fetch_url"
    fi

    # Runtime changes are neither discarded nor stashed. A normal Vite
    # build modifies historically tracked files in server/dist; they are
    # regenerated after this update and must not require interaction.
    # Keep the original confirmation when --skip-build is requested.
    local code_status
    code_status="$(einfo_deploy_code_status "$PROJECT_DIR" "$SKIP_BUILD" --porcelain)"
    if [[ -n "$code_status" ]]; then
        log_warn "Lokale Code-Änderungen gefunden:"
        einfo_deploy_code_status "$PROJECT_DIR" "$SKIP_BUILD" --short

        read -p "Fortfahren und Code-Änderungen überschreiben? (y/N) " -n 1 -r
        echo
        if [[ ! $REPLY =~ ^[Yy]$ ]]; then
            log_error "Abgebrochen"
            exit 1
        fi
    fi

    # The services have been stopped and a separate backup created. Keep the
    # original directory itself, including untracked/ignored files, outside
    # all checkout paths. The EXIT trap restores it even on Git failure.
    einfo_deploy_hold_runtime_data "$PROJECT_DIR"
    DEPLOY_GIT_TOUCHED=true
    einfo_deploy_prepare_checkout "$PROJECT_DIR"
    if [[ -n "$(git status --porcelain --untracked-files=no -- . ':(exclude)server/data')" ]]; then
        git stash push -m "Auto-stash vor Deployment $(date +%Y%m%d-%H%M%S)" -- . ':(exclude)server/data'
        log_info "Lokale Code-Änderungen wurden gestasht"
    fi

    # GIT_TERMINAL_PROMPT=0 verhindert interaktive Passwortabfrage
    git_with_creds fetch "$fetch_url" "$GIT_BRANCH"
    # Tracking-Ref aktualisieren, da fetch per URL origin/<branch> nicht setzt
    git update-ref "refs/remotes/origin/$GIT_BRANCH" FETCH_HEAD
    git checkout "$GIT_BRANCH"
    git_with_creds pull "$fetch_url" "$GIT_BRANCH"
    # Versions-Tags holen (ein fetch per URL folgt Tags nicht zuverlässig) – sonst zeigt die
    # Login-Seite eine alte Version. Fehler hier sind nicht fatal.
    git_with_creds fetch --tags --force "$fetch_url" || log_warn "Tags konnten nicht geholt werden – Versionsanzeige evtl. veraltet"

    NEW_HEAD="$(git rev-parse HEAD 2>/dev/null || true)"
    einfo_deploy_restore_runtime_data
    log_success "Laufzeitdaten unverändert erhalten; Code aktualisiert auf $(git rev-parse --short HEAD)"
}

# Einzugsgebiete (einfo.hydro_*) aus den vorhandenen Rohdaten neu aufbauen, wenn sich die
# Pipeline geändert hat. Kein Download (Rohdaten bleiben in einfo.hydro_*_raw). Ein Fehler
# bricht das Deployment NICHT ab – die alten Tabellen bleiben dann bis zum nächsten Versuch.
rebuild_hydro() {
    [[ "$HYDRO_MODE" == skip ]] && { log_info "Einzugsgebiete: übersprungen (--skip-hydro)"; return 0; }
    if sudo bash "$PROJECT_DIR/script/databaseSetup.sh" geo rebuild "$HYDRO_MODE"; then
        log_success "Einzugsgebiete: Geo-Ziel geprüft, Aufbau aktuell."
    else
        log_warn "Einzugsgebiete: Neuaufbau fehlgeschlagen – bisherige Tabellen bleiben erhalten."
    fi
}

verify_database_architecture() {
    log_info "Drei-Datenbank-Schema auf dem eindeutig identifizierten lokalen Cluster prüfen..."
    sudo bash "$PROJECT_DIR/script/databaseSetup.sh" upgrade ||
        { log_error "Datenbank-Upgrade abgebrochen – keine Altmigration oder Service-Neustarts."; return 1; }
    log_success "Core, Config und Geo-Schema geprüft."
    if sudo bash "$PROJECT_DIR/script/databaseSetup.sh" geo districts; then
        log_info "Bezirksgrenzen: Importprüfung abgeschlossen (bei Installationen ohne OSM optional)."
    else
        log_warn "Bezirksgrenzen konnten nicht ergänzt werden; Bezirksabfragen bleiben bis zum erfolgreichen Import eingeschränkt. Wiederholung: sudo bash script/databaseSetup.sh geo districts"
    fi
    if sudo bash "$PROJECT_DIR/script/databaseSetup.sh" geo views; then
        log_info "Geo-Sichten: Prüfung abgeschlossen (bei Installationen ohne OSM optional)."
    else
        log_warn "Geo-Sichten konnten nicht aktualisiert werden; die bisherigen bleiben erhalten. Der nächste Lauf von deploy.sh versucht es erneut."
    fi
}

install_dependencies() {
    log_info "Installiere Abhängigkeiten..."
    cd "$PROJECT_DIR"
    npm ci --workspaces
    log_success "Abhängigkeiten installiert"
}

build_client() {
    if [[ "$SKIP_BUILD" == true ]]; then
        log_warn "Build übersprungen (--skip-build)"
        return
    fi

    log_info "Baue Client..."
    cd "$PROJECT_DIR"

    local version sha build_time
    if command -v git &> /dev/null && [[ -d "$PROJECT_DIR/.git" ]]; then
        sha="$(git rev-parse --short HEAD 2>/dev/null || true)"
        # Muster aus VERSION_TAG_PATTERNS (z. B. "ESASV* ELIS_*") für git describe bzw. als Regex für grep
        local -a match_args=()
        local pat regex=""
        local -a pats=()
        read -r -a pats <<< "$VERSION_TAG_PATTERNS"   # ohne Dateinamen-Erweiterung von „ESASV*“
        for pat in "${pats[@]}"; do
            match_args+=(--match "$pat")
            regex+="${regex:+|}^$(printf '%s' "$pat" | sed -e 's/[.[\^$+?(){}|]/\\&/g' -e 's/\*/.*/g')\$"
        done
        # Tag direkt auf HEAD (höchste Version), sonst nächstgelegener passender Tag davor
        version="$(git tag --points-at HEAD 2>/dev/null | grep -E "${regex:-^ELIS_}" | sort -V | tail -n1 || true)"
        if [[ -z "$version" ]]; then
            version="$(git describe --tags --always "${match_args[@]}" 2>/dev/null | sed -E 's/-[0-9]+-g[0-9a-f]+(-dirty)?$//' || true)"
        fi
        if [[ -z "$version" ]]; then
            version="$(git describe --tags --always --dirty 2>/dev/null | sed -E 's/-[0-9]+-g[0-9a-f]+(-dirty)?$//' || true)"
        fi
    fi
    [[ -z "$version" ]] && version="${sha:-unknown}"
    [[ -z "$sha" ]] && sha="unknown"
    build_time="$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date)"

    export NODE_ENV=production
    export VITE_APP_VERSION="$version"
    export VITE_GIT_SHA="$sha"
    export VITE_BUILD_TIME="$build_time"

    log_info "Build-Version: $VITE_APP_VERSION ($VITE_GIT_SHA) – $VITE_BUILD_TIME"
    npm run build
    log_success "Client erfolgreich gebaut"
}

fix_permissions() {
    log_info "Setze Dateiberechtigungen für data-Verzeichnis..."

    local data_dir="$PROJECT_DIR/server/data"

    if [[ ! -d "$data_dir" ]]; then
        log_warn "data-Verzeichnis nicht gefunden, überspringe Berechtigungs-Fix"
        return
    fi

    if sudo chown -R "${SERVICE_USER}:${SERVICE_USER}" "$data_dir" 2>/dev/null; then
        log_success "Berechtigungen gesetzt: $data_dir → ${SERVICE_USER}:${SERVICE_USER}"
    else
        log_warn "chown nicht möglich (kein sudo?). Prüfe Berechtigungen manuell:"
        log_warn "  sudo chown -R ${SERVICE_USER}:${SERVICE_USER} $data_dir"
    fi
}

# Dienst steuern, ohne an einer Passwortabfrage hängen zu bleiben:
#   1. systemctl ohne Rückfrage (klappt mit der polkit-Regel aus script/install_polkit_rule.sh)
#   2. sonst sudo (nutzt die bereits zwischengespeicherte sudo-Anmeldung, z. B. vom chown davor;
#      fragt sonst einmal im Terminal nach dem Passwort – ohne den polkit-Zeitablauf)
svc() {
    systemctl --no-ask-password "$@" 2>/dev/null && return 0
    log_info "  systemctl $* braucht Berechtigung – über sudo"
    sudo systemctl "$@"
}

# Never interrupt a known active/starting/unknown Stab for a code update.
# Check once before stopping, and again after all known writers are stopped.
deploy_inactive_stab() {
    # The backup-worker token is intentionally process-local. Deployment must
    # also check after stopping that process; use the root-bound local SQL
    # identity instead of the retired status JSON.
    sudo bash "$SCRIPT_DIR/checkDeployStab.sh"
}

deploy_stop_runtime_writers() {
    einfo_deploy_assert_no_runtime_hold "$PROJECT_DIR" || return 1
    [[ "$SKIP_GIT" != true ]] || return 0
    local name state load pid initial_state workdir service_user uid
    if [[ "$(systemctl show -p LoadState --value "$SERVICE_NAME" 2>/dev/null)" != loaded ]]; then
        log_error "Kein eindeutig verwalteter Serverdienst; Laufzeitdaten nicht sicher stilllegbar."
        return 1
    fi
    initial_state="$(systemctl show -p ActiveState --value "$SERVICE_NAME" 2>/dev/null)" || return 1
    pid="$(systemctl show -p MainPID --value "$SERVICE_NAME" 2>/dev/null)" || return 1
    case "$initial_state" in
        active)
            node "$SCRIPT_DIR/checkDeployDataRoot.mjs" "$PROJECT_DIR" "$pid" || return 1
            ;;
        inactive|failed)
            [[ "$pid" == 0 ]] || return 1
            workdir="$(systemctl show -p WorkingDirectory --value "$SERVICE_NAME" 2>/dev/null)" || return 1
            service_user="$(systemctl show -p User --value "$SERVICE_NAME" 2>/dev/null)" || return 1
            uid="$(id -u "${service_user:-root}")" || return 1
            node "$SCRIPT_DIR/checkDeployDataRoot.mjs" "$PROJECT_DIR" "$pid" "$workdir" "$uid" || return 1
            log_info "Serverdienst gestoppt; zuletzt registrierter Laufzeitdatenpfad geprüft."
            ;;
        *) log_error "Serverdienst im Übergangszustand ($initial_state); Deployment abgebrochen."; return 1 ;;
    esac
    deploy_inactive_stab || { log_error "Stabsstatus aktiv oder unbekannt; kein Code-Deployment." ; return 1; }
    einfo_deploy_begin_runtime_guard "$PROJECT_DIR" || return 1
    [[ "$(systemctl show -p ActiveState --value "$SERVICE_NAME" 2>/dev/null)" == "$initial_state" &&
       "$(systemctl show -p MainPID --value "$SERVICE_NAME" 2>/dev/null)" == "$pid" ]] || return 1
    for name in "$SERVICE_NAME" "$WMS_SERVICE_NAME" "$CHATBOT_SERVICE_NAME"; do
        load="$(systemctl show -p LoadState --value "$name" 2>/dev/null)" || [[ "$load" == not-found ]] || return 1
        [[ "$load" == not-found ]] && continue
        state="$(systemctl show -p ActiveState --value "$name" 2>/dev/null)" || return 1
        if [[ "$load" == masked && ( "$state" == inactive || "$state" == failed ) ]]; then continue; fi
        [[ "$load" == loaded ]] || return 1
        case "$state" in
            inactive|failed) ;;
            active)
                DEPLOY_STOPPED_SERVICES+=("$name")
                svc stop "$name" || return 1
                state="$(systemctl show -p ActiveState --value "$name" 2>/dev/null)" || return 1
                [[ "$state" == inactive || "$state" == failed ]] || return 1
                if [[ "$name" == "$CHATBOT_SERVICE_NAME" ]]; then RESTART_CHATBOT=true; fi
                ;;
            *) log_error "Dienstzustand $name ($state) nicht eindeutig; kein Deployment."; return 1 ;;
        esac
    done
    deploy_inactive_stab || { log_error "Stabsstatus hat sich geändert; Deployment abgebrochen." ; return 1; }
}

deploy_cleanup() {
    local rc=$? name
    trap - EXIT
    if ! einfo_deploy_restore_runtime_data; then
        log_error "Laufzeitdaten nicht zurückgestellt. Sicherung: $BACKUP_DIR; temporärer Datenpfad: $EINFO_DEPLOY_RUNTIME_HOLD. Keine Dienste neu starten!"
        exit 1
    fi
    if (( rc != 0 )) && (( ${#DEPLOY_STOPPED_SERVICES[@]} > 0 )); then
        if [[ "$DEPLOY_GIT_TOUCHED" == false ]]; then
            # No checkout touched: resume the services that were active.
            for name in "${DEPLOY_STOPPED_SERVICES[@]}"; do svc start "$name" || true; done
        else
            log_error "Deployment unvollständig. Laufzeitdaten sind zurückgestellt; Dienste bleiben vorsorglich gestoppt. Erst Code-/DB-Stand prüfen."
        fi
    fi
    exit "$rc"
}

restart_service() {
    log_info "Starte $SERVICE_NAME Service neu..."

    if systemctl is-active --quiet "$SERVICE_NAME"; then
        if svc restart "$SERVICE_NAME"; then log_success "$SERVICE_NAME Service neu gestartet"
        else log_error "Neustart fehlgeschlagen – der alte Server läuft weiter! Manuell: sudo systemctl restart $SERVICE_NAME"; return 1; fi
    elif [[ "$(systemctl show -p LoadState --value "$SERVICE_NAME" 2>/dev/null)" == loaded ]]; then
        if svc start "$SERVICE_NAME"; then log_success "$SERVICE_NAME Service gestartet"
        else log_error "Start fehlgeschlagen – manuell: sudo systemctl start $SERVICE_NAME"; return 1; fi
    else
        log_warn "Service $SERVICE_NAME nicht als systemd Service gefunden"
        log_info "Versuche manuellen Start..."
        cd "$PROJECT_DIR"
        export NODE_ENV=production
        export PORT="${PORT:-4040}"
        nohup npm run start > /tmp/kanban.log 2>&1 &
        log_success "Server manuell gestartet (Log: /tmp/kanban.log)"
    fi

    # WMS-Dienst (Lagekarte) mit neu starten, falls eingerichtet (script/LinuxServiceWms)
    if systemctl is-enabled --quiet "$WMS_SERVICE_NAME" 2>/dev/null || [[ " ${DEPLOY_STOPPED_SERVICES[*]} " == *" $WMS_SERVICE_NAME "* ]]; then
        svc restart "$WMS_SERVICE_NAME" && log_success "$WMS_SERVICE_NAME Service neu gestartet" \
            || log_warn "$WMS_SERVICE_NAME konnte nicht neu gestartet werden – manuell: sudo systemctl restart $WMS_SERVICE_NAME"
    fi
}

restart_chatbot() {
    if [[ "$RESTART_CHATBOT" != true ]]; then
        return
    fi

    log_info "Starte Chatbot Service neu..."

    if [[ "$(systemctl show -p LoadState --value "$CHATBOT_SERVICE_NAME" 2>/dev/null)" == loaded ]]; then
        if svc restart "$CHATBOT_SERVICE_NAME"; then log_success "Chatbot Service neu gestartet"
        else log_error "Chatbot-Neustart fehlgeschlagen – manuell: sudo systemctl restart $CHATBOT_SERVICE_NAME"; return 1; fi
    else
        log_warn "Chatbot Service nicht als systemd Service gefunden"
        if [[ -f "$PROJECT_DIR/chatbot/start_ubuntu.sh" ]]; then
            cd "$PROJECT_DIR/chatbot"
            nohup bash start_ubuntu.sh > /tmp/chatbot.log 2>&1 &
            log_success "Chatbot manuell gestartet (Log: /tmp/chatbot.log)"
        else
            log_error "Chatbot start_ubuntu.sh nicht gefunden"
        fi
    fi
}

# Der gleiche Loader wie server.js berücksichtigt .env/.ENV/dot.env,
# Anführungszeichen, Kommentare und deren tatsächliche Priorität.
resolve_nginx_port() {
    local port
    port=$(cd "$PROJECT_DIR/server" && PORT="$PORT" node "$SCRIPT_DIR/resolveNginxPort.mjs") || return 1
    [[ "$port" =~ ^[0-9]+$ ]] || return 1
    printf '%s\n' "$port"
}

# Keine projektspezifische Domain oder Site-Datei voraussetzen. Nur eine
# eindeutige Datei mit dem konfigurierten EINFO-Loopback-Upstream auswählen.
resolve_nginx_config() {
    command -v nginx &> /dev/null || return 0
    [[ -n "$NGINX_CONF_PATH" ]] && return 0
    local port file resolved
    local -a matches=()
    port=$(resolve_nginx_port) || { log_error "nginx: effektiven EINFO-Port nicht ermittelt."; return 1; }
    for file in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf; do
        [[ -f "$file" && -r "$file" ]] || continue
        if node "$SCRIPT_DIR/nginxRestoreConfig.mjs" "$file" "$NGINX_DOMAIN" "$NGINX_DB_RESTORE_MAX_BYTES" "$port" >/dev/null 2>&1; then
            resolved=$(realpath "$file")
            [[ " ${matches[*]} " == *" $resolved "* ]] || matches+=("$resolved")
        fi
    done
    if (( ${#matches[@]} == 1 )); then
        NGINX_CONF_PATH="${matches[0]}"
        log_info "nginx: EINFO-Konfiguration erkannt: $NGINX_CONF_PATH"
    elif (( ${#matches[@]} > 1 )); then
        log_error "nginx: mehrere mögliche EINFO-Konfigurationen; NGINX_CONF_PATH oder NGINX_DOMAIN setzen."
        printf '  Kandidat: %s\n' "${matches[@]}" >&2
        log_warn "Auch .bak-Dateien in sites-enabled können aktiv geladen werden. Sicherungen außerhalb der nginx-Include-Verzeichnisse aufbewahren."
        return 1
    elif [[ "$SETUP_NGINX" == true && -n "$NGINX_DOMAIN" ]]; then
        NGINX_CONF_PATH="/etc/nginx/sites-enabled/einfo.conf"
        [[ ! -e "$NGINX_CONF_PATH" ]] || { log_error "nginx: bestehende Konfiguration nicht eindeutig; NGINX_CONF_PATH setzen."; return 1; }
    elif [[ -n "$NGINX_DOMAIN" ]]; then
        log_error "nginx: kein EINFO-Upstream für NGINX_DOMAIN gefunden; NGINX_CONF_PATH prüfen."
        return 1
    else
        log_warn "nginx: kein eindeutiger EINFO-Upstream gefunden. Bei Reverse-Proxy-Betrieb NGINX_CONF_PATH/NGINX_DOMAIN setzen."
    fi
}

# Auch bei normalen Updates und nach dem optionalen nginx-Setup ausführen.
# Keine globale Anhebung auf 20 GiB und keine Änderungen fremder vHosts.
ensure_nginx_db_restore_location() {
    local conf="$NGINX_CONF_PATH"
    command -v nginx &> /dev/null || return 0
    [[ -n "$conf" ]] || return 0
    if [[ ! -f "$conf" ]]; then
        log_error "nginx: $conf fehlt; bei abweichendem Standort NGINX_CONF_PATH setzen."
        return 1
    fi
    local work upstream_port
    upstream_port=$(resolve_nginx_port) || { log_error "nginx: effektiven EINFO-Port nicht ermittelt."; return 1; }
    if ! mkdir -p -m 700 "$DEPLOY_TMP_DIR" ||
        ! work=$(mktemp -d "$DEPLOY_TMP_DIR/nginx-db-restore.XXXXXXXX"); then
        log_warn "nginx: privater Arbeitsordner für Restore-Konfiguration nicht verfügbar."
        return 0
    fi
    if ! cp -- "$conf" "$work/original.conf" ||
        ! node "$SCRIPT_DIR/nginxRestoreConfig.mjs" "$work/original.conf" "$NGINX_DOMAIN" "$NGINX_DB_RESTORE_MAX_BYTES" "$upstream_port" 1 "$NGINX_UPLOAD_MB" > "$work/candidate.conf"; then
        rm -rf -- "$work"
        log_error "nginx: PostgreSQL-Restore-Location nicht automatisch änderbar; NGINX_CONF_PATH, NGINX_DOMAIN und Server-Port prüfen."
        return 1
    fi
    # Nur die EINFO-Restore-Statistik, keine URL, IP, Header oder Request-Daten.
    # Root verwaltet Dateien; die App-Gruppe darf lesen. Andere (insbesondere
    # nginx-Worker nach Reopen) dürfen nur traversieren, nicht listen, lesen oder schreiben.
    if ! sudo install -d -o root -g "$SERVICE_USER" -m 0751 /var/log/einfo-nginx ||
       ! sudo touch /var/log/einfo-nginx/restore.log ||
       ! sudo chown "root:$SERVICE_USER" /var/log/einfo-nginx/restore.log ||
       ! sudo chmod 0640 /var/log/einfo-nginx/restore.log ||
       ! sudo install -o root -g root -m 0644 "$SCRIPT_DIR/nginxTechnicalLog.conf" /etc/nginx/conf.d/einfo-technical-log.conf; then
        log_error "nginx: technische Protokollierung konnte nicht eingerichtet werden."
        return 1
    fi
    printf '%s\n' '/var/log/einfo-nginx/restore.log {' '    daily' '    maxsize 5M' '    rotate 4' '    missingok' '    notifempty' "    create 0640 root $SERVICE_USER" '    postrotate' '        /usr/sbin/nginx -s reopen' '    endscript' '}' > "$work/logrotate"
    sudo install -o root -g root -m 0644 "$work/logrotate" /etc/logrotate.d/einfo-nginx || return 1
    if cmp -s "$work/original.conf" "$work/candidate.conf"; then
        sudo nginx -t && sudo nginx -s reload || return 1
        rm -rf -- "$work"
        return 0
    fi
    # Nicht in sites-enabled sichern: nginx lädt dort ggf. sämtliche Dateien.
    # Unveränderte Ausgangsdatei als Backup behalten; Symlinks nicht ersetzen.
    if ! cmp -s "$conf" "$work/original.conf"; then
        log_error "nginx-Konfiguration wurde zwischenzeitlich geändert – Restore-Location nicht angepasst."
        rm -rf -- "$work"
        return 1
    fi
    if sudo tee "$conf" < "$work/candidate.conf" > /dev/null &&
        sudo nginx -t && sudo nginx -s reload; then
        rm -f -- "$work/candidate.conf"
        log_success "nginx: PostgreSQL-Restore-Location eingerichtet (Backup: $work/original.conf)"
    else
        if sudo tee "$conf" < "$work/original.conf" > /dev/null && sudo nginx -t && sudo nginx -s reload; then
            log_error "nginx: Restore-Location konnte nicht aktiviert werden; ursprüngliche Konfiguration wiederhergestellt."
            return 1
        else
            log_error "nginx: Konfiguration konnte nicht sicher wiederhergestellt werden. Backup: $work/original.conf"
            return 1
        fi
    fi
}

setup_nginx() {
    if [[ "$SETUP_NGINX" != true ]]; then
        return
    fi

    log_info "Prüfe Nginx-Konfiguration (WebSocket + SSL)..."

    local conf="$NGINX_CONF_PATH"
    local domain="$NGINX_DOMAIN"
    [[ -n "$conf" ]] || { log_error "nginx: NGINX_CONF_PATH oder NGINX_DOMAIN setzen."; return 1; }

    local upstream_port
    upstream_port=$(resolve_nginx_port) || { log_error "nginx: effektiven EINFO-Port nicht ermittelt."; return 1; }

    # Prüfen ob Nginx verfügbar
    if ! command -v nginx &> /dev/null; then
        log_warn "Nginx nicht installiert — überspringe Nginx-Setup"
        return
    fi

    # shellcheck source=script/nginxConfigBackup.sh
    source "$SCRIPT_DIR/nginxConfigBackup.sh" || return 1
    local backup="" needs_rewrite=false
    local key_fix=false current_port=""
    if [[ ! -f "$conf" ]]; then
        log_warn "Nginx-Config nicht gefunden: $conf"
        # Do not overwrite a dangling symlink or another kind of existing path.
        [[ ! -e "$conf" && ! -L "$conf" ]] || return 1
        needs_rewrite=true
    else
        grep -q 'privkey\.key' "$conf" && key_fix=true
        for directive in 'proxy_set_header Upgrade' 'proxy_http_version 1.1' 'proxy_read_timeout'; do
            if ! grep -q "$directive" "$conf"; then
                log_warn "nginx: $directive fehlt in $conf"
                needs_rewrite=true
            fi
        done
        current_port=$(grep -oE 'proxy_pass[[:space:]]+http://127\.0\.0\.1:[0-9]+' "$conf" | grep -oE '[0-9]+$' | head -1 || true)
    fi

    if [[ "$needs_rewrite" == true ]]; then
        [[ "$domain" =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || { log_error "Für neue nginx-Konfiguration NGINX_DOMAIN ausdrücklich setzen."; return 1; }
    fi
    if [[ "$needs_rewrite" == false && "$key_fix" == false && ( -z "$current_port" || "$current_port" == "$upstream_port" ) ]]; then
        sudo nginx -t && sudo nginx -s reload || return 1
        log_success "Nginx-Konfiguration ist korrekt (WebSocket + SSL + Port)."
        return 0
    fi

    # Snapshot once, BEFORE any modification. Never store it in an include directory.
    if [[ -f "$conf" ]]; then
        backup=$(einfo_nginx_backup "$conf") || { log_error "nginx: Backup fehlgeschlagen; keine Änderung."; return 1; }
        log_info "nginx-Backup erstellt: $backup"
    fi

    if [[ "$needs_rewrite" == false ]]; then
        if { [[ "$key_fix" == false ]] || sudo sed --follow-symlinks -i 's|privkey\.key|privkey.pem|g' "$conf"; } &&
           { [[ -z "$current_port" || "$current_port" == "$upstream_port" ]] || sudo sed --follow-symlinks -i "s|proxy_pass http://127\.0\.0\.1:${current_port};|proxy_pass http://127.0.0.1:${upstream_port};|g" "$conf"; } &&
           sudo nginx -t && sudo nginx -s reload; then
            log_success "Nginx-Konfiguration korrigiert und neu geladen."
            return 0
        fi
        einfo_nginx_restore "$conf" "$backup" && sudo nginx -t && sudo nginx -s reload || log_error "nginx: Wiederherstellung prüfen: $backup"
        log_error "nginx: Änderung fehlgeschlagen; ursprüngliche Konfiguration wiederhergestellt bzw. Backup prüfen."
        return 1
    fi

    log_info "Schreibe vollständige Nginx-Konfiguration..."
    if ! sudo tee "$conf" > /dev/null << EOF
# EINFO nginx-Konfiguration
# Generiert von deploy.sh am $(date)

# 1) HTTP -> HTTPS
server {
    listen 80;
    server_name ${domain};
    return 301 https://\$host\$request_uri;
}

# 2) HTTPS Reverse Proxy
server {
    listen 443 ssl http2;
    server_name ${domain};

    ssl_certificate /etc/letsencrypt/live/${domain}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${domain}/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    # Uploads (Audiodateien für die Spracherkennung bis 200 MB einstellbar, Anhänge); nginx-Standard wäre 1 MB
    client_max_body_size ${NGINX_UPLOAD_MB}m;

    location / {
        proxy_pass http://127.0.0.1:${upstream_port};
        proxy_http_version 1.1;

        # WebSocket-Support (Socket.IO)
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";

        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Real-IP \$remote_addr;

        # Socket.IO keepalive
        proxy_read_timeout 86400;
    }
}
EOF
    then
        einfo_nginx_restore "$conf" "$backup" || log_error "nginx: Wiederherstellung prüfen: $backup"
        return 1
    fi

    log_success "Nginx-Konfiguration geschrieben."

    # Testen und laden
    if sudo nginx -t && sudo nginx -s reload; then
        log_success "Nginx erfolgreich neu geladen mit WebSocket-Support."
    else
        log_error "Nginx-Konfiguration nicht aktivierbar — stelle Backup wieder her..."
        if ! einfo_nginx_restore "$conf" "$backup" || ! sudo nginx -t || ! sudo nginx -s reload; then
            log_error "nginx: Wiederherstellung fehlgeschlagen; Konfiguration und Backup prüfen: $conf $backup"
        fi
        return 1
    fi
}

show_status() {
    echo ""
    log_info "=== Deployment Status ==="

    cd "$PROJECT_DIR"
    echo -e "${BLUE}Git Commit:${NC}    $(git rev-parse --short HEAD)"
    echo -e "${BLUE}Git Branch:${NC}    $(git branch --show-current)"
    echo -e "${BLUE}Letzter Commit:${NC} $(git log -1 --format='%s (%cr)')"

    if [[ -n "${VITE_APP_VERSION:-}" ]]; then
        echo -e "${BLUE}Build-Version:${NC} $VITE_APP_VERSION ($VITE_GIT_SHA) – $VITE_BUILD_TIME"
    fi

    echo ""
    if systemctl is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
        echo -e "${GREEN}$SERVICE_NAME:${NC} Läuft (Port: ${PORT})"
    else
        echo -e "${YELLOW}$SERVICE_NAME:${NC} Nicht aktiv"
    fi

    if [[ "$RESTART_CHATBOT" == true ]]; then
        if systemctl is-active --quiet "$CHATBOT_SERVICE_NAME" 2>/dev/null; then
            echo -e "${GREEN}Chatbot:${NC} Läuft"
        else
            echo -e "${YELLOW}Chatbot:${NC} Nicht aktiv"
        fi
    fi

    if [[ "$SETUP_NGINX" == true ]] && command -v nginx &> /dev/null; then
        if sudo nginx -t 2>/dev/null; then
            echo -e "${GREEN}Nginx:${NC} Konfiguration OK"
        else
            echo -e "${RED}Nginx:${NC} Konfigurationsfehler"
        fi
    fi

    echo ""
    log_success "Deployment abgeschlossen!"
}

#-------------------------------------------------------------------------------
# Hauptprogramm
#-------------------------------------------------------------------------------

# Explicit environment values and CLI options must win over saved defaults,
# especially during fullinstall or when moving to another domain.
repo_override="$GIT_REPO_URL"
branch_override=""
domain_override="$NGINX_DOMAIN"
path_override="$NGINX_CONF_PATH"
while [[ $# -gt 0 ]]; do
    case $1 in
        -h|--help)      show_help; exit 0 ;;
        -r|--repo)      repo_override="$2"; shift 2 ;;
        -b|--branch)    branch_override="$2"; shift 2 ;;
        -s|--skip-git)  SKIP_GIT=true; shift ;;
        -n|--skip-build) SKIP_BUILD=true; shift ;;
        -c|--chatbot)   RESTART_CHATBOT=true; shift ;;
        --hydro)        HYDRO_MODE=force; shift ;;
        --skip-hydro)   HYDRO_MODE=skip; shift ;;
        -x|--setup-nginx) SETUP_NGINX=true; shift ;;
        -d|--dry-run)   DRY_RUN=true; shift ;;
        *)
            log_error "Unbekannte Option: $1"
            show_help
            exit 1
            ;;
    esac
done

# Gespeicherte Werte laden, anschließend explizite Overrides anwenden.
load_config
[[ -z "$repo_override" ]] || GIT_REPO_URL="$repo_override"
[[ -z "$branch_override" ]] || GIT_BRANCH="$branch_override"
[[ -z "$domain_override" ]] || NGINX_DOMAIN="$domain_override"
[[ -z "$path_override" ]] || NGINX_CONF_PATH="$path_override"

echo ""
echo "==============================================="
echo "       EINFO Deployment Script"
echo "==============================================="
echo ""

if [[ "$DRY_RUN" == true ]]; then
    log_warn "DRY-RUN Modus - keine Änderungen"
    echo ""
    echo "Konfiguration:"
    echo "  Projektverz.:  $PROJECT_DIR"
    echo "  Branch:        $GIT_BRANCH"
    echo "  Service:       $SERVICE_NAME"
    echo "  Port:          $PORT"
    echo "  Datenbackup:   $BACKUP_DIR"
    echo "  Git-Temp:      $DEPLOY_TMP_DIR"
    echo ""
    echo "Geplante Aktionen:"
    echo "  1. Voraussetzungen prüfen"
    [[ "$SKIP_GIT" == true ]] || echo "  Vor Git-Update: inaktiven Stab prüfen, Dienste stilllegen, Laufzeitdaten schützen"
    echo "  2. Backup der Daten"
    [[ "$SKIP_GIT" != true ]]    && echo "  3. Git pull (Branch: $GIT_BRANCH)"
    echo "  4. npm ci --workspaces und Drei-Datenbank-Schema prüfen"
    [[ "$SKIP_BUILD" != true ]]  && echo "  5. Client bauen"
    case "$HYDRO_MODE" in
        force) echo "  5b. Einzugsgebiete neu aufbauen (--hydro)" ;;
        auto)  echo "  5b. Einzugsgebiete neu aufbauen, falls 10_build_hydro_catchments.sql neuer als der DB-Stand" ;;
    esac
    echo "  6. $SERVICE_NAME Service neu starten"
    [[ "$RESTART_CHATBOT" == true ]] && echo "  7. Chatbot Service neu starten"
    [[ "$SETUP_NGINX" == true ]]     && echo "  8. Nginx prüfen/konfigurieren ($NGINX_CONF_PATH)"
    echo "  9. PostgreSQL-Restore-Location in nginx prüfen ($NGINX_CONF_PATH)"
    echo ""
    exit 0
fi

# Deployment
ensure_git_repo
check_prerequisites
check_repo_writable
if ! sudo test -s /etc/einfo/database/bootstrap.json; then
    log_error "Keine Drei-Datenbank-Installation. Neue Architektur benötigt Neuinstallation; kein automatischer Altimport."
    exit 1
fi
trap deploy_cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
deploy_stop_runtime_writers
backup_data
git_pull
install_dependencies
verify_database_architecture
build_client
fix_permissions
rebuild_hydro
restart_service
restart_chatbot
resolve_nginx_config
setup_nginx
ensure_nginx_db_restore_location
show_status
