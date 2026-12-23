# ESAS/EINFO – Installation auf einem leeren Ubuntu-Server

Installationshandbuch für Systemadministratoren und IT-Verantwortliche (S6). Version 2.0, Stand 12/2026.

Diese Datei ist die **einzige Quelle** des Handbuchs. `Installationshandbuch_ESAS.docx` und
`Installationshandbuch_ESAS.pdf` im Repository-Wurzelverzeichnis werden daraus erzeugt
(`node docs/build_handbuch.mjs`, siehe Abschnitt 15). Änderungen deshalb nur hier vornehmen.
Die Version 1.0 des Handbuchs (Node 20, Port 4000, `kanban.service`) gilt nicht mehr; die frühere Datei
`LinuxInstall.pdf` wurde entfernt.

Der zentrale Einstiegspunkt ist `script/deploy.sh --fullsetup`. Intern führt es `script/fullinstall.sh` aus. Teil A beschreibt, was **vorher** nötig ist,
wie das Skript aufgerufen wird und was **danach** zu tun ist. Teil B (ab Abschnitt 12) ist die Referenz für
Konfiguration, Daten, Module, Skripte und Sicherheit.

## Schnellstart

```bash
# 1. Ubuntu Server 24.04 aktualisieren, git installieren (Abschnitt 2)
sudo apt-get update && sudo apt-get -y full-upgrade && sudo apt-get install -y git curl
# 2. GitHub-Token als Datei ablegen und Repository holen (Abschnitt 3.1)
( umask 077; read -r -s -p "GitHub-Token: " t; echo; printf '%s\n' "$t" > /tmp/gh_token )
printf '#!/bin/sh\ncat /tmp/gh_token\n' > /tmp/askpass && chmod 700 /tmp/askpass
GIT_ASKPASS=/tmp/askpass git -c credential.helper= clone https://x-access-token@github.com/IVOBLA/EINFO.git /tmp/einfo
# 3. Installieren: mit KI (oder --ohne-ki), mit Domain für HTTPS (oder ohne --domain für HTTP im LAN)
sudo bash /tmp/einfo/script/deploy.sh --fullsetup --token-file /tmp/gh_token --mit-ki --domain einsatz.bfkdo-fe.at
# 4. Aufräumen, im Browser /user-firststart öffnen (Abschnitt 5)
rm -rf /tmp/einfo /tmp/askpass /tmp/gh_token
```

---

# Teil A – Installation und Betrieb

## 1. Voraussetzungen

### Hardware

Die KI ist **optional**. Das Kernsystem (Board, Protokoll, Aufgaben, Kontakte, Lagekarte) braucht weder GPU noch
viel RAM. Mit KI wählt das Installationsskript ein **KI-Profil** passend zur Hardware. Eine GPU ist nicht nötig.

| Einsatz | Mindestens | Profil | Chat-Modell / Simulation | Download |
|---|---|---|---|---|
| **Ohne KI** | 2 Kerne, 4 GB RAM (8 GB mit Geo-Import), 20 GB Platte (30 GB mit Geo) | – | – | – |
| Referenz: NVIDIA ≥ 8 GB VRAM | 32 GB RAM, 100 GB Platte | `gpu` | `gemma4:26b` für beides, dazu `qwen3-vl:8b` für den Meldezettel-Scan | ~27 GB |
| NVIDIA mit wenig VRAM | 16 GB RAM, 60 GB Platte | `gpu-klein` | `gemma4:12b` / `qwen2.5:7b` | ~25 GB |
| **Ohne GPU**, viel RAM | 32 GB RAM, 60 GB Platte | `cpu` | `gemma4:26b` / `qwen2.5:7b` | ~25 GB |
| **Ohne GPU** | 16 GB RAM, 50 GB Platte | `cpu-klein` | `gemma4:e4b` / `qwen2.5:7b` | ~16 GB |
| Nur zum Testen | 8 GB RAM, 40 GB Platte | `minimal` | `gemma4:e2b` / `qwen2.5:3b` | ~11 GB |

* `gemma4:26b` ist ein MoE-Modell: Pro Wort rechnet nur ein kleiner Teil der Parameter. Deshalb ist es auch ohne GPU
  noch nutzbar, braucht aber ~18 GB RAM.
* Im Profil `gpu` übernimmt ein Modell alle Textaufgaben (Chat, Lageanalyse, Simulation). Zwei große Modelle passen
  nicht gleichzeitig in 8 GB VRAM und 32 GB RAM; Ollama müsste sie bei jedem Aufgabenwechsel neu laden.
* Für die Wissenssuche laden alle Profile zusätzlich `bge-m3` (1,2 GB, mehrsprachig).
* Ohne GPU läuft die KI auf der CPU. Antworten dauern dann eher Minuten als Sekunden. Das Skript verlängert die
  Zeitlimits automatisch (×3, 10–30 min). Die **Simulation** ist auf der CPU nur eingeschränkt übungstauglich, der
  **Chat** funktioniert.
* Referenzsystem: ASUS NUC 14 ROG (Core Ultra 9 185H, RTX 4070 8 GB, 32 GB RAM), Profil `gpu`.

### Software und Netz

* **Ubuntu Server 24.04 LTS**, frisch installiert (minimale Installation reicht). Ubuntu 26.04 funktioniert ebenfalls
  (dort ist `sudo-rs` Standard; mit `--token-file` ist die Token-Übergabe davon unabhängig), ist aber weniger getestet. Während der Ubuntu-Installation
  einen Administrator-Benutzer mit sudo anlegen und **OpenSSH** aktivieren.
* **Internetzugang** während der Installation (Pakete, Node.js, npm, Ollama-Modelle, OSM- und INSPIRE-Daten).
  Im Betrieb ist der Server danach vollständig offline lauffähig. Ausnahme: die **Wetterdaten** (GeoSphere Austria)
  brauchen ausgehend HTTPS zu `warnungen.zamg.at` und `dataset.api.hub.geosphere.at`, die Kärntner Niederschlagsstationen zu `info.ktn.gv.at`, wahlweise Open-Meteo zu `api.open-meteo.com` (siehe [WETTER.md](WETTER.md)).
  Die Pegel brauchen ausgehend HTTPS zur gewählten Quelle – Standard Land Kärnten `info.ktn.gv.at`, wahlweise eHYD `gis.lfrz.gv.at` (siehe [PEGEL.md](PEGEL.md)).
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
( umask 077; read -r -s -p "GitHub-Token: " t; echo; printf '%s\n' "$t" > /tmp/gh_token )   # Eingabe unsichtbar, Datei 600
printf '#!/bin/sh\ncat /tmp/gh_token\n' > /tmp/askpass && chmod 700 /tmp/askpass
GIT_ASKPASS=/tmp/askpass git -c credential.helper= clone \
  https://x-access-token@github.com/IVOBLA/EINFO.git /tmp/einfo
```

Der Token steht nur in `/tmp/gh_token` (Rechte 600). Git liest ihn über `GIT_ASKPASS`, das Installationsskript über
`--token-file`. So steht er weder in der Prozessliste (`ps`) noch in `/tmp/einfo/.git/config` oder der Shell-History, und
er funktioniert auch in einer **neuen Shell** und mit jeder sudo-Variante (auch `sudo-rs` auf Ubuntu 26.04, das ältere
Versionen `--preserve-env` nicht kennen). Die frühere Übergabe per `GH_TOKEN` und `sudo --preserve-env=GH_TOKEN`
funktioniert weiterhin, aber nur in derselben Shell und mit klassischem sudo bzw. sudo-rs ab 0.2.7.

### 3.2 Skript starten

Das Setup richtet immer **fail2ban** ein (Sperre über `ufw`): `sshd` immer, mit
`--domain` zusätzlich `nginx-botsearch`, `einfo-login` (10 Fehlanmeldungen in
10 Minuten → 15 Minuten Sperre) und `einfo-scan` (40 × 404 in einer Minute → 1 Stunde,
bei Wiederholung länger, max. 1 Tag). localhost und die privaten Netze des
Servers (LAN des Stabs) werden nie gesperrt; weitere Netze, z. B. die öffentliche
IP des Feuerwehrhauses: `--fail2ban-ignore 203.0.113.10/32[,…]`. Status:
`sudo fail2ban-client status einfo-scan`, Freigabe: `sudo fail2ban-client set
einfo-scan unbanip <IP>`.

Sicherheits-Header setzt der EINFO-Server selbst (auch im LAN-Betrieb ohne nginx):
`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`,
`Referrer-Policy: same-origin`; über HTTPS hinter dem lokalen nginx zusätzlich
`Strict-Transport-Security: max-age=15552000` (180 Tage, ohne Subdomains).
`X-Powered-By` entfällt; das Setup blendet die nginx-Version aus
(`/etc/nginx/conf.d/einfo-hardening.conf`, `server_tokens off`).

Optional `--backup-recovery-key DATEI` (öffentlicher GPG-Schlüssel, `.asc`): erzeugt
den verschlüsselten Bootstrap für System- und Vollpakete (Abschnitt 10).

**Mit KI** (Chatbot, Simulation, Lageanalyse, Geo-Daten, Einzugsgebiete):

```bash
sudo bash /tmp/einfo/script/deploy.sh --fullsetup --token-file /tmp/gh_token --mit-ki --domain einsatz.bfkdo-fe.at
```

**Ohne KI, mit Geo, Hydrologie und ausgewählten Whisper-Modellen:**

```bash
sudo bash /tmp/einfo/script/deploy.sh --fullsetup --token-file /tmp/gh_token --ohne-ki --mit-geo --mit-whisper --whisper-models "small,medium" --bundesland kaernten --domain einsatz.bfkdo-fe.at
```

Ohne Domain (interaktive Abfrage leer lassen oder `-y` ohne `--domain`) wird nginx nicht eingerichtet. Das Skript gibt dann Port 4040 in der Firewall frei, aber **nur
für private Netze** (z. B. `192.168.x.x`, `10.x.x.x`) der Netzwerkschnittstellen. Der Server ist im LAN unter
`http://<server-ip>:4040` erreichbar, aus dem Internet nicht. Grund: Bis zur Ersteinrichtung ist
`/user-firststart` ohne Anmeldung erreichbar. Andere Netze gibst du mit `--lan 192.168.10.0/24,10.20.0.0/16` an.
Hat der Server nur eine öffentliche Adresse, bleibt der Port gesperrt. HTTPS lässt sich später nachrüsten
(Abschnitt 11, Zertifikat). Danach die Port-4040-Regeln entfernen: `sudo ufw status numbered`, dann
`sudo ufw delete <Nummer>`.

| Option | Wirkung |
|---|---|
| `--mit-ki` / `--ohne-ki` | KI installieren oder nicht. Ohne Angabe fragt das Skript. |
| `--mit-geo` / `--ohne-geo` | PostGIS und OSM-Adressen/POI. Standard: wie die KI-Auswahl. |
| `--ohne-hydro` | Einzugsgebiete nicht laden. Standard: **immer laden**, auch ohne KI und ohne Geo (nur PostGIS + INSPIRE-Download ca. 100 MB, 2–5 min). |
| `--nur-hydro` | Einzugsgebiete auf einer bestehenden Installation nachrüsten oder neu laden (z. B. nach einem Update der Pipeline). Nur für bereits provisionierte Drei-Datenbank-Installationen, kein Altimport. |
| `--pbf PFAD` | eigene OSM-Datei statt Download. Standard: Österreich von Geofabrik (~800 MB), daraus wird das gewählte Bundesland (Standard Kärnten) per `osmium` anhand der eindeutigen OSM-Landesgrenze ausgeschnitten. Fehlt diese, schlägt der automatische Geo-Import fehl, statt Nachbarregionen per Rechteck zu importieren (Geofabrik hat keine Bundesländer-Extrakte). Ein eigener `--pbf` muss bereits den gewünschten Ausschnitt enthalten |
| `--domain NAME` | nginx + Let's-Encrypt-Zertifikat für diese Domain |
| `--install-dir PFAD` | Nur Neuinstallation: `/home/bfkdo/ESAS`. Auch bei vollständigen Wiederholungsläufen und `--nur-*` wird der einzige vorhandene Git-Checkout (`ESAS`, früher `kanban` oder der erkannte Dienstpfad) verwendet. Bei mehreren oder nicht eindeutig erkennbaren Installationen den bestehenden Pfad explizit angeben. |
| `--bundesland NAME` | OSM-/Hydro-Region, z. B. `kaernten`, `steiermark` oder `AT-6` |
| `--mit-ddns` / `--ohne-ddns` | ddclient einrichten oder überspringen |
| `--ddclient-config DATEI` | Root-geschützte Konfigurationsdatei (0600), erforderlich bei nichtinteraktivem DDNS |
| `--lan CIDR[,CIDR]` | ohne Domain: nur diese Netze dürfen Port 4040 erreichen (Standard: private Netze der Schnittstellen) |
| `--ki-profil NAME` | `gpu`, `gpu-klein`, `cpu`, `cpu-klein`, `minimal` oder `auto` (Standard: nach Hardware, siehe Abschnitt 1) |
| `--chat-model NAME` | Chat-Modell des Profils überschreiben, z. B. `gemma4:12b`. Im Profil `gpu` gilt es auch für Simulation und Lageanalyse. |
| `--sim-model NAME` | Eigenes Basismodell für Simulation/Lageanalyse, z. B. `qwen2.5:7b` |
| `--nur-modelle` | bestehende Installation: nur KI-Profil/Modelle neu wählen (Abschnitt 7) |
| `--token-file DATEI` | GitHub-Token aus einer Datei lesen (erste Zeile). **Empfohlen**, siehe 3.1 |
| `--token TOKEN` | GitHub-Token als Option. **Nicht empfohlen:** Der Token steht dann in der Prozessliste. Besser `--token-file`. |
| `--repo URL`, `--branch NAME` | andere Quelle bzw. anderer Branch |
| `--mit-whisper` / `--ohne-whisper` | Lokale Spracheingabe unabhängig von KI installieren oder abwählen. |
| `--whisper-model NAME` | Nur das gewählte Whisper-Modell laden, statt aller Modelle. |
| `--whisper-models LISTE` | Mehrere Modelle mit Komma oder Leerzeichen trennen; `all` lädt alle. |
| `--nur-whisper` | Spracheingabe für eine bestehende Installation nachrüsten. |
| `--restore-operator-file DATEI` | Bereits autorisierte Restore-Operatoren aus geschützter Datei konfigurieren (Abschnitt 10). |
| `--nur-restore-operator` | Nur Operator für eine bestehende Installation konfigurieren; Dienstneustart. |
| `--restore-operator-off` | Zusammen mit `--nur-restore-operator`: verwaltete Operator-Konfiguration entfernen. |
| `-h`, `--help` | Vollständige Installer-Hilfe anzeigen. |
| `-y`, `--yes` | keine Rückfragen: ohne `--mit-ki` wird **ohne KI** installiert, mit `--mit-ki` das empfohlene Profil |

### Optionales dynamisches DNS

Mit `--mit-ddns` wird ddclient vor der HTTPS-Einrichtung installiert. Interaktiv ist ALL-INKL/KAS der Standardanbieter (Dyndns2, TLS, 300 Sekunden). Die Domain wird aus `--domain` übernommen; KAS-DDNS-Benutzername und Passwort werden abgefragt, das Passwort verdeckt. Alternativ kann der ddclient-Assistent für andere Anbieter gewählt oder eine vorhandene root-geschützte Konfigurationsdatei über `--ddclient-config` übergeben werden. Es werden keine Zugangsdaten in der Installer-Ausgabe angezeigt. Nichtinteraktiv mit `-y` muss die Konfiguration explizit als Datei vorliegen.

### 3.3 Ablauf und Dauer

Das Skript fragt nach:
1. **KI ja/nein**, falls weder `--mit-ki` noch `--ohne-ki` angegeben ist.
2. **KI-Profil:** Das Skript zeigt die erkannte Hardware (RAM, CPU, GPU, VRAM, freier Speicher) und die Profile mit
   Empfehlung. Enter übernimmt die Empfehlung. Reicht der RAM für das gewählte Profil nicht oder fehlt für ein
   GPU-Profil die GPU, warnt es und fragt nach.
