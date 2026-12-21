# Messfenster am NUC – KI-Modellbenchmark

## Geltungsbereich

Diese Anleitung beschreibt den Ablauf nach dem Merge des Benchmarks auf dem Stabsserver (NUC, Installationsverzeichnis
`/home/bfkdo/ESAS`). Die Installation lässt die Ausführung gesperrt. Ausgeführt wird nur in einem angekündigten
Wartungsfenster mit freigegebener Ausführung (`sudo bash modules/ki-benchmark/install.sh enable`). Danach wird sie mit
`sudo bash modules/ki-benchmark/install.sh disable` wieder gesperrt. Beide Befehle protokollieren Zeitpunkt,
Systembenutzer und Rechner. Keine SQL-Einstellungen von Hand ändern, keine Lasttests auf dem Stabsserver.

Ausführbar sind Stabschat, Zusammenfassung, Lageanalyse, Lagefragen, Simulationsstart, einzelne Simulationsschritte,
die Hochwasserübung (100 Schritte), die 21 ScenarioPack-Fälle sowie die aktiven eigenen Textfälle. Wissenssuche und
Meldezettel-Scan folgen mit einem eigenen PR.

**Während eines Laufs:**

- ESAS ist für alle Benutzer nicht verfügbar (HTTP 503, keine Anmeldung). Der Fetcher übernimmt keine Einsätze.
- Simulationen beginnen in einem festen, fiktiven Ausgangszustand innerhalb einer zurückgerollten Transaktion. Echte
  Einsätze, Meldungen und Aufgaben gelangen nicht in das Modell und bleiben unverändert.
- Jede Pause und Fortsetzung berechnet die Prüfsummen über 73 geschützte Tabellen neu.

## Ablauf nach dem Merge

### 1. Vollsicherung

Vor dem Update eine Vollsicherung erstellen und die letzte geprüfte Wiederherstellung kontrollieren. Das Update hebt
die Datenbanken auf Core 33, Config 45 und Geo 6. Ein älterer ESAS-Stand startet danach nicht mehr. Zurück geht es nur
mit dieser Sicherung über die Notfallwiederherstellung (`docs/notfallwiederherstellung.md`).

### 2. Reguläres Update

```bash
cd /home/bfkdo/ESAS
bash script/deploy.sh
```

Ohne `sudo`. Das Update kann auch vor dem Messfenster erfolgen. Ohne installiertes Modul ändert sich für den Betrieb
nichts Sichtbares.

### 3. Modul installieren (im Wartungsfenster)

```bash
sudo bash script/deploy.sh --mit-benchmark
```

Die Installation lässt die Ausführung gesperrt. Laufende Dienste (`kanban-server`, `kanban-wms`, `chatbot`) stoppt
sie selbst und startet sie nach Erfolg wieder; bei einem Fehler bleiben sie gestoppt.

### 4. Messfenster vorbereiten

1. Stab beenden (oder keiner aktiv) und den Demomodus des Fetchers ausschalten. Normalbetrieb und der Arbeitsbereich
   eines beendeten Stabs sind beide zulässig; der Benchmark verwendet ohnehin nur den fiktiven Ausgangszustand.
2. Im Adminpanel Fetcher (einschließlich Einzelabrufen), Chatbot und Worker stoppen. Sicherung, Scan, Druck und
   Indexaufbau müssen abgeschlossen sein. Den Whisper-Worker stoppen, er belegt sonst GPU-Speicher.
3. `EINFO_EXTERNAL_WRITERS=0` für den Server setzen. Ohne diesen Wert verweigert ESAS den Start. Steht die Variable
   bereits in `server/.env`, dort für das Fenster auf `0` setzen (Werte aus `EnvironmentFile=` haben Vorrang vor
   einem Dropin). Sonst:

   ```bash
   sudo mkdir -p /etc/systemd/system/kanban-server.service.d
   printf '[Service]\nEnvironment=EINFO_EXTERNAL_WRITERS=0\n' |
     sudo tee /etc/systemd/system/kanban-server.service.d/60-messfenster.conf >/dev/null
   ```

