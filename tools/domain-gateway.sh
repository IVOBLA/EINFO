#!/usr/bin/env bash
# =============================================================================
# domain-gateway.sh – SNI-Weiche + HTTPS-Domainverwaltung mit nginx/Let's Encrypt
#
#   sudo ./domain-gateway.sh init [--adopt]                        Ersteinrichtung
#   sudo ./domain-gateway.sh add-remote <domain> <ip[:port]> [http-ip[:port]]
#   sudo ./domain-gateway.sh add-local  <domain> <app-port> [max-upload]
#   sudo ./domain-gateway.sh add-vhost  <domain>
#   sudo ./domain-gateway.sh remove     <domain> [--purge-cert]
#   sudo ./domain-gateway.sh list
#   sudo ./domain-gateway.sh paths
#   sudo ./domain-gateway.sh verify     [--full]
#   sudo ./domain-gateway.sh regenerate
#   sudo ./domain-gateway.sh uninstall                             Gateway entfernen
#
#   remote = Zielserver hat eigenes Zertifikat, das Gateway leitet nur weiter
#   local  = Dienst läuft auf diesem Rechner, Zertifikat wird hier geholt
#   vhost  = eigener nginx-vHost auf diesem Rechner (z. B. DJI install.sh), der
#            selbst auf 127.0.0.1:<GW_LOCAL_PORT> ssl proxy_protocol lauscht
#
#   Nachträgliche Installation: Belegen vorhandene vHosts bereits Port 443, stellt
#   "init" sie (nach Rückfrage bzw. mit --adopt) auf den internen Port um und
#   trägt ihre Domains als "vhost" ein. "uninstall" stellt sie wieder auf 443.
#
#   Optional: LE_EMAIL=mail@domain.at sudo -E ./domain-gateway.sh ...
#   Paketverwaltung: apt, dnf/yum, zypper, pacman, apk (Alpine: vorher apk add bash)
#   Alle Pfade (nginx, Module, certbot, Dienst) werden automatisch ermittelt.
#   Ausführliche Anleitung: domain-gateway.md (gleicher Ordner)
# =============================================================================
set -euo pipefail

NAME=domain-gateway
MARK="# $NAME"
REG_DIR=/etc/$NAME
REG=$REG_DIR/domains.conf
WEBROOT=/var/lib/$NAME/acme
# Interne Ports (nur 127.0.0.1). Bewusst ungewöhnlich gewählt: 8443 nutzt z. B.
# die DJI-Anlage im Parallelbetrieb. Änderbar über GW_LOCAL_PORT / GW_RELAY_PORT.
# Bei "init" gewählte Werte werden in $GW_ENV gespeichert und danach immer
# von dort gelesen (andere Programme wie DJI install.sh lesen sie ebenfalls).
GW_ENV=/etc/$NAME/gateway.env
if [[ -f $GW_ENV && ${1:-} != init ]]; then
  GW_LOCAL_PORT=$(sed -n 's/^GW_LOCAL_PORT=//p' "$GW_ENV")
  GW_RELAY_PORT=$(sed -n 's/^GW_RELAY_PORT=//p' "$GW_ENV")
elif [[ -f $GW_ENV ]]; then
  GW_LOCAL_PORT=${GW_LOCAL_PORT:-$(sed -n 's/^GW_LOCAL_PORT=//p' "$GW_ENV")}
  GW_RELAY_PORT=${GW_RELAY_PORT:-$(sed -n 's/^GW_RELAY_PORT=//p' "$GW_ENV")}
fi
# IPv6 (auto|off): bei init gewählt und gespeichert, sonst gilt der gespeicherte Wert,
# solange GW_IPV6 nicht ausdrücklich gesetzt wird (sonst würde ein späteres add-*/remove/
# regenerate ein abgeschaltetes IPv6 stillschweigend wieder einschalten).
if [[ -z ${GW_IPV6:-} && -f $GW_ENV ]]; then
  GW_IPV6=$(sed -n 's/^GW_IPV6=//p' "$GW_ENV")
fi
GW_IPV6=${GW_IPV6:-auto}
case $GW_IPV6 in auto|off) ;; *) echo "GW_IPV6 muss 'auto' oder 'off' sein (ist: $GW_IPV6)" >&2; exit 1 ;; esac
LOCAL_TLS_PORT=${GW_LOCAL_PORT:-10443}   # HTTPS der lokalen Dienste
RELAY_PORT=${GW_RELAY_PORT:-10442}       # Relay zu den entfernten Zielservern
LE_EMAIL="${LE_EMAIL:-}"
PM=""

# werden von detect_paths() gesetzt
NGX_CONF="" NGX_DIR="" NGX_MODDIR="" NGX_SVC="" GW_DIR="" HTTP_DIR="" STREAM_DIR=""
DISABLED_DIR="" SNI_CONF="" P80_CONF="" LOCAL_CONF="" LE_DIR="" HOOK=""

die()  { echo "FEHLER: $*" >&2; exit 1; }
info() { echo "==> $*"; }
have() { command -v "$1" >/dev/null 2>&1; }

need_root() { [[ $EUID -eq 0 ]] || die "Bitte mit sudo ausführen."; }
need_init() { [[ -f $REG ]] || die "Noch nicht eingerichtet – zuerst: $0 init"; }

# ----------------------------------------------------------------------------
# Paketverwaltung
# ----------------------------------------------------------------------------
detect_pm() {
  local p
  for p in apt-get dnf yum zypper pacman apk; do
    have "$p" && { PM=$p; return 0; }
  done
  die "Keine bekannte Paketverwaltung gefunden (apt/dnf/yum/zypper/pacman/apk)."
}

pkg_refresh() {
  case $PM in
    apt-get) apt-get update -qq ;;
    pacman)  pacman -Sy --noconfirm >/dev/null ;;
    apk)     apk update -q ;;
    zypper)  zypper --non-interactive refresh >/dev/null ;;
    *) : ;;
  esac
}

pkg_install() {
  case $PM in
    apt-get) DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" ;;
    dnf|yum) "$PM" install -y -q "$@" ;;
    zypper)  zypper --non-interactive install -y "$@" ;;
    pacman)  pacman -S --noconfirm --needed "$@" ;;
    apk)     apk add -q "$@" ;;
  esac
}

pkg_try() {
  local p
  for p in "$@"; do
    pkg_install "$p" >/dev/null 2>&1 && return 0
  done
  return 1
}

ensure_cmd() {
  local cmd=$1; shift
  have "$cmd" && return 0
  info "Installiere $cmd …"
  pkg_try "$@" || die "Konnte $cmd nicht installieren (versucht: $*)."
  have "$cmd" || die "$cmd nach Installation nicht gefunden."
}

install_deps() {
  detect_pm
  info "Paketverwaltung: $PM ($(uname -m))"
  pkg_refresh

  # Alpine/Busybox: GNU-Werkzeuge nachrüsten (sort -V, grep \b, find …)
  [[ $PM == apk ]] && pkg_install grep sed findutils coreutils >/dev/null 2>&1 || true

  # RHEL-Klone: certbot liegt in EPEL
  if [[ $PM == dnf || $PM == yum ]] && [[ -f /etc/redhat-release ]] \
     && ! grep -qi fedora /etc/redhat-release && ! have certbot; then
    pkg_try epel-release || true
  fi

  ensure_cmd nginx   nginx
  ensure_cmd certbot certbot python3-certbot
  ensure_cmd openssl openssl
  ensure_cmd curl    curl
  ensure_cmd awk     gawk mawk
  ensure_cmd ss      iproute2 iproute
  ensure_cmd timeout coreutils
}