3. **Passwort für den Benutzer `bfkdo`.** Unter diesem Benutzer laufen die Dienste, und mit ihm werden später
   Updates eingespielt.
4. **GitHub-Token**, falls weder `--token-file`, `GH_TOKEN` noch `--token` angegeben sind (nicht mit `-y`).

Beispiele ohne Rückfragen:

```bash
sudo bash /tmp/einfo/script/deploy.sh --fullsetup --token-file /tmp/gh_token -y --ohne-ki                         # Kernsystem
sudo bash /tmp/einfo/script/deploy.sh --fullsetup --token-file /tmp/gh_token -y --mit-ki                          # Profil nach Hardware
sudo bash /tmp/einfo/script/deploy.sh --fullsetup --token-file /tmp/gh_token -y --mit-ki --ki-profil cpu-klein    # Gerät ohne GPU
```

| Schritt | Dauer (ca.) |
|---|---|
| Systempakete, Node.js 22, nginx, PostgreSQL | 5–10 min |
| Repository, `npm ci`, Client-Build | 5–10 min |
| OSM-Import + Einzugsgebiete (mit Geo) | 10–20 min |
| NVIDIA-Treiber (nur mit NVIDIA-GPU), Ollama, Modelle (11–27 GB je Profil) | 15–60 min |
| RAG-Index (mit KI) | 5–15 min |

Am Ende zeigt das Skript eine Zusammenfassung mit dem **tatsächlichen** Stand von Geo-Daten und Einzugsgebieten. Es meldet Erfolg erst, wenn Config über den Master-Status und der WMS über eine echte SQL-gestützte GetMap-PNG-Antwort erreichbar sind.
Der CI-Job `fullsetup-ubuntu` führt `deploy.sh --fullsetup` auf einem isolierten Ubuntu-24.04-Runner aus (ohne optionale externe Geo-/KI-Downloads), prüft die Erstinitialisierung, SQL-Einsatzanlage, Wiederholung, Dienstneustart und ein reguläres Git-Update über `deploy.sh` als Anwendungsbenutzer. Der zusätzliche Abnahmejob `fullsetup-ubuntu-optional` prüft Geo (OSM/PostGIS), Hydro (INSPIRE) und ausgewählte Whisper-Modelle ohne KI und ohne Mock-Downloads auf einem separaten Runner.

### 3.4 Neustart und Aufräumen

```bash
sudo reboot                      # nur nötig, wenn das Skript es meldet (NVIDIA-Treiber)
rm -rf /tmp/einfo /tmp/askpass /tmp/gh_token
```

Das Skript lässt sich gefahrlos erneut ausführen, z. B. um die KI nachzurüsten. Vorhandene Installationsidentität, Datenbankinhalte und `deploy.conf` bleiben erhalten.
Der Installer setzt die ausdrücklich gewählten Betriebsoptionen in `server/.env`. Der reguläre Betrieb ist ausschließlich SQL-basiert.

---

## 4. Was wird installiert?

| Komponente | ohne KI | mit KI | Hinweis |
|---|---|---|---|
| Node.js 22 LTS (mindestens 22.13 – PDF-Einlesen im Meldezettel-Scan), nginx, certbot, ufw, LibreOffice, Puppeteer-Bibliotheken | ✓ | ✓ | |
| CUPS (`lp`/`lpstat`), openssh-client | ✓ | ✓ | Drucken (Serverdruck, Auto-Druck, Zeilendrucker); externe Sicherung per SFTP |
| Benutzer `bfkdo` (Mitglied der Gruppe `sudo`) | ✓ | ✓ | `deploy.sh` braucht sudo für nginx und Dateirechte |
| Server + Client, Dienst `kanban-server` | ✓ | ✓ | Port 4040 |
| WMS-Dienst `kanban-wms` (`wms-board.mjs`) | ✓ | ✓ | Port 8090, Einsätze und Fahrzeuge in der Lagekarte |
| **PostgreSQL/PostGIS** (`einfo_core`, `einfo_config`, `einfo_geo`) | ✓ | ✓ | **Pflicht für das Gesamtsystem**, getrennte Rollen und Schema-Versionen |
| PostGIS, OSM-Import | mit `--mit-geo` | ✓ | |
| PostGIS, Einzugsgebiete (INSPIRE, Gewässer) | ✓ (außer `--ohne-hydro`) | ✓ | Lagekarte-Layer, Gewässersuche, Chatbot |
| Ollama, Modelle je KI-Profil, RAG-Index | – | ✓ | NVIDIA-Treiber nur, wenn eine NVIDIA-GPU erkannt wird |
| `EINFO_AI_ENABLED` in `server/.env` | `0` | `1` | |

### Verzeichnisse und Dateien

Neue Installationen liegen in `/home/bfkdo/ESAS`. **Der Stabsserver (NUC) und das Testsystem wurden früher installiert und
verwenden `/home/bfkdo/kanban`.** Dort in allen Befehlen dieses Handbuchs `/home/bfkdo/kanban` statt `/home/bfkdo/ESAS`
einsetzen. Ein Umbenennen ist nicht nötig, Installer und Update erkennen den vorhandenen Pfad.

| Pfad | Inhalt |
|---|---|
| `/home/bfkdo/ESAS` (NUC und Testsystem: `/home/bfkdo/kanban`) | Programm (Git-Checkout) |
| `/home/bfkdo/ESAS/server/.env` | Server-Konfiguration (Vorlage `script/dot.env.linux`) |
| `/home/bfkdo/ESAS/server/data/` | Referenzierte Datei-Payloads, Archive, Sicherungen, technische Daten und statische Ressourcen; keine operative JSON-Autorität |
| `/home/bfkdo/ESAS/chatbot/data/knowledge_index/` | Am Gerät aufgebauter RAG-Index (nur mit KI) |
| `/etc/einfo/database/bootstrap.json` | Geschützte Installationsidentität und Zugangsdaten (root:root, 0600) |
| `/etc/einfo/database/runtime.env`, `import.env`, `wms.env` | Getrennte geschützte Dienstumgebungen für SQL-Runtime, Geo-Import und WMS-Token |
| Config-Datenbank, Modul `webSearch` | Websuche des Chats, standardmäßig aus |
| Config-Datenbank, Modul `llmTasks` | Modell-Einstellungen aus dem Admin-Panel |
| `/home/bfkdo/deploy.conf` | Update-Konfiguration ohne GitHub-Token in der URL |
| `/home/bfkdo/.einfo-github-token` | GitHub-Token für spätere Updates (0600) |

### Dienste und Ports

| Dienst | Port | Erreichbar von |
|---|---|---|
| nginx | 80/443 | außen (ufw erlaubt nur SSH, 80, 443) |
| `kanban-server` | 4040 | lokal über nginx; **ohne Domain** direkt aus privaten Netzen (ufw-Freigabe nur für das LAN) |
| `kanban-wms` | 8090 | lokal, über `/api/wms` |
| Chatbot (vom Server gestartet) | 3100 | lokal |
| `ollama` | 11434 | nur lokal (`OLLAMA_HOST=127.0.0.1`) |
| `postgresql` | 5432 | nur lokal |
| `cups` | 631 | nur lokal (Drucker-Verwaltung) |

---

## 5. Nach der Installation

1. **Ersteinrichtung und Anmeldung (zwingend bei einer frischen Installation):**
   * mit Domain: `https://<domain>/user-firststart`
   * ohne Domain: `http://<server-ip>:4040/user-firststart`
   * Einen Master-Key, Administrator-Benutzernamen (z. B. admin) und ein separates Administrator-Passwort festlegen.
   * „Master setzen & Admin anlegen“ bestätigen. Den Master-Key sicher aufbewahren.
   * Anschließend `/user-login` öffnen und mit Administrator-Benutzernamen und Administrator-Passwort anmelden, nicht mit dem Master-Key.
   * Es gibt keinen voreingestellten Administrator und kein Standardpasswort: ein Login ohne Erstinitialisierung kann mit `INVALID_CREDENTIALS` abgewiesen werden.
   * Die erfolgreiche Installer-Ausgabe zeigt diese Schritte automatisch an, solange kein Master existiert. Die Loginseite bietet ebenfalls einen Link zur Ersteinrichtung.
   * Ersteinrichtung umgehend abschließen; einen noch nicht initialisierten Server nicht unbeaufsichtigt öffentlich erreichbar lassen.
2. **Funktion prüfen** (Abschnitt 6).
3. **Nur mit KI:**
   * Admin-Panel → **Chatbot starten**. Der Chatbot startet nach einem Neustart des Servers **nicht** von selbst.
   * Admin-Panel → **KI-Modell-Verwaltung**: Dort stehen die Modelle des gewählten KI-Profils (Chat und
     Situationsfragen: Chat-Modell; Simulation und Lageanalyse: im Profil `gpu` ebenfalls das Chat-Modell, sonst
     `einfo-balanced`/`einfo-analysis` auf Basis des Profil-Modells). „Num GPU“ **leer** lassen, dann verteilt Ollama
     selbst auf GPU und RAM (ohne GPU: CPU). Der **Denkmodus** ist je Aufgabe einschaltbar und standardmäßig aus.
     Änderungen landen in der Config-Datenbank und überstehen dadurch Updates.
4. **Optional – Websuche im Chat** (Abschnitt 8.1).
5. **Datensicherung einrichten** (Abschnitt 10).

---

## 6. Funktion prüfen

```bash
systemctl status kanban-server kanban-wms nginx postgresql --no-pager
curl -s http://127.0.0.1:4040/api/chatbot/available        # {"ok":true,"ready":...,"aiEnabled":...}
curl -s "http://127.0.0.1:8090/wms?SERVICE=WMS&REQUEST=GetCapabilities" | head -3
curl -fsS http://127.0.0.1:4040/api/user/master/state
for role in core config geo; do
  sudo -u postgres psql -X -d "einfo_$role" -c 'SELECT logical_role, schema_version FROM einfo_meta.database_identity'
done
```

Mit Geo bzw. Einzugsgebieten:

```bash
sudo bash /home/bfkdo/ESAS/script/databaseSetup.sh geo status
```

Mit KI:

```bash
nvidia-smi                      # nur mit NVIDIA-GPU: Treiber geladen?
ollama list                     # Chat-Modell des Profils, bge-m3; außer im Profil gpu auch einfo-balanced, einfo-analysis
ollama ps                       # nach einer Chat-Frage: Spalte PROCESSOR zeigt GPU- bzw. CPU-Anteil
systemctl status ollama --no-pager
```

Im Browser: Board öffnen, Lagekarte öffnen, im ESAS-Bedienfeld „Einzugsgebiete“ einschalten und auf ein
Teilgebiet klicken, oder im Feld „Gewässer suchen“ z. B. `Tiebel` eingeben (Abschnitt 6c von
`11_check_hydro.sql`: Tiebel an der Mündung ≈ 86,5 km²).

**Lagekarte-Sicherung:** „ESAS Auto-Export“ bzw. „Jetzt sichern“ speichert die Lagekarte im Format „Lagekarte“
(mit allen Symbolen, in der Lagekarte über „Daten importieren“ wieder einlesbar) am Server unter
`/home/bfkdo/ESAS/server/data/lage_export/lagekarte_aktuell.json`; jede Sicherung überschreibt die vorige.
Der Export-Dialog der Lagekarte bleibt dabei unsichtbar. Der Auto-Export läuft im Browser: nur solange eine Lagekarte geöffnet und in ESAS angemeldet ist.
Die Datei ist Teil der automatischen Sicherung (Betriebsdaten `server/data`).

**Lagekarte-Startansicht:** Die Lagekarte öffnet ohne Lagekarte-Konto am Bodensee. ESAS springt beim Öffnen auf das
eingestellte Gebiet (Admin-Panel → Karte & Geodaten → Lagekarte-Startansicht). Möglich sind:

* Wetter-Gebiet (Standard, z. B. Bezirk Feldkirchen)
* aktive Einsatzstellen (ohne Einsätze das Wetter-Gebiet)
* eigenes Rechteck
* aus

Die Ansicht wird nur gesetzt, solange die Karte noch auf ihrer Ausgangsansicht steht. Ein geladenes Projekt oder
eine Verschiebung hat Vorrang. Im ESAS-Bedienfeld führt „⌖ Zum Einsatzgebiet“ jederzeit zurück.

Die Einstellung steht in `server/data/conf/lagekarte.json` (`start.mode`: `area` | `incidents` | `bbox` | `off`,
`start.bbox`, `start.maxZoom`). Die Lagekarte liest sie über `GET /api/lagekarte/start`.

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
cd /home/bfkdo/ESAS && sudo bash script/fullinstall.sh --mit-ki
```

Ist nginx bereits eingerichtet, ändert ein erneuter Lauf weder Firewall noch Zertifikat.

### Modell an die Hardware anpassen (z. B. neue GPU, mehr RAM, zu langsam)

```bash
cd /home/bfkdo/ESAS
sudo bash script/fullinstall.sh --nur-modelle                          # Profil neu wählen (mit Empfehlung)
sudo bash script/fullinstall.sh --nur-modelle -y --ki-profil cpu       # direkt ein Profil
sudo bash script/fullinstall.sh --nur-modelle --chat-model gemma4:12b  # anderes Chat-Modell (im Profil gpu für alle Textaufgaben)
```

`--nur-modelle` erledigt in einem Lauf:

1. Ollama installieren oder aktualisieren, wenn die Version älter als 0.40.21 ist.
2. Ollama-Einstellungen des Profils schreiben (`/etc/systemd/system/ollama.service.d/einfo.conf`) und Ollama neu starten.
   Im Profil `gpu` bleibt das Modell dauerhaft geladen (`OLLAMA_KEEP_ALIVE=-1`), und der Kontextspeicher wird auf 8 Bit
   verkleinert (`OLLAMA_KV_CACHE_TYPE=q8_0`), damit mehr Modellschichten auf die Grafikkarte passen.
3. Modelle laden. Mit eigenem Simulationsmodell werden `einfo-balanced`/`einfo-analysis` darauf neu gebaut.
4. Modelle und modellabhängige Werte **aller lokalen Aufgaben** auf das Profil setzen: Temperature, Max Tokens, Timeout,
   Num GPU, Context Size, Top P, Top K, Repeat Penalty. Eigene Änderungen daran werden überschrieben. Unverändert bleiben
   RAG- und Geo-Einstellungen, Denkmodus und alle Aufgaben, die auf einem anderen Ollama-Server laufen. Die Aufgabe
   „Scan“ bekommt nur im Profil `gpu` ein anderes Modell.
5. Embedding-Modell `bge-m3` in `server/.env` eintragen und den RAG-Index damit neu aufbauen (einige Minuten).
6. Server neu starten. Danach den Chatbot im Admin-Panel neu starten.

Werte des Profils `gpu` (Referenz-NUC). Context Size, Num GPU und Modell sind überall gleich, weil Ollama das Modell bei
jeder Abweichung neu lädt:

| Aufgabe | Temperature | Max Tokens | Timeout |
|---|---|---|---|
| Start, Operations | 0,05 | 4000 | 600 s |
| Analysis | 0,2 | 4000 | 400 s |
| Chat | 0,4 | 2048 | 240 s |
| Situation-Question | 0,3 | 2048 | 240 s |
| Summarization | 0,3 | 1500 | 240 s |
| Default | 0,1 | 2048 | 240 s |

Für alle Textaufgaben: Num GPU leer, Context Size 16384, Top P 0,95, Top K 64, Repeat Penalty 1.

Nicht mehr benötigte Modelle entfernst du mit `ollama rm <name>`. Nach dem Wechsel auf das Profil `gpu` sind das
`einfo-balanced`, `einfo-analysis`, `qwen2.5:14b`, `llama3.1:8b`, `mxbai-embed-large` und `qwen2.5vl:7b` – außer du hast
sie im Admin-Panel noch eingetragen (z. B. `llama3.1:8b` im Hybrid-Filter für die LLM-Zusammenfassung).

Einzelne Modelle lassen sich auch im Admin-Panel unter **KI-Modell-Verwaltung** pro Aufgabe einstellen. Das Modell muss
dafür mit `ollama pull <name>` geladen sein.

### Denkmodus

Modelle wie `gemma4`, `qwen3` und `qwen3-vl` können vor der Antwort überlegen. Das kostet Zeit, und der Denktext zählt zu
„Max Tokens“. ESAS schaltet ihn deshalb bei jeder Anfrage ausdrücklich aus. Im Admin-Panel unter **KI-Modell-Verwaltung**
lässt er sich je Aufgabe mit **Denkmodus** einschalten; dann „Max Tokens“ und „Timeout“ erhöhen und mit „Modell testen“
prüfen. Für Start, Operations, Analysis und Scan ist er nicht empfohlen. Kennt das Modell keinen Denkmodus, läuft die
Anfrage unverändert ohne ihn.

### Ollama auf einem zweiten KI-Rechner (je Aufgabe wählbar)

Im Admin-Panel unter **KI-Modell-Verwaltung → Ollama-Server** lassen sich weitere Rechner mit Ollama eintragen und je
Aufgabe (Chat, Lageanalyse, Simulation, Zusammenfassung …) sowie für die Embeddings auswählen. Ohne Eintrag läuft alles
wie bisher auf dem lokalen Ollama (`LLM_BASE_URL`, Standard `http://127.0.0.1:11434`). Sinnvoll ist das, wenn sich
Aufgaben auf dem Stabsserver die Grafikkarte teilen müssten (8 GB VRAM), z. B. Chat und Lageanalyse im Einsatz.

