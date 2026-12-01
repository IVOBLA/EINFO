# domain-gateway.sh – Anleitung

`domain-gateway.sh` richtet auf einem beliebigen Linux-Rechner ein **Gateway** ein. Es nimmt die Ports **80 und 443** für mehrere Domains an und verteilt die Anfragen nach dem **Domainnamen** auf die richtigen Server. Damit können mehrere HTTPS-Domains hinter **einer** öffentlichen IP liegen.

Das Script installiert alles, was fehlt, ermittelt alle Pfade selbst und prüft nach jeder Änderung das Ergebnis.

---

## 1. Funktionsweise

```
Internet ── Router (80/443) ── Gateway (domain-gateway.sh)
                                 ├─ Port 443: SNI-Weiche nach Domainname
                                 │    ├─ remote-Domain → Zielserver (eigenes Zertifikat)
                                 │    └─ local-Domain  → Dienst auf dem Gateway
                                 └─ Port 80: Umleitung auf HTTPS
                                      + Weitergabe der Let's-Encrypt-Prüfung
```

Es gibt zwei Arten von Domains:

| Art | Bedeutung | Zertifikat liegt | Typisches Beispiel |
|---|---|---|---|
| **remote** | Der Dienst läuft auf einem **anderen** Server | am **Zielserver** | `einsatz`, `testeinsatz` |
| **local** | Der Dienst läuft **auf dem Gateway selbst**, das Gateway erzeugt den vHost | am **Gateway** | einfache Web-App |
| **vhost** | Der Dienst läuft auf dem Gateway mit **eigenem nginx-vHost** (z. B. von einem Installer) | am **Gateway** (vom Installer verwaltet) | `skyeye` (DJI `install.sh`) |

**Wichtig bei remote-Domains:** Das Gateway **entschlüsselt nichts**. Es liest beim Verbindungsaufbau nur den Domainnamen, den der Browser unverschlüsselt mitschickt (SNI), und reicht die Verbindung unverändert weiter.

Daraus folgt:

- Der Zielserver behält sein eigenes nginx und sein eigenes Zertifikat und wird **nicht verändert**.
- Der Zielserver funktioniert auch **ohne Gateway**, z. B. hinter einem anderen Router.
- Der Zielserver verlängert sein Zertifikat weiterhin selbst. Das Gateway reicht die Prüfanfragen von Let's Encrypt auf Port 80 nur an ihn weiter.

**Nur eingetragene Domains sind erreichbar.** HTTPS-Anfragen für nicht eingetragene oder mit `remove` entfernte Domains weist das Gateway ab, auch wenn auf dem Rechner noch ein passender vHost existiert.

---

## 2. Voraussetzungen

**Am Gateway-Rechner**

- Linux mit einer der Paketverwaltungen apt (Debian, Ubuntu, Raspberry Pi OS), dnf/yum (Fedora, RHEL, Rocky, Alma), zypper (openSUSE), pacman (Arch) oder apk (Alpine).
- Die Hardware ist egal (x86_64, ARM …).
- Root-Rechte (`sudo`).
- Auf **Alpine** zuerst `apk add bash` ausführen.
- Die Ports **80 und 443** sowie intern **10442 und 10443** (nur 127.0.0.1) dürfen nicht von anderen Programmen belegt sein. Die internen Ports sind über `GW_RELAY_PORT` / `GW_LOCAL_PORT` änderbar; `init` prüft, ob sie frei sind.

**Im Netzwerk**

1. **Feste IPs:** Gateway und alle Zielserver bekommen am Router eine **DHCP-Reservierung**.
2. **Router-Portfreigabe:** Die Ports **80 und 443** zeigen auf das **Gateway**.
3. **DNS:** Alle Domains zeigen auf die **öffentliche IP** des Routers, z. B. über einen A-Record mit DynDNS und weitere Domains als CNAME darauf.
4. **Zielserver (remote):** nginx lauscht dort auf 443 mit eigenem Zertifikat und auf Port 80, damit certbot sein Zertifikat verlängern kann. Das ist der Normalzustand eines nginx mit certbot.

