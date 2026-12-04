#!/usr/bin/env bash
# Schema/roles are provisioned by the central installer, never by an import.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/geo_target.sh"
geo_target
echo "[02] Geo-Datenbankidentität geprüft."
