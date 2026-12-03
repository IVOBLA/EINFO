#!/usr/bin/env bash
# Shared by fullinstall and deploy. Never create a copy beside an nginx site:
# sites-enabled/* is an include glob, not a directory for inactive backups.
einfo_nginx_privileged() {
  if (( EUID == 0 )); then "$@"; else sudo "$@"; fi
}

einfo_nginx_backup() {
  local conf="$1" root="${2:-/var/backups/einfo-nginx}" dir backup
  [[ -f "$conf" ]] || return 1
  einfo_nginx_privileged test ! -L "$root" || return 1
  if [[ "$root" == /var/backups/einfo-nginx ]]; then
    einfo_nginx_privileged install -d -o root -g root -m 0700 -- "$root" || return 1
  else
    einfo_nginx_privileged install -d -m 0700 -- "$root" || return 1
  fi
  dir=$(einfo_nginx_privileged mktemp -d "$root/config-XXXXXXXX") || return 1
  backup="$dir/original.conf"
  # Follow a site symlink for the contents; keep the active symlink itself.
  if ! einfo_nginx_privileged cp -pL -- "$conf" "$backup"; then
    einfo_nginx_privileged rm -rf -- "$dir"
    return 1
  fi
  printf '%s\n' "$backup"
}

einfo_nginx_restore() {
  local conf="$1" backup="$2"
  if [[ -n "$backup" ]]; then
    # Restore this exact snapshot, never a glob or an arbitrary older backup.
    einfo_nginx_privileged cp -p -- "$backup" "$conf"
  else
    # No pre-existing file: reverse only the newly created site.
    einfo_nginx_privileged rm -f -- "$conf"
  fi
}