> **Andere Ports** wie SSH, MQTT oder Videostreams lassen sich nicht nach Namen verteilen. Sie werden am Router **direkt** an den jeweiligen Server freigegeben. Jeder externe Port gehört dabei genau einem Ziel, z. B. SSH 2221 → Gateway, 2222 → Testserver, 2223 → NUC.

---

## 3. Ersteinrichtung

```bash
# Script auf das Gateway kopieren (z. B. aus dem Repository)
cd tools
chmod +x domain-gateway.sh

# Einrichten (E-Mail für Let's-Encrypt-Hinweise ist optional, aber empfohlen)
sudo LE_EMAIL=admin@bfkdo-fe.at ./domain-gateway.sh init
```

`init` macht der Reihe nach Folgendes:

1. **Paketverwaltung erkennen** und fehlende Pakete installieren: nginx, das nginx-Stream-Modul, certbot, openssl, curl und iproute2. Auf RHEL-Klonen wird bei Bedarf EPEL aktiviert.
2. **Pfade ermitteln:** nginx.conf, Modulverzeichnis, Dienstname und certbot-Verzeichnis.
3. **Die `nginx.conf` ergänzen.** Vorher wird eine Sicherung `nginx.conf.bak.<Datum>` angelegt. Hinzu kommen:
   - eine Zeile `include …/domain-gateway/http/*.conf;` im `http { }`-Block
   - ein Block `stream { include …/domain-gateway/stream/*.conf; }`. Gibt es schon einen `stream { }`-Block, z. B. von DJI `install.sh` für Port 8884, wird nur die include-Zeile darin ergänzt.
   - Die internen Ports und den Pfad des Scripts speichert `init` in `/etc/domain-gateway/gateway.env`. Alle weiteren Befehle und andere Installer (DJI `install.sh`) lesen sie von dort.
4. **Stream-Modul prüfen.** Fehlt es, wird es installiert bzw. per `load_module` geladen.
5. **Standardseiten deaktivieren,** die Port 80 als `default_server` belegen, z. B. die `default`-Seite unter Debian. Sie werden nach `…/domain-gateway/disabled/` verschoben bzw. der Link wird entfernt.
6. **Fremde Programme auf 80/443 prüfen.** Belegt ein anderes Programm als nginx Port 80 oder 443 (z. B. Apache, Caddy, eine Node-App mit eigenem HTTPS, ein Docker-Container), bricht `init` **vor jeder Änderung** ab. Die Meldung nennt Programm und PID und zeigt den Weg, wie man den Dienst verlegt und dann per `add-remote` auf `127.0.0.1:<Port>` veröffentlicht (siehe Abschnitt 4.1).
7. **Vorhandene HTTPS-Dienste übernehmen** (nachträgliche Installation). Belegen vorhandene nginx-vHosts schon Port 443, z. B. eine eigenständig installierte DJI-Anlage, zeigt `init` die Dateien an und fragt nach. Mit `--adopt` geschieht das ohne Rückfrage.
   - In diesen Dateien wird nur die Zeile `listen 443 ssl` ersetzt. Sie bleibt als Kommentar `# domain-gateway-orig …` erhalten, darunter steht `listen 127.0.0.1:10443 ssl proxy_protocol` (inkl. echter Client-IP). Zertifikate, Port-80-Blöcke und alle anderen Einstellungen bleiben unverändert.
   - Ein späteres `init` mit anderem `GW_LOCAL_PORT` stellt die übernommenen vHosts automatisch auf den neuen Port um.
   - Übernommen werden nur server-Blöcke mit **exakten** `server_name`, auch wenn sie über mehrere Zeilen gehen. Hat ein HTTPS-Block nur Wildcards (`*.example.at`), Regex (`~…`), `_` oder gar keinen Namen, bricht `init` **vor** jeder Änderung ab und nennt Datei und Zeile.
   - War eine Domain schon anders eingetragen (z. B. als `remote`), wird der Eintrag durch den übernommenen vHost ersetzt.
   - vHosts, die nur auf IPv6 (`listen [::]:443 ssl`) lauschen, werden genauso übernommen. Hat der Rechner IPv6, lauscht das Gateway selbst auch auf `[::]:443` und `[::]:80`, damit IPv6-Clients weiter durchkommen (abschaltbar mit `GW_IPV6=off`). Je server-Block gibt es genau eine interne listen-Zeile.
   - Bricht `init` nach der Übernahme ab, z. B. bei der Zertifikatsverlängerung oder bei `generate`, werden die vHosts und die Domain-Liste automatisch wiederhergestellt. `gateway.env` wird erst geschrieben, wenn `init` vollständig durchgelaufen ist.
   - Alle `server_name` dieser vHosts werden automatisch als Typ `vhost` eingetragen.
   - Sicherungen liegen unter `…/domain-gateway/backup/`. Ist das Ergebnis ungültig, stellt `init` die Dateien sofort wieder her.
