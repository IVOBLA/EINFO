#!/usr/bin/env bash
#===============================================================================
# ESAS/EINFO – Whisper (whisper.cpp) für die Spracheingabe installieren (OPTIONAL)
#
# Aufruf (als root):
#   sudo bash script/install_whisper.sh [--model small] [--user bfkdo] [--dir /home/bfkdo/whisper.cpp]
#   sudo bash script/install_whisper.sh --nur-modell medium     # nur ein weiteres Modell laden
#   sudo bash script/install_whisper.sh --alle-modelle          # alle mehrsprachigen Modelle laden (~11 GB)
#   sudo bash script/install_whisper.sh --nur-modell "small medium-q5_0"   # mehrere Modelle
#
# Was passiert:
#   - Build-Werkzeuge (cmake, g++, git) und ffmpeg (für Audiodateien) installieren
#   - whisper.cpp nach <dir> klonen und das Programm `whisper-server` bauen (nur CPU)
#   - Sprachmodell(e) (ggml) laden – im Adminpanel ist jedes installierte Modell wählbar
#   Der Dienst selbst wird vom EINFO-Server gestartet/gestoppt:
#   Adminpanel -> Spracheingabe -> "Whisper-Dienst aktiv" und Rollen freigeben.
#
# Wiederholbar (idempotent). Ohne Internetzugang auf github.com / huggingface.co nicht möglich;
# dann Programm und Modell auf einem anderen Rechner bauen/laden und nach <dir> kopieren.
#===============================================================================
set -euo pipefail

APP_USER="bfkdo"
WHISPER_DIR=""
MODEL="small"
# Alle mehrsprachigen Modelle von whisper.cpp (ohne reine Englisch-Modelle ".en" und ohne die
# überholten large-v1/large-v2). Zusammen ca. 11 GB; quantisierte (-q5/-q8) sind kleiner und schneller.
ALL_MODELS="tiny tiny-q5_1 tiny-q8_0 base base-q5_1 base-q8_0 small small-q5_1 small-q8_0 \
medium medium-q5_0 medium-q8_0 large-v3-turbo large-v3-turbo-q5_0 large-v3-turbo-q8_0 large-v3 large-v3-q5_0"
ONLY_MODEL=false
REF=""               # optional: Tag/Branch von whisper.cpp (Standard: Hauptzweig)
ASSUME_YES=false
REPO="https://github.com/ggml-org/whisper.cpp.git"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
info() { echo -e "${BLUE}[INFO]${NC} $*"; }
ok()   { echo -e "${GREEN}[OK]${NC} $*"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
die()  { echo -e "${RED}[FEHLER]${NC} $*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --model)       MODEL="$2"; shift 2 ;;
    --nur-modell)  MODEL="$2"; ONLY_MODEL=true; shift 2 ;;
    --alle-modelle) MODEL="$ALL_MODELS"; shift ;;
    --user)        APP_USER="$2"; shift 2 ;;
    --dir)         WHISPER_DIR="$2"; shift 2 ;;
    --ref)         REF="$2"; shift 2 ;;
    -y|--yes)      ASSUME_YES=true; shift ;;
    -h|--help)     sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)             die "Unbekannte Option: $1 (siehe --help)" ;;
  esac
done

