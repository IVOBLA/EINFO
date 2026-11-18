# ESAS/EINFO – Installation (Stand 11/2026)

Ersetzt die Kapitel 2, 3.2, 6, 8.6, 8.7, 9.3 und 13 des `Installationshandbuch_ESAS.pdf`.
`server/dist/LinuxInstall.pdf` / `client/public/LinuxInstall.pdf` sind veraltete Chat-Mitschriften
(Port 4000, Node 18) und sollten entfernt werden.

## 1. Vollinstallation (empfohlen)

Frisches Ubuntu 24.04 LTS, als root:

```bash
git clone https://github.com/IVOBLA/EINFO.git /tmp/einfo
sudo bash /tmp/einfo/script/fullinstall.sh --mit-ki  --domain einsatz.bfkdo-fe.at
# oder ohne KI:
sudo bash /tmp/einfo/script/fullinstall.sh --ohne-ki --domain einsatz.bfkdo-fe.at
```

| Option | Wirkung |
|---|---|
| `--mit-ki` / `--ohne-ki` | KI installieren oder nicht. Ohne Angabe wird gefragt. |
| `--mit-geo` / `--ohne-geo` | PostGIS + OSM-Adressen + Einzugsgebiete. Standard: wie KI-Auswahl. |
| `--ohne-hydro` | Einzugsgebiete nicht laden |
| `--pbf PFAD` | eigene OSM-Datei statt Download Kärnten (Geofabrik) |
| `--chat-model NAME` | Chat-Modell (Standard `gemma4:26b`) |
| `-y` | keine Rückfragen |

Das Skript ist wiederholbar. Vorhandene `server/.env`, `postgis.json`, `deploy.conf` bleiben erhalten.

### Was wird installiert?

| Komponente | ohne KI | mit KI | Hinweis |
|---|---|---|---|
| Node.js 22 LTS, nginx, LibreOffice, Puppeteer-Bibliotheken | ✓ | ✓ | Node 20 ist End-of-Life |
| Server + Client, Dienst `kanban-server` (Port 4040) | ✓ | ✓ | |
| WMS-Dienst `kanban-wms` (`wms-board.mjs`, Port 8090) | ✓ | ✓ | nötig für Einsätze/Fahrzeuge in der Lagekarte |
| **PostgreSQL** (DB `einfo_osm`, User `einfo`) | ✓ | ✓ | **Pflicht für „Kontakte“** |
| PostGIS, OSM-Import, Einzugsgebiete | optional (`--mit-geo`) | ✓ | Lagekarte-Layer „Einzugsgebiete“ |
| NVIDIA-Treiber, Ollama, Modelle, RAG-Index | – | ✓ | Neustart nach Treiberinstallation |
| `EINFO_AI_ENABLED` in `server/.env` | `0` | `1` | |

### System ohne KI

`EINFO_AI_ENABLED=0` in `server/.env`:
* Chatbot und Worker lassen sich nicht starten (Admin-Panel meldet „KI-Funktionen sind deaktiviert“).
* `/api/chatbot/available` liefert `ready:false`. Der Client blendet das KI-Panel (Lageanalyse/Fragen) aus;
  die KI-Steuerung im Admin-Panel bleibt sichtbar, ein Start wird aber abgelehnt.
* Board, Protokoll, Aufgaben, Kontakte, Lagekarte (inkl. Einzugsgebiete, falls Geo installiert) laufen normal.

KI nachrüsten: `sudo bash script/fullinstall.sh --mit-ki` erneut ausführen.

## 2. Nach der Installation

1. `https://<domain>/user-firststart`: Master-Passwort und Admin anlegen.
2. KI: Admin-Panel → Chatbot starten. Der Chatbot startet **nicht** automatisch nach einem Neustart.
3. KI-Modelle: Admin-Panel → LLM-Modelle. Für Chat und Situationsfragen `gemma4:26b`, „Num GPU“ **leer** lassen (Ollama verteilt dann selbst auf GPU/RAM). Die Simulation bleibt auf `einfo-balanced`/`einfo-analysis`. Einstellungen aus dem Admin-Panel und `--chat-model` werden in `chatbot/server/data/task-config.local.json`
   gespeichert. Die Datei ist nicht eingecheckt und übersteht deshalb `deploy.sh`. Ist sie vorhanden, hat sie Vorrang vor der
   eingecheckten `task-config.json`.