8. **Firewall und SELinux:** Ist ufw oder firewalld aktiv, werden 80 und 443 freigegeben. Ist SELinux aktiv, bekommt nginx die Erlaubnis zum Weiterleiten.
9. **Zertifikatsverlängerung einrichten:** vorhandener certbot-Timer, sonst ein Cronjob, dazu ein Hook, der nginx nach jeder Verlängerung neu lädt.
10. **Konfiguration erzeugen,** nginx starten und `verify` ausführen.

`init` kann gefahrlos **mehrmals** ausgeführt werden. Schon erledigte Schritte werden übersprungen.

```bash
# ohne Rückfrage (z. B. per SSH-Script)
sudo ./domain-gateway.sh init --adopt
```

---

## 4. Domains verwalten

### 4.1 Entfernte Domain (Zielserver mit eigenem Zertifikat)

```bash
sudo ./domain-gateway.sh add-remote <domain> <ip[:port]> [http-ip[:port]]
```

| Parameter | Bedeutung | Standard |
|---|---|---|
| `<domain>` | Domainname, z. B. `einsatz.bfkdo-fe.at` | – |
| `<ip[:port]>` | HTTPS-Ziel | Port 443 |
| `[http-ip[:port]]` | Ziel für die Let's-Encrypt-Prüfung (Port 80) | gleiche IP, Port 80 |

Beispiele:

```bash
# Testserver im selben Netz
sudo ./domain-gateway.sh add-remote testeinsatz.bfkdo-fe.at 192.168.1.20

# NUC hinter Router 2: Ziel ist die WAN-IP von Router 2,
# der 80/443 an den NUC weiterleitet
sudo ./domain-gateway.sh add-remote einsatz.bfkdo-fe.at 192.168.1.30

# Zielserver mit HTTPS auf einem anderen Port
sudo ./domain-gateway.sh add-remote app.bfkdo-fe.at 192.168.1.40:8443 192.168.1.40:80

# Dienst auf DIESEM Rechner, der nicht über nginx läuft (eigenes HTTPS, z. B. Node/Apache/Docker):
# auf einen anderen Port verlegen, dann wie einen entfernten Server eintragen
sudo ./domain-gateway.sh add-remote app.bfkdo-fe.at 127.0.0.1:9443 127.0.0.1:9080
```

### 4.2 Lokale Domain (Dienst läuft auf dem Gateway)

```bash
sudo ./domain-gateway.sh add-local <domain> <app-port> [max-upload]
```

| Parameter | Bedeutung | Standard |
|---|---|---|
| `<domain>` | Domainname, z. B. `skyeye.bfkdo-fe.at` | – |
| `<app-port>` | Port, auf dem die Anwendung **lokal** lauscht (HTTP) | – |
| `[max-upload]` | maximale Upload-Größe, z. B. `500m` | `100m` |

Beispiel:

```bash
sudo LE_EMAIL=admin@bfkdo-fe.at ./domain-gateway.sh add-local skyeye.bfkdo-fe.at 3000 500m
```

`add-local` erledigt dabei Folgendes:

1. Port 80 für die Domain bereitstellen.
2. Das Zertifikat bei Let's Encrypt holen, per Webroot-Verfahren unter `live/<domain>`. Dafür müssen **DNS und Portfreigabe 80 schon stimmen**.
3. Einen HTTPS-Block anlegen. Er nimmt die Anfragen intern auf 127.0.0.1:10443 an und leitet sie an `127.0.0.1:<app-port>` weiter, mit WebSocket-Unterstützung und langen Timeouts.

