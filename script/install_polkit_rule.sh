#!/usr/bin/env bash
#===============================================================================
# Erlaubt dem Betriebsbenutzer (Standard: bfkdo), die EINFO-Dienste ohne Passwort
# neu zu starten (für script/deploy.sh). Nur diese Dienste und nur start/stop/restart.
#
#   sudo bash script/install_polkit_rule.sh [benutzer]
#
# Braucht polkit mit JavaScript-Regeln (Ubuntu 23.10 und neuer, polkitd >= 121).
#===============================================================================
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo ausführen: sudo bash $0 [benutzer]" >&2; exit 1; }
APP_USER="${1:-bfkdo}"
[[ "$APP_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || { echo "Ungültiger Benutzername: $APP_USER" >&2; exit 1; }
RULE=/etc/polkit-1/rules.d/49-einfo-services.rules
mkdir -p /etc/polkit-1/rules.d
cat > "$RULE" <<RULES
// EINFO: ${APP_USER} darf die EINFO-Dienste ohne Passwort starten/stoppen/neu starten (script/deploy.sh)
polkit.addRule(function (action, subject) {
  if (action.id !== "org.freedesktop.systemd1.manage-units" || subject.user !== "${APP_USER}") return;
  var units = ["kanban-server.service", "kanban-wms.service", "chatbot.service"];
  var verbs = ["start", "stop", "restart", "try-restart", "reload-or-restart"];
  if (units.indexOf(action.lookup("unit")) >= 0 && verbs.indexOf(action.lookup("verb")) >= 0) {
    return polkit.Result.YES;
  }
});
RULES
chmod 644 "$RULE"
# polkitd liest Regeln automatisch neu ein; ein Neustart schadet nicht
systemctl try-restart polkit 2>/dev/null || true
echo "[OK] polkit-Regel angelegt: $RULE (Benutzer: $APP_USER)"
