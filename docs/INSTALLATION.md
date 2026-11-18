# ESAS/EINFO – Installation auf einem leeren Ubuntu-Server

Stand 11/2026. Diese Anleitung ersetzt die Installationskapitel des `Installationshandbuch_ESAS.pdf`
(Kapitel 2, 3.2, 6, 8.6, 8.7, 9.3, 13). `server/dist/LinuxInstall.pdf` und `client/public/LinuxInstall.pdf`
sind veraltete Chat-Mitschriften (Port 4000, Node 18) und gelten nicht mehr.

Die Installation erledigt das Skript `script/fullinstall.sh`. Die Anleitung beschreibt, was **vorher** nötig ist,
wie das Skript aufgerufen wird und was **danach** zu tun ist.

---

## 1. Voraussetzungen

### Hardware

Die KI ist **optional**. Das Kernsystem (Board, Protokoll, Aufgaben, Kontakte, Lagekarte) braucht weder GPU noch
viel RAM. Mit KI wählt das Installationsskript ein **KI-Profil** passend zur Hardware. Eine GPU ist nicht nötig.

| Einsatz | Mindestens | Profil | Chat-Modell / Simulation | Download |
|---|---|---|---|---|
| **Ohne KI** | 2 Kerne, 4 GB RAM (8 GB mit Geo-Import), 20 GB Platte (30 GB mit Geo) | – | – | – |
| Referenz: NVIDIA ≥ 8 GB VRAM | 32 GB RAM, 100 GB Platte | `gpu` | `gemma4:26b` / `qwen2.5:14b` | ~40 GB |
| NVIDIA mit wenig VRAM | 16 GB RAM, 60 GB Platte | `gpu-klein` | `gemma4:12b` / `qwen2.5:7b` | ~25 GB |
| **Ohne GPU**, viel RAM | 32 GB RAM, 60 GB Platte | `cpu` | `gemma4:26b` / `qwen2.5:7b` | ~25 GB |
| **Ohne GPU** | 16 GB RAM, 50 GB Platte | `cpu-klein` | `gemma4:e4b` / `qwen2.5:7b` | ~16 GB |
| Nur zum Testen | 8 GB RAM, 40 GB Platte | `minimal` | `gemma4:e2b` / `qwen2.5:3b` | ~11 GB |

* `gemma4:26b` ist ein MoE-Modell: Pro Wort rechnet nur ein kleiner Teil der Parameter. Deshalb ist es auch ohne GPU
  noch nutzbar, braucht aber ~18 GB RAM.
* Ohne GPU läuft die KI auf der CPU. Antworten dauern dann eher Minuten als Sekunden. Das Skript verlängert die
  Zeitlimits automatisch (×3, 10–30 min). Die **Simulation** ist auf der CPU nur eingeschränkt übungstauglich, der
  **Chat** funktioniert.
* Referenzsystem: ASUS NUC 14 ROG (Core Ultra 9 185H, RTX 4070 8 GB, 32 GB RAM), Profil `gpu`.

### Software und Netz

* **Ubuntu Server 24.04 LTS**, frisch installiert (minimale Installation reicht). Während der Ubuntu-Installation
  einen Administrator-Benutzer mit sudo anlegen und **OpenSSH** aktivieren.
* **Internetzugang** während der Installation (Pakete, Node.js, npm, Ollama-Modelle, OSM- und INSPIRE-Daten).
  Im Betrieb ist der Server danach vollständig offline lauffähig.