Die Anwendung bekommt die **echte Client-IP** in `X-Real-IP` und `X-Forwarded-For`. Die Weiche reicht sie intern per PROXY-Protokoll durch. Bei Express gehört dazu in der App `app.set('trust proxy', 'loopback')`.

### 4.3 Domain mit eigenem vHost (z. B. DJI)

```bash
sudo ./domain-gateway.sh add-vhost <domain>
```

Für Anwendungen, die ihren nginx-vHost **selbst** verwalten, z. B. eigene `location`-Pfade, Logformate oder ein eigenes certbot-Verfahren. Das Gateway leitet die Domain nur auf den internen Port weiter. Der vHost der Anwendung muss dafür so lauschen:

```nginx
listen 127.0.0.1:10443 ssl proxy_protocol;   # Port aus /etc/domain-gateway/gateway.env
set_real_ip_from 127.0.0.1;
real_ip_header   proxy_protocol;
```

`add-vhost` trägt die Domain erst ein, wenn nginx dafür wirklich einen solchen server-Block hat. Bei einem Tippfehler oder einem noch nicht umgestellten vHost bricht es ab, sonst käme die Domain beim Standard-vHost eines anderen Dienstes an.
Zertifikat und Port 80 (server_name-Block für die Erneuerung) verwaltet die Anwendung selbst. **DJI `install.sh` erledigt das automatisch** (siehe Abschnitt 6), `add-vhost` musst du dafür nicht von Hand aufrufen.

### 4.4 Domain entfernen

```bash
sudo ./domain-gateway.sh remove <domain>               # nur aus dem Gateway entfernen
sudo ./domain-gateway.sh remove <domain> --purge-cert  # zusätzlich das lokale Zertifikat löschen
```

### 4.5 Übersicht und Pfade

```bash
sudo ./domain-gateway.sh list    # alle Domains mit Typ und Ziel
sudo ./domain-gateway.sh paths   # alle automatisch ermittelten Pfade
```

### 4.6 Konfiguration neu erzeugen

```bash
sudo ./domain-gateway.sh regenerate
```

Das ist z. B. nach einem nginx-Update oder einer manuellen Änderung der Domain-Liste sinnvoll.

---

## 5. Überprüfung

```bash
sudo ./domain-gateway.sh verify          # schneller Check
sudo ./domain-gateway.sh verify --full   # zusätzlich Testlauf der Zertifikatsverlängerung
```

`verify` läuft auch nach **jedem** `add-…`, `remove` und `regenerate` automatisch. Der Exit-Code ist **0**, wenn es keine Fehler gibt, sonst **1**. Damit eignet sich `verify` auch für Monitoring oder Cronjobs.

**Systemprüfungen:**

| Prüfung | Bedeutung bei FEHLER |
|---|---|
| Programme vorhanden | `init` erneut ausführen |
| nginx-Konfiguration gültig | Ausgabe von `sudo nginx -t` prüfen |
| Dienst läuft | `sudo systemctl status nginx` bzw. `rc-service nginx status` |
| nginx lauscht auf 80/443 | ein anderes Programm belegt den Port: `sudo ss -ltnp` |
| keine fremde 443-Konfiguration | die genannte Datei deaktivieren |
| SNI-Weiche aktiv | `regenerate` ausführen |
| Zertifikatsverlängerung eingerichtet | `init` erneut ausführen |

**Prüfungen je Domain:**

