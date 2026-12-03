#!/usr/bin/env bash
# Called as the EINFO application user after successful explicit HTTPS setup.
# Preserve credentials and all unrelated settings without evaluating the file.
set -euo pipefail
conf="${1:?deploy.conf required}"
domain="${2:?domain required}"
site="${3:?nginx configuration required}"
[[ "$domain" =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ && "$site" == /* && -f "$conf" && ! -L "$conf" ]] || exit 1
umask 077
tmp=$(mktemp "${conf}.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
while IFS= read -r line || [[ -n "$line" ]]; do
  line="${line%$'\r'}"
  if [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?NGINX_(DOMAIN|CONF_PATH)= ]]; then
    continue
  fi
  printf '%s\n' "$line"
done < "$conf" > "$tmp"
printf 'NGINX_DOMAIN=%q\nNGINX_CONF_PATH=%q\n' "$domain" "$site" >> "$tmp"
chmod 600 "$tmp"
mv -f -- "$tmp" "$conf"