Am KI-Rechner (Ubuntu mit NVIDIA-GPU, Ollama nach <https://ollama.com/download> installiert):

```bash
# Ollama im LAN erreichbar machen (statt nur 127.0.0.1)
sudo systemctl edit ollama
#   [Service]
#   Environment=OLLAMA_HOST=0.0.0.0:11434
sudo systemctl restart ollama

# Ollama hat KEINE Anmeldung: Port nur für den Stabsserver öffnen (IP anpassen)
sudo ufw allow from 192.168.1.10 to any port 11434 proto tcp
sudo ufw deny 11434/tcp
```

Modelle für den KI-Rechner vom Stabsserver aus laden – jeweils das Modell, das bei der Aufgabe eingetragen ist:

```bash
OLLAMA_HOST=http://192.168.1.20:11434 ollama pull gemma4:26b
OLLAMA_HOST=http://192.168.1.20:11434 ollama pull bge-m3              # nur wenn die Embeddings dorthin sollen
# nur mit eigenem Simulationsmodell (einfo-balanced/einfo-analysis):
OLLAMA_URL=http://192.168.1.20:11434 bash /home/bfkdo/ESAS/chatbot/setup_kanban_models.sh
```

Danach im Admin-Panel den Server anlegen, **Speichern**, **Verbindung testen** und die Aufgaben zuordnen.

Hinweise:

* Der KI-Rechner muss im selben Netz wie der Stabsserver stehen (hinter demselben Router), sonst fällt die KI bei
  Ausfall des Internetzugangs bzw. eines vorgelagerten Routers aus. ESAS selbst arbeitet dann weiter, nur die
  betroffenen KI-Aufgaben melden einen Fehler; es wird **nicht** automatisch auf den lokalen Ollama umgeschaltet.
* Anfragen an den KI-Rechner enthalten Einsatzdaten und laufen unverschlüsselt über `http`. Den Rechner daher nur im
  eigenen, geschützten Netz betreiben. Eine Adresse mit `https://` (z. B. über einen Reverse Proxy vor Ollama) wird
  ebenfalls angenommen; Benutzername/Passwort in der Adresse sind nicht erlaubt.
* Das Embedding-Modell wird unter **Knowledge-Basis (RAG)** im Feld **Embedding-Modell für den Ingest** gewählt. „Vorgabe“ bedeutet
  `LLM_EMBED_MODEL` aus `server/.env`. Das Modell muss auf dem Server aus **Embeddings (RAG) auf** installiert sein.
  Beim Wechsel das Modell wählen und **Ingest starten**, die Auswahl wird dabei gespeichert. Ein laufender
  Chatbot wird danach automatisch neu gestartet, außer es läuft eine Simulation.
* Den Index baut immer jener ESAS-Server auf, in dessen Admin-Panel **Ingest starten** geklickt wird. Test- und
  Echtsystem haben eigene Indizes, auch wenn beide denselben KI-Rechner verwenden.
* Der System-Status (GPU/CPU/RAM) im Admin-Panel zeigt weiterhin nur den Stabsserver.

## 8. Optionale Funktionen

**Adminpanel – Aufbau:** Links die Navigation mit den Bereichen als aufklappbare Gruppen (Zugang & Benutzer · Einsatzdaten &
Import · Protokoll & Druck · E-Mail · Eingabe & Sprache · KI & Chatbot · Karte & Geodaten · Darstellung · Sicherung & Wartung);
die Unterpunkte springen zum jeweiligen Abschnitt, „☰“ klappt die Navigation auf Symbole ein. Rechts die Einstellungen des
gewählten Bereichs. Je Bereich gibt es in der Kopfleiste genau **einen** Knopf „Speichern“ und „Abbrechen“: gespeichert werden alle
geänderten Abschnitte des Bereichs, „Abbrechen“ stellt den gespeicherten Stand wieder her. Beim Wechsel des Bereichs mit
ungespeicherten Änderungen fragt EINFO nach. Sofort-Aktionen (z. B. Benutzer anlegen/löschen, Testen, Starten/Stoppen,
Sicherung jetzt, Initialsetup) bleiben eigene Knöpfe im jeweiligen Abschnitt.

### 8.1 Websuche im Chat (nur Chat, nie Simulation)

Adminpanel → KI & Chatbot → Websuche. Die ausgelieferten Einstellungen
liegen in Config und die Websuche ist zunächst **aus**. Dort `enabled` und
`provider` bearbeiten. Den Ollama-API-Schlüssel ausschließlich in der
geschützten Dienstumgebung als `OLLAMA_API_KEY` bereitstellen, nicht in der
JSON-Einstellung oder im Repository.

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
sudo bash /home/bfkdo/ESAS/script/fullinstall.sh --nur-hydro
```

* Vor dem ersten Lauf die Spaltennamen prüfen (`\d einfo.hydro_basins_raw`, `\d einfo.hydro_flowlines_raw`).
  Bei Abweichungen nur die zwei Views am Anfang von `10_…sql` anpassen.
* Meldet `11_check_hydro.sql` `edges = 0`, fehlt das Richtungsattribut der Gewässerlinien. Ist sicher, dass sie in
  Fließrichtung digitalisiert sind: `psql … -v assume_digitized=1 -f 10_build_hydro_catchments.sql`.
* Lizenz und Nutzungsbedingungen der INSPIRE-Datensätze in deren Metadaten prüfen.

### 8.3 Spracheingabe (Diktat im Protokoll)

Im Protokoll-Feld „Information/Auftrag“ erscheint für freigegebene Rollen ein Mikrofon-Button („Sprechen“).
Der erkannte Text wird an der Cursorposition eingefügt und kann wie normaler Text bearbeitet werden. Zwei Wege,
pro Rolle im Adminpanel (**Spracheingabe**) einzeln freigegeben:

* **Browser (lokal):** Web Speech API mit `processLocally` – das Audio verlässt den Rechner nicht, es läuft keine
  Last auf dem Server. Voraussetzung: Chrome oder Edge ab Version 139 (Desktop) und einmalig das deutsche
  Sprachpaket (wird beim ersten Start automatisch geladen, dafür ist Internet nötig). Firefox/Safari und
  Browser ohne lokale Erkennung bekommen diesen Weg nicht angeboten. Cloud-Erkennung des Browsers ist nur
  erlaubt, wenn der Haken „Nur lokale Erkennung“ ausdrücklich entfernt wird (nicht empfohlen).
* **Whisper (Server):** whisper.cpp auf der CPU des Servers, unabhängig vom Browser. Der Server verarbeitet nur
  eine Aufnahme gleichzeitig (weitere warten, max. 8), mit niedriger Priorität; Aufnahmen werden nicht gespeichert.

**Installation von Whisper (optional, unabhängig von der KI):**

```bash
sudo bash /home/bfkdo/ESAS/script/install_whisper.sh --alle-modelle     # baut whisper.cpp + lädt alle Modelle (~11 GB)
sudo bash /home/bfkdo/ESAS/script/install_whisper.sh --model small      # nur ein Modell
# oder bei der Vollinstallation: fullinstall.sh ... --mit-whisper   (lädt alle Modelle; nur eines: --whisper-model small)
# oder nachrüsten:               fullinstall.sh --nur-whisper
```

„Alle Modelle“ sind die mehrsprachigen Modelle von whisper.cpp: `tiny`, `base`, `small`, `medium`, `large-v3-turbo`,
`large-v3`, jeweils auch quantisiert (`-q5_0`/`-q5_1`/`-q8_0`: kleiner und schneller, kaum schlechter). Im Adminpanel
sind nur die **am Server installierten** Modelle auswählbar (mit Größe und Kurzbeschreibung). Einzelne Modelle
nachladen: `install_whisper.sh --nur-modell "medium-q5_0 large-v3-turbo-q5_0"`.

Danach im Adminpanel unter **Spracheingabe** „Whisper-Dienst aktiv“ anhaken, Rollen freigeben, speichern. Der
Dienst startet ohne Neustart des Servers und beim Serverstart automatisch; Abhaken beendet ihn sofort. Ein größeres
Modell (`medium`, `large-v3-turbo`) erkennt besser, braucht aber mehr CPU und RAM; auf dem NUC ohne GPU ist
`small` der empfohlene Standard, `medium-q5_0` ein guter Kompromiss. Fachbegriffe (Ortsnamen, Fahrzeugkürzel) verbessern die Erkennung, wenn
sie im Feld „Fachbegriffe“ eingetragen sind.

* Das Mikrofon funktioniert nur über **HTTPS** (oder `localhost`). Bei Zugriff per `http://<ip>:4040` blockiert
  der Browser die Aufnahme – dafür die Domain mit Zertifikat verwenden (siehe 3.2).
* Über nginx begrenzt `client_max_body_size` die Aufnahmelänge (Standard 1 MB ≈ 30 s). Neue Installationen setzen
  64 MB. Bei bestehender nginx-Konfiguration `client_max_body_size 64m;` im `server`-Block von
  `/etc/nginx/sites-enabled/einsatz.conf` ergänzen (`sudo nginx -t && sudo nginx -s reload`) oder
  `NGINX_DOMAIN=<domain> bash script/deploy.sh -s -n -x` erneut ausführen. Ohne Anpassung sendet der Browser
  längere Aufnahmen automatisch in Teilen (ca. 24 s) – das funktioniert, kann aber mitten in Wörtern trennen.

**Audiodateien (Funk-Mitschnitte, Sprachmemos):** Rollen mit der Freigabe „Audiodateien“ sehen im Protokollfeld zusätzlich
den Button „Audiodatei“; alternativ die Datei per **Drag & Drop auf das Feld „Information/Auftrag“** ziehen (z. B. in der
Meldestelle: Funk-Mitschnitt aus dem Explorer). Für die Meldestelle im Adminpanel bei der Rolle „MS“ „Audiodateien“ anhaken. Die Datei (wav, mp3, m4a, ogg/opus, flac, aac, amr, 3gp, mp4, webm) wird hochgeladen, im Hintergrund
mit ffmpeg umgewandelt und in Abschnitten von ca. 60 s (geschnitten in Sprechpausen) erkannt. Das Ergebnis erscheint als
bearbeitbarer Text und wird erst mit „In Protokoll übernehmen“ eingefügt – es wird nichts automatisch gespeichert.

* Diktate haben Vorrang: Abschnitte von Dateien werden erst bearbeitet, wenn kein Diktat wartet.
* Je Benutzer läuft eine Datei gleichzeitig, insgesamt höchstens 1 laufende + 3 wartende. Die Audiodatei wird nach der
  Erkennung sofort gelöscht (nur Text bleibt, 1 Stunde im Arbeitsspeicher). Grenzen (Standard 50 MB, 30 Minuten) im Adminpanel.
* Voraussetzung: `ffmpeg` (installiert die Vollinstallation und `install_whisper.sh`; sonst `sudo apt-get install -y ffmpeg`).
* nginx-Upload-Grenze: `deploy.sh` hebt `client_max_body_size` bei jedem Update automatisch auf 210 MB an (Grenze im
  Adminpanel max. 200 MB). Sonst lehnt nginx größere Dateien mit „413“ ab, bevor sie den Server erreichen.
* Dauer: grob einige Minuten Rechenzeit je 10 Minuten Aufnahme auf der CPU (abhängig von Modell und Last); während einer
  KI-Analyse oder Simulation dauert es länger.
* Whisper läuft als Kindprozess des Servers (`whisper-server`, nur auf `127.0.0.1`, Standard-Port 8178). Der Pfad
  ist `~/whisper.cpp` des Dienstbenutzers; abweichend per `WHISPER_DIR` (Verzeichnis) oder `WHISPER_BIN` in `server/.env`.
* Läuft eine KI-Analyse oder Simulation, dauert die Erkennung länger (beides nutzt die CPU).

### 8.4 Drucker (CUPS)

Serverdruck, Auto-Druck und Zeilendrucker drucken über CUPS (`lp`). Die Vollinstallation installiert CUPS; die
Drucker selbst müssen einmal eingerichtet werden (Benutzer `bfkdo` ist in der Gruppe `lpadmin`):

```bash
lpinfo -v                                            # gefundene Drucker/Anschlüsse anzeigen
lpadmin -p Stab_A4 -E -v ipp://192.168.1.50/ipp/print -m everywhere   # Netzwerkdrucker (IPP Everywhere)
lpadmin -d Stab_A4                                   # Standarddrucker
lpstat -e                                            # eingerichtete Drucker
```

Alternativ über die CUPS-Weboberfläche (nur am Server selbst bzw. per SSH-Tunnel: `ssh -L 631:localhost:631 bfkdo@<server>`,
dann `http://localhost:631`). Danach erscheinen die Drucker in EINFO in der Druckerauswahl. Ein anderer Druckbefehl
lässt sich mit `KANBAN_PRINT_COMMAND` in `server/.env` setzen.

### 8.5 Wortvorschläge und Rechtschreibprüfung

Im Feld „Information/Auftrag“ schlägt EINFO ab 3 Buchstaben Wörter aus einer österreichischen Wortliste vor
(nach den Thesaurus-Treffern, Übernahme mit Tab); Tippfehler unterstreicht die Rechtschreibprüfung des Browsers.
Nichts zu installieren: die Wortliste `server/data/conf/wordlist_de-AT.txt` ist im Repository enthalten
(Leipzig Corpora Collection, CC BY 4.0). Ein-/ausschalten im Adminpanel unter **Texteingabe**.
Unter **Texteingabe** lassen sich auch die Textbausteine (Kürzel und Langtext) verwalten; gespeichert werden sie in `einfo_config`.
Neu erzeugen: `node script/build_wordlist.mjs --file <korpus1.tar.gz> --file <korpus2.tar.gz>` (Korpora unter
https://wortschatz.uni-leipzig.de/de/download/German, „deu-at_…“ = Österreich).


### 8.6 E-Mail-Postfächer je Stabsstelle (Menü „@“)

Jede Stabsstelle kann ein eigenes E-Mail-Postfach in EINFO haben. Einrichten im Adminpanel unter
**E-Mail-Postfächer**: Rolle wählen, Absender-Adresse, Empfang (IMAP: Server, Port, SSL, Benutzer, Passwort) und
Versand (SMTP; Benutzer/Passwort leer = wie IMAP). „Empfang testen“ speichert und prüft die Verbindung.

* **Sichtbarkeit:** die eigene Rolle; LtStb und LtStbStv sehen alle Postfächer.
* **Abruf:** EINFO holt neue Mails im eingestellten Abstand (Standard 60 s) und auf „Abrufen“. Die Mails bleiben am
  Mailserver und werden dort nicht als gelesen markiert. Beim ersten Abruf werden die letzten 30 Mails übernommen.
  Gesendete Mails werden zusätzlich im Ordner „Gesendet“ des Mailservers abgelegt (wenn vorhanden).
* **Protokoll:** Eine Mail kommt nur ins Protokoll, wenn es jemand entscheidet – Button **„Ins Protokoll“** bei
  empfangenen und gesendeten Mails bzw. Schalter **„Ins Protokoll (Ausgang)“** beim Senden (Infotyp Info/Auftrag/Lage).
  Der Eintrag enthält Datum, Zeit, An/Von, Infotyp, Betreff und Text, Kanal „E-Mail“, Richtung ein/aus.
* **Antworten automatisch:** Wurde eine Mail beim Senden ins Protokoll eingetragen, legt EINFO für jede Antwort darauf
  (erkannt über die Mail-Kopfzeilen In-Reply-To/References) **automatisch** einen Eintrag „ein“ an – mit dem Infotyp der
  gesendeten Mail und **ZU = Nummer des Sende-Eintrags**. Ersteller: „E-Mail (automatisch)“ in der Rolle des Postfachs.
  Die Rolle braucht dafür Bearbeitungsrecht für das Protokoll (sonst Fehlerhinweis an der Mail).
* **Schreiben:** Text-Editor mit Formatierung (fett, kursiv, unterstrichen, Schriftfarbe, Hervorheben, Listen, Zitat, Link). Versendet wird HTML plus eine
  Text-Fassung. Empfangene HTML-Mails werden bereinigt (keine Skripte, keine externen Formulare) in einem
  abgeschotteten Rahmen angezeigt.
* **Vorlage je Stabsstelle:** genau eine Vorlage je Postfach, im Adminpanel beim Postfach unter „Mail-Vorlage der
  Stabsstelle“ (An, Cc, Betreff, Text, optional Infotyp). Sie wird bei jeder neuen Mail und jeder Antwort
  **automatisch** eingesetzt (bei Antworten: Text vor dem Zitat, Empfänger und „AW:“-Betreff bleiben).
  Platzhalter `{{datum}}`, `{{zeit}}`, `{{stabsstelle}}`, `{{absender}}`.
* **Löschen:** Button „Löschen“ – empfangene Mails werden auch am Mailserver in den Papierkorb verschoben.
  Protokolleinträge bleiben bestehen.
* **Direkt kommuniziert:** Sendet eine Stabsstelle eine Mail mit „Ins Protokoll“ aus ihrem Postfach, ist **keine
  Bestätigung durch den LtStb** nötig. Am Eintrag und am Druck steht statt „Bestätigt durch Leiter Stab“:
  „Durch S2 direkt kommuniziert 30.11.2026 13:05“ (Stabsstelle, Versandzeit). Die Meldestelle kann den Eintrag sofort
  drucken und abschließen. Das Feld setzt nur der Server beim Versand – es ist im Protokoll nicht änderbar.
* **Meldestelle – Bestätigung durch LtStb notwendig:** Option beim Postfach der Meldestelle (MS, bei neuem MS-Postfach
  vorausgewählt). Ein = „Ins Protokoll“ ist Pflicht; die Mail steht unter „Gesendet“ als „wartet auf Bestätigung
  LtStb“ und wird automatisch versendet (Prüfung alle 15 s), sobald der LtStb den Protokolleintrag bestätigt hat.
  „Zurückziehen“ löscht die noch nicht versendete Mail. Aus = wie jede Stabsstelle („Durch MS direkt kommuniziert“).
* **Senden geht nicht?** Das Postfach zeigt den Grund an (z. B. Absender-Adresse oder Passwort fehlt). SMTP-Server leer
  = IMAP-Server, SMTP-Benutzer/Passwort leer = IMAP-Zugang, Absender leer = IMAP-Benutzer (wenn eine Mail-Adresse).
* **Hinweis:** Wird dieselbe Mailadresse auch beim automatischen Mail-Import (Mail-Regeln) verwendet, entstehen
  doppelte Protokolleinträge – für die Postfächer eigene Adressen verwenden.
* **Stab hochfahren / Initialsetup:** Das Protokoll beginnt neu bei 1 – die Verknüpfungen Mail ↔ Protokollnummer werden
  gelöst, die Mails bleiben.
* Postfach-Konfiguration, Nachrichten, IMAP-Abrufstand und Anhänge werden in `einfo_config` gesichert. IMAP-/SMTP-Passwörter sind mit dem installereigenen Config-Schlüssel verschlüsselt; im Adminpanel können sie nur gesetzt, nicht ausgelesen werden. Konfigurationsänderungen werden mit der Admin-ID protokolliert.
  Anhänge lassen sich mit „in Ablage“ in die Dateiablage übernehmen.

### 8.7 Dateiablage (Menü „D“)

Zentrale Ablage für alle Rollen: Ordner anlegen, Dateien hochladen (Button oder auf die Liste ziehen, max. 200 MB je Datei),
herunterladen, PDF und Bilder im Browser ansehen. Umbenennen und Löschen darf, wer die Datei hochgeladen hat, sowie LtStb,
LtStbStv und Admin; Ordner nur, wenn sie leer sind. Nutzdateien liegen unveränderlich in `server/data/files/.objects/`; logische Namen, Freigaben und Prüfsummen stehen in `einfo_config`. Teil der automatischen Sicherung
(große Dateien vergrößern die Sicherungen entsprechend). Die Dateiablage bleibt beim Initialsetup erhalten.

**Rechte je Ordner:** Je Rolle „kein Zugriff“, „Lesen“ oder „Schreiben“, dazu ein Recht für „alle übrigen Stabsstellen“.
Lesen = Ordner sehen und Dateien herunterladen; Schreiben = zusätzlich hochladen, Unterordner anlegen, eigene Dateien
umbenennen/löschen. Festlegen beim Anlegen oder über „Freigabe“ (Ersteller, LtStb, LtStbStv, Admin); ohne eigene Freigabe
gilt die des übergeordneten Ordners, ganz oben „alle: Schreiben“. LtStb, LtStbStv und Admin dürfen immer alles. Die Stabsstelle,
die einen Ordner angelegt hat, hat darin (und in allen Unterordnern) immer Lesen & Schreiben – das kann keine Freigabe einschränken. Ältere Freigaben („nur für Rollen“) gelten als „Schreiben“ für
diese Rollen. Anzeige: Ordnersymbol in der Akzentfarbe = von der eigenen Rolle angelegt (Zeile hinterlegt), orange = andere;
Abzeichen am Symbol ✎ = Lesen & Schreiben, 👁 = nur Lesen; Schloss im Symbol = eingeschränkte Freigabe.
Aufbau wie der Windows-Explorer: Adressleiste (Zurück, Vor, Eine Ebene höher, Aktualisieren, Pfad),
Befehlsleiste (Neu ▸ Ordner/Dateien hochladen, Öffnen, Herunterladen, Umbenennen, Freigabe, Löschen, Sortieren),
links die Auswahl „Meine“ (Standard) / „Alle Ordner & Dateien“ / „Angelegt von Stabsstelle …“, rechts die Detailliste
(Ordner: Klick/Fingertipp = öffnen, Checkbox = auswählen für Umbenennen/Freigabe/Löschen; Dateien: Klick = auswählen, Doppelklick = öffnen; Spaltenkopf = sortieren). Hinweise zu Rechten und Symbolen über ⓘ in der Adressleiste.

### 8.8 Wetter (GeoSphere Austria)

Wetterwarnungen, gemessener Niederschlag, Nowcast und Prognose als einblendbare Layer in der Lagekarte und als
Wissen für die KI. Läuft ohne Zusatzinstallation; braucht ausgehenden Internetzugang. Alle Adressen und Datensätze
sind in `Config-Datenbank (Modul weather)` konfigurierbar. Details: [WETTER.md](WETTER.md).

### 8.9 Meldezettel-Scan (Netzwerkscanner eSCL/AirScan)

Handschriftlich ausgefüllte Meldezettel werden über einen Netzwerkscanner eingelesen (Adminpanel → Eingabe & Sprache →
Meldezettel-Scan, Bedienung in der Hilfe Meldestelle). Keine Zusatzinstallation: Bildverarbeitung, QR-Code und
eSCL-Anbindung sind reines Node.js (npm-Pakete `jsqr`, `qrcode`, `jpeg-js`, `pngjs`); am Server läuft weder Samba
noch FTP noch ein Mailserver, KI wird nicht benötigt.

* Für den manuellen JPEG-/PNG-Datei-Upload genügt die Aktivierung des Scan-Eingangs; eine Scanner-Adresse ist nicht erforderlich.
* Ein optionaler Netzwerkscanner muss **eSCL/AirScan** (Apple AirPrint-Scan bzw. Mopria) können und im **selben Netz** wie der ESAS-Server
  stehen (hinter demselben Router), damit das Scannen auch ohne Internet funktioniert. ESAS ruft den Scanner unter der
  gespeicherten Adresse auf (`http(s)://<scanner>/eSCL/...`); die Firewall des Servers braucht dafür keine Freigabe.
* Scanner mit selbst signiertem HTTPS-Zertifikat: im Adminpanel „Zertifikat nicht prüfen“ einschalten oder die
  http-Adresse verwenden.
* Der Druck mit Passmarken ist optional und standardmäßig aus. Nach dem Einschalten den Vorrat an Leerformularen neu
  drucken.
* Gemessene Feldpositionen je Ausdruck liegen unter `scan/layouts/` (60 Tage), noch nicht übernommene Scans unter
  `scan/inbox/` (7 Tage). Übernommene Scans liegen in der Dateiablage (Ordner „Meldezettel-Scans“).
* **Handschrift mit KI** (optional): braucht ein Vision-Modell auf dem Ollama-Server der KI-Aufgabe „Scan“
  (Adminpanel → KI-Modell-Verwaltung). Das KI-Profil `gpu` lädt `qwen3-vl:8b` (ca. 6 GB) und trägt es ein. Bei den
  anderen Profilen ist `qwen2.5vl:7b` eingetragen und selbst zu laden:

  ```bash
  ollama pull qwen2.5vl:7b                                      # lokal
  OLLAMA_HOST=http://<ki-rechner>:11434 ollama pull qwen2.5vl:7b # zweiter KI-Rechner (Abschnitt 7)
  ```

  Auf dem Stabsserver (8 GB VRAM) passt das Vision-Modell nicht neben das Chat-Modell; Ollama tauscht die Modelle,
  Chat und Lageanalyse warten dann kurz. Abhilfe: Aufgabe „Scan“ auf einen zweiten KI-Rechner legen oder ein kleines
  Modell (`qwen2.5vl:3b`) mit „Num GPU“ = 0 auf der CPU betreiben (langsamer, ca. 1–3 min je Zettel).

---

## 9. Updates

Nur im bestätigten Normalbetrieb bzw. vor oder nach der Stabsarbeit aktualisieren. Das reguläre Deployment prüft den SQL-Stabsstatus, hält die operativen Dienste kontrolliert an, aktualisiert Code und Schema und startet erst nach erfolgreicher Prüfung neu. Unbekannter Stabsstatus, nicht reproduzierbare Datenbankidentität oder ein Recovery-Marker sind Abbruchgründe; keinen Start erzwingen und keine alten JSON-Dateien zurückkopieren. Bei einem abgebrochenen Update die Fehlermeldung und Systemjournale prüfen und das Update nach Behebung kontrolliert erneut ausführen. Bei einem Modulfehler im temporären Verzeichnis `/var/tmp/einfo-db-installer.*` keine Neuinstallation starten und keine Bootstrap-Dateien löschen: Nach Bereitstellung des korrigierten Codes das reguläre `script/deploy.sh` im bestehenden Checkout erneut ausführen. Die geschützte Datenbankprüfung ist von der KI-Modellkonfiguration unabhängig.

Als `bfkdo` (**ohne** `sudo`, sonst stimmen die Git-Rechte nicht mehr):

```bash
sudo -iu bfkdo
cd ~/ESAS && bash script/deploy.sh
```

* **Kein `-c`:** Diese Option startet den Chatbot über `start_ubuntu.sh` als eigenen Prozess. Der kollidiert mit dem
  Chatbot, den der Server startet (Port 3100). Den Chatbot nach dem Update im **Admin-Panel** neu starten.
* Einzugsgebiete: Hat sich beim Update `feldkirchen-adressen/postgis_pipeline/10_build_hydro_catchments.sql`
  geändert, baut `deploy.sh` die Tabellen `einfo.hydro_*` vor dem Neustart automatisch aus den vorhandenen Rohdaten
  neu auf (kein Download, Sekunden bis wenige Minuten; Log `/tmp/einfo-hydro-rebuild.log`). Ein Fehler bricht das
  Update nicht ab. Erzwingen: `bash script/deploy.sh --hydro`, abschalten: `--skip-hydro`. Fehlen die Rohdaten
  (noch nie geladen), meldet `deploy.sh` das und verweist auf `sudo bash script/fullinstall.sh --nur-hydro`.
* `deploy.sh` startet `kanban-server` und `kanban-wms` neu. Mit der polkit-Regel (legt `fullinstall.sh` an; auf
  bestehenden Systemen einmalig `sudo bash ~/ESAS/script/install_polkit_rule.sh`) ohne Passwort. Ohne Regel
  startet `deploy.sh` über `sudo` neu (fragt höchstens einmal im Terminal – keine polkit-Abfrage mit Zeitablauf mehr).
* Nach einem Update mit neuen Wissensdateien den RAG-Index neu bauen: Admin-Panel → **Knowledge-Basis (RAG)** →
  **Ingest starten**, oder `cd ~/ESAS/chatbot && npm run build-index` (nutzt immer den lokalen Ollama und
  das Modell aus `server/.env`; bei Auswahl im Admin-Panel daher **Ingest starten** verwenden). Nicht während der
  Stabsarbeit: Das Embedding-Modell belegt einige Minuten die Grafikkarte.
  * Der Index liegt in `chatbot/data/knowledge_index/` und bleibt bei Updates erhalten. Der mit ESAS ausgelieferte Index
    (`chatbot/knowledge_index/`, gebaut mit `mxbai-embed-large`) gilt nur, solange kein eigener aufgebaut wurde.
  * Webinhalte aus `chatbot/knowledge/web/` und im Index gespeicherte bestätigte Antworten bleiben beim Neuaufbau erhalten.
  * Adressen, POI und Gebäude aus `chatbot/knowledge/Adressen/` kommen nicht in den Index; sie liefert PostGIS.
  * Schlägt der Aufbau fehl, bleibt der bisherige Index in Verwendung.
* Abgelaufener GitHub-Token: `GIT_REPO_URL` in `~/deploy.conf` ersetzen. Der Token steht nur dort (Rechte 600).
  `deploy.sh` legt ihn nicht in `.git/config` ab und entfernt ihn dort, falls ihn ein älteres Deployment
  hinterlassen hat.

---

## 10. Datensicherung und Wiederherstellung

Die reguläre Installation verwendet drei eindeutig identifizierte Datenbanken:
`einfo_core` (operative Daten), `einfo_config` (Benutzer, Rollen und
Konfiguration) und `einfo_geo` (Geodaten). Es gibt keine operative
Altdatenmigration und keinen JSON-Fallback.

Im Adminpanel unter **Sicherung** stehen getrennte DB-Dumps,
Dateisicherungen und zusammengehörige SQL-Pakete zur Verfügung.
Systempakete umfassen Core, Config und die referenzierten Dateien;
Vollpakete zusätzlich Geo. Geo und bestätigte Web-Orte nur manuell sichern.
Für ein Systempaket muss der verschlüsselte Bootstrap separat vorbereitet
werden:

```bash
sudo bash script/backupBootstrap.sh <GPG-Fingerprint> <Dienstgruppe>
```

`script/backup.sh` ist stillgelegt; alte Cron-Einträge dafür entfernen.
Eine TAR-Kopie des Datenverzeichnisses kann keinen SQL-Systemstand
darstellen. Für die vollständige Wiederherstellung ist die gemeinsame
DB-/Dateikonsistenz erforderlich. Einzel-Dumps können unter bestätigter
Wartung typisiert zurückgespielt werden; die gemeinsame Wiederherstellung von Core, Config und referenzierten Dateien sowie die Recovery-Prüfung sind in
[PostgreSQL-Rücksicherung](postgresql-full-restore.md) dokumentiert.

### 10.1 Automatische Sicherung im Adminpanel

- Interne und externe Termine werden unabhängig in Config konfiguriert.
- Der autoritative Stabsstatus stammt ausschließlich aus Core; bei aktivem,
  unbekanntem oder beginnendem Stab werden Config-, Geo- und
  Systempaket-Sicherungen verschoben.
- **Ausnahme operative Daten (Vorgabe 06.12.2026):** Die Core-Sicherung und die
  Dateisicherung (Dateiablage, von Core referenzierte Anhänge/Payloads; Abschnitt
  „Automatische interne/externe Sicherung“) werden nie verschoben – auch nicht bei aktiver Stabsarbeit oder Lastspitzen. Sie
  läuft im Intervall „aktiv“ (Standard 15 Minuten) mit niedrigster CPU/IO-
  Priorität, mit Zeit-, Größen- und Speicherreservegrenzen; alte Stände werden
  auch während des Einsatzes rotiert.
- Jede Core-Sicherung enthält zusätzlich das aktuelle **Einsatztagebuch** und
  das aktuelle **Geschäftsbuch** jeweils als CSV und Excel
  (`server/data/backups/database/<id>/journals/`, Größe und SHA-256 im
  Auftrag; Download im Adminpanel bei der Sicherung). Bei der externen
  Übertragung werden sie als `<name>.journals.tar.gpg` mitgeschickt; das
  Manifest `<name>.json` wird erst nach Dump und Journalen veröffentlicht.
- Dateipakete enthalten keine operative JSON-/CSV-Autorität, aber
  unveränderliche SQL-referenzierte Payloads und Core-Archivbelege.
- Kein automatisches Vor-Restore-Backup. Eine unsichere Wiederaufnahme
  hält die Wartung aktiv.
- **Diagnose:** `BACKUP.log` (Adminpanel → Logs herunterladen) enthält je
  Datenbankauftrag Start, Abschluss (Dauer, Größe, Anzahl Journale) oder
  Fehler mit fester Ursache (`phase` = `database-job`, `database-package`,
  `database-transfer`, `journals`; `role` = Ziel; `reason` z. B.
  `bootstrap-missing`, `package-storage`, `backup-credentials`, `busy`,
  `staff-active`, `worker-failed`). Keine Pfade oder Meldungstexte.
- `reason: bootstrap-missing` bzw. Meldung „geschützter verschlüsselter
  Bootstrap fehlt“ beim System-/Vollpaket: öffentlichen GPG-Recovery-Schlüssel
  importieren (`sudo gpg --import recovery.asc`) und einmalig
  `sudo bash script/backupBootstrap.sh <GPG-Fingerprint> bfkdo` ausführen –
  oder beim Fullsetup `--backup-recovery-key recovery.asc` angeben. Der private
  Recovery-Schlüssel gehört nicht auf den Server.
- **Sicherungsliste und Löschen (Vorgabe 06.12.2026):**
  - Die Datenbanksicherungen stehen als Tabelle mit einer Zeile je Sicherung
    (Bestand, Zeit, Status, Größe/Datenstand, Journale, externer Status, Aktionen).
  - „Intern löschen“ entfernt die Sicherung am Server, „Extern löschen“ die Kopie
    am Sicherungsziel (Dump, Journale und Manifest; das Manifest zuletzt). Für
    Dateisicherungen gibt es dieselben Aktionen.
  - Nicht möglich, solange die Sicherung erstellt oder übertragen wird (HTTP 409).
  - Extern wird nur über die geprüfte SSH-Konfiguration gelöscht, mit vom Server
    gebildeten und geprüften Dateinamen.
  - Jedes Löschen steht im Audit (`delete`) und in `BACKUP.log`
    (`phase` = `database-delete`).
- Notabschaltung der Automatik: `BACKUP_AUTO=off` im Dienst.

**Externe Sicherung über SSH**

Unter **Sicherung & Wartung → Sicherung → Externe Sicherung einrichten** führt EINFO durch sechs Schritte. Abgeschlossene Schritte sind grün markiert.

1. Host, Port, SSH-Benutzer und Zielverzeichnis eintragen und speichern.
2. Zugangsschlüssel erstellen oder wiederverwenden. Den öffentlichen Schlüssel kopieren oder herunterladen und beim Anbieter für den SSH-Benutzer hinterlegen. Bei ALL-INKL erfolgt das im KAS. EINFO verwaltet den privaten Schlüssel in `~/.einfo-backup-credentials` des Dienstbenutzers außerhalb der Laufzeitdaten. Der Pfad eines vorhandenen Schlüssels kann unter **Details anzeigen** eingetragen werden.
3. Server-Fingerabdruck abrufen, unter **Details anzeigen** öffnen und mit einer vertrauenswürdigen Angabe des Anbieters vergleichen. Erst danach bestätigen. EINFO speichert den bestätigten Hostschlüssel in `server/data/conf/backup_known_hosts` und verwendet strikte Hostprüfung.
4. Die zusätzliche GPG-Dateiverschlüsselung ist standardmäßig aktiv (auch nach Updates bestehender Installationen). Dafür einen öffentlichen GPG-Schlüssel im ASCII-Format (`.asc`) importieren und den privaten Schlüssel auf dem Recovery-Rechner aufbewahren. Der bisher über `EINFO_BACKUP_GPG_RECIPIENT` konfigurierte Empfänger gilt, solange im Adminpanel kein Empfänger gespeichert wurde. Beim Abschalten den gewählten Modus speichern.
5. Die Verbindung testen. EINFO prüft die Anmeldung, lädt eine Testdatei hoch und vergleicht ihre SHA-256-Prüfsumme. Der erfolgreiche Test bleibt für die geprüfte Verbindung sichtbar.
6. Bei Bedarf die externe Automatik und mindestens einen externen Zeitplan aktivieren und speichern.

Der Upload verwendet temporäre Dateien mit der Endung `.part`. Externe Sicherungsaufträge und Aufbewahrung werden unabhängig von den internen Sicherungen geplant. Das Verzeichnis mit dem privaten SSH-Schlüssel und dem öffentlichen GPG-Schlüsselbund liegt außerhalb der EINFO-Dateisicherungen. Auf einem Ersatzserver müssen SSH-Zugang und Hostprüfung neu eingerichtet werden. Bei aktiver GPG-Verschlüsselung zusätzlich den Empfänger einrichten.

Bei deaktivierter GPG-Option liegen neu übertragene Dateien im Klartext am Ziel. SSH/SFTP schützt weiterhin die Übertragung, und EINFO verifiziert alle übertragenen Dateien mit SHA-256. Der Empfänger bleibt gespeichert und wird erst bei aktivierter GPG-Option wieder benötigt. Beide Varianten erscheinen gemeinsam im externen Bestand und werden nach demselben Aufbewahrungsplan rotiert. Bereits vorhandene GPG-Sicherungen vor der Rücksicherung auf dem Recovery-Rechner entschlüsseln. Unverschlüsselte externe Sicherungen nach dem Download direkt über die passende Rücksicherung einspielen. Der separat verschlüsselte Recovery-Bootstrap in System- und Vollpaketen bleibt geschützt.

**Notfallwiederherstellung auf einem Ersatzserver**

Der Modus `--fullsetup --recovery-package DATEI --recovery-bootstrap DATEI --recovery-sha256 SHA256` übernimmt Installations-ID, Datenbanken, Dateien und den ursprünglichen Config-Schlüssel. Der Bootstrap muss entschlüsselt, root-geschützt und zu diesem Vollpaket passend sein. KI, Domain, HTTPS und DDNS werden mit den regulären Installeroptionen gewählt. Der Ablauf und die vorzuhaltenden Unterlagen stehen in der [Notfallanleitung](notfallwiederherstellung.md).

**Automatik und Recovery-Bootstrap**

Die Hauptschalter im Adminpanel pausieren die internen und externen Zeitpläne getrennt. Die einzelnen Einstellungen bleiben gespeichert. Manuelle Sicherungen und Übertragungen verwenden weiterhin das konfigurierte Ziel.

Das Adminpanel zeigt die Bootstrap-Freigabe für System- und Vollpakete an. Ein Vollpaket kann nach zusätzlicher Bestätigung ohne Bootstrap als **Recovery eingeschränkt** erstellt werden. Für die Wiederherstellung auf einem Ersatzserver ist dann ein separat gesicherter Bootstrap derselben Installation erforderlich. Der lokale Root-Wartungszugang ist für die Erzeugung erforderlich, weil der Webdienst keinen Zugriff auf den unverschlüsselten Bootstrap erhält. Im Wartungsfenster den öffentlichen Recovery-Schlüssel in den Root-GPG-Schlüsselbund importieren, den vollständigen Fingerabdruck unabhängig vergleichen und anschließend aus dem EINFO-Checkout ausführen:

```bash
sudo bash script/backupBootstrap.sh "$RECOVERY_FINGERPRINT" "$EINFO_SERVICE_GROUP"
```

Der Bootstrap wird verschlüsselt unter `/var/lib/einfo-backup/bootstrap.gpg` abgelegt. Fingerabdruck und lokale Dienstgruppe müssen vorher feststehen. Den privaten Recovery-Schlüssel separat verwahren. Auf dem Stabserver wird ein öffentlicher Schlüssel zur Verschlüsselung verwendet.

Hinweis: Benutzer, Master-Verifier, Fetcher-Zugangsdaten und Sitzungen liegen in der Config-Datenbank; sie sind nicht Bestandteil eines Datei-Backups. Config-Dumps entsprechend geschützt aufbewahren.

---

## 11. Fehlerbehebung

| Problem | Ursache / Lösung |
|---|---|
| `Kein GitHub-Token (weder --token-file noch GH_TOKEN …)` | Kein Token übergeben. `GH_TOKEN` gilt nur in der Shell, in der er exportiert wurde, und ältere `sudo-rs`-Versionen reichen ihn nicht weiter. Token-Datei anlegen und `--token-file /tmp/gh_token` verwenden (Abschnitt 3.1) oder ohne `-y` starten, dann fragt das Skript |
| `Token-Datei nicht lesbar` / `ist leer` | Pfad bei `--token-file` prüfen; Datei neu anlegen (Abschnitt 3.1) |
| `Kein Zugriff auf … (Branch main) mit dem angegebenen Token` | Token abgelaufen, falsch kopiert oder ohne Zugriff auf `IVOBLA/EINFO` (Abschnitt 1). Prüfen: `GIT_ASKPASS=/tmp/askpass git ls-remote https://x-access-token@github.com/IVOBLA/EINFO.git main` |
| Zertifikat konnte nicht erstellt werden | DNS zeigt nicht auf den Server, oder Port 80 ist von außen nicht erreichbar. Danach: `sudo certbot certonly --nginx -d <domain>` und `NGINX_DOMAIN=<domain> bash script/deploy.sh -s -n -x` |
| KI sehr langsam, `nvidia-smi` fehlt (mit NVIDIA-GPU) | Treiber nicht geladen: neu starten, Secure Boot prüfen |
| KI zu langsam oder Zeitüberschreitungen (ohne GPU) | kleineres Profil: `sudo bash script/fullinstall.sh --nur-modelle --ki-profil cpu-klein` |
| Ollama bricht ab / „out of memory“ | Profil zu groß für den RAM: kleineres Profil wählen (Abschnitt 7) |
| Chat antwortet nicht / Zeitüberschreitung | Admin-Panel: Chatbot starten; `ollama list` prüfen; das erste Laden von `gemma4:26b` dauert bis zu 1 min |
| Chat findet Dokumente nicht, Hinweis „Der Index wurde mit … aufgebaut“ im Admin-Panel | Embedding-Modell gewechselt, Index noch alt: Admin-Panel → Knowledge-Basis (RAG) → **Ingest starten** (Abschnitt 9) |
| „im Denkmodus keine Antwort geliefert“ | „Max Tokens“ der Aufgabe erhöhen oder Denkmodus ausschalten (Abschnitt 7) |
| KI-Aufgabe auf zweitem KI-Rechner meldet Fehler / „invalid_model“ | Admin-Panel → KI-Modell-Verwaltung → Ollama-Server → **Verbindung testen**; am KI-Rechner `OLLAMA_HOST`, Firewall (`ufw status`) und `OLLAMA_HOST=<adresse> ollama list` prüfen (Abschnitt 7) |
| Kontakte: Fehler beim Laden | Geschützte Config-SQL-Anbindung und `systemctl status postgresql kanban-server` prüfen |
| Lagekarte ohne Einsätze/Fahrzeuge | `systemctl status kanban-wms` |
| Layer „Einzugsgebiete“: „nicht geladen“ | Abschnitt 8.2 ausführen |
| Wetter-Layer leer / Fehler im Panel | `/api/weather/status` im Browser öffnen; Internetzugang und `Config-Datenbank (Modul weather)` prüfen ([WETTER.md](WETTER.md)) |
| `deploy.sh` bricht bei sudo ab | `bfkdo` braucht ein Passwort (`sudo passwd bfkdo`) und die Gruppe `sudo` |
| `deploy.sh` meldet „Nicht bfkdo gehörende Datei im Installationsverzeichnis“ oder „Code-Update nicht als root ausführen“ | Ein früheres Update oder Git-Kommando lief mit `sudo`. Einmal `sudo chown -R bfkdo:bfkdo <Installationsverzeichnis>`, danach `bash script/deploy.sh` ohne `sudo`. Die Prüfung läuft vor Sicherung und Dienststopp, es bleibt kein halb aktualisierter Stand zurück |

### Logs

| Quelle | Befehl / Ort |
|---|---|
| Server | `journalctl -u kanban-server -f` |
| WMS | `journalctl -u kanban-wms -f` |
| Ollama | `journalctl -u ollama -f` |
| Chatbot | `/home/bfkdo/ESAS/chatbot/logs/chatbot.log` |
| nginx | `/var/log/nginx/error.log`, `/var/log/nginx/access.log` |
| Datensicherung | `/var/log/esas-backup.log` (bei Cron-Sicherung, Abschnitt 10) |
| Lage- und Aufgabenprotokoll | Adminpanel → Protokolle: SQL-basierte CSV-Downloads, keine fortgeschriebenen CSV-Dateien |

---

# Teil B – Referenz

## 12. Konfiguration (`server/.env`)

`fullinstall.sh` legt `server/.env` aus der Vorlage `script/dot.env.linux` an (Rechte 600) und setzt `PORT`,
`DATA_DIR`, `EINFO_AI_ENABLED` und mit Domain `KANBAN_COOKIE_SECURE=1`. Bestehende Werte bleiben bei einem erneuten
Lauf erhalten. Im verwalteten Dienst hat die installierte `.env` Vorrang vor den Entwicklungsvorgaben in `dot.env`; geschützte SQL-/Systemd-Bindungen bleiben unverändert. Relative Druckpfade sind relativ zu `server/`, beispielsweise `./data/prints/meldung`. Nach jeder Änderung: `sudo systemctl restart kanban-server` (WMS-Werte: `kanban-wms`).

### 12.1 Allgemein

| Variable | Standard | Bedeutung |
|---|---|---|
| `PORT` | `4040` | Port des Servers (nginx leitet dorthin weiter) |
| `DATA_DIR` | `/home/bfkdo/ESAS/server/data` | Laufzeitdaten (Abschnitt 13) |
| `KANBAN_COOKIE_SECURE` | `1` mit Domain, sonst `0` | Secure-Cookies; nur bei reinem HTTPS-Betrieb `1` |
| Adminpanel → Zugang & Benutzer → Sitzungseinstellungen | 15 Minuten | automatische Abmeldung nach Inaktivität; Bereinigungsintervall standardmäßig 60 Sekunden |
| Adminpanel → Rollen & Rechte → Spalte „Anzeige“ | aus | Anzeige-Bildschirme (Lagedarstellung): Benutzer mit ausschließlich solchen Rollen werden nicht nach Inaktivität abgemeldet. Nur für eigene Rollen mit reinen Leserechten; Stabsrollen (LtStb, S1–S6, EL, MS) und Admin sind ausgeschlossen. |
| Adminpanel → Einsatzdaten & Import → Einsatzparameter | 1 km / 10 Min. / aus | Umkreissuchradius (0,1–50 km standardmäßig), Aufgabenfrist und optionaler Fetcher-Auto-Stopp |
| `PUPPETEER_EXECUTABLE_PATH` | leer | eigener Chrome/Chromium für Drucke; leer = von Puppeteer mitgeliefert |
| `KANBAN_*_PRINT_DIR` | `server/data/prints/…` | Ablage der Meldungs-, Einsatz- und Protokolldrucke |
| `KANBAN_LOG_DIR` | `./logs` | optionaler Ordner für Server-Logdateien |

### 12.2 Einsatz-Import (Feuerwehr-Feed)

| Variable | Standard | Bedeutung |
|---|---|---|
| `FF_POLL_INTERVAL_MS` | `60000` | Abrufintervall des Einsatz-Feeds |
| `FF_CA_FILE` | `./feuerwehr_fullchain.pem` | Zertifikatskette des Datenlieferanten |
| `FF_LIST_PATH`, `FF_GPS_PATH` | `/list`, `/status/gps` | Endpunkte am Feed |
| `FF_DEBUG` | `1` | ausführliche Logs des Abrufs |

Die Zugangsdaten zum Feed werden im Adminpanel hinterlegt und in der Config-Datenbank verschlüsselt gespeichert, nicht in `server/.env` oder einer operativen Datei.

### 12.3 WMS-Kartendienst

| Variable | Standard | Bedeutung |
|---|---|---|
| `WMS_PORT` | `8090` | Port von `kanban-wms` (nur lokal) |
| `WMS_LABELS` | `1` | Beschriftungen in der Karte |
| `WMS_TITLE`, `WMS_ABSTRACT` | | Metadaten in den Capabilities |

### 12.4 E-Mail

System-SMTP über Adminpanel → E-Mail / SMTP konfigurieren. Die Einstellungen
und Versandzeitpläne liegen in Config; das Passwort wird unabhängig
verschlüsselt gespeichert. Kein System-SMTP-Fallback auf MAIL-Umgebungsvariablen
oder eine alte Konfigurationsdatei. Neue Installationen haben zunächst keinen
SMTP-Host und keine Zugangsdaten. Auch Postfach-/Inbound-Regeln und deren Anmeldeinformationen werden in der Config-Datenbank verwaltet.

### 12.5 KI (nur mit `--mit-ki`)

| Variable | Standard | Bedeutung |
|---|---|---|
| `EINFO_AI_ENABLED` | `1` mit KI, sonst `0` | Hauptschalter aller KI-Funktionen (Abschnitt 7) |
| `WEB_SEARCH_ENABLED` | leer | `0` schaltet die Websuche des Chats hart ab (Abschnitt 8.1) |
| `OLLAMA_API_KEY` | leer | geschützter Provider-Schlüssel für die Websuche (nicht in DB-Einstellungen) |
| `LLM_BASE_URL` | `http://127.0.0.1:11434` | Ollama-Adresse |
| `LLM_EMBED_MODEL` | `bge-m3` durch den Installer, sonst `mxbai-embed-large` | Vorgabe für Wissenssuche und RAG-Index; die Auswahl im Admin-Panel (**Embedding-Modell**) geht vor. Nach einer Änderung den Index neu aufbauen (Abschnitt 9) |
| `LLM_EMBED_NUM_GPU` | `0` durch den Installer, sonst leer | Schichten des Embedding-Modells auf der GPU. `0` = CPU, damit der Grafikspeicher dem Chat-Modell bleibt; der Index-Aufbau nutzt trotzdem die GPU. Leer = Ollama entscheidet |
| `LLM_CHAT_TIMEOUT_MS`, `LLM_SIM_TIMEOUT_MS` | | Zeitlimits; besser über das KI-Profil bzw. Admin-Panel einstellen |
| `RAG_TOP_K`, `RAG_SCORE_THRESHOLD` | | Anzahl und Mindestähnlichkeit der RAG-Treffer |

Modelle, GPU-Layer und Zeitlimits je Aufgabe werden in der Config-Datenbank gespeichert
(Admin-Panel → KI-Modell-Verwaltung bzw. `--nur-modelle`). Der Chatbot liest die aktuelle Konfiguration ausschließlich über eine lesende SQL-Sicht. LLM-Aufgabenparameter und Promptvorlagen lassen sich auch bei gestopptem Chatbot im Admin-Panel bearbeiten.

### 12.6 Google-Places-Schlüssel (Adresssuche im Client)

Der Schlüssel steht im Client in `client/index.html`:

```html
<meta name="google-places-key" content="IHR_SCHLUESSEL">
```

In der Google Cloud Console auf die eigene Domain (HTTP-Referrer) und die Places API beschränken. Nach einer
Änderung den Client neu bauen: `bash script/deploy.sh -s` (ohne Git-Abruf, mit Build).

---

## 13. Datenverzeichnis (`server/data/`)

| Datei / Ordner | Inhalt |
|---|---|
| PostgreSQL Core (außerhalb des Datenverzeichnisses) | Einsatzboard, Aufgaben, Meldungen, Geschäftsnummern, Fahrzeugstatus, GPS, ETB, Historien, Archivbelege |
| PostgreSQL Config (außerhalb des Datenverzeichnisses) | Benutzer, Rollen, Stammdaten, Zugangsdaten, Modulkonfiguration, technisches Audit |
| PostgreSQL Geo (außerhalb des Datenverzeichnisses) | Geodaten und bestätigte Web-Orte |
| `operational-payloads/` | unveränderliche referenzierte Core-Dateien |
| `files/.objects/` | unveränderliche referenzierte Config-Dateien |
| `archive/operational-core/` | ZIP-Archive mit SQL-Nachweis und SHA-256 |
| `prints/` | erzeugte Drucke |
| `scan/` | Meldezettel-Scan: Feldpositionen gedruckter Blätter (`layouts/`), noch nicht übernommene Scans (`inbox/`) |
| `backups/` | lokale Sicherungsartefakte und Paketmanifeste |
| `list_filtered.json` | optionaler, ausdrücklich ausgewählter Demo-Import-Payload, keine Datenautorität |

Nicht mehr zulässig als operative Quelle: `board.json`, `protocol.json`,
`Aufg_board_*.json`, GPS-/Fahrzeugstatusdateien und `conf/stab_status.json`.
Konfiguration wird ausschließlich über das Adminpanel geändert; Dateien
nicht als Ersatz für die Datenbank bearbeiten.

---

## 14. Module und Adressen

| Adresse | Modul |
|---|---|
| `/` | Einsatzboard mit Lagekarte, KI-Panel (mit KI) |
| `/aufgaben` | Aufgabenboard der angemeldeten Stabsstelle |
| `/protokoll`, `/protokoll/neu` | Meldungsprotokoll, neue Meldung |
| `/kontakte` | Kontakte (PostgreSQL) |
| `/user-firststart` | Ersteinrichtung (nur beim ersten Start) |
| `/user-login` | Anmeldung mit Rolle |
| `/user-admin` | Admin-Panel: Benutzer, Rollen, Chatbot/Worker, LLM-Modelle, Szenarien |
| `/status` | Systemstatus |

**Rollen** legt der Admin unter `/user-admin` an, z. B. `Admin`, `LtStb`, `S1`–`S6` und `MS` (Meldestelle).
Jeder Benutzer meldet sich mit einer Rolle an. In der Simulation übernimmt die KI alle
Stabsstellen, die gerade nicht angemeldet sind. Die Meldestelle wird nicht simuliert.

**Lagekarte:** Einsätze und Fahrzeuge kommen vom WMS (`kanban-wms`). Der Layer „Einzugsgebiete“ ist im
ESAS-Bedienfeld schaltbar (braucht `--mit-geo`). Die Wetter-Layer (Warnungen, Raster) ebenfalls, siehe [WETTER.md](WETTER.md).

---

## 15. Skripte

| Skript | Zweck |
|---|---|
| `script/fullinstall.sh` | Neuinstallation, KI nachrüsten, KI-Profil wechseln (`--nur-modelle`); Abschnitte 3 und 7 |
| `script/deploy.sh` | Neuinstallation (`--fullsetup` als erstes Argument), Update aus Git, Build, Neustart der Dienste; Abschnitt 9 |
| `script/backupBootstrap.sh` | Geschützten, verschlüsselten Bootstrap für SQL-Systempakete erzeugen; Abschnitt 10 |
| `script/backup.sh` | Stillgelegter Einstieg: bricht ausdrücklich ab statt alte Dateisicherung zu erzeugen |
| `script/run_tests.sh` | Tests (`--server`, `--chatbot`, `--coverage`) |
| `script/feldkirchen-map-example.sh` | lädt die SVG-Übersichtskarte vom Server (Test) |
| `chatbot/setup_kanban_models.sh` | baut `einfo-balanced`/`einfo-analysis` (von `fullinstall.sh` aufgerufen) |
| `feldkirchen-adressen/postgis_pipeline/run_all.sh` | OSM-Import (`--reimport` lädt neu); Schritte `00`–`11` |
| `docs/build_handbuch.mjs` | erzeugt dieses Handbuch als DOCX und PDF |
| `docs/build_hilfe.mjs` | erzeugt alle Bedienungsanleitungen (`docs/hilfe/*.md` → `docs/ESAS_Hilfe_*.docx`, `client/public/Hilfe_*.pdf`); erzeugt vorher das Panel-Kapitel von `Hilfe_Admin.md` |
| `docs/build_admin_help.mjs` | übernimmt die Adminpanel-Hilfetexte (`client/src/components/admin/adminHelp*.js`) in `Hilfe_Admin.md` |
| `docs/build_versionsuebersicht.mjs` | erzeugt die Versionsübersicht seit ESAS 1.4 als DOCX und PDF (braucht Chrome/Chromium) |
| `docs/checkDocsBuild.mjs` | CI-Prüfung: Dokumente aktuell erzeugt, Hilfelinks gültig, einheitlicher Dokumentationsstand |
| `client/scripts/checkAdminHelp.mjs` | CI-Prüfung: jedes Adminpanel-Control und jedes Panel hat eine Hilfe; `--inventory` schreibt das Inventar |

Deployment-Parameter (bestehende Kurz- und Langformen unverändert):

| Parameter | Funktion |
|---|---|
| `-h`, `--help` | Hilfe anzeigen |
| `-r URL`, `--repo URL` | Git-Quelle für Erstinstallation oder Update |
| `-b NAME`, `--branch NAME` | Git-Branch wählen (Standard: main) |
| `-s`, `--skip-git` | Git-Abruf überspringen |
| `-n`, `--skip-build` | Client-Build überspringen |
| `-c`, `--chatbot` | separaten Chatbot-Dienst zusätzlich neu starten, falls eingerichtet |
| `--hydro` | Einzugsgebietsaufbau aus lokalen Rohdaten erzwingen |
| `--skip-hydro` | Einzugsgebietsaufbau überspringen |
| `-x`, `--setup-nginx` | nginx prüfen/konfigurieren (mit `NGINX_DOMAIN=<domain>`) |
| `-d`, `--dry-run` | Update anzeigen, nicht ausführen |
| `--fullsetup` | Als erstes Argument: vollständige Ubuntu-Installation mit sudo. Alle Optionen des Installers bleiben verfügbar (`deploy.sh --fullsetup --help`). |

Beispiele: `bash script/deploy.sh -n -s`, `bash script/deploy.sh -x -c`.

Die Konfiguration steht in `/home/bfkdo/deploy.conf` (Vorlage `script/deploy.conf.example`).

Veraltet und nicht mehr verwenden: `script/install_service.sh` (Dienst `kanban` unter `/opt/kanban`),
`script/start.sh` (Port 4000), `chatbot/start_ubuntu.sh` (eigener Chatbot-Prozess), die `*.cmd`-Dateien (Windows-Entwicklung).

**Handbuch neu erzeugen** (nach Änderungen an dieser Datei; braucht LibreOffice für das PDF):

```bash
cd /home/bfkdo/ESAS && node docs/build_handbuch.mjs
```

**Bedienungsanleitungen und Versionsübersicht neu erzeugen** (nach Änderungen an `docs/hilfe/*.md`, an den
Adminpanel-Hilfetexten oder an der Versionsübersicht; braucht das npm-Paket `docx`, LibreOffice und für die
Versionsübersicht Chrome/Chromium):

```bash
cd /home/bfkdo/ESAS && npm install --no-save docx
node docs/build_hilfe.mjs                 # alle Hilfen (oder z. B. "node docs/build_hilfe.mjs Admin")
node docs/build_versionsuebersicht.mjs    # Versionsübersicht seit ESAS 1.4
node docs/checkDocsBuild.mjs              # Prüfung wie in der CI
```

**Tests:**

```bash
cd /home/bfkdo/ESAS && npm test        # Server (node --test) + Chatbot (vitest)
```

Die lokalen Unit-Tests brauchen kein Ollama und überwiegend kein PostgreSQL. Die SQL-Integrations-, Browser-, Installations-, Restore- und Lasttests verwenden ausdrücklich isolierte Datenbanken; nie Zugangsdaten eines Stabsservers einsetzen. Den optionalen Datenbanktest der Einzugsgebiete aktivierst du mit
`HYDRO_TEST_PG='{"host":"127.0.0.1","database":"…","user":"…","password":"…"}'`.

---

## 16. Sicherheitshinweise

* **Firewall:** Von außen sind nur SSH, 80 und 443 offen (ohne Domain zusätzlich 4040, nur aus privaten Netzen). Ollama, PostgreSQL,
  WMS und Chatbot lauschen nur lokal.
* **HTTPS:** Mit Domain richtet das Skript Let's Encrypt ein. Die Erneuerung läuft automatisch
  (`systemctl list-timers | grep certbot`).
* **Geheimnisse:** `server/.env`, `deploy.conf` und die Dateien unter `/etc/einfo/database/` haben die Rechte 600; SQL-Bootstrap ausschließlich root.
  Keine echten Passwörter oder API-Schlüssel in die Vorlagen im Repository (`script/dot.env.linux`,
  `client/index.html`) schreiben, sondern nur in die installierten Dateien.
* **GitHub-Token:** nur Leserecht auf `IVOBLA/EINFO`, mit Ablaufdatum. Er steht nur in `deploy.conf`.
* **Master-Passwort:** sicher verwahren. Ohne es lassen sich die verschlüsselten Benutzer- und Feed-Daten nicht lesen.
* **Websuche:** standardmäßig aus. An externe Dienste gehen nur freigegebene Begriffe (Abschnitt 8.1).
* **Updates:** Ubuntu-Sicherheitsupdates einspielen (`sudo apt-get update && sudo apt-get -y upgrade`), ESAS mit
  `deploy.sh`.
* **Backups** regelmäßig auf ein anderes Gerät kopieren (Abschnitt 10).

### Rücksicherung einer PC-Datei

Im Adminbereich **Sicherung → Rücksicherung von diesem PC** eine zuvor heruntergeladene ESAS-Datei (`.tar.gz`, Manifestformat 1 oder 2) auswählen und bestätigen. Der Upload wird gestreamt, nicht als JSON/Base64 im Arbeitsspeicher gehalten. Vor der Rücksicherung wird wie bei serverseitigen Sicherungen eine Sicherheitssicherung erstellt; temporäre Upload-Dateien werden entfernt.

Die Servergrenze ist standardmäßig 2 GiB und über `BACKUP_UPLOAD_MAX_BYTES` (Bytes) einstellbar. Bei nginx kann die bestehende allgemeine Upload-Grenze (210 MB) früher greifen. Für größere Sicherungen eine eigene exakte Location im HTTPS-Serverblock ergänzen (Upstream-Port der Installation übernehmen):

```nginx
location = /api/admin/backup/restore-upload {
    client_max_body_size 2048m;
    proxy_request_buffering off;
    proxy_pass http://127.0.0.1:4040;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_body_timeout 120s;
    proxy_send_timeout 120s;
    proxy_read_timeout 3600s;
}
```

Danach `sudo nginx -t && sudo systemctl reload nginx`. Speicherplatz für Upload, Entpacken und Rücksicherung vorhalten. Vor der Rücksicherung wird keine automatische Sicherung des aktuellen Stands erstellt; bei Bedarf vorher manuell sichern. Bei anderer Servergrenze den Proxy-Wert entsprechend anpassen. Die Funktion ersetzt nur die im Archiv enthaltenen Dateien; sie ist keine PostgreSQL-Datenbanksicherung.

Bei Rücksicherung des Benutzerbestands werden bisherige Sitzungen ungültig und der Master-Key gesperrt. Anschließend mit den Zugangsdaten der zurückgespielten Sicherung anmelden und den Master bei Bedarf entsperren. Nur vertrauenswürdige Sicherungsdateien verwenden (das bestehende Manifest ist keine kryptographische Signatur). Die Rücksicherung wird abgebrochen, wenn laufende HTTP-Schreibzugriffe nicht innerhalb von 15 Sekunden beendet werden.

Der HTTP-Server erlaubt standardmäßig 60 Minuten für den vollständigen Empfang einer Anfrage (`EINFO_HTTP_REQUEST_TIMEOUT_MS=3600000`, Millisekunden, mindestens 300000). Die Einstellung wirkt serverweit; der Header-Timeout bleibt 60 Sekunden. nginx-Timeouts für Client-Body und Proxy-Send gelten jeweils zwischen zwei Datenübertragungen, nicht für den gesamten Upload. Bei abweichendem PORT den Upstream anpassen. Für langsamere Verbindungen die Größen- und Zeitgrenzen gemeinsam passend wählen.


### Wartungsfenster für Datei-Restore und Alt-Master-Recovery

Vor Datei-Restore Fetcher, Chatbot und Worker über das Adminpanel stoppen. Laufende/noch startende oder stoppende verwaltete Prozesse blockieren Restore mit 409. Externe Dienste mit Schreibzugriff müssen im Wartungsfenster ebenfalls tatsächlich gestoppt sein; bei solchen Deployments `EINFO_EXTERNAL_WRITERS=1` setzen, sodass Restore standardmäßig blockiert wird. Die Einstellung ist kein automatischer Nachweis, dass externe Prozesse gestoppt sind.

Alt-Master-Recovery: ausschließlich im abgesicherten Wartungsfenster (öffentlichen Zugriff sperren), vorübergehend `EINFO_ALLOW_EMPTY_MASTER_RECOVERY=1` setzen. Der lokale POST `/api/user/master/recover-empty` erwartet JSON mit `confirm:true`, `password` (bestehender Master-Key), `adminUser`, `adminPass`. Nur ein entschlüsselbarer, nachweislich leerer Vault ohne ausstehendes Journal und ohne bestehende Index-Benutzer wird akzeptiert. Defekte oder fehlende Vaults und bestehende Konten werden nicht überschrieben. Anschließend Einstellung wieder entfernen, Dienst neu starten und Login prüfen. Kein DB-Backup, keine Änderung der Archivregeln.

PostgreSQL-Clientwerkzeuge: `pg_dump`, `pg_restore` und für Restore `psql` müssen dieselbe Hauptversion wie der konfigurierte Server haben. Falls mehrere Versionen installiert sind, `EINFO_PG_BIN_DIR=/usr/lib/postgresql/16/bin` (Beispiel für PostgreSQL 16) im Dienst setzen. Der manuelle Download und Restore prüfen die Version vor der DB-Operation. Keine automatische DB-Sicherung.

### Einsatzboard und Einsatzlog

**Stabsende, Board zurücksetzen, Initialsetup (Vorgabe 06.12.2026,
[Änderungsprotokoll](ANFORDERUNGEN_AENDERUNGEN.md)):**

- **Nach „Stab beenden“:** Einsatzboard, Lagekarte und Feuerwehr-Import laufen weiter.
  Aufgaben bleiben bearbeitbar (Vorgabe 07.12.2026). Einsatztagebuch, Geschäftsbuch
  und Dateiablage (außer Aufgaben-Anhängen) sind abgeschlossen;
  Schreibversuche melden „Stab beendet …“ (HTTP 409).
- **„Board zurücksetzen“** (Adminpanel, mit Rückfrage):
  - löscht alle Einsatzdaten des Boards endgültig, wie bei einer Neuinstallation;
  - die Einheiten werden aus den Vorlagen neu angelegt;
  - ETB und Geschäftsbuch bleiben. Vorher bei Bedarf eine Sicherung oder ein Archiv erstellen.
- **„Initialsetup“:**
  - erstellt ein geprüftes ZIP-Archiv;
  - leert danach alle operativen Daten einschließlich ETB und Geschäftsbuch;
  - Konfiguration, Benutzer, Dateiablage und Postfächer bleiben.
- **„Archiv“:** erstellt nur das ZIP-Archiv und löscht nichts.

Server, Fetcher, verwalteter Chatbot-Worker, S2-Simulation und WMS arbeiten mit SQL-Core und Config. Operative Mutationen verwenden die passende Arbeitsbereichs-ID, Startgeneration und gegebenenfalls Entitätsrevision. Journal-CSV und XLSX sind Exporte aus SQL; ein historisches Board-Journal oder JSON-Fallback ist im regulären Betrieb unzulässig.

Datei-Payloads werden getrennt und mit Referenzen/Prüfsummen verwaltet. Konsistente Systempakete kombinieren SQL-Dumps und die zugehörigen Dateien im Wartungsfenster. Der alte Shell-Backup-Pfad ist stillgelegt. Ein Einzeldatei-Restore ersetzt keine vollständige SQL-Rücksicherung.

**Master-Setup:** Bei einer Neuinstallation legt das Adminpanel Master-Verifier und erstes Admin-Konto atomar in der Config-Datenbank an. Kein Import alter Identitätsdateien. Ein bereits vorhandener Master oder Benutzerbestand verhindert ein erneutes Setup (HTTP 409). Bei nicht erreichbarer Config-Datenbank wird der Zugriff mit HTTP 503 abgewiesen. Nach Config-Restore müssen sich alle Benutzer neu anmelden und der Master muss erneut entsperrt werden.

### Vollständige manuelle PostgreSQL-Rücksicherung
Das Fullsetup installiert den lokalen, socket-aktivierten Restore-Worker automatisch. Der Webserver behält seine eingeschränkten SQL-Konten; der Worker nutzt den lokalen PostgreSQL-Peer-Zugang, ohne ein Superuser-Kennwort im Webserver. Im Adminpanel stehen Core, Config, Geo und Systempaket ohne zusätzliche SSH-/ENV-Freigabe zur Verfügung, sofern der Dienst bereit ist und keine Stabsarbeit läuft. Der historische explizite Operator-Datei-Parameter bleibt für Sonderkonfigurationen erhalten, wird aber nur im separaten Worker geladen. Siehe [Operator-Einrichtung](postgresql-full-restore.md#ubuntu-fullsetup-separaten-restore-operator-einrichten).
Für Berechtigungen, Werkzeugversionen, Upload-/Proxy-Limits, Wartungsmodus und sichere Fehlerbehandlung siehe [PostgreSQL-Rücksicherung](postgresql-full-restore.md). Das separate Restore-Ziel entfällt; die aktive konfigurierte Datenbank wird vollständig ersetzt. Keine automatischen PostgreSQL-Backups oder automatischen GRANTs.

### Zentrale technische Diagnose

EINFO schreibt unabhängig von der PostgreSQL-Datenbank strukturierte JSON-Zeilen in
`server/logs/technical/` (bei explizitem `KANBAN_LOG_DIR` darunter). Die neuen
Dateien sind nur für den Dienstbenutzer lesbar und werden jeweils bei ca. 5 MiB
rotiert (vier Generationen zusätzlich zur aktiven Datei):

- `server.log` und `wms.log`: Prozessstart/-ende, bekannte technische Komponenten,
  Warnungen, Fehler, HTTP-Fehlerstatus und Laufzeit. Keine Request-Pfade, Nutzdaten,
  freien Konsolenargumente, Stacktraces oder Zugangsdaten.
- `BACKUP.log`: lokale, automatische und externe Sicherung, Datei-Restore und
  manueller DB-Download mit Start, Ergebnis, Laufzeit und gegebenenfalls Größe.
- `POSTGRES_RESTORE.log`: Validierung, Wartung, Upload, Größe, Werkzeuge,
  Inhaltsverzeichnis, Operatorprüfung, Freeze, temporäre DB, Restore, Umschalten,
  Bereinigung, Wiederaufnahme; Fehlerphase, Status, zulässige Fehlercodes und
  nötige manuelle Wiederherstellung. Kein Dump-Inhalt, SQL oder Passwort.

Der Admin-Download enthält diese Dateien samt Rotationen, bestehende Logdateien
(einschließlich Mail/WMS/Chatbot), das alte `data/Log.txt` sofern vorhanden und
`log-status.json` mit der Übersicht auch dann, wenn noch keine Logs existieren.
Der technische Download und die Restore-Zielanzeige sind auch im DB-Wartungsmodus
für vor der Sperre gültige Admin-Sitzungen bis zu deren unveränderter Ablaufzeit
verfügbar. Nach erfolgreichem Config-Restore oder einem Prozessneustart wird diese
Berechtigung verworfen. Bei unklarem Wiederherstellungszustand nach einem Neustart
bleibt der geschützte serverseitige Zugriff über das Systemjournal verfügbar. Die bestehenden optionalen Debug-Logs
können personenbezogene Daten enthalten; ZIP daher vertraulich behandeln.
Ungefilterte Konsolenausgaben bleiben unverändert im Systemjournal für die
Serveradministration (`journalctl -u kanban-server`, `journalctl -u kanban-wms`).

Das Deployment legt für die exakte PostgreSQL-Restore-Location einen eigenen,
root-verwalteten nginx-Diagnosekanal unter `/var/log/einfo-nginx/restore.log`
an (mit logrotate: täglich bzw. bei Erreichen des Größenlimits beim nächsten
logrotate-Lauf, vier Generationen). Er erfasst auch HTTP 413/502/504 vor EINFO,
ohne IP, URL/Query, Header oder Request-Inhalt zu speichern. Nur dieser Kanal
wird exportiert, nicht die allgemeinen Logs anderer nginx-vHosts.

**Deployment ohne fest hinterlegte URL:** Bestehende Checkouts nutzen `origin`
oder eine ausdrücklich konfigurierte `GIT_REPO_URL`. Ein neuer Checkout benötigt
`--repo` bzw. `GIT_REPO_URL`. Für nginx sucht `deploy.sh` in `sites-enabled`
und `conf.d` nach genau einer passenden Konfigurationsdatei mit dem tatsächlichen
lokalen EINFO-Port (aus `server/.env` bzw. der Deployment-Konfiguration).
Bei Mehrdeutigkeit `NGINX_CONF_PATH` und ggf. `NGINX_DOMAIN` explizit setzen.
Für eine neue TLS-Konfiguration (`-x`) ist eine explizite Domain erforderlich.
Das Uploadlimit wird nur in diesem Serverblock bzw. der exakten Restore-Location
angepasst. nginx-Konfigurationen mit nicht eindeutig erkennbarer Struktur werden
nicht automatisch überschrieben. Der Befehl `sudo nginx -T` zeigt die wirksame
Konfiguration. Nach einem Deployment die Meldung zur Restore-Location sowie
das Limit dieser Location prüfen, bevor ein bereits fehlgeschlagener Restore
wiederholt wird.

Bei `fullinstall.sh --domain <domain>` wird nach erfolgreich eingerichtetem
nginx die tatsächlich gewählte Domain zusammen mit dem Konfigurationspfad
in der privaten `deploy.conf` des Dienstbenutzers gespeichert. Spätere Updates
verwenden diese Werte automatisch; explizite Umgebungswerte haben Vorrang.
Bei älteren Installationen ohne gespeicherte Werte greift die sichere
automatische Erkennung. Ohne Domain (LAN-Betrieb) werden keine Werte erfunden.

## Lasttests auf einer installierten Instanz

Das manuelle Zielhost-Werkzeug wird mit `sudo bash script/loadtest.sh` aufgerufen.
Für die Vorprüfung `--check` verwenden. Der ausführende Host muss die
installierte EINFO-Instanz über ihr lokales nginx-HTTPS erreichen.
Das [Lasttest-Handbuch](../e2e/README.md#manuelle-lasttests-auf-dem-ubuntu-zielhost)
beschreibt Testkonten, Arbeitsbereiche, Freigabe und Backup-Matrix.


### Geo-Sichten bei Bestandsinstallationen

Ändert ein Update die Geo-Sichten (`06_create_views.sql`), zieht das reguläre Deployment sie ohne neuen OSM-Import nach. Eine gespeicherte Prüfsumme verhindert unnötige Wiederholungen. Alles läuft in einer Transaktion: Schlägt sie fehl, bleiben die bisherigen Sichten erhalten, und das nächste Deployment versucht es erneut. Ohne OSM-Import entfällt der Schritt. Seit 23.12.2026 enthalten Listen und Zählungen auch Einrichtungen, die in OpenStreetMap nur als Gebäude eingetragen sind, die Trefferzahlen steigen dadurch.

### Bezirksgrenzen bei Bestandsinstallationen

Das reguläre Deployment ergänzt fehlende Bezirksgrenzen einer vorhandenen OSM-Installation separat. Vorhandene Gemeinden, POIs und bestätigte Adressen werden dabei nicht neu importiert. Ohne OSM-Installation entfällt der Schritt. Ist keine lokale Importquelle vorhanden, wird für die Bezirksgrenzen der Österreich-Extrakt von Geofabrik verwendet. Ein fehlgeschlagener Import wird protokolliert und beim nächsten Deployment erneut versucht. Ein manueller, identitätsgeprüfter Wiederholungsversuch ist mit `sudo bash script/databaseSetup.sh geo districts` möglich.

## Optionales KI-Modellbenchmark

Das Zusatzmodul ist standardmäßig nicht aktiv und wird beim regulären Fullsetup ohne ausdrückliche Moduloption nicht installiert; bei Bestandsinstallationen bleibt der Modulstatus ohne Option unverändert. Ein ESAS ohne das Modul bleibt unverändert lauffähig. Im Prüfstand kann das optionale Administrations-API mit der Umgebungsvariable `EINFO_KI_BENCHMARK=1` des ESAS-Hauptservers eingebunden werden; ohne den Wert `1` wird die Route nicht eingebunden. Die Admin-Navigation zeigt den Abschnitt nur, wenn der Status vom Server eine vorhandene Installation bestätigt.

Diese Variable **installiert keine Datenbankobjekte**. Zusätzlich ist der privilegierte SQL-Lifecycle aus `modules/ki-benchmark/lifecycle.mjs` für die vorhandenen Core- und Config-Datenbanken erforderlich. Er darf nur unter der Deployment-Sperre mit nachgewiesenem Stillstand aufgerufen werden. Der separate Prüfstands-Installer stellt den SQL-Lifecycle und den optionalen systemd-Dropin bereit; sowohl der separate Deploy-Aufruf als auch die ausdrückliche Fullsetup-Option verwenden ihn. Die Installation legt ausschließlich modul-eigene Tabellen an, gewährt den vorhandenen Runtime-Rollen begrenzte Rechte und belässt den Aktivierungswert auf `false`. Wiederholte Installation repariert fehlende Runtime-Grants. Die Deinstallation verweigert sich bei aktiver Wartung oder laufendem bzw. Recovery-markiertem Benchmark und entfernt nur die Modul-Tabellen. Geo, bestehende Datenbankversionen und die produktive KI-Konfiguration bleiben unverändert.

Im Adminpanel unter **KI-Modell-Verwaltung** lässt sich der Zugriff auf den KI-Modellbenchmark mit **Benchmark deaktivieren** für alle Administratoren sperren und mit **Benchmark aktivieren** wieder öffnen. Dafür muss der Master-Key entsperrt sein. Vorher ungespeicherte Eingaben sichern. Der Schalter erhält Katalog und Ergebnisse und gibt keine Modellläufe frei. Deaktivierte Module bleiben nach einem Update oder einer erneuten Installation deaktiviert. Ohne installiertes Modul gibt es keinen Schalter.

Bei einem älteren Prüfstand ohne Schaltberechtigung die unten beschriebene Installation mit `--mit-benchmark` erneut durchführen. Die Config-Laufzeitrolle erhält ausschließlich für die Spalte `settings` der Modultabelle ein zusätzliches Änderungsrecht. Das getrennte Ausführungsrecht `enabled` bleibt schreibgeschützt. Für eine endgültige Entfernung vorab benötigte Ergebnisse exportieren und `--ohne-benchmark` verwenden.

Das Modul bietet Katalog, eigene Testfälle und Revisionen, Scan-Freigaben, Laufsteuerung (Hochwasserübung, ScenarioPack einzeln und als Verlauf, Stabschat ohne und mit Wissensbasis, Geo-Suche, Meldezettel-Scan, Zusammenfassung, Lageanalyse, Lagefragen, Simulationsstart, einzelne Simulationsschritte und aktive eigene Textfälle), Fachprüfung mit Punkten 0–3, Prüfpaket mit Bewertungsimport, Vergleich, Import ganzer Meldezettel, Profilübernahme für Stabschat und Zusammenfassung sowie Ergebnisexporte. Administratorrechte sind obligatorisch, für Änderungen muss der Master-Key entsperrt sein. Die normale ESAS-Wartungssperre gilt auch für das Modul. Simulationen beginnen in einem festen fiktiven Ausgangszustand in einer zurückgerollten Transaktion; echte Einsätze, Meldungen und Aufgaben gelangen nicht in das Modell. Nur der Stabschat mit Wissensbasis verwendet echte Inhalte, nämlich den Wissensindex des Geräts; sein Prüfpaket ist vertraulich. Das Lieferformat für Meldezettel beschreibt `modules/ki-benchmark/MELDEZETTEL.md`.

**Auf dem produktiven Stabsserver nur im angekündigten Wartungsfenster ausführen:** Während eines Laufs ist ESAS für alle Benutzer gesperrt (HTTP 503) und der Fetcher übernimmt keine Einsätze. Die Ausführung bleibt außerhalb des Fensters gesperrt (Adminpanel „Ausführung sperren“ oder `install.sh disable`). Nach der Installation mit `--mit-benchmark` ist keine Konsole mehr nötig: Freigabe, Start (Fetcher, Chatbot und Worker werden dabei automatisch gestoppt und danach wieder gestartet, geladene Modelle entladen) und Sperre erfolgen im Adminpanel. Ablauf, Vorbedingungen und die optionale Vorprüfung (`sudo bash modules/ki-benchmark/install.sh preflight`) beschreibt `modules/ki-benchmark/NUC.md`. Benötigte reale OCR-Testbilder sind unabhängig fachlich und datenschutzrechtlich zu prüfen und gehören nie in das Repository.

### Separate Deploy-Optionen und Fullsetup im Prüfstand

Für die nachträgliche Installation oder Entfernung ohne ESAS-Neuinstallation dienen ausschließlich bei inaktivem Stab die eigenständigen Aufrufe (Installationsverzeichnis am NUC und Testsystem: `/home/bfkdo/kanban`):

```bash
cd /home/bfkdo/kanban
sudo bash script/deploy.sh --mit-benchmark
# Achtung: löscht Modul-Tabellen samt eigenen Fällen und Messergebnissen:
sudo bash script/deploy.sh --ohne-benchmark
# Vorab nur geplante Aktion anzeigen:
bash script/deploy.sh --mit-benchmark --dry-run
```

Diese Aufrufe sind absichtlich keine Git-Updates und nicht mit anderen Update-Optionen kombinierbar (ausgenommen `--dry-run`). Sie erwerben ihre eigenen Deployment-/DB-Sperren, stoppen laufende ESAS-Dienste selbst und starten genau diese nach Erfolg wieder. Für eine vollständige Neuinstallation auf einem isolierten Prüfstand kann `script/deploy.sh --fullsetup --mit-benchmark` (bzw. `--ohne-benchmark`, jeweils mit den sonst erforderlichen Fullsetup-Optionen) verwendet werden: Die ausdrückliche Modulaktion wird vor dem normalen Dienststart durchgeführt. Aktive bzw. unklare Dienste, aktive Stabszustände bei vorhandener Installation, widersprüchliche Moduloptionen und Kombinationen mit Nachrüst-/Recovery-Modi werden abgelehnt. Keine dieser Optionen gibt die Benchmark-Ausführung frei. Eine Entfernung löscht sämtliche modul-eigenen Daten; zuvor benötigte Ergebnisse exportieren. Keine Änderung der drei bestehenden Datenbanken außer den modul-eigenen Tabellen und Rechten.

### Separater Prüfstands-Installer

Unter einem leeren Testsystem mit vollständig provisioniertem ESAS, lokalem PostgreSQL und inaktivem Stab wird aus dem installierten Git-Arbeitsverzeichnis aufgerufen:

```bash
sudo bash modules/ki-benchmark/install.sh install
# Vollständige Entfernung der Modul-Tabellen und des eigenen Admin-Dropins:
sudo bash modules/ki-benchmark/install.sh remove
```

Der separate Installer erwirbt die vorhandene Deployment- und Datenbanksetup-Sperre, prüft die tatsächliche ESAS-Installationsidentität, den inaktiven Stab und den Stillstand der Standarddienste `kanban-server`, `kanban-wms` und `chatbot`. Weitere Sitzungen oder vorbereitete Transaktionen in Core, Config oder Geo verhindern die Moduländerung. Die Datenbankaktion läuft über PostgreSQL-Peer-Authentifizierung, ohne Passwörter in der Kommandozeile. Nach bestätigter SQL-Aktion wird ausschließlich der modul-eigene Dropin `50-einfo-ki-benchmark.conf` angelegt bzw. entfernt. Laufende ESAS-Dienste stoppt das Skript selbst und startet genau diese nach Erfolg wieder; es erfolgt kein Modelllauf. Ein bestehender Wartungs-/Recovery-Marker verhindert die Änderung. Auch nach einer Teilinstallation wird nichts automatisch an regulären ESAS-Tabellen verändert. Bei einem Fehler bleiben die Dienste gestoppt; Ursache beheben und den Modul-Lifecycle erneut prüfen.

### Ausführungsfreigabe (Adminpanel oder enable/disable)

Die Installation lässt die Ausführung immer gesperrt. Modelle laufen erst nach ausdrücklicher Freigabe. Ab Config-Modulrevision 3 (Installation bzw. Update mit `--mit-benchmark`) erfolgt sie im Adminpanel unter **KI-Modellbenchmark** mit **Ausführung freigeben** bzw. **Ausführung sperren**:

* Nur Administratoren; **Freigeben** zusätzlich nur mit entsperrtem Master-Key, ohne aktiven Stab, ohne Demomodus, ohne offene Wartung und bei aktiviertem Modul. **Sperren** ist auch bei gesperrtem Master-Key möglich.
* Die Config-Laufzeitrolle hat weiterhin kein direktes Schreibrecht auf `enabled` oder das Protokoll. Sie darf nur die Funktion `public.ki_benchmark_set_execution(boolean,text,text,text)` (`SECURITY DEFINER`, für `PUBLIC` gesperrt) ausführen. Diese setzt die Freigabe und protokolliert selbst mit Werkzeug `adminpanel`, ESAS-Benutzer, Systembenutzer des Serverprozesses und Rechnername; Einträge mit Werkzeug `install.sh` lassen sich darüber nicht erzeugen.
* Der Wert darf nicht von Hand in SQL geändert werden.

Die Konsolenbefehle bleiben als Alternative (z. B. für ältere Modulrevisionen oder ohne Adminpanel-Zugang):

```bash
# Freigeben – gleiche Vorbedingungen wie install:
sudo bash modules/ki-benchmark/install.sh enable
# Sperren – jederzeit möglich, auch bei laufenden Diensten oder unklarem Zustand:
sudo bash modules/ki-benchmark/install.sh disable
# Status und letzte Änderung lesend anzeigen:
sudo bash modules/ki-benchmark/install.sh inspect
# Lesende Vorprüfung für das Messfenster (JSON, Rückgabewert 0 = bereit, 2 = nicht bereit):
sudo bash modules/ki-benchmark/install.sh preflight
```

`enable` verlangt dieselben Vorbedingungen wie `install`: Deployment-Sperre, inaktiver Stab, keine fremden Datenbanksitzungen und keine offene Wartung. `install`, `remove` und `enable` stoppen laufende Dienste `kanban-server`, `kanban-wms` und `chatbot` selbst und starten genau diese nach Erfolg wieder; bei einem Fehler bleiben sie gestoppt und die Meldung nennt den Startbefehl. Das Modul muss mindestens mit Config-Modulrevision 2 installiert sein (Adminpanel-Freigabe ab Revision 3); ältere Installationen zuerst mit `install` bzw. `--mit-benchmark` aktualisieren. `disable` setzt die Sperre auch während eines Deployments, bei laufenden Diensten, offener Wartung oder einer Teilinstallation und verändert keine Laufdaten. Jede Änderung wird mit Zeitpunkt, Systembenutzer (bei `sudo` der aufrufende Benutzer), Rechnername, Werkzeug (`install.sh` oder `adminpanel`) und bei `adminpanel` dem ESAS-Benutzer in der modul-eigenen Config-Tabelle `ki_benchmark_execution_log` protokolliert. Diese Tabelle gehört nicht zu den Wartungsprüfsummen; die Laufzeitrolle darf sie nur lesen. `inspect` und das Adminpanel (Zeile „Ausführungsfreigabe“) zeigen Status und letzte Änderung. `preflight` ändert nichts und prüft bei laufendem Server unter anderem den Modulschalter, Freigabe, Stabsstatus, offene Wartung und fremde Datenbanksitzungen. Kindprozesse (Fetcher, Chatbot, Worker) und geladene Ollama-Modelle werden nur als Hinweis gemeldet, weil der Laufstart sie selbst stoppt bzw. entlädt. `EINFO_EXTERNAL_WRITERS` muss nicht mehr gesetzt werden: Mit OK im Startdialog bestätigt der Administrator, dass außer ESAS kein Programm in die Datenbanken schreibt; fremde Datenbanksitzungen prüft ESAS zusätzlich. Nur ein ausdrücklich gesetztes `EINFO_EXTERNAL_WRITERS=1` sperrt den Start. Die Freigabe wird bei Ausführung und Laufplanung jedes Mal erneut geprüft; nach `disable` lässt sich kein neuer Lauf planen oder starten.

### Update- und Wiederherstellungsmatrix

Geprüfter Stand: Core 33, Config 47, Geo 6; Modulrevision Core 5 und Config 3. Core-Modulrevision 4 ermöglicht das Löschen einzelner Läufe im Adminpanel, Revision 5 speichert den Grund fehlgeschlagener und abgelehnter Läufe. Nach dem ESAS-Update einmal `--mit-benchmark` ausführen; bis dahin bleibt das Modul mit Revision 3 nutzbar, nur Löschen und gespeicherte Fehlergründe fehlen. Die Fälle prüft die CI mit echter PostgreSQL-Datenbank, echten Sicherungen und dem Datenbanktausch der Rücksicherung (`server/test/benchmarkMatrixIntegration.test.mjs`, `script/test/freshUbuntuFullsetup.sh`).

| Ausgangslage | Vorgang | Ergebnis |
|---|---|---|
| ESAS ohne Modul | reguläres Update | Kein Modul-Objekt entsteht, der Abschnitt bleibt ausgeblendet. |
| ESAS mit Modul | reguläres Update | Läufe, Ergebnisse, Bewertungen und eigene Fälle bleiben unverändert. |
| Modulrevision 1 bis 4, auch in Core und Config verschieden | `--mit-benchmark` | Core auf Revision 5, Config auf Revision 3, alle Daten erhalten. Die Adminpanel-Freigabe steht danach zur Verfügung. |
| Aktueller Stand (Core 5, Config 3) | `--mit-benchmark` erneut | Reparatur fehlender Rechte, keine Datenänderung. |
| Abbruch während Installation oder Aktualisierung | `--mit-benchmark` wiederholen | Jede Datenbank steht auf dem alten oder dem neuen Stand, nie dazwischen. Die Wiederholung schließt ab. |
| Abbruch während der Entfernung | `--ohne-benchmark` wiederholen | wie oben, danach vollständig entfernt |
| Nur eine der beiden Datenbanken mit Modul | `--mit-benchmark` | Der fehlende Teil wird ergänzt, der vorhandene bleibt. |
| Modul installiert | Rücksicherung ohne Modultabellen | ESAS läuft. Die KI-Modell-Verwaltung meldet „KI-Modellbenchmark derzeit nicht verfügbar“, bis `--mit-benchmark` (neu anlegen) oder `--ohne-benchmark` (Dienstschalter entfernen) ausgeführt wird. |
| Modul installiert oder entfernt | Rücksicherung mit Modultabellen | Daten und Rechte wie in der Sicherung. **Auch die Ausführungsfreigabe kommt aus der Sicherung**, danach prüfen und bei Bedarf sperren. War das Modul entfernt, zeigt erst `--mit-benchmark` den Abschnitt wieder an. |
| beliebig | Rücksicherung einer Sicherung mit älterer Modulrevision | Danach `--mit-benchmark` ausführen, die Daten bleiben erhalten. |
| Update fehlgeschlagen oder unerwünscht | Vorher-Sicherung über die Notfallwiederherstellung | Stand vor dem Update. Ein älterer ESAS-Stand startet nicht mit neueren Datenbanken, daher Programmstand und Sicherung immer gemeinsam zurücksetzen. |
| Absturz während eines Modelllaufs | `inspect` und `recover` nach `RECOVERY.md` | Lauf wird als abgebrochen markiert, Ergebnisse bleiben. Bis dahin sind Entfernen und Modul-Update gesperrt. |
| Neuinstallation | `--fullsetup … --mit-benchmark` | Modul vor dem ersten Dienststart installiert, Ausführung gesperrt. |

**Entfernung ohne Rückstand:** `--ohne-benchmark` stellt den vollständigen Bestand an Tabellen, Spalten, Bedingungen, Funktionen, Datentypen und Rechten von Core und Config wie vor der Installation her, einschließlich der Funktion `ki_benchmark_set_execution`. Entfernt wird auch der Dienstschalter `50-einfo-ki-benchmark.conf`. Einträge im allgemeinen Änderungsprotokoll `system_audit` und übernommene Modellwerte bleiben, weil sie zu ESAS gehören.

### Geprüfter Wiederanlauf nach einem Prozessabbruch

Lassen Sie den Stab heruntergefahren. Server, WMS und Chatbot müssen gestoppt sein. Prüfen Sie im Installationsverzeichnis mit `sudo bash modules/ki-benchmark/install.sh inspect` die Lauf-ID und die Erwerbskennung. Für abgebrochene Modellläufe müssen alle betroffenen Ollama-Server erreichbar sein und einen leeren Modellspeicher melden.

Die Systemadministration führt die Wiederherstellung gemäß `modules/ki-benchmark/RECOVERY.md` mit `sudo bash modules/ki-benchmark/install.sh recover LAUF-ID ERWERBS-ID` und den dort beschriebenen Serveradressen aus. Erst nach erfolgreichem Abschluss und erneuter Prüfung mit `inspect` dürfen die Dienste starten. Bei abweichendem Datenstand oder ungeklärter Modellbelegung bleibt die Sperre bestehen. Löschen Sie keine Sperrzeile von Hand.