| Prüfung | Hinweis |
|---|---|
| DNS | WARN, wenn die Domain auf eine andere als die aktuelle öffentliche IP zeigt. Bei einem Server mit eigener Leitung, z. B. bei LTE-Rückfall, ist das normal. |
| Ziel erreichbar | remote: Zielserver auf 443 bzw. 80 erreichbar; local: Anwendung auf dem App-Port läuft |
| Zertifikat passt zur Domain | Liefert das Ziel ein falsches Zertifikat, ist meist am Zielserver nginx falsch eingerichtet. |
| Zertifikat gültig | WARN, wenn es in weniger als 14 Tagen abläuft. Dann `certbot renew` am Server mit dem Zertifikat ausführen. |
| HTTPS-Aufruf | FEHLER bei 502/503/504: Die Anwendung hinter nginx läuft nicht. |
| Zertifikatsprüfung über Port 80 | Ohne diesen Weg kann das Zertifikat nicht verlängert werden. |

Beispielausgabe:

```
===== Überprüfung 01.12.2026 08:30 =====
System:
  [OK]     nginx vorhanden
  [OK]     nginx-Konfiguration gültig (/etc/nginx/nginx.conf)
  [OK]     Dienst nginx läuft
  [OK]     nginx lauscht auf Port 80
  [OK]     nginx lauscht auf Port 443
  [OK]     SNI-Weiche aktiv
  ...
einsatz.bfkdo-fe.at  (remote → 192.168.1.30:443)
  [OK]     DNS: 203.0.113.10
  [OK]     HTTPS-Ziel 192.168.1.30:443 erreichbar
  [OK]     Zertifikat passt zur Domain
  [OK]     Zertifikat gültig bis Feb 28 10:00:00 2027 GMT
  [OK]     HTTPS-Aufruf liefert 200
  [OK]     Zertifikatsprüfung wird an 192.168.1.30:80 weitergereicht (404)
===== Ergebnis: 0 Fehler, 0 Warnungen =====
```

Bei remote-Domains ist die Antwort **404** auf die Prüfanfrage richtig. Die Anfrage kommt am Zielserver an, nur die Testdatei gibt es dort nicht.

---

## 6. Beispiel: Gesamtes Setup BFKDO

```
Router 1 (öffentliche IP)          LAN 192.168.1.0/24
 ├─ skyeye (Gateway + DJI-App)     192.168.1.10
 ├─ testeinsatz                    192.168.1.20
 └─ Router 2 (WAN)                 192.168.1.30   + LTE-Rückfall
      └─ NUC (einsatz)             192.168.2.10
```

**Router 1:**

| Extern | Ziel |
|---|---|
| 80, 443 | 192.168.1.10 (Gateway) |
| 2221 | 192.168.1.10:22 (SSH skyeye) |
| 2222 | 192.168.1.20:22 (SSH testeinsatz) |
| 2223 | 192.168.1.30:2223 (SSH NUC über Router 2) |
| DJI-Ports | 192.168.1.10 |

**Router 2** (gilt für WAN **und** LTE):

| Extern | Ziel |
|---|---|
| 80, 443 | 192.168.2.10 (NUC) |
| 2223 | 192.168.2.10:22 |

Dazu bekommt Router 2 einen lokalen DNS-Eintrag `einsatz.bfkdo-fe.at` → `192.168.2.10`. Damit erreichen die Stabsstellen den NUC auch ohne Internet.

**Am Gateway (skyeye, DJI läuft dort schon eigenständig – nachträgliche Installation):**

```bash
cd /pfad/zum/DJI-Checkout

# 1. Gateway einrichten: erkennt die DJI-vHosts auf 443 und stellt sie nach
#    Rückfrage auf 127.0.0.1:10443 um (skyeye.bfkdo-fe.at + MinIO-Domain werden eingetragen)
sudo LE_EMAIL=admin@bfkdo-fe.at ./tools/domain-gateway.sh init

# 2. Die anderen Server
sudo ./tools/domain-gateway.sh add-remote testeinsatz.bfkdo-fe.at 192.168.1.20
sudo ./tools/domain-gateway.sh add-remote einsatz.bfkdo-fe.at     192.168.1.30

# 3. Prüfen
sudo ./tools/domain-gateway.sh verify --full
```

DJI muss dafür **nicht** neu installiert werden. Spätere `install.sh`-Läufe (Update oder `--fullsetup` ohne `--gateway`) erkennen die übernommenen vHosts und lassen die Umstellung bestehen.