# ----------------------------------------------------------------------------
# Pfade automatisch ermitteln
# ----------------------------------------------------------------------------
detect_paths() {
  have nginx || die "nginx ist nicht installiert – zuerst: $0 init"
  local v; v=$(nginx -V 2>&1)

  # nginx.conf: aus Build-Optionen, sonst aus der Ausgabe von nginx -t
  NGX_CONF=$(sed -n 's/.*--conf-path=\([^ ]*\).*/\1/p' <<<"$v")
  if [[ -z $NGX_CONF || ! -f $NGX_CONF ]]; then
    NGX_CONF=$(nginx -t 2>&1 | sed -n 's/.*configuration file \([^ ]*\) .*/\1/p' | head -n1 || true)
  fi
  [[ -n $NGX_CONF && -f $NGX_CONF ]] || die "nginx-Hauptkonfiguration nicht gefunden."
  NGX_DIR=$(dirname "$NGX_CONF")

  # Modulverzeichnis (für Stream-Modul)
  NGX_MODDIR=$(sed -n 's/.*--modules-path=\([^ ]*\).*/\1/p' <<<"$v")

  # Dienstname (systemd/OpenRC)
  NGX_SVC=nginx
  if is_systemd; then
    NGX_SVC=$(systemctl list-unit-files --type=service --no-legend 2>/dev/null \
              | awk '$1 ~ /^nginx[^ ]*\.service$/ {sub(/\.service$/,"",$1); print $1; exit}')
    [[ -n $NGX_SVC ]] || NGX_SVC=nginx
  fi

  # Gateway-Verzeichnisse liegen neben der nginx.conf
  GW_DIR=$NGX_DIR/$NAME
  HTTP_DIR=$GW_DIR/http
  STREAM_DIR=$GW_DIR/stream
  DISABLED_DIR=$GW_DIR/disabled
  SNI_CONF=$STREAM_DIR/$NAME-sni.conf
  P80_CONF=$HTTP_DIR/$NAME-port80.conf
  LOCAL_CONF=$HTTP_DIR/$NAME-local.conf

  # certbot-Konfigurationsverzeichnis (Standard laut certbot selbst)
  LE_DIR=""
  if have certbot; then
    LE_DIR=$(certbot --help paths 2>/dev/null | tr '\n' ' ' \
             | sed -n 's/.*--config-dir CONFIG_DIR[^(]*(default: *\([^)]*\)).*/\1/p' || true)
  fi
  [[ -n $LE_DIR ]] || LE_DIR=/etc/letsencrypt
  HOOK=$LE_DIR/renewal-hooks/deploy/$NAME-reload.sh
}

# Alle Dateien, die nginx tatsächlich lädt (aus nginx -T)
nginx_files() {
  nginx -T 2>/dev/null | sed -n 's/^# configuration file \(.*\):$/\1/p' | sort -u || true
}

cmd_paths() {
  printf '%-26s %s\n' \
    "nginx.conf"            "$NGX_CONF" \
    "nginx-Module"          "${NGX_MODDIR:-(eingebaut/unbekannt)}" \
    "nginx-Dienst"          "$NGX_SVC" \
    "Gateway-Konfiguration" "$GW_DIR" \
    "Domain-Liste"          "$REG" \
    "ACME-Webroot"          "$WEBROOT" \
    "certbot"               "$LE_DIR" \
    "Reload-Hook"           "$HOOK"
}

# ----------------------------------------------------------------------------
# Dienste
# ----------------------------------------------------------------------------
is_systemd() { have systemctl && [[ -d /run/systemd/system ]]; }
is_openrc()  { have rc-service; }

nginx_active() {
  if is_systemd; then systemctl is-active --quiet "$NGX_SVC"
  elif is_openrc; then rc-service "$NGX_SVC" status >/dev/null 2>&1
  else pgrep -x nginx >/dev/null 2>&1
  fi
}

nginx_enable_start() {
  if is_systemd; then systemctl enable --now "$NGX_SVC" >/dev/null
  elif is_openrc; then rc-update add "$NGX_SVC" default >/dev/null 2>&1 || true; rc-service "$NGX_SVC" start
  else nginx
  fi
}

nginx_reload() {
  if ! nginx_active; then nginx_enable_start; return; fi
  if is_systemd; then systemctl reload "$NGX_SVC"
  elif is_openrc; then rc-service "$NGX_SVC" reload
  else nginx -s reload
  fi
}

