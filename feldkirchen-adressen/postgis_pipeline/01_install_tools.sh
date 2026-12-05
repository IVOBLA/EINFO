#!/usr/bin/env bash
# 01_install_tools.sh
# Installiert osm2pgsql, osmium-tool und gdal (ogr2ogr) für Import/Extraktion
set -euo pipefail

echo "=== [01] Import-Tools installieren ==="

sudo apt-get update -qq

sudo apt-get install -y \
  osm2pgsql \
  osmium-tool \
  gdal-bin

echo ""
echo "--- Versionen ---"
# Drain the complete output under pipefail: head may close the pipe early,
# making osm2pgsql abort even though the package was installed successfully.
osm2pgsql --version 2>&1 | sed -n '1p'
osmium --version 2>&1 | sed -n '1p'
ogr2ogr --version 2>&1 | sed -n '1p'

echo ""
echo "[01] osm2pgsql + osmium-tool + gdal-bin installiert."