**Neuer Rechner, Gateway zuerst:** `init`, danach `sudo bash install.sh --fullsetup --gateway=on`. DJI richtet sich dann direkt im Gateway-Betrieb ein und trägt seine Domains selbst ein. Ohne `--gateway=on` installiert sich DJI standardmäßig **eigenständig** auf 443.

**DJI ohne Gateway** ist der Standard: `sudo bash install.sh --fullsetup` lauscht direkt auf 443, wie bisher. `--gateway=on` stellt auf den Gateway-Betrieb um. Zurück auf eigenständig geht mit `domain-gateway.sh uninstall`; solange ein Gateway eingerichtet ist, belegt es Port 443, deshalb bricht `install.sh --gateway=off` dann mit Hinweis ab.

**Reihenfolge der Umstellung (ohne Ausfall):**

1. Gateway einrichten (`init`, `add-…`). Router 1 noch **nicht** umstellen.
2. Am Gateway lokal testen: `sudo ./domain-gateway.sh verify`. Für remote-Domains sollte alles OK sein.
3. Router 1: Port 80/443 auf das Gateway umstellen.
4. Für lokale Domains `add-local` ausführen. Erst jetzt kann Let's Encrypt das Gateway erreichen.
5. `sudo ./domain-gateway.sh verify --full`.
6. Am NUC einmal `sudo certbot renew --dry-run` ausführen. Das bestätigt, dass die Verlängerung über das Gateway funktioniert.

**DynDNS:** `einsatz` braucht ein **eigenes** DynDNS-Update von Router 2 oder vom NUC aus, **kein** CNAME. Bei LTE-Rückfall hat der NUC eine andere öffentliche IP.

---

## 7. Dateien und Verzeichnisse

Alle Pfade ermittelt das Script automatisch. `paths` zeigt die tatsächlichen Werte; die Tabelle nennt die üblichen.

| Pfad | Inhalt |
|---|---|
| `/etc/domain-gateway/domains.conf` | Domain-Liste (`domain\|typ\|ziel\|zusatz`) |
| `/etc/domain-gateway/gateway.env` | interne Ports und Script-Pfad (wird von DJI `install.sh` gelesen) |
| `<nginx-Verzeichnis>/domain-gateway/stream/domain-gateway-sni.conf` | SNI-Weiche (erzeugt) |
| `<nginx-Verzeichnis>/domain-gateway/http/domain-gateway-port80.conf` | Port 80 (erzeugt) |
| `<nginx-Verzeichnis>/domain-gateway/http/domain-gateway-local.conf` | HTTPS der lokalen Domains (erzeugt) |
| `<nginx-Verzeichnis>/domain-gateway/disabled/` | deaktivierte Standardseiten |
| `/var/lib/domain-gateway/acme/` | Webroot für die Let's-Encrypt-Prüfung |
| `<certbot-Verzeichnis>/renewal-hooks/deploy/domain-gateway-reload.sh` | nginx-Reload nach Verlängerung |

Die **erzeugten Dateien nicht von Hand ändern**, sie werden bei jedem Befehl überschrieben. Änderungen immer über das Script machen.

---

## 8. Optionen (Umgebungsvariablen)

| Variable | Wirkung |
|---|---|
| `LE_EMAIL=…` | E-Mail für Let's Encrypt (Ablaufwarnungen). Mit `sudo LE_EMAIL=… ./domain-gateway.sh …` übergeben. |
| `GW_LOCAL_PORT=…` | interner HTTPS-Port der lokalen Domains (Standard `10443`). Nur bei `init` wirksam, danach gespeichert in `gateway.env`. |
| `GW_RELAY_PORT=…` | interner Relay-Port zu den Zielservern (Standard `10442`). Nur bei `init` wirksam, danach gespeichert in `gateway.env`. Muss sich von `GW_LOCAL_PORT` unterscheiden. |
| `GW_IPV6=off` | Gateway nur auf IPv4 (sonst zusätzlich `[::]:80` und `[::]:443`, wenn der Rechner IPv6 hat). |
| `GW_NO_VERIFY=1` | nach `add-…`/`remove` keine Überprüfung ausführen (für Installer). |
| `GW_HTTP2=off` | HTTP/2 für lokale Domains immer abschalten. Standard: HTTP/2 nur bei nginx ≥ 1.30.7 (1.30.x) bzw. ≥ 1.31.9 wegen CVE-2026-123007, sonst aus. |