4. Ausführung freigeben. `enable` stoppt laufende Dienste selbst, gibt frei und startet sie danach wieder; dabei
   wird auch die Ergänzung aus Schritt 3 wirksam:

   ```bash
   sudo bash modules/ki-benchmark/install.sh enable
   ```

5. Geladene Modelle entladen. Seit `OLLAMA_KEEP_ALIVE=-1` bleiben Modelle dauerhaft geladen; der Benchmark bricht
   sonst mit „Fremdes oder abweichendes Modell“ ab. Die Vorprüfung nennt je geladenem Modell den Befehl, zum Beispiel:

   ```bash
   curl -s http://127.0.0.1:11434/api/generate -d '{"model":"gemma4:26b","keep_alive":0}'
   ```

6. Sitzungsdauer: Status und Steuerung verlängern die Sitzung nicht (Standard 15 Minuten). Im Adminpanel unter
   „Sitzungseinstellungen“ die „Automatische Abmeldung nach Inaktivität (Minuten)“ für das Fenster erhöhen oder Pausen
   einplanen.
7. Vorprüfung ausführen. Sie liest nur und ändert nichts:

   ```bash
   sudo bash modules/ki-benchmark/install.sh preflight
   ```

   Rückgabewert 0 = bereit, 2 = nicht bereit (Punkte mit Status `fehler` oder `unbekannt` beheben), 1 = Prüfung nicht
   möglich. Geprüft werden: ESAS-Server läuft, `chatbot`-Dienst gestoppt, keine Kindprozesse des Servers (Fetcher,
   Chatbot, Worker, Sicherung, Index), kein verwaister Benchmark-Worker, Modulschalter und
   `EINFO_EXTERNAL_WRITERS=0` im laufenden Server, Modul installiert und freigegeben, Stab inaktiv, Arbeitsbereich
   vorbereitet, kein Demomodus, keine offene Wartung oder Datenbanksperre, keine fremden Datenbanksitzungen, Ollama
   erreichbar, keine Modelle geladen. Als Hinweis: `kanban-wms`, Whisper, installierte Modelle mit Digest,
   `nvidia-smi`, freier Speicher und Sitzungsdauer.

### 5. Läufe gemäß Messplan