[[ $EUID -eq 0 ]] || die "Bitte als root ausführen: sudo bash $0 ..."
for m in $MODEL; do [[ "$m" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "Ungültiger Modellname: $m"; done
id "$APP_USER" >/dev/null 2>&1 || die "Benutzer $APP_USER existiert nicht (--user)"
APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"
WHISPER_DIR="${WHISPER_DIR:-$APP_HOME/whisper.cpp}"
# The calling root shell may be in a directory inaccessible to APP_USER.
# Enter the application home before switching UID, including the git clone.
as_app() { (cd -- "$APP_HOME" && sudo -u "$APP_USER" -H bash -c "$*"); }

if ! $ONLY_MODEL; then
  info "Build-Werkzeuge installieren ..."
  apt-get update -q
  apt-get install -y -q build-essential cmake git curl ca-certificates ffmpeg

  if [[ ! -d "$WHISPER_DIR/.git" ]]; then
    info "whisper.cpp klonen nach $WHISPER_DIR ..."
    as_app "git clone --depth 1 ${REF:+--branch '$REF'} '$REPO' '$WHISPER_DIR'"
  else
    info "whisper.cpp vorhanden ($WHISPER_DIR) – nur neu bauen, falls das Programm fehlt"
  fi

  BIN="$WHISPER_DIR/build/bin/whisper-server"
  if [[ ! -x "$BIN" ]]; then
    info "whisper-server bauen (CPU, einige Minuten) ..."
    as_app "cd '$WHISPER_DIR' && cmake -B build -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_EXAMPLES=ON \
            && cmake --build build -j '$(nproc)' --config Release --target whisper-server"
  fi
  [[ -x "$BIN" ]] || die "whisper-server wurde nicht gebaut – Ausgabe oben prüfen (ggf. --ref <Tag> mit älterem Stand)."
  ok "whisper-server: $BIN"
fi

[[ -d "$WHISPER_DIR/models" ]] || die "$WHISPER_DIR/models fehlt – erst ohne --nur-modell installieren"
# Freier Platz (grob): bei vielen Modellen warnen statt mitten im Download abzubrechen
FREE_GB="$(df -BG --output=avail "$WHISPER_DIR/models" 2>/dev/null | tail -1 | tr -dc '0-9')"
COUNT=$(wc -w <<< "$MODEL")
if [[ $COUNT -gt 3 && -n "$FREE_GB" && $FREE_GB -lt 15 ]]; then
  warn "Nur ${FREE_GB} GB frei – alle Modelle brauchen ca. 11 GB."
fi
LOADED=0; FAILED=""
for m in $MODEL; do
  if [[ -s "$WHISPER_DIR/models/ggml-$m.bin" ]]; then
    ok "Modell $m bereits vorhanden"; LOADED=$((LOADED + 1)); continue
  fi
  info "Modell $m laden ..."
  if as_app "cd '$WHISPER_DIR' && bash models/download-ggml-model.sh '$m'" \
     && [[ -s "$WHISPER_DIR/models/ggml-$m.bin" ]]; then
    ok "Modell $m: $(du -h "$WHISPER_DIR/models/ggml-$m.bin" | cut -f1)"; LOADED=$((LOADED + 1))
  else
    warn "Modell $m konnte nicht geladen werden (Internet/huggingface.co prüfen)"; FAILED="$FAILED $m"
  fi
done
[[ $LOADED -gt 0 ]] || die "Kein Modell geladen."
[[ -z "$FAILED" ]] || die "Nicht geladen:$FAILED – später: sudo bash $0 --nur-modell \"${FAILED# }\""

# Nur bei abweichendem Verzeichnis muss der Server den Ort kennen (Standard: ~/whisper.cpp des Dienstbenutzers)
ENV_FILE="$(cd "$(dirname "$0")/.." && pwd)/server/.env"
if [[ "$WHISPER_DIR" != "$APP_HOME/whisper.cpp" && -f "$ENV_FILE" ]]; then
  if grep -q '^WHISPER_DIR=' "$ENV_FILE"; then sed -i "s|^WHISPER_DIR=.*|WHISPER_DIR=$WHISPER_DIR|" "$ENV_FILE"
  else echo "WHISPER_DIR=$WHISPER_DIR" >> "$ENV_FILE"; fi
  warn "WHISPER_DIR in server/.env gesetzt – Server neu starten: sudo systemctl restart kanban-server"
fi

echo ""
ok "Whisper ist installiert."
echo "  Nächste Schritte: Adminpanel -> Spracheingabe -> 'Whisper-Dienst aktiv' anhaken,"
echo "                    Rollen freigeben, speichern (kein Neustart des Servers nötig)."
echo "  Mikrofon im Browser braucht HTTPS (oder localhost)."