---

## 9. Fehlerbehebung

| Problem | Lösung |
|---|---|
| `nginx -t fehlgeschlagen – vorherige Konfiguration wiederhergestellt` | Die Fehlermeldung darüber lesen. Das Gateway läuft mit der alten Konfiguration weiter. |
| `certbot fehlgeschlagen` | DNS der Domain prüfen (`nslookup <domain>`) und ob Port 80 am Router auf das Gateway zeigt. Danach den Befehl wiederholen. |
| `Diese Programme (nicht nginx) belegen bereits Port 80/443` | Den genannten Dienst auf einen anderen Port legen (z. B. 127.0.0.1:9443 / 9080), `init` erneut ausführen und den Dienst mit `add-remote <domain> 127.0.0.1:9443 127.0.0.1:9080` veröffentlichen. |
| `Abgebrochen. Ohne Rückfrage: … init --adopt` | Vorhandene vHosts belegen Port 443 und die Rückfrage wurde verneint (oder es gab kein Terminal). Mit `init --adopt` werden sie übernommen. |
| `lassen sich nicht exakt per Domainname weiterleiten` | Der genannte HTTPS-Block hat keinen exakten `server_name`. Exakte Namen eintragen (Wildcards einzeln auflisten) und `init` erneut ausführen. |
| `Übernahme nicht möglich` | Eine Datei enthält `listen 443` ohne `ssl` oder ist danach ungültig. Die Dateien wurden wiederhergestellt; die genannte Datei von Hand prüfen. |
| `kein vHost für <domain> auf 127.0.0.1:…` (bei `vhost`) | Die Anwendung läuft noch nicht im Gateway-Modus. Bei DJI: `sudo bash install.sh --fullsetup --gateway=on`. |
| `Interner Port … ist bereits belegt` | Andere interne Ports wählen: `sudo GW_LOCAL_PORT=11443 GW_RELAY_PORT=11442 ./domain-gateway.sh init` |
| `ohne ssl_preread gebaut` | nginx aus dem offiziellen nginx.org-Repository installieren. |
| Remote-Domain liefert ein falsches Zertifikat | Am Zielserver prüfen: `sudo nginx -T \| grep server_name`. Für die Domain muss es einen `listen 443 ssl`-Block geben. |
| Zertifikat am Zielserver verlängert sich nicht | `sudo ./domain-gateway.sh verify` am Gateway. Meldet die Zeile „Zertifikatsprüfung …“ 502/504, ist Port 80 am Zielserver nicht erreichbar. |
| Anwendung sieht nur 127.0.0.1 als Client | In der App dem lokalen Proxy vertrauen, z. B. Express: `app.set('trust proxy', 'loopback')`. |

---

## 10. Rückbau

```bash
sudo ./domain-gateway.sh uninstall
```

`uninstall` macht Folgendes:

- Alle übernommenen vHosts lauschen danach **wieder auf 443**, mit ihrer **ursprünglichen** `listen`-Zeile (inkl. Optionen wie `http2`, `default_server` oder fester IP), z. B. DJI eigenständig.
- Vorher werden alle betroffenen Dateien gesichert (`…/domain-gateway/backup/uninstall-<Datum>/`). Schlägt die Prüfung **oder das Neuladen** von nginx fehl, werden **alle** Dateien wiederhergestellt, und das Gateway bleibt aktiv.
- Die erzeugte Gateway-Konfiguration und die eigenen Zeilen in der `nginx.conf` werden entfernt (Sicherung `nginx.conf.bak.<Datum>`).
- `gateway.env` und die Domain-Liste werden umbenannt (`….removed.<Datum>`). Spätere DJI-`install.sh`-Läufe arbeiten damit wieder eigenständig.

Danach die Portfreigaben 80/443 am Router auf den gewünschten Server stellen. Deaktivierte Standardseiten bleiben in `…/domain-gateway/disabled/`.