# ----------------------------------------------------------------------------
# nginx-Grundeinrichtung
# ----------------------------------------------------------------------------
version_ge()    { [[ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" == "$2" ]]; }
nginx_version() { nginx -v 2>&1 | sed -n 's|.*nginx/\([0-9.]*\).*|\1|p'; }

# HTTP/2 erst ab nginx >= 1.30.7 (1.30.x) bzw. >= 1.31.9 (CVE-2026-123007);
# GW_HTTP2=off schaltet es immer ab.
http2_safe() {
  [[ ${GW_HTTP2:-auto} == off ]] && return 1
  local v; v=$(nginx_version)
  version_ge "$v" "1.31.9" && return 0
  [[ $v == 1.30.* ]] && version_ge "$v" "1.30.7" && return 0
  return 1
}

setup_nginx_includes() {
  mkdir -p "$HTTP_DIR" "$STREAM_DIR" "$DISABLED_DIR" "$WEBROOT/.well-known/acme-challenge"
  chmod 755 "$WEBROOT" "$WEBROOT/.well-known" "$WEBROOT/.well-known/acme-challenge"

  local need_http=0 need_stream=0
  # nur aktive (nicht auskommentierte) include-Zeilen zählen
  grep -qE "^[[:space:]]*include[[:space:]]+${HTTP_DIR//./\\.}/"   "$NGX_CONF" || need_http=1
  grep -qE "^[[:space:]]*include[[:space:]]+${STREAM_DIR//./\\.}/" "$NGX_CONF" || need_stream=1
  (( need_http || need_stream )) || return 0

  cp -a "$NGX_CONF" "$NGX_CONF.bak.$(date +%Y%m%d%H%M%S)"

  # include innerhalb von http { … } (unabhängig vom stream-Teil)
  if (( need_http )); then
    local t; t=$(mktemp)
    awk -v line="    include $HTTP_DIR/*.conf;  $MARK" '
      !done && /^[[:space:]]*http[[:space:]]*\{/ { print; print line; done=1; next }
      { print }' "$NGX_CONF" > "$t"
    grep -qF "$HTTP_DIR/" "$t" || { rm -f "$t"; die "http{}-Block in $NGX_CONF nicht gefunden."; }
    cat "$t" > "$NGX_CONF"; rm -f "$t"
  fi

  # stream { … }: vorhandenen Block (z. B. von DJI install.sh) mitnutzen,
  # sonst einen neuen auf oberster Ebene anlegen
  if (( need_stream )); then
    if grep -qE '^[[:space:]]*stream[[:space:]]*\{' "$NGX_CONF"; then
      local t2; t2=$(mktemp)
      awk -v line="    include $STREAM_DIR/*.conf;  $MARK" '
        !done && /^[[:space:]]*stream[[:space:]]*\{/ { print; print line; done=1; next }
        { print }' "$NGX_CONF" > "$t2"
      cat "$t2" > "$NGX_CONF"; rm -f "$t2"
      info "include im vorhandenen stream{}-Block ergänzt."
    else
      printf '\n%s\nstream {\n    include %s/*.conf;\n}\n' "$MARK" "$STREAM_DIR" >> "$NGX_CONF"
    fi
  fi
  info "$NGX_CONF ergänzt (Sicherung angelegt)."
}

ensure_stream_module() {
  local probe=$STREAM_DIR/00-probe.conf err attempt so
  printf 'server { listen 127.0.0.1:65011; ssl_preread on; proxy_pass 127.0.0.1:9; }\n' > "$probe"

  for attempt in 1 2 3; do
    if err=$(nginx -t 2>&1); then
      rm -f "$probe"; info "nginx stream/ssl_preread verfügbar."; return 0
    fi
    if grep -q 'unknown directive "stream"' <<<"$err"; then
      if (( attempt == 1 )); then
        info "Installiere nginx-Stream-Modul …"
        pkg_try libnginx-mod-stream nginx-mod-stream || true
      else
        so=$(find ${NGX_MODDIR:+"$NGX_MODDIR"} "$NGX_DIR" /usr/lib /usr/lib64 /usr/share/nginx \
               -name 'ngx_stream_module.so' 2>/dev/null | head -n1 || true)
        [[ -n $so ]] || break
        grep -qF "$so" "$NGX_CONF" || sed -i "1i load_module $so;  $MARK" "$NGX_CONF"
        info "load_module $so ergänzt."
      fi
    elif grep -q 'unknown directive "ssl_preread"' <<<"$err"; then
      rm -f "$probe"
      die "Dieses nginx wurde ohne ssl_preread gebaut – bitte nginx aus dem offiziellen nginx.org-Repository installieren."
    else
      rm -f "$probe"; echo "$err" >&2; die "nginx -t fehlgeschlagen."
    fi
  done
  rm -f "$probe"; echo "$err" >&2
  die "Stream-Modul konnte nicht aktiviert werden."
}

# Fremde default_server auf Port 80 deaktivieren (Standardseiten der Distribution)
disable_default_sites() {
  local f
  while IFS= read -r f; do
    [[ -n $f && -e $f ]] || continue
    [[ $f == "$GW_DIR"/* ]] && continue
    grep -qE 'listen[^;]*[^0-9]80[^0-9][^;]*default_server' "$f" || continue
    if [[ $f == "$NGX_CONF" ]]; then
      sed -i -E 's/(listen[^;]*[^0-9]80[^0-9][^;]*)[[:space:]]+default_server/\1/' "$f"
      info "default_server in $f entfernt."
    elif [[ -L $f ]]; then
      MOVED_DEFAULTS+=("L|$f|$(readlink "$f")")
      rm -f "$f"; info "Standardseite deaktiviert (Link entfernt): $f"
    else
      MOVED_DEFAULTS+=("M|$f|$DISABLED_DIR/$(basename "$f")")
      mv "$f" "$DISABLED_DIR/"; info "Standardseite nach $DISABLED_DIR verschoben: $f"
    fi
  done < <(nginx_files)
}

conflicting_443() {
  local f
  while IFS= read -r f; do
    [[ -n $f && -e $f ]] || continue
    [[ $f == "$GW_DIR"/* ]] && continue
    grep -qE '^[[:space:]]*listen[[:space:]]+([0-9.]+:|\[::\]:)?443([^0-9]|$)' "$f" && echo "$f"
  done < <(nginx_files)
  return 0
}

# ----------------------------------------------------------------------------
# Vorhandene vHosts übernehmen (nachträgliche Installation) / zurückgeben
# Gleiche Markierung wie DJI install.sh: "… # domain-gateway" bzw. "# domain-gateway-v6 …"
# ----------------------------------------------------------------------------
# Gateway: Original-Zeilen bleiben als Kommentar "# domain-gateway-orig …" bzw.
# "# domain-gateway-v6 …" erhalten; je server-Block folgt GENAU EINE interne
# listen-Zeile "… # domain-gateway" (auch bei vHosts nur mit [::]:443). Bereits
# markierte Zeilen werden auf den aktuellen Port gebracht (Portwechsel bei init).
adopt_file() {
  local f=$1 t; t=$(mktemp)
  awk -v port="$LOCAL_TLS_PORT" -v only="" '
    function ind(s) { match(s, /^[[:space:]]*/); return substr(s, 1, RLENGTH) }
    function gwl(s) { return ind(s) "listen 127.0.0.1:" port " ssl proxy_protocol; set_real_ip_from 127.0.0.1; real_ip_header proxy_protocol; # domain-gateway" }
    # Einen server-Block ausgeben; umgestellt wird nur, wenn "only" leer ist oder
    # einer seiner server_name in "only" steht.
    function flushblk(   i, l, gwdone) {
      gwdone = 0
      for (i = 1; i <= nb; i++) {
        l = buf[i]
        if (!(only == "" || hit)) { print l; continue }
        if (l ~ /^[[:space:]]*listen[^#]*# (dji|domain)-gateway$/) {
          if (!gwdone) { print gwl(l); gwdone = 1 }
        } else if (l ~ /^[[:space:]]*# (dji|domain)-gateway-(orig|v6) /) {
          print l
        } else if (l ~ /^[[:space:]]*listen[[:space:]]+\[::\]:443[^0-9;][^;]*ssl/) {
          print ind(l) "# domain-gateway-v6 " substr(l, length(ind(l)) + 1)
          if (!gwdone) { print gwl(l); gwdone = 1 }
        } else if (l ~ /^[[:space:]]*listen[[:space:]]+([0-9.]+:)?443[^0-9;][^;]*ssl/) {
          print ind(l) "# domain-gateway-orig " substr(l, length(ind(l)) + 1)
          if (!gwdone) { print gwl(l); gwdone = 1 }
        } else print l
      }
      nb = 0; hit = 0; insn = 0
    }
    BEGIN { n = split(only, a, /[[:space:]]+/); for (i = 1; i <= n; i++) if (a[i] != "") want[a[i]] = 1 }
    {
      if (!insrv && depth == 0 && $0 ~ /^[[:space:]]*server[[:space:]]*\{/) { insrv = 1; nb = 0; hit = 0; insn = 0 }
      if (insrv) {
        buf[++nb] = $0
        if (insn || $1 == "server_name")
          for (i = (insn ? 1 : 2); i <= NF; i++) {
            if ($i ~ /^#/) break
            x = $i; sub(/;.*$/, "", x); if (x in want) hit = 1
            if ($i ~ /;/) { insn = 0; break }
            insn = 1
          }
      } else print
      line = $0; o = gsub(/\{/, "", line); line = $0; c = gsub(/\}/, "", line); depth += o - c
      if (insrv && depth == 0 && c > 0) { flushblk(); insrv = 0 }
    }
    END { if (insrv) flushblk() }' "$f" > "$t"
  cmp -s "$f" "$t" || cat "$t" > "$f"
  rm -f "$t"
}

# Rückgabe: Original-Zeilen wiederherstellen, interne listen-Zeilen entfernen
# (ältere Markierung ohne Original → "listen 443 ssl;")
release_file() {
  local f=$1 t; t=$(mktemp)
  awk '
    function ind(s) { match(s, /^[[:space:]]*/); return substr(s, 1, RLENGTH) }
    /^[[:space:]]*# (dji|domain)-gateway-(orig|v6) / { x = $0; sub(/# (dji|domain)-gateway-(orig|v6) /, "", x); print x; orig = 1; next }
    /^[[:space:]]*listen[^#]*# (dji|domain)-gateway$/ { if (!orig) print ind($0) "listen 443 ssl;"; orig = 0; next }
    { orig = 0; print }' "$f" > "$t"
  cmp -s "$f" "$t" || cat "$t" > "$f"
  rm -f "$t"
}

# Analysiert alle server-Blöcke, die auf 443 ssl lauschen oder schon übernommen
# sind. Ausgabe: "NAME <domain>" je exaktem Namen, "BAD <Zeile> <Grund>" für Blöcke,
# die sich nicht exakt per SNI weiterleiten lassen (kein Name, Wildcard, Regex).
# server_name darf über mehrere Zeilen gehen.
vhost_scan() {
  awk '
    function endblk() {
      if (rel) {
        if (bad != "") print "BAD " start " " bad
        else if (cnt == 0) print "BAD " start " kein exakter server_name"
        else for (n in names) print "NAME " n
      }
      delete names; cnt = 0; rel = 0; bad = ""; insn = 0
    }
    function addname(x) {
      sub(/;.*$/, "", x)
      if (x == "" || x == "_" || x == "localhost") return
      if (x ~ /[*~]/ || x ~ /^\./) { bad = "Wildcard/Regex-Name " x; return }
      if (!(x in names)) { names[x] = 1; cnt++ }
    }
    {
      if (depth == 0 && $0 ~ /^[[:space:]]*server[[:space:]]*\{/) { endblk(); insrv = 1; start = NR }
      if (insrv && $0 ~ /^[[:space:]]*listen[^#]*# (dji|domain)-gateway$/) rel = 1
      if (insrv && $0 ~ /^[[:space:]]*listen[[:space:]]+(\[::\]:|[0-9.]+:)?443[^0-9;][^;]*ssl/) rel = 1
      if (insrv && (insn || $1 == "server_name")) {
        for (i = (insn ? 1 : 2); i <= NF; i++) {
          if ($i ~ /^#/) break
          addname($i)
          if ($i ~ /;/) { insn = 0; break }
          insn = 1
        }
      }
      line = $0; o = gsub(/\{/, "", line); line = $0; c = gsub(/\}/, "", line); depth += o - c
      if (insrv && depth == 0 && c > 0) { endblk(); insrv = 0 }
    }
    END { endblk() }' "$1"
}
adopted_names() { vhost_scan "$1" | awk '$1 == "NAME" { print $2 }' | sort -u; }

# Alle Dateien mit übernommenen listen-Zeilen – aktive (nginx -T) UND derzeit
# deaktivierte (z. B. sites-available ohne Link) unterhalb des nginx-Verzeichnisses
marked_files() {
  { nginx_files; grep -rlE "$MARK_RE" "$NGX_DIR" 2>/dev/null || true; } | while IFS= read -r f; do
    [[ -n $f && -f $f ]] || continue
    f=$(readlink -f "$f")
    [[ $f == "$GW_DIR"/* ]] && continue
    grep -qE "$MARK_RE" "$f" && echo "$f"
  done | sort -u
}
MARK_RE='^[[:space:]]*(listen[^#]*# (dji|domain)-gateway$|# (dji|domain)-gateway-(orig|v6) )'

ADOPT_BAK=""
ADOPT_FILES=()
bakname() { printf '%s' "$1" | tr '/' '%'; }

adopt_vhosts() {
  local f real names n
  : "${ADOPT_BAK:=$GW_DIR/backup/adopt-$(date +%Y%m%d-%H%M%S)}"
  mkdir -p "$ADOPT_BAK"
  # Vorab prüfen – erst wenn alle Dateien sauber weiterleitbar sind, wird etwas geändert
  local bad=""
  for f in "$@"; do
    real=$(readlink -f "$f")
    [[ $real == "$NGX_CONF" ]] && die "$NGX_CONF selbst enthält 'listen 443' – bitte von Hand in eine eigene vHost-Datei auslagern."
    bad+=$(vhost_scan "$real" | awk -v f="$real" '$1 == "BAD" { $1 = ""; print "   " f ": Zeile" $0 }')
  done
  [[ -z $bad ]] || die "Diese HTTPS-server-Blöcke lassen sich nicht exakt per Domainname weiterleiten
(Gateway braucht exakte server_name; Wildcards, Regex oder fehlende Namen gehen nicht):
$bad
Bitte dort exakte Namen eintragen oder den Block selbst verlagern – es wurde nichts geändert."

  for f in "$@"; do
    real=$(readlink -f "$f")
    cp -p "$real" "$ADOPT_BAK/$(bakname "$real")"
    adopt_file "$real"
    ADOPT_FILES+=("$real")
    names=$(adopted_names "$real")
    for n in $names; do
      if reg_has "$n" && awk -F'|' -v d="$n" '$1==d && $2=="vhost"{f=1} END{exit !f}' "$REG"; then
        info "$n ist bereits als vhost eingetragen – unverändert."
      else
        if reg_has "$n"; then info "$n war anders eingetragen – wird durch den übernommenen vHost ersetzt."; reg_del "$n"; fi
        echo "$n|vhost|127.0.0.1:$LOCAL_TLS_PORT|-" >> "$REG"
        info "übernommen: $n ($(basename "$real")) → 127.0.0.1:$LOCAL_TLS_PORT"
      fi
    done
  done
  # Übrig gebliebene 443-Zeilen (ohne ssl) oder ungültige Konfiguration → zurückrollen
  local rest; rest=$(conflicting_443 | tr '\n' ' ')
  if [[ -n $rest ]] || ! nginx -t >/dev/null 2>&1; then
    nginx -t 2>&1 | tail -n 5 >&2 || true
    die "Übernahme nicht möglich (verbleibende 443-Konfiguration: ${rest:-–})."   # Rollback über init_rollback
  fi
  info "Sicherungen der übernommenen vHosts: $ADOPT_BAK"
}

# Bricht init nach der Übernahme ab, werden die vHosts und die Domain-Liste
# wiederhergestellt (läuft als EXIT-Trap, solange INIT_DONE nicht gesetzt ist).
INIT_DONE=0
REG_BAK=""
MOVED_DEFAULTS=()
INIT_BAK=""
OLD_PORTS=""
OLD_LOCAL=""
init_rollback() {
  (( INIT_DONE )) && return 0
  local f e kind src dst
  echo "==> init abgebrochen – vorheriger Zustand wird wiederhergestellt." >&2
  if [[ -n $INIT_BAK && -d $INIT_BAK ]]; then
    [[ -f $INIT_BAK/nginx.conf ]] && cp -p "$INIT_BAK/nginx.conf" "$NGX_CONF"
    for f in "$SNI_CONF" "$P80_CONF" "$LOCAL_CONF"; do
      if [[ -f $INIT_BAK/$(basename "$f") ]]; then cp -p "$INIT_BAK/$(basename "$f")" "$f"; else rm -f "$f"; fi
    done
  fi
  for e in "${MOVED_DEFAULTS[@]}"; do
    IFS='|' read -r kind src dst <<<"$e"
    if [[ $kind == L ]]; then ln -sfn "$dst" "$src"; else mv -f "$dst" "$src"; fi
  done
  for f in "${ADOPT_FILES[@]}"; do cp -p "$ADOPT_BAK/$(bakname "$f")" "$f"; done
  [[ -n $REG_BAK && -f $REG_BAK ]] && cat "$REG_BAK" > "$REG"
  if nginx -t >/dev/null 2>&1; then nginx_reload >/dev/null 2>&1 || true; fi
}

# Fremde Programme (nicht nginx) auf den öffentlichen Ports 80/443?
# Ausgabe je Treffer: "<port> <programm> <pid>"
foreign_listeners() {
  local p
  for p in 80 443; do
    ss -ltnpH "sport = :$p" 2>/dev/null \
      | grep -o 'users:(([^)]*))' \
      | grep -o '"[^"]*",pid=[0-9]*' \
      | sed 's/^"\([^"]*\)",pid=\([0-9]*\)$/\1 \2/' \
      | awk -v p="$p" '$1 != "nginx" { print p, $1, $2 }'
  done | sort -u
}

check_foreign_ports() {
  local list; list=$(foreign_listeners)
  [[ -z $list ]] && return 0
  local hint="" port prog pid
  while read -r port prog pid; do
    hint+="   Port $port: $prog (PID $pid)"$'\n'
  done <<<"$list"
  die "Diese Programme (nicht nginx) belegen bereits Port 80/443 – das Gateway braucht beide Ports:
$hint
So geht es weiter (es wurde nichts geändert):
  1. Den Dienst auf einen anderen Port legen, z. B. HTTPS auf 127.0.0.1:9443 und
     (falls er sein Zertifikat selbst über Port 80 holt) HTTP auf 127.0.0.1:9080.
  2. init erneut ausführen.
  3. Den Dienst über das Gateway veröffentlichen (er behält sein Zertifikat):
       sudo $0 add-remote <domain> 127.0.0.1:9443 127.0.0.1:9080"
}

# Interne Ports dürfen nur von nginx (diesem Gateway) belegt sein
check_internal_ports() {
  local p users
  for p in "$RELAY_PORT" "$LOCAL_TLS_PORT"; do
    valid_port "$p"
    users=$(ss -ltnpH "sport = :$p" 2>/dev/null || true)
    [[ -n $users ]] || continue
    # erlaubt nur: nginx auf einem Port, den dieses Gateway schon vorher verwendet hat
    if ! { grep nginx <<<"$users" >/dev/null && [[ " $OLD_PORTS " == *" $p "* ]]; }; then
      die "Interner Port $p ist bereits belegt: $users
Anderen Port wählen, z. B.: sudo GW_LOCAL_PORT=11443 GW_RELAY_PORT=11442 $0 init"
    fi
  done
}

setup_firewall() {
  if have ufw && ufw status 2>/dev/null | grep "Status: active" >/dev/null; then
    ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
    info "ufw: 80/443 freigegeben."
  fi
  if have firewall-cmd && firewall-cmd --state >/dev/null 2>&1; then
    firewall-cmd --permanent --add-service=http --add-service=https >/dev/null
    firewall-cmd --reload >/dev/null
    info "firewalld: http/https freigegeben."
  fi
  if have getenforce && [[ $(getenforce) == Enforcing ]]; then
    setsebool -P httpd_can_network_connect 1
    have chcon && chcon -R -t httpd_sys_content_t "$WEBROOT" 2>/dev/null || true
    ensure_cmd semanage policycoreutils-python-utils policycoreutils-python
    local sp
    for sp in "$LOCAL_TLS_PORT" "$RELAY_PORT"; do
      semanage port -a -t http_port_t -p tcp "$sp" 2>/dev/null \
        || semanage port -m -t http_port_t -p tcp "$sp" 2>/dev/null || true
    done
    info "SELinux: nginx darf weiterleiten, das ACME-Webroot lesen und auf $RELAY_PORT/$LOCAL_TLS_PORT lauschen."
  fi
}

setup_renewal() {
  mkdir -p "$(dirname "$HOOK")"
  printf '#!/bin/sh\nnginx -t >/dev/null 2>&1 && nginx -s reload\n' > "$HOOK"
  chmod 755 "$HOOK"

  if is_systemd; then
    local tmr
    for tmr in certbot.timer certbot-renew.timer snap.certbot.renew.timer; do
      if systemctl list-unit-files --no-legend "$tmr" 2>/dev/null | grep "$tmr" >/dev/null; then
        systemctl enable --now "$tmr" >/dev/null 2>&1 || true
        info "Automatische Verlängerung über $tmr."; return 0
      fi
    done
  fi
  local cronfile
  if [[ -d /etc/periodic/daily ]]; then
    cronfile=/etc/periodic/daily/$NAME-certbot
    printf '#!/bin/sh\ncertbot renew -q\n' > "$cronfile"; chmod 755 "$cronfile"
    is_openrc && { rc-update add crond default >/dev/null 2>&1 || true; rc-service crond start >/dev/null 2>&1 || true; }
  else
    ensure_cmd crontab cron cronie
    mkdir -p /etc/cron.d
    printf 'SHELL=/bin/sh\n17 3,15 * * * root certbot renew -q\n' > "/etc/cron.d/$NAME-certbot"
    is_systemd && { systemctl enable --now cron >/dev/null 2>&1 || systemctl enable --now crond >/dev/null 2>&1 || true; }
  fi
  info "Automatische Verlängerung per cron."
}

# ----------------------------------------------------------------------------
# Domain-Liste
# ----------------------------------------------------------------------------
valid_domain() { [[ $1 =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$ ]] || die "Ungültige Domain: $1"; }
valid_port()   { [[ $1 =~ ^[0-9]{1,5}$ ]] && (( $1 > 0 && $1 < 65536 )) || die "Ungültiger Port: $1"; }
valid_size()   { [[ $1 =~ ^[0-9]+[kKmMgG]?$ ]] || die "Ungültige Upload-Größe: $1 (z. B. 100m)"; }
hostport() {
  local hp=$1 def=$2
  [[ $hp == *:* ]] || hp="$hp:$def"
  [[ $hp =~ ^[A-Za-z0-9.-]+:[0-9]{1,5}$ ]] || die "Ungültiges Ziel: $1 (erwartet IP oder IP:Port)"
  echo "$hp"
}
reg_has()     { awk -F'|' -v d="$1" '$1==d{f=1} END{exit !f}' "$REG"; }
reg_del()     { local t; t=$(mktemp); awk -F'|' -v d="$1" '$1!=d' "$REG" > "$t"; cat "$t" > "$REG"; rm -f "$t"; }
reg_entries() { grep -Ev '^[[:space:]]*(#|$)' "$REG" || true; }

# ----------------------------------------------------------------------------
# Konfiguration erzeugen, prüfen, bei Fehler zurückrollen
# ----------------------------------------------------------------------------
generate() {
  local tmp d t a b f listen_tls http2_line=""
  local -a local_names=()
  tmp=$(mktemp -d)

  # HTTP/2 nur bei nginx-Versionen mit Fix für CVE-2026-123007 (>= 1.30.7 bzw. >= 1.31.9)
  listen_tls="listen 127.0.0.1:$LOCAL_TLS_PORT ssl proxy_protocol;"
  if http2_safe; then
    if version_ge "$(nginx_version)" "1.25.1"; then http2_line="    http2 on;"
    else listen_tls="listen 127.0.0.1:$LOCAL_TLS_PORT ssl http2 proxy_protocol;"; fi
  fi

  # --- 443: SNI-Weiche (wird innerhalb von stream { } geladen) ----------------
  # Stufe 1 (Port 443): schickt per PROXY-Protokoll die echte Client-IP mit.
  #   lokale Domains → 127.0.0.1:LOCAL_TLS_PORT (nginx http, wertet PROXY-Protokoll aus)
  #   entfernte      → 127.0.0.1:RELAY_PORT (Relay, entfernt PROXY-Protokoll wieder)
  # Stufe 2 (Relay): leitet unverändert an den Zielserver weiter. Die
  #   Zielserver brauchen dadurch keine Änderung (auch alleine lauffähig).
  {
    echo "# AUTOMATISCH ERZEUGT von $NAME.sh – nicht von Hand ändern"
    echo 'map $ssl_preread_server_name $gw_entry {'
    while IFS='|' read -r d t a b; do
      if [[ $t == remote ]]; then printf '    %-40s 127.0.0.1:%s;\n' "$d" "$RELAY_PORT"
      else printf '    %-40s 127.0.0.1:%s;\n' "$d" "$LOCAL_TLS_PORT"; fi
    done < <(reg_entries)
    printf '    %-40s 127.0.0.1:9;\n' default   # nicht eingetragene Domains: geschlossen
    echo '}'
    echo
    echo 'map $ssl_preread_server_name $gw_remote {'
    while IFS='|' read -r d t a b; do
      [[ $t == remote ]] && printf '    %-40s %s;\n' "$d" "$a"
    done < <(reg_entries)
    printf '    %-40s 127.0.0.1:9;\n' default
    echo '}'
    cat <<EOF

server {
    listen 443;
    ssl_preread on;
    proxy_protocol on;
    proxy_pass \$gw_entry;
    proxy_connect_timeout 5s;
    proxy_timeout 1h;
}

server {
    listen 127.0.0.1:$RELAY_PORT proxy_protocol;
    ssl_preread on;
    proxy_pass \$gw_remote;
    proxy_connect_timeout 5s;
    proxy_timeout 1h;
}
EOF
  } > "$tmp/sni"

  # --- 80: Redirect + Let's-Encrypt-Prüfung ------------------------------------
  while IFS='|' read -r d t a b; do
    [[ $t == local ]] && local_names+=("$d")
  done < <(reg_entries)

  {
    echo "# AUTOMATISCH ERZEUGT von $NAME.sh – nicht von Hand ändern"
    echo 'map $host $gw_acme_backend {'
    while IFS='|' read -r d t a b; do
      [[ $t == remote ]] && printf '    %-40s %s;\n' "$d" "$b"
    done < <(reg_entries)
    printf '    %-40s 127.0.0.1:9;\n' default
    echo '}'
    if (( ${#local_names[@]} > 0 )); then
      cat <<EOF

server {
    listen 80;
    server_name ${local_names[*]};
    location /.well-known/acme-challenge/ { root $WEBROOT; }
    location / { return 301 https://\$host\$request_uri; }
}
EOF
    fi
    cat <<'EOF'

server {
    listen 80 default_server;
    server_name _;
    location /.well-known/acme-challenge/ {
        proxy_pass http://$gw_acme_backend;
        proxy_set_header Host $host;
        proxy_connect_timeout 5s;
    }
    location / { return 301 https://$host$request_uri; }
}
EOF
  } > "$tmp/p80"

  # --- Lokale Dienste: HTTPS intern auf 127.0.0.1:LOCAL_TLS_PORT----------------------
  {
    echo "# AUTOMATISCH ERZEUGT von $NAME.sh – nicht von Hand ändern"
    echo 'map $http_upgrade $gw_conn_upgrade { default upgrade; "" close; }'
    while IFS='|' read -r d t a b; do
      [[ $t == local ]] || continue
      if [[ ! -f $LE_DIR/live/$d/fullchain.pem ]]; then
        echo "# $d: noch kein Zertifikat – Block ausgelassen"; continue
      fi
      cat <<EOF

server {
    $listen_tls
$http2_line
    server_name $d;
    ssl_certificate     $LE_DIR/live/$d/fullchain.pem;
    ssl_certificate_key $LE_DIR/live/$d/privkey.pem;
    client_max_body_size $b;

    # echte Client-IP aus dem PROXY-Protokoll der Weiche übernehmen
    set_real_ip_from 127.0.0.1;
    real_ip_header   proxy_protocol;

    location / {
        proxy_pass http://127.0.0.1:$a;
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Upgrade           \$http_upgrade;
        proxy_set_header Connection        \$gw_conn_upgrade;
        proxy_buffering    off;
        proxy_read_timeout 300s;
    }
}
EOF
    done < <(reg_entries)
  } > "$tmp/local"

  # --- IPv6: öffentliche Listener auch auf [::] (wenn der Rechner IPv6 hat) -----
  # Übernommene vHosts verlieren ihr [::]:443 – das Gateway lauscht dann dort.
  if [[ ${GW_IPV6:-auto} != off && -f /proc/net/if_inet6 ]]; then
    sed -i 's/^    listen 443;$/&\n    listen [::]:443;/' "$tmp/sni"
    sed -i 's/^    listen 80 default_server;$/&\n    listen [::]:80 default_server;/; s/^    listen 80;$/&\n    listen [::]:80;/' "$tmp/p80"
  fi

  # --- Sichern, übernehmen, prüfen, ggf. Rollback ------------------------------
  for f in "$SNI_CONF" "$P80_CONF" "$LOCAL_CONF"; do
    [[ -f $f ]] && cp -a "$f" "$tmp/bak.$(basename "$f")"
  done
  install -m 644 "$tmp/sni"   "$SNI_CONF"
  install -m 644 "$tmp/p80"   "$P80_CONF"
  install -m 644 "$tmp/local" "$LOCAL_CONF"

  if nginx -t 2>"$tmp/err"; then
    nginx_reload
    info "nginx-Konfiguration übernommen."
    rm -rf "$tmp"
  else
    cat "$tmp/err" >&2
    for f in "$SNI_CONF" "$P80_CONF" "$LOCAL_CONF"; do
      if [[ -f "$tmp/bak.$(basename "$f")" ]]; then cp -a "$tmp/bak.$(basename "$f")" "$f"
      else rm -f "$f"; fi
    done
    rm -rf "$tmp"
    die "nginx -t fehlgeschlagen – vorherige Konfiguration wiederhergestellt."
  fi
}

# ----------------------------------------------------------------------------
# Überprüfung
# ----------------------------------------------------------------------------
V_ERR=0; V_WARN=0
v_ok()   { printf '  [OK]     %s\n' "$*"; }
v_warn() { printf '  [WARN]   %s\n' "$*"; V_WARN=$((V_WARN+1)); }
v_fail() { printf '  [FEHLER] %s\n' "$*"; V_ERR=$((V_ERR+1)); }

resolve4() {
  if have getent; then getent ahostsv4 "$1" 2>/dev/null | awk '{print $1}' | sort -u
  elif have nslookup; then nslookup "$1" 2>/dev/null | awk '/^Address/ && !/#/ {print $NF}' | sort -u
  fi
}
tcp_open() { local h=${1%:*} p=${1##*:}; timeout 3 bash -c "</dev/tcp/$h/$p" 2>/dev/null; }
cert_via_gateway() {
  echo | timeout 8 openssl s_client -connect 127.0.0.1:443 -servername "$1" 2>/dev/null \
    | openssl x509 2>/dev/null || true
}

cmd_verify() {
  local full=${1:-} d t a b c p pubip ips cert code tok c443
  V_ERR=0; V_WARN=0
  echo; echo "===== Überprüfung $(date '+%d.%m.%Y %H:%M') ====="

  echo "System:"
  for c in nginx certbot openssl curl ss; do
    if have "$c"; then v_ok "$c vorhanden"; else v_fail "$c fehlt"; fi
  done
  if nginx -t >/dev/null 2>&1; then v_ok "nginx-Konfiguration gültig ($NGX_CONF)"; else v_fail "nginx -t schlägt fehl"; fi
  if nginx_active; then v_ok "Dienst $NGX_SVC läuft"; else v_fail "Dienst $NGX_SVC läuft nicht"; fi
  for p in 80 443; do
    if ss -ltnp 2>/dev/null | grep -E "[:.]$p[[:space:]]" | grep nginx >/dev/null; then v_ok "nginx lauscht auf Port $p"
    else v_fail "Port $p wird nicht von nginx belegt"; fi
  done
  if ss -ltnpH "sport = :$RELAY_PORT" 2>/dev/null | grep nginx >/dev/null; then v_ok "Relay lauscht intern auf $RELAY_PORT"
  else v_fail "Relay auf Port $RELAY_PORT läuft nicht (Port belegt? GW_RELAY_PORT)"; fi
  local fl; fl=$(foreign_listeners | awk '{printf "%s:%s(%s) ", $1, $2, $3}')
  if [[ -z $fl ]]; then v_ok "keine fremden Programme auf Port 80/443"; else v_fail "fremde Programme auf Port 80/443: $fl"; fi
  c443=$(conflicting_443 | tr '\n' ' ')
  if [[ -z $c443 ]]; then v_ok "keine fremde Konfiguration auf Port 443"; else v_fail "fremde 443-Konfiguration: $c443"; fi
  if nginx -T 2>/dev/null | grep "ssl_preread on" >/dev/null; then v_ok "SNI-Weiche aktiv"; else v_fail "SNI-Weiche nicht geladen"; fi
  if [[ -x $HOOK ]]; then v_ok "nginx-Reload nach Zertifikatsverlängerung eingerichtet"; else v_warn "Reload-Hook fehlt ($HOOK)"; fi
  if is_systemd && systemctl list-timers --all 2>/dev/null | grep certbot >/dev/null; then v_ok "certbot-Timer aktiv"
  elif [[ -f /etc/cron.d/$NAME-certbot || -f /etc/periodic/daily/$NAME-certbot ]]; then v_ok "certbot-Cronjob vorhanden"
  else v_warn "keine automatische Zertifikatsverlängerung gefunden"; fi

  pubip=$(curl -4 -s --max-time 5 https://api.ipify.org 2>/dev/null || true)
  if [[ -n $pubip ]]; then v_ok "öffentliche IP: $pubip"; else v_warn "öffentliche IP nicht ermittelbar (offline?)"; fi

  while IFS='|' read -r d t a b; do
    echo; echo "$d  ($t → $a)"

    ips=$(resolve4 "$d" | tr '\n' ' ' || true)
    if [[ -z ${ips// /} ]]; then v_warn "DNS: keine Auflösung"
    elif [[ -n $pubip && " $ips " != *" $pubip "* ]]; then v_warn "DNS zeigt auf ${ips% }, öffentliche IP ist $pubip (bei LTE-Rückfall normal)"
    else v_ok "DNS: ${ips% }"; fi

    if [[ $t == remote ]]; then
      if tcp_open "$a"; then v_ok "HTTPS-Ziel $a erreichbar"; else v_fail "HTTPS-Ziel $a NICHT erreichbar"; fi
      if tcp_open "$b"; then v_ok "HTTP-Ziel $b erreichbar (Zertifikatsprüfung)"
      else v_warn "HTTP-Ziel $b nicht erreichbar – Zertifikatsverlängerung am Zielserver schlägt fehl"; fi
    elif [[ $t == local ]]; then
      if tcp_open "127.0.0.1:$a"; then v_ok "lokaler Dienst auf Port $a läuft"; else v_fail "lokaler Dienst auf Port $a läuft NICHT"; fi
    else
      if vhost_ready "$d"; then
        v_ok "eigener vHost lauscht auf 127.0.0.1:$LOCAL_TLS_PORT (proxy_protocol)"
      else
        v_fail "kein vHost für $d auf 127.0.0.1:$LOCAL_TLS_PORT ssl proxy_protocol (Anwendung im Gateway-Modus einrichten)"
      fi
    fi

    cert=$(cert_via_gateway "$d")
    if [[ -z $cert ]]; then
      v_fail "keine TLS-Antwort über die Weiche"
    else
      if openssl x509 -noout -text <<<"$cert" | grep -F "DNS:$d" >/dev/null; then v_ok "Zertifikat passt zur Domain"
      else v_fail "Zertifikat gehört NICHT zu $d"; fi
      if ! openssl x509 -noout -checkend 0 <<<"$cert" >/dev/null; then v_fail "Zertifikat abgelaufen"
      elif ! openssl x509 -noout -checkend 1209600 <<<"$cert" >/dev/null; then v_warn "Zertifikat läuft in < 14 Tagen ab"
      else v_ok "Zertifikat gültig bis $(openssl x509 -noout -enddate <<<"$cert" | cut -d= -f2)"; fi
    fi

    code=$(curl -sk -o /dev/null -w '%{http_code}' --max-time 10 --resolve "$d:443:127.0.0.1" "https://$d/" || true)
    case $code in
      000|502|503|504) v_fail "HTTPS-Aufruf liefert $code" ;;
      *) v_ok "HTTPS-Aufruf liefert $code" ;;
    esac

    if [[ $t == local ]]; then
      tok="$NAME-check-$$"
      echo "$tok" > "$WEBROOT/.well-known/acme-challenge/$tok"
      if [[ "$(curl -s --max-time 5 -H "Host: $d" "http://127.0.0.1/.well-known/acme-challenge/$tok" || true)" == "$tok" ]]; then
        v_ok "Zertifikatsprüfung über Port 80 funktioniert"
      else v_fail "Zertifikatsprüfung über Port 80 funktioniert NICHT"; fi
      rm -f "$WEBROOT/.well-known/acme-challenge/$tok"
    else
      code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 -H "Host: $d" "http://127.0.0.1/.well-known/acme-challenge/$NAME-check" || true)
      case $code in
        000|502|504) v_warn "Zertifikatsprüfung über Port 80 liefert $code${b:+ (Ziel $b)}" ;;
        *) v_ok "Zertifikatsprüfung über Port 80 erreichbar ($code)" ;;
      esac
    fi
  done < <(reg_entries)

  if [[ $full == --full ]]; then
    echo; echo "Testlauf Zertifikatsverlängerung (Let's-Encrypt-Staging):"
    if certbot renew --dry-run -q >/dev/null 2>&1; then v_ok "certbot renew --dry-run erfolgreich"
    else v_fail "certbot renew --dry-run fehlgeschlagen"; fi
  fi

  echo; echo "===== Ergebnis: $V_ERR Fehler, $V_WARN Warnungen ====="
  (( V_ERR == 0 ))
}

# ----------------------------------------------------------------------------
# Befehle
# ----------------------------------------------------------------------------
cmd_init() {
  install_deps
  detect_paths
  check_foreign_ports       # vor jeder Änderung: fremde Programme auf 80/443?
  mkdir -p "$REG_DIR"
  [[ -f $REG ]] || echo "# domain|typ|ziel|zusatz  (verwaltet von $NAME.sh)" > "$REG"
  valid_port "$LOCAL_TLS_PORT"; valid_port "$RELAY_PORT"
  [[ $LOCAL_TLS_PORT != "$RELAY_PORT" ]] || die "GW_LOCAL_PORT und GW_RELAY_PORT müssen verschieden sein (beide $LOCAL_TLS_PORT)."
  REG_BAK=$(mktemp); cp -p "$REG" "$REG_BAK"
  # Zustand vor init sichern (nginx.conf, erzeugte Dateien) – Rollback bei jedem Abbruch
  INIT_BAK=$(mktemp -d)
  cp -p "$NGX_CONF" "$INIT_BAK/nginx.conf"
  local gf
  for gf in "$SNI_CONF" "$P80_CONF" "$LOCAL_CONF"; do [[ -f $gf ]] && cp -p "$gf" "$INIT_BAK/"; done
  if [[ -f $GW_ENV ]]; then
    OLD_PORTS="$(sed -n 's/^GW_\(LOCAL\|RELAY\)_PORT=//p' "$GW_ENV" | tr '\n' ' ')"
    OLD_LOCAL="$(sed -n 's/^GW_LOCAL_PORT=//p' "$GW_ENV")"
  fi
  trap init_rollback EXIT
  setup_nginx_includes
  ensure_stream_module
  disable_default_sites
  check_internal_ports

  # Portwechsel: nur möglich, wenn jede vhost-Domain in einer markierten (vom
  # Gateway bzw. DJI install.sh verwalteten) Datei liegt – sonst bliebe sie am alten Port
  if [[ -n $OLD_LOCAL && $OLD_LOCAL != "$LOCAL_TLS_PORT" ]]; then
    local known missing="" vd
    known=$(marked_files | while IFS= read -r mf2; do adopted_names "$mf2"; done | sort -u)
    while IFS='|' read -r vd t _ _; do
      [[ $t == vhost ]] || continue
      grep -qxF "$vd" <<<"$known" || missing+=" $vd"
    done < <(reg_entries)
    [[ -z $missing ]] || die "Portwechsel auf $LOCAL_TLS_PORT nicht möglich – diese Domains haben eigene, nicht markierte vHosts:$missing
Deren listen-Zeile zuerst selbst auf 127.0.0.1:$LOCAL_TLS_PORT umstellen oder beim bisherigen Port bleiben."
  fi

  # Bereits übernommene vHosts auf den aktuellen internen Port bringen (Portwechsel)
  ADOPT_BAK=$GW_DIR/backup/adopt-$(date +%Y%m%d-%H%M%S); mkdir -p "$ADOPT_BAK"
  local mf
  while IFS= read -r mf; do
    [[ -n $mf ]] || continue
    if grep -qE '^[[:space:]]*listen[^#]*# (dji|domain)-gateway$' "$mf"; then
      cp -p "$mf" "$ADOPT_BAK/$(bakname "$mf")"; ADOPT_FILES+=("$mf")
      adopt_file "$mf"
      awk -F'|' -v p="127.0.0.1:$LOCAL_TLS_PORT" 'BEGIN{OFS="|"} $2=="vhost"{$3=p} {print}' "$REG" > "$REG.tmp" && cat "$REG.tmp" > "$REG" && rm -f "$REG.tmp"
    fi
  done < <(marked_files)

  # Nachträgliche Installation: vorhandene HTTPS-vHosts hinter das Gateway stellen
  local -a c443=()
  mapfile -t c443 < <(conflicting_443)
  if (( ${#c443[@]} > 0 )); then
    echo "Diese nginx-Konfiguration belegt bereits Port 443:"
    printf '   %s\n' "${c443[@]}"
    echo "Sie wird auf 127.0.0.1:$LOCAL_TLS_PORT umgestellt; ihre Domains werden über das Gateway erreichbar"
    echo "(Zertifikate, Port-80-Blöcke und alle übrigen Einstellungen bleiben unverändert)."
    if [[ $ADOPT != 1 && -t 0 ]]; then
      local a; read -r -p "Jetzt umstellen? [J/n] " a
      [[ -z $a || $a =~ ^[JjYy] ]] && ADOPT=1
    fi
    [[ $ADOPT == 1 ]] || die "Abgebrochen. Ohne Rückfrage: sudo $0 init --adopt"
    adopt_vhosts "${c443[@]}"
  fi
  setup_firewall
  setup_renewal
  generate
  # Erst jetzt gilt das Gateway als eingerichtet (andere Installer lesen gateway.env)
  printf 'GW_LOCAL_PORT=%s\nGW_RELAY_PORT=%s\nGW_IPV6=%s\nGW_SCRIPT=%s\n' \
    "$LOCAL_TLS_PORT" "$RELAY_PORT" "$GW_IPV6" "$(readlink -f "$0")" > "$GW_ENV.tmp"
  chmod 644 "$GW_ENV.tmp"; mv -f "$GW_ENV.tmp" "$GW_ENV"
  INIT_DONE=1; trap - EXIT; rm -rf "$REG_BAK" "$INIT_BAK"
  info "Einrichtung abgeschlossen. Ermittelte Pfade:"
  cmd_paths
  cmd_verify || true
}

cmd_add_remote() {
  [[ $# -ge 2 ]] || die "Aufruf: $0 add-remote <domain> <ip[:port]> [http-ip[:port]]"
  local d=$1 https http
  valid_domain "$d"
  https=$(hostport "$2" 443)
  http=$(hostport "${3:-${2%%:*}}" 80)
  reg_has "$d" && { info "$d existiert – wird ersetzt."; reg_del "$d"; }
  echo "$d|remote|$https|$http" >> "$REG"
  generate
  info "$d → $https (Zertifikat liegt am Zielserver)"
  maybe_verify
}

cmd_add_local() {
  [[ $# -ge 2 ]] || die "Aufruf: $0 add-local <domain> <app-port> [max-upload]"
  local d=$1 port=$2 size=${3:-100m}
  valid_domain "$d"; valid_port "$port"; valid_size "$size"
  reg_has "$d" && { info "$d existiert – wird ersetzt."; reg_del "$d"; }
  echo "$d|local|$port|$size" >> "$REG"
  generate      # Port 80 für die Prüfung bereitstellen

  if [[ ! -f $LE_DIR/live/$d/fullchain.pem ]]; then
    info "Zertifikat für $d holen …"
    local -a mail=(--register-unsafely-without-email)
    [[ -n $LE_EMAIL ]] && mail=(--email "$LE_EMAIL")
    # --cert-name erzwingt das Verzeichnis live/<domain> (kein live/<domain>-0001)
    certbot certonly --webroot -w "$WEBROOT" -d "$d" --cert-name "$d" \
      --non-interactive --agree-tos "${mail[@]}" \
      || die "certbot fehlgeschlagen – DNS von $d und Portfreigabe 80 am Router prüfen, dann erneut: $0 add-local $d $port $size"
  fi
  [[ -f $LE_DIR/live/$d/fullchain.pem && -f $LE_DIR/live/$d/privkey.pem ]] \
    || die "Zertifikat für $d nicht unter $LE_DIR/live/$d gefunden. Vorhandene Zertifikate: certbot certificates"
  generate      # jetzt mit HTTPS-Block
  info "$d → 127.0.0.1:$port (Upload max. $size)"
  maybe_verify
}

# Lauscht für <domain> ein server-Block auf 127.0.0.1:<LOCAL_TLS_PORT> ssl proxy_protocol?
# (server_name auch mehrzeilig)
vhost_ready() {
  nginx -T 2>/dev/null | awk -v d="$1" -v p="127.0.0.1:$LOCAL_TLS_PORT" '
    function endblk() { if (l && n) f = 1; l = 0; n = 0; insn = 0 }
    {
      if (depth == 0 && $0 ~ /^[[:space:]]*server[[:space:]]*\{/) endblk()
      if ($0 ~ /^[[:space:]]*listen[^;]*[[:space:]]ssl[[:space:];]/ && index($0, p " ") && index($0, "proxy_protocol")) l = 1
      if (insn || $1 == "server_name")
        for (i = (insn ? 1 : 2); i <= NF; i++) {
          if ($i ~ /^#/) break
          x = $i; sub(/;.*$/, "", x); if (x == d) n = 1
          if ($i ~ /;/) { insn = 0; break }
          insn = 1
        }
      line = $0; o = gsub(/\{/, "", line); line = $0; c = gsub(/\}/, "", line); depth += o - c
      if (depth == 0 && c > 0) endblk()
    }
    END { endblk(); exit !f }'
}

# Domain mit eigenem nginx-vHost auf diesem Rechner (z. B. von DJI install.sh).
# Der vHost lauscht selbst auf 127.0.0.1:$LOCAL_TLS_PORT ssl proxy_protocol
# und kümmert sich um Zertifikat und Port 80 (server_name-Block).
cmd_add_vhost() {
  [[ $# -ge 1 ]] || die "Aufruf: $0 add-vhost <domain>"
  local d=$1
  valid_domain "$d"
  # erst veröffentlichen, wenn der vHost wirklich intern lauscht (sonst käme die
  # Domain beim Standard-vHost eines anderen Dienstes an)
  vhost_ready "$d" || die "Kein nginx-server-Block für $d auf 127.0.0.1:$LOCAL_TLS_PORT ssl proxy_protocol gefunden – nicht eingetragen.
Erwartet im vHost:  listen 127.0.0.1:$LOCAL_TLS_PORT ssl proxy_protocol;  und  server_name $d;"
  reg_has "$d" && reg_del "$d"
  echo "$d|vhost|127.0.0.1:$LOCAL_TLS_PORT|-" >> "$REG"
  generate
  info "$d → eigener vHost auf 127.0.0.1:$LOCAL_TLS_PORT"
  maybe_verify
}

# Nach Änderungen prüfen; GW_NO_VERIFY=1 überspringt das (z. B. Aufruf aus Installern)
maybe_verify() { [[ ${GW_NO_VERIFY:-0} == 1 ]] && return 0; cmd_verify; }

cmd_remove() {
  [[ $# -ge 1 ]] || die "Aufruf: $0 remove <domain> [--purge-cert]"
  local d=$1
  reg_has "$d" || die "$d ist nicht eingetragen."
  reg_del "$d"
  generate
  if [[ ${2:-} == --purge-cert && -d $LE_DIR/live/$d ]]; then
    certbot delete --cert-name "$d" --non-interactive
  fi
  info "$d entfernt."
  maybe_verify
}

# Gateway entfernen: übernommene vHosts wieder auf 443, eigene Konfiguration raus
cmd_uninstall() {
  local f t stamp bak; stamp=$(date +%Y%m%d-%H%M%S)
  bak=$GW_DIR/backup/uninstall-$stamp
  mkdir -p "$bak"
  local -a changed=()
  # Sicherung aller Dateien, die verändert oder gelöscht werden
  cp -p "$NGX_CONF" "$bak/nginx.conf"
  for f in "$SNI_CONF" "$P80_CONF" "$LOCAL_CONF"; do [[ -f $f ]] && cp -p "$f" "$bak/"; done
  while IFS= read -r f; do
    [[ -n $f ]] || continue
    cp -p "$f" "$bak/$(printf '%s' "$f" | tr '/' '%')"
    changed+=("$f")
  done < <(marked_files)

  for f in "${changed[@]}"; do release_file "$f"; info "zurückgestellt: $f"; done
  rm -f "$SNI_CONF" "$P80_CONF" "$LOCAL_CONF"
  # nur eigene Zeilen aus nginx.conf entfernen (ein ggf. leerer stream{}-Block bleibt gültig)
  t=$(mktemp)
  awk -v m="$MARK" -v h="$HTTP_DIR/" -v s="$STREAM_DIR/" '
    $0 == m { next }
    index($0, "include") && (index($0, h) || index($0, s)) { next }
    { print }' "$NGX_CONF" > "$t"
  cat "$t" > "$NGX_CONF"; rm -f "$t"

  if nginx -t 2>/dev/null && nginx_reload; then
    :
  else
    nginx -t 2>&1 | tail -n 5 >&2 || true
    # alles zurück: nginx.conf, erzeugte Dateien, vHosts (auch wenn nur der Reload scheiterte)
    cp -p "$bak/nginx.conf" "$NGX_CONF"
    for f in "$SNI_CONF" "$P80_CONF" "$LOCAL_CONF"; do
      [[ -f $bak/$(basename "$f") ]] && cp -p "$bak/$(basename "$f")" "$f"
    done
    for f in "${changed[@]}"; do cp -p "$bak/$(printf '%s' "$f" | tr '/' '%')" "$f"; done
    nginx -t >/dev/null 2>&1 && { nginx_reload >/dev/null 2>&1 || true; }
    die "Entfernen fehlgeschlagen (Prüfung oder Neuladen von nginx) – alle Dateien wiederhergestellt, Gateway bleibt aktiv (Sicherung: $bak)."
  fi
  mv -f "$GW_ENV" "$GW_ENV.removed.$stamp" 2>/dev/null || true
  mv -f "$REG" "$REG.removed.$stamp" 2>/dev/null || true
  info "Gateway entfernt (Sicherung: $bak). Deaktivierte Standardseiten liegen weiterhin in $DISABLED_DIR."
  info "Portfreigaben 80/443 am Router auf den gewünschten Server umstellen."
}

cmd_list() {
  printf '%-35s %-7s %-22s %s\n' DOMAIN TYP ZIEL ZUSATZ
  local d t a b
  while IFS='|' read -r d t a b; do
    printf '%-35s %-7s %-22s %s\n' "$d" "$t" "$a" "$b"
  done < <(reg_entries)
}

usage() { sed -n '2,29p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }

# ----------------------------------------------------------------------------
need_root
ADOPT=${GW_ADOPT:-0}
cmd=${1:-}; shift || true
[[ ${1:-} == --adopt ]] && { ADOPT=1; shift; }
case $cmd in
  init)        cmd_init ;;
  add-remote)  need_init; detect_paths; cmd_add_remote "$@" ;;
  add-local)   need_init; detect_paths; cmd_add_local "$@" ;;
  add-vhost)   need_init; detect_paths; cmd_add_vhost "$@" ;;
  remove)      need_init; detect_paths; cmd_remove "$@" ;;
  list)        need_init; cmd_list ;;
  paths)       detect_paths; cmd_paths ;;
  verify)      need_init; detect_paths; cmd_verify "${1:-}" ;;
  regenerate)  need_init; detect_paths; generate; cmd_verify ;;
  uninstall)   need_init; detect_paths; cmd_uninstall ;;
  *)           usage ;;
esac
