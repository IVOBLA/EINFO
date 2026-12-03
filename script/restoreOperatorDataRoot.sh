#!/usr/bin/env bash
# Only the non-secret data-path inputs from the running service are forwarded.
# Read NUL-separated /proc environment; never source/eval it.
read_restore_data_environment() {
  local entry
  RESTORE_DATA_ENV=()
  while IFS= read -r -d '' entry; do
    case "$entry" in
      DATA_DIR=*|KANBAN_DATA_DIR=*|HOME=*) RESTORE_DATA_ENV+=("$entry") ;;
    esac
  done < "$1"
}

resolve_restore_data_root() {
  local pid after service_user working_dir result started started_epoch env_path modified
  pid="$(systemctl show -p MainPID --value kanban-server)" || return 1
  [[ "$pid" =~ ^[1-9][0-9]*$ && -r "/proc/$pid/environ" ]] || return 1
  service_user="$(systemctl show -p User --value kanban-server)" || return 1
  working_dir="$(systemctl show -p WorkingDirectory --value kanban-server)" || return 1
  [[ "$service_user" == "$APP_USER" && "$(realpath -e -- "$working_dir")" == "$(realpath -e -- "$APP_DIR/server")" ]] || return 1
  # dotenv may override the initial process environment. If those inputs
  # changed after startup, do not guess which path the existing process uses.
  started="$(systemctl show -p ExecMainStartTimestamp --value kanban-server)" || return 1
  started_epoch="$(date -d "$started" +%s)" || return 1
  for env_path in "$APP_DIR/server/.env" "$APP_DIR/server/.ENV" "$APP_DIR/server/dot.env"; do
    if [[ -e "$env_path" ]]; then
      modified="$(stat -Lc %Y -- "$env_path")" || return 1
      [[ "$modified" -le "$started_epoch" ]] || return 1
    fi
  done
  local -a RESTORE_DATA_ENV
  read_restore_data_environment "/proc/$pid/environ" || return 1
  # The same module (including loadEnv.mjs's dotenv precedence) as server.js.
  # Run as the service account, not root; do not pass DB credentials.
  result="$(sudo -u "$APP_USER" -H env -u DATA_DIR -u KANBAN_DATA_DIR "${RESTORE_DATA_ENV[@]}" \
    node "$APP_DIR/server/scripts/checkRestoreOperator.mjs" --data-root)" || return 1
  after="$(systemctl show -p MainPID --value kanban-server)" || return 1
  [[ "$after" == "$pid" && "$result" == /* && "$result" != *$'\n'* ]] || return 1
  printf '%s\n' "$result"
}