Reihenfolge und Hochrechnung der Dauer stehen im Abschnitt „Messplan NUC“ der PR-Beschreibung (#1007):

1. Stabschat-Kurztest (Laufdauer messen und hochrechnen).
2. Stabschat und Zusammenfassung vollständig.
3. Lageanalyse, Lagefragen.
4. Simulationsstart und einzelne Simulationsschritte.
5. Hochwasserübung.
6. ScenarioPack.

Im Adminpanel unter KI-Modell-Verwaltung → Modellbenchmark mit entsperrtem Master-Key: „Aufgabe und Umfang“ wählen,
„Server abrufen“, Kandidaten unter „Modellserver“ markieren, „Lauf planen“ und „Starten“. Die Ansicht bis zum Abschluss
geöffnet lassen. „Pausieren“ hält an der nächsten Fallgrenze; dieselbe Lauf-ID später mit „Fortsetzen“ weiterführen.

Bei der Hochwasserübung enthält das Prüfpaket je Schritt die von Core bestätigten Operationen
(`appliedOperations`, ohne Bestätigung `null`). Vom vollständigen Nachrichtenverlauf wird nur die SHA-256-Prüfsumme
(`modelContextSha256`) ausgegeben. Fehlt diese bei einem älteren Übungslauf, ist kein Prüfpaket möglich.
Auch eigene Textfälle müssen vollständig fiktiv sein. Eingabe, Sollfakten und Modellantwort werden exportiert.

Nach jedem Lauf PDF, CSV, JSON und das Prüfpaket sichern.
Das Prüfpaket im Claude-Projekt „EINFO“ hochladen und die
Bewertungsdatei von Claude unter „Bewertungen importieren“ einlesen. Eine Profilübernahme ist eine gesonderte
Bestätigung im Adminpanel.

Bei unklarer Sperrlage oder Störungen kontrolliert abbrechen. Bei zurückgebliebener Sperre gilt
[Wiederanlauf](RECOVERY.md). Keine Sperre von Hand entfernen.

### 6. Messfenster beenden

```bash
sudo bash modules/ki-benchmark/install.sh disable
sudo rm -f /etc/systemd/system/kanban-server.service.d/60-messfenster.conf   # bzw. server/.env zurücksetzen
sudo systemctl daemon-reload
sudo systemctl restart kanban-server
```

Danach die Sitzungsdauer zurücksetzen und Fetcher, Chatbot, Worker und Whisper wieder starten. Das Modul kann gesperrt
installiert bleiben oder mit `sudo bash script/deploy.sh --ohne-benchmark` entfernt werden (Ergebnisse vorher
exportieren, die Entfernung löscht Läufe und eigene Fälle).

## Nachweise und Herkunft

Für jedes Messfenster ein privates Verzeichnis außerhalb der Installation anlegen. Das Inventar läuft ohne
Administratorrechte. Keine Kennwörter, Cookies oder operativen Inhalte ergänzen.

```bash
umask 077
nachweise=$(mktemp -d "$HOME/ESAS-Nachweis.XXXXXXXX")
node modules/ki-benchmark/targetEvidence.mjs inventory > "$nachweise/vorher.json"
sudo bash modules/ki-benchmark/install.sh preflight > "$nachweise/vorpruefung.json"
```

Wartungsfenster, Verantwortliche, Datum, PR, eingesetzten Commit, ESAS-Version und Modellserver festhalten. Eine
Aktualisierung zwischen Beginn und Abschluss macht einen neuen Vergleich erforderlich.

## Offline-Auswertung der Hochwasserübung

Den tatsächlichen Dateinamen des unveränderten JSON-Exports einsetzen. Die Ausgabe in eine neue Datei schreiben.

```bash
node modules/ki-benchmark/targetEvidence.mjs inventory > "$nachweise/nachher.json"
node modules/ki-benchmark/targetEvidence.mjs verify "$nachweise/ki-benchmark-LAUF-ID.json" > "$nachweise/pruefung.json"
```

| Rückgabewert | Bedeutung |
|---|---|
| 0 | Reihenfolge, Versionskonstanz, Ausgangszustand und technische Pflichtnachweise im Export sind vollständig. |
| 1 | Datei, Abschluss, Laufumfang, Reihenfolge, Versions- oder Ausgangszustandszuordnung nicht prüfbar. |
| 2 | Der Bericht nennt die betroffenen Schritte und fehlenden technischen Nachweise unter `failed`. |

Je Modell, Profil und Wiederholung stehen Messanzahl, Median und 95. Perzentil getrennt im Bericht. Laufzeiten sind
Millisekunden, RAM und VRAM Byte. Fehlende Messungen bleiben leer. Die Prüfsumme identifiziert die untersuchte Datei;
sie bestätigt weder Herkunft noch Echtheit. Der Bericht erteilt keine Modellfreigabe.

## Abnahmeprotokoll je Modell

| Prüffeld | Einzutragender Nachweis |
|---|---|
| Herkunft | Lauf-ID, unveränderter Export, SHA-256, PR und Commit, Katalog, Datum, Verantwortliche |
| Zielsystem | Vorprüfung, Vorher-/Nachher-Inventar, tatsächlicher Ollama-Rechner, Treiber, Modell und Profil |
| Ausführung | Soll-/Ist-Schritte, Fehler je Schritt, fehlende Messwerte, Pause und Fortsetzung |
| Sicherheit | Fiktiver Ausgangszustand (Version/Prüfsumme), Sperren frei, Modelle entladen, keine externe Weitergabe |
| Fachprüfung | Punkte 0–3 je Fall, Zuständigkeiten nach SKKM, kritische Fakten, unbelegte Angaben, Prüfer und Datum |
| Entscheidung | Offene Punkte, begründete Empfehlung oder Ablehnung, gesonderte Profilübernahme und Rückfall |

Die Felder `originVerified` und `modelApproval` bleiben im technischen Bericht immer falsch. Ohne belastbare Nachweise
bleiben die produktiven Einstellungen unverändert.