## 3. Websuche im Chat (optional, nur Chat, nie Simulation)

Datei `server/data/conf/web_sources.json` (wird beim ersten Chat automatisch angelegt):

```json
{ "enabled": true, "provider": "ollama", "ollamaApiKey": "<Key von ollama.com>", "...": "..." }
```

* Vorrangige Quellen: `sources[]` mit `keywords`, `type` (`site`/`fetch`), `priority`, `zeitgebunden`.
  Die mitgelieferten Domains sind Beispiele. **Vor dem Einsatz prüfen.**
* **Datenschutz:** An externe Suchdienste gehen nur Wörter aus `allowedQueryTerms` (Themen) und `allowedPlaces`
  (öffentliche Orte). Namen, Einrichtungen, Adressen und Einsatzdetails fallen weg. Ohne Themenwort wird nicht gesucht.
  Vorrangige Quellen suchen nur mit ihren Stichwörtern + `searchRegion`. Beide Listen kannst du erweitern.
* Alternative ohne Cloud-Konto: `"provider": "searxng"` + eigene SearXNG-Instanz.
* „Hilfreich“ übernimmt nicht zeitgebundene Inhalte nach `chatbot/knowledge/web/` und ins RAG,
  gefundene Adressen nach PostGIS `einfo_local.web_places` (bleibt bei OSM-Neuimport erhalten).
* Not-Aus: `WEB_SEARCH_ENABLED=0` in `server/.env`.

## 4. Einzugsgebiete

Pipeline `feldkirchen-adressen/postgis_pipeline/`:

```bash
export EINFO_DB_PASS=$(cat ~/.einfo_db_pass)
bash 09_load_hydro_static.sh                      # INSPIRE-Download + Rohimport
psql -h 127.0.0.1 -U einfo -d einfo_osm -f 10_build_hydro_catchments.sql
psql -h 127.0.0.1 -U einfo -d einfo_osm -f 11_check_hydro.sql   # Abnahme
```

Vor dem ersten Lauf die Spaltennamen prüfen (`\d einfo.hydro_basins_raw`, `\d einfo.hydro_flowlines_raw`).
Bei Abweichungen nur die zwei Views am Anfang von `10_…sql` anpassen.
Lizenz und Nutzungsbedingungen der INSPIRE-Datensätze in den Metadaten prüfen.

* API: `GET /api/hydro/basins?bbox=w,s,e,n`, `GET /api/hydro/catchment?lon=&lat=`, `GET /api/hydro/basins/:id/upstream`
* Lagekarte: Bedienfeld unten links → „Einzugsgebiete“. Klick auf ein Teilgebiet zeigt das oberliegende Gebiet.
* Chatbot: Fragen mit „Einzugsgebiet …“ werden deterministisch aus PostGIS beantwortet.
  Bezugspunkt ist die Adresse in der Frage, sonst das genannte Gewässer, sonst Gemeinde/Einsatzmittelpunkt.

## 5. Datensicherung

`server/data/` allein reicht **nicht**. Die Kontakte liegen in PostgreSQL:

```bash
tar -czf /backup/esas-data-$(date +%Y%m%d).tar.gz /home/bfkdo/kanban/server/data/ /home/bfkdo/kanban/chatbot/knowledge/web/
PGPASSWORD=$(cat /home/bfkdo/.einfo_db_pass) pg_dump -h 127.0.0.1 -U einfo -d einfo_osm \
  -n public -n einfo_local -t 'einfo.hydro_basins' -t 'einfo.hydro_basin_edges' -Fc \
  -f /backup/esas-db-$(date +%Y%m%d).dump
```

## 6. Updates

`bash script/deploy.sh` (ohne sudo). Danach bei KI-Installation den RAG-Index neu bauen:
`cd chatbot && npm run build-index`. Der Index ist im Repo eingecheckt, deshalb kann ein `git pull` Einträge aus
„Hilfreich“-Feedback überschreiben. Die Webinhalte liegen als Dateien in `chatbot/knowledge/web/` und kommen
beim Neuaufbau wieder in den Index.