* Für HTTPS: ein **DNS-Eintrag** (z. B. `einsatz.bfkdo-fe.at`), der auf den Server zeigt, und die Ports **80/443**
  von außen erreichbar (Let's-Encrypt-Prüfung). Ohne Domain läuft das System per HTTP im LAN.
* **Secure Boot:** Ist Secure Boot im BIOS aktiv, verlangt die NVIDIA-Treiberinstallation einen MOK-Schlüssel
  (Bildschirmabfrage beim Neustart). Einfacher: Secure Boot vor der Installation deaktivieren.

### GitHub-Token (das Repository ist privat)

Auf github.com → *Settings → Developer settings → Fine-grained personal access tokens → Generate new token*:

* *Repository access:* **Only select repositories** → `IVOBLA/EINFO`
* *Permissions → Repository permissions → Contents:* **Read-only**
* Ablaufdatum bewusst wählen. Der Token wird für spätere Updates in `/home/bfkdo/deploy.conf` gespeichert
  (Dateirechte 600). Nach Ablauf dort ersetzen.

---

## 2. Ubuntu vorbereiten

Als Administrator per SSH anmelden:

```bash
sudo apt-get update && sudo apt-get -y full-upgrade
sudo timedatectl set-timezone Europe/Vienna
sudo hostnamectl set-hostname stabserver          # optional
sudo apt-get install -y git curl
sudo reboot                                        # falls ein neuer Kernel installiert wurde
```

---

## 3. Installation

### 3.1 Installationsskript holen

```bash
read -r -s -p "GitHub-Token: " GH_TOKEN; echo; export GH_TOKEN     # Eingabe bleibt unsichtbar
printf '#!/bin/sh\necho "$GH_TOKEN"\n' > /tmp/askpass && chmod 700 /tmp/askpass
GIT_ASKPASS=/tmp/askpass git -c credential.helper= clone \
  https://x-access-token@github.com/IVOBLA/EINFO.git /tmp/einfo
```

Git holt den Token über `GIT_ASKPASS` aus der Umgebungsvariable. So steht er weder in der Prozessliste (`ps`) noch in
`/tmp/einfo/.git/config`.

### 3.2 Skript starten

**Mit KI** (Chatbot, Simulation, Lageanalyse, Geo-Daten, Einzugsgebiete):

```bash
sudo --preserve-env=GH_TOKEN bash /tmp/einfo/script/fullinstall.sh --mit-ki --domain einsatz.bfkdo-fe.at
```

**Ohne KI** (Board, Protokoll, Aufgaben, Kontakte, Lagekarte):

```bash
sudo --preserve-env=GH_TOKEN bash /tmp/einfo/script/fullinstall.sh --ohne-ki --domain einsatz.bfkdo-fe.at
```

Ohne `--domain` wird nginx nicht eingerichtet. Das Skript gibt dann Port 4040 in der Firewall frei, und der
Server ist im LAN unter `http://<server-ip>:4040` erreichbar. HTTPS lässt sich später nachrüsten
(Abschnitt 11, Zertifikat), danach die Freigabe entfernen: `sudo ufw delete allow 4040/tcp`.

| Option | Wirkung |
|---|---|
| `--mit-ki` / `--ohne-ki` | KI installieren oder nicht. Ohne Angabe fragt das Skript. |
| `--mit-geo` / `--ohne-geo` | PostGIS, OSM-Adressen und Einzugsgebiete. Standard: wie die KI-Auswahl. Auch ohne KI sinnvoll, weil die Lagekarte die Einzugsgebiete anzeigt. |
| `--ohne-hydro` | Einzugsgebiete nicht laden |
| `--pbf PFAD` | eigene OSM-Datei statt Download Kärnten (Geofabrik) |
| `--domain NAME` | nginx + Let's-Encrypt-Zertifikat für diese Domain |
| `--ki-profil NAME` | `gpu`, `gpu-klein`, `cpu`, `cpu-klein`, `minimal` oder `auto` (Standard: nach Hardware, siehe Abschnitt 1) |
| `--chat-model NAME` | Chat-Modell des Profils überschreiben, z. B. `gemma4:12b` |
| `--sim-model NAME` | Basismodell für Simulation/Lageanalyse überschreiben, z. B. `qwen2.5:7b` |
| `--nur-modelle` | bestehende Installation: nur KI-Profil/Modelle neu wählen (Abschnitt 7) |
| `--token TOKEN` | GitHub-Token als Option. **Nicht empfohlen:** Der Token steht dann in der Prozessliste. Besser `GH_TOKEN` (siehe oben). |
| `--repo URL`, `--branch NAME` | andere Quelle bzw. anderer Branch |
| `-y` | keine Rückfragen: ohne `--mit-ki` wird **ohne KI** installiert, mit `--mit-ki` das empfohlene Profil |

### 3.3 Ablauf und Dauer

Das Skript fragt nach:
1. **KI ja/nein**, falls weder `--mit-ki` noch `--ohne-ki` angegeben ist.
2. **KI-Profil:** Das Skript zeigt die erkannte Hardware (RAM, CPU, GPU, VRAM, freier Speicher) und die Profile mit
   Empfehlung. Enter übernimmt die Empfehlung. Reicht der RAM für das gewählte Profil nicht oder fehlt für ein
   GPU-Profil die GPU, warnt es und fragt nach.
3. **Passwort für den Benutzer `bfkdo`.** Unter diesem Benutzer laufen die Dienste, und mit ihm werden später
   Updates eingespielt.
4. **GitHub-Token**, falls weder `GH_TOKEN` noch `--token` gesetzt sind.

Beispiele ohne Rückfragen:

```bash
sudo --preserve-env=GH_TOKEN bash /tmp/einfo/script/fullinstall.sh -y --ohne-ki                         # Kernsystem
sudo --preserve-env=GH_TOKEN bash /tmp/einfo/script/fullinstall.sh -y --mit-ki                          # Profil nach Hardware
sudo --preserve-env=GH_TOKEN bash /tmp/einfo/script/fullinstall.sh -y --mit-ki --ki-profil cpu-klein    # Gerät ohne GPU
```

| Schritt | Dauer (ca.) |
|---|---|
| Systempakete, Node.js 22, nginx, PostgreSQL | 5–10 min |
| Repository, `npm ci`, Client-Build | 5–10 min |
| OSM-Import + Einzugsgebiete (mit Geo) | 10–20 min |
| NVIDIA-Treiber (nur mit NVIDIA-GPU), Ollama, Modelle (11–40 GB je Profil) | 15–60 min |
| RAG-Index (mit KI) | 5–15 min |

Am Ende zeigt das Skript eine Zusammenfassung mit dem **tatsächlichen** Stand von Geo-Daten und Einzugsgebieten.

### 3.4 Neustart und Aufräumen

```bash
sudo reboot                      # nur nötig, wenn das Skript es meldet (NVIDIA-Treiber)
rm -rf /tmp/einfo /tmp/askpass
unset GH_TOKEN
```

Das Skript lässt sich gefahrlos erneut ausführen, z. B. um die KI nachzurüsten. Vorhandene `server/.env`,
`postgis.json`, `deploy.conf` und das DB-Passwort bleiben dabei erhalten.

---

## 4. Was wird installiert?

| Komponente | ohne KI | mit KI | Hinweis |
|---|---|---|---|
| Node.js 22 LTS, nginx, certbot, ufw, LibreOffice, Puppeteer-Bibliotheken | ✓ | ✓ | |
| Benutzer `bfkdo` (Mitglied der Gruppe `sudo`) | ✓ | ✓ | `deploy.sh` braucht sudo für nginx und Dateirechte |
| Server + Client, Dienst `kanban-server` | ✓ | ✓ | Port 4040 |
| WMS-Dienst `kanban-wms` (`wms-board.mjs`) | ✓ | ✓ | Port 8090, Einsätze und Fahrzeuge in der Lagekarte |
| **PostgreSQL** (DB `einfo_osm`, User `einfo`) | ✓ | ✓ | **Pflicht für „Kontakte“** |
| PostGIS, OSM-Import, Einzugsgebiete | mit `--mit-geo` | ✓ | |
| Ollama, Modelle je KI-Profil, RAG-Index | – | ✓ | NVIDIA-Treiber nur, wenn eine NVIDIA-GPU erkannt wird |
| `EINFO_AI_ENABLED` in `server/.env` | `0` | `1` | |

### Verzeichnisse und Dateien

| Pfad | Inhalt |
|---|---|
| `/home/bfkdo/kanban` | Programm (Git-Checkout) |
| `/home/bfkdo/kanban/server/.env` | Server-Konfiguration (Vorlage `script/dot.env.linux`) |
| `/home/bfkdo/kanban/server/data/` | Laufzeitdaten: Board, Protokoll, Aufgaben, Benutzer |
| `/home/bfkdo/kanban/server/data/conf/postgis.json` | Datenbankzugang (Kontakte, Geo, Einzugsgebiete) |
| `/home/bfkdo/kanban/server/data/conf/web_sources.json` | Websuche des Chats (wird beim ersten Chat angelegt) |
| `/home/bfkdo/kanban/chatbot/server/data/task-config.local.json` | Modell-Einstellungen aus dem Admin-Panel |
| `/home/bfkdo/.einfo_db_pass` | Passwort des DB-Benutzers `einfo` |
| `/home/bfkdo/deploy.conf` | Update-Konfiguration inkl. GitHub-Token |

### Dienste und Ports

| Dienst | Port | Erreichbar von |
|---|---|---|
| nginx | 80/443 | außen (ufw erlaubt nur SSH, 80, 443) |
| `kanban-server` | 4040 | lokal über nginx; **ohne Domain** direkt im LAN (ufw-Freigabe) |
| `kanban-wms` | 8090 | lokal, über `/api/wms` |
| Chatbot (vom Server gestartet) | 3100 | lokal |
| `ollama` | 11434 | nur lokal (`OLLAMA_HOST=127.0.0.1`) |
| `postgresql` | 5432 | nur lokal |

---

## 5. Nach der Installation

1. **Ersteinrichtung:** die Adresse `/user-firststart` öffnen und Master-Passwort sowie Admin anlegen:
   * mit Domain: `https://<domain>/user-firststart`
   * ohne Domain: `http://<server-ip>:4040/user-firststart`
2. **Funktion prüfen** (Abschnitt 6).
3. **Nur mit KI:**
   * Admin-Panel → **Chatbot starten**. Der Chatbot startet nach einem Neustart des Servers **nicht** von selbst.
   * Admin-Panel → **LLM-Modelle**: Dort stehen die Modelle des gewählten KI-Profils (Chat und Situationsfragen:
     Chat-Modell; Simulation: `einfo-balanced`/`einfo-analysis` auf Basis des Profil-Modells). „Num GPU“ **leer**
     lassen, dann verteilt Ollama selbst auf GPU und RAM (ohne GPU: CPU). Änderungen landen in
     `task-config.local.json`, die nicht eingecheckt ist und deshalb Updates übersteht.
4. **Optional – Websuche im Chat** (Abschnitt 8.1).
5. **Datensicherung einrichten** (Abschnitt 10).

---

## 6. Funktion prüfen

```bash
systemctl status kanban-server kanban-wms nginx postgresql --no-pager
curl -s http://127.0.0.1:4040/api/chatbot/available        # {"ok":true,"ready":...,"aiEnabled":...}
curl -s "http://127.0.0.1:8090/wms?SERVICE=WMS&REQUEST=GetCapabilities" | head -3
export PGPASSWORD=$(sudo cat /home/bfkdo/.einfo_db_pass)
psql -h 127.0.0.1 -U einfo -d einfo_osm -c "select current_user;"   # DB-Zugang für Kontakte
# Die Kontakte-Tabellen legt der Server beim ersten Öffnen der Kontakte an.
```

Mit Geo bzw. Einzugsgebieten:

```bash
psql -h 127.0.0.1 -U einfo -d einfo_osm -c "select count(*) from einfo.addr_src;"
psql -h 127.0.0.1 -U einfo -d einfo_osm -f /home/bfkdo/kanban/feldkirchen-adressen/postgis_pipeline/11_check_hydro.sql
```

Mit KI:

```bash
nvidia-smi                      # nur mit NVIDIA-GPU: Treiber geladen?
ollama list                     # Chat-Modell des Profils, mxbai-embed-large, einfo-balanced, einfo-analysis
ollama ps                       # nach einer Chat-Frage: Spalte PROCESSOR zeigt GPU- bzw. CPU-Anteil
systemctl status ollama --no-pager
```

Im Browser: Board öffnen, Lagekarte öffnen, im ESAS-Bedienfeld „Einzugsgebiete“ einschalten und auf ein
Teilgebiet klicken.

---

## 7. KI optional: ohne KI betreiben, nachrüsten, Modell wechseln

### Ohne KI

Mit `EINFO_AI_ENABLED=0` in `server/.env` (Standard bei `--ohne-ki` und bei `-y` ohne KI-Option):
* Chatbot und Worker lassen sich nicht starten. Das Admin-Panel meldet dann „KI-Funktionen sind deaktiviert“.
* `/api/chatbot/available` liefert `ready:false`, und der Client blendet das KI-Panel (Lageanalyse, Fragen) aus.
* Board, Protokoll, Aufgaben, Kontakte und Lagekarte (inkl. Einzugsgebiete, falls Geo installiert) laufen normal.
* Es wird nichts KI-Bezogenes installiert: kein Ollama, keine Modelle, kein NVIDIA-Treiber.

KI vorübergehend abschalten: `EINFO_AI_ENABLED=0` setzen und `sudo systemctl restart kanban-server`.

### KI nachrüsten

```bash
cd /home/bfkdo/kanban && sudo bash script/fullinstall.sh --mit-ki
```

Ist nginx bereits eingerichtet, ändert ein erneuter Lauf weder Firewall noch Zertifikat.

### Modell an die Hardware anpassen (z. B. neue GPU, mehr RAM, zu langsam)

```bash
cd /home/bfkdo/kanban
sudo bash script/fullinstall.sh --nur-modelle                          # Profil neu wählen (mit Empfehlung)
sudo bash script/fullinstall.sh --nur-modelle -y --ki-profil cpu       # direkt ein Profil
sudo bash script/fullinstall.sh --nur-modelle --chat-model gemma4:12b  # nur das Chat-Modell tauschen
```

`--nur-modelle` lädt die Modelle des Profils, baut `einfo-balanced`/`einfo-analysis` auf dem neuen Basismodell neu,
passt die Ollama-Einstellungen (gleichzeitig geladene Modelle) und `task-config.local.json` an (Modelle, GPU-Layer,
Zeitlimits) und startet den Server neu. Danach den Chatbot im Admin-Panel neu starten. Nicht mehr benötigte Modelle
entfernst du mit `ollama rm <name>`.

Einzelne Modelle lassen sich auch im Admin-Panel unter **LLM-Modelle** pro Aufgabe einstellen. Das Modell muss dafür
mit `ollama pull <name>` geladen sein.

## 8. Optionale Funktionen

### 8.1 Websuche im Chat (nur Chat, nie Simulation)

Datei `server/data/conf/web_sources.json` (wird beim ersten Chat angelegt, Websuche ist darin **aus**):

```json
{ "enabled": true, "provider": "ollama", "ollamaApiKey": "<Key von ollama.com>" }
```

* Vorrangige Quellen: `sources[]` mit `keywords`, `type` (`site`/`fetch`), `priority`, `zeitgebunden`.
  Die mitgelieferten Domains sind Beispiele. **Vor dem Einsatz prüfen.**
* **Datenschutz:** An externe Suchdienste gehen nur Wörter aus `allowedQueryTerms` (Themen) und `allowedPlaces`
  (öffentliche Orte). Namen, Einrichtungen, Adressen und Einsatzdetails fallen weg. Ohne Themenwort wird nicht gesucht.
* Alternative ohne Cloud-Konto: `"provider": "searxng"` mit eigener SearXNG-Instanz.
* „Hilfreich“ übernimmt nicht zeitgebundene Inhalte nach `chatbot/knowledge/web/` und ins RAG, gefundene Adressen
  nach PostGIS `einfo_local.web_places` (bleibt bei einem OSM-Neuimport erhalten).
* Not-Aus: `WEB_SEARCH_ENABLED=0` in `server/.env`.

### 8.2 Einzugsgebiete neu laden

```bash
cd /home/bfkdo/kanban/feldkirchen-adressen/postgis_pipeline
export EINFO_DB_PASS=$(sudo cat /home/bfkdo/.einfo_db_pass) PGPASSWORD=$(sudo cat /home/bfkdo/.einfo_db_pass)
bash 09_load_hydro_static.sh
psql -h 127.0.0.1 -U einfo -d einfo_osm -f 10_build_hydro_catchments.sql
psql -h 127.0.0.1 -U einfo -d einfo_osm -f 11_check_hydro.sql
sudo systemctl restart kanban-server            # Cache der Einzugsgebiete leeren
```

* Vor dem ersten Lauf die Spaltennamen prüfen (`\d einfo.hydro_basins_raw`, `\d einfo.hydro_flowlines_raw`).
  Bei Abweichungen nur die zwei Views am Anfang von `10_…sql` anpassen.
* Meldet `11_check_hydro.sql` `edges = 0`, fehlt das Richtungsattribut der Gewässerlinien. Ist sicher, dass sie in
  Fließrichtung digitalisiert sind: `psql … -v assume_digitized=1 -f 10_build_hydro_catchments.sql`.
* Lizenz und Nutzungsbedingungen der INSPIRE-Datensätze in deren Metadaten prüfen.

---

## 9. Updates

Als `bfkdo` (**ohne** `sudo`, sonst stimmen die Git-Rechte nicht mehr):

```bash
sudo -iu bfkdo
cd ~/kanban && bash script/deploy.sh
```

* **Kein `-c`:** Diese Option startet den Chatbot über `start_ubuntu.sh` als eigenen Prozess. Der kollidiert mit dem
  Chatbot, den der Server startet (Port 3100). Den Chatbot nach dem Update im **Admin-Panel** neu starten.
* `deploy.sh` startet `kanban-server` und `kanban-wms` neu und fragt dabei das Passwort von `bfkdo` ab.
* Nach einem Update mit neuen Wissensdateien den RAG-Index neu bauen: `cd ~/kanban/chatbot && npm run build-index`.
  Die Webinhalte aus `chatbot/knowledge/web/` kommen dabei wieder in den Index.
* Abgelaufener GitHub-Token: `GIT_REPO_URL` in `~/deploy.conf` ersetzen. Der Token steht nur dort (Rechte 600).
  `deploy.sh` legt ihn nicht in `.git/config` ab und entfernt ihn dort, falls ihn ein älteres Deployment
  hinterlassen hat.

---

## 10. Datensicherung und Wiederherstellung

`server/data/` allein reicht **nicht**: Die Kontakte liegen in PostgreSQL. Das Skript `script/backup.sh` sichert beides:

```bash
sudo bash /home/bfkdo/kanban/script/backup.sh /backup
```

| Datei | Inhalt |
|---|---|
| `esas-data-<Zeit>.tar.gz` | `server/data`, `server/.env`, gelernte Webinhalte, `task-config.local.json`, `deploy.conf`, DB-Passwort |
| `esas-db-<Zeit>.dump` | Kontakte (Schema `public`) und Web-Adressen (`einfo_local`), ohne OSM-Rohdaten |

Die Dienste laufen während der Sicherung weiter. Das Skript kopiert die Dateien zuerst in einen Zwischenordner,
prüft dort jede JSON-Datei und kopiert eine Datei neu, falls der Server sie gerade geschrieben hat.
Scheitert ein Teil (z. B. Datenbank nicht erreichbar), bricht es mit einem Fehlercode ab und hinterlässt keine
Dateien. Beide Dateien entstehen also nur gemeinsam. Damit eignet sich das Skript für eine automatische Sicherung:

```bash
echo '15 2 * * * root KEEP_DAYS=14 bash /home/bfkdo/kanban/script/backup.sh /backup >> /var/log/esas-backup.log 2>&1' \
  | sudo tee /etc/cron.d/esas-backup
```

Hinweise zum Datenbank-Teil: Bei `pg_dump` heben Angaben mit `-t` die Angaben mit `-n` auf. Deshalb nutzt das
Skript `-T` (ausschließen). Die Tabelle `spatial_ref_sys` gehört zu PostGIS und wird bei der Installation angelegt.
OSM-Daten und Einzugsgebiete werden nicht gesichert, sie lassen sich jederzeit neu laden (Abschnitt 8.2 bzw.
`run_all.sh --reimport`).

Wiederherstellen auf einem neu installierten System:

```bash
sudo systemctl stop kanban-server kanban-wms
sudo tar -xzf /backup/esas-data-JJJJMMTT-HHMMSS.tar.gz -C /
# Das Backup bringt das alte DB-Passwort mit (.einfo_db_pass, postgis.json) -> Datenbankrolle angleichen
sudo -u postgres psql -c "ALTER ROLE einfo PASSWORD '$(sudo cat /home/bfkdo/.einfo_db_pass)';"
# Schema "public" aus der Wiederherstellungsliste nehmen: sonst versucht --clean "DROP SCHEMA public"
# (dort liegen auch PostGIS und die OSM-Daten)
pg_restore -l /backup/esas-db-JJJJMMTT-HHMMSS.dump | grep -vE "SCHEMA - public |SCHEMA public " > /tmp/esas-restore.list
PGPASSWORD=$(sudo cat /home/bfkdo/.einfo_db_pass) pg_restore -h 127.0.0.1 -U einfo -d einfo_osm \
  --clean --if-exists -L /tmp/esas-restore.list /backup/esas-db-JJJJMMTT-HHMMSS.dump
sudo systemctl start kanban-server kanban-wms
```

Backups regelmäßig auf ein **anderes** Gerät kopieren.

---

## 11. Fehlerbehebung

| Problem | Ursache / Lösung |
|---|---|
| `Kein Zugriff auf … (Branch main)` | Token fehlt, abgelaufen oder ohne Zugriff auf `IVOBLA/EINFO` (Abschnitt 1) |
| Zertifikat konnte nicht erstellt werden | DNS zeigt nicht auf den Server, oder Port 80 ist von außen nicht erreichbar. Danach: `sudo certbot certonly --nginx -d <domain>` und `NGINX_DOMAIN=<domain> bash script/deploy.sh -s -n -x` |
| KI sehr langsam, `nvidia-smi` fehlt (mit NVIDIA-GPU) | Treiber nicht geladen: neu starten, Secure Boot prüfen |
| KI zu langsam oder Zeitüberschreitungen (ohne GPU) | kleineres Profil: `sudo bash script/fullinstall.sh --nur-modelle --ki-profil cpu-klein` |
| Ollama bricht ab / „out of memory“ | Profil zu groß für den RAM: kleineres Profil wählen (Abschnitt 7) |
| Chat antwortet nicht / Zeitüberschreitung | Admin-Panel: Chatbot starten; `ollama list` prüfen; das erste Laden von `gemma4:26b` dauert bis zu 1 min |
| Kontakte: Fehler beim Laden | `server/data/conf/postgis.json` und `systemctl status postgresql` prüfen |
| Lagekarte ohne Einsätze/Fahrzeuge | `systemctl status kanban-wms` |
| Layer „Einzugsgebiete“: „nicht geladen“ | Abschnitt 8.2 ausführen |
| `deploy.sh` bricht bei sudo ab | `bfkdo` braucht ein Passwort (`sudo passwd bfkdo`) und die Gruppe `sudo` |

Logs: `journalctl -u kanban-server -f`, `journalctl -u kanban-wms -f`, `journalctl -u ollama -f`.

---

## 12. Tests (Entwicklung)

```bash
cd /home/bfkdo/kanban && npm test        # Server (node --test) + Chatbot (vitest)
```

Die Tests brauchen weder Ollama noch PostgreSQL. Den optionalen Datenbanktest der Einzugsgebiete aktivierst du mit
`HYDRO_TEST_PG='{"host":"127.0.0.1","database":"…","user":"…","password":"…"}'`.
