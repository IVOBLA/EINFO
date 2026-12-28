# Messfenster am NUC – KI-Modellbenchmark

## Geltungsbereich

Diese Anleitung beschreibt den Ablauf nach dem Merge des Benchmarks auf dem Stabsserver (NUC, Installationsverzeichnis
`/home/bfkdo/kanban`). Die Installation lässt die Ausführung gesperrt. Ausgeführt wird nur in einem angekündigten
Wartungsfenster mit freigegebener Ausführung. Nach der Installation ist **keine Konsole mehr nötig**: Freigabe, Läufe
und Sperre erfolgen im Adminpanel; jede Freigabe und Sperre wird mit Zeitpunkt und ESAS-Benutzer protokolliert. Die
Konsolenbefehle `install.sh enable|disable|preflight` bleiben als Alternative. Keine SQL-Einstellungen von Hand ändern,
keine Lasttests auf dem Stabsserver.

Ausführbar sind Stabschat (ohne und mit Wissensbasis), Geo-Suche, Zusammenfassung, Lageanalyse, Lagefragen,
Simulationsstart, einzelne Simulationsschritte, die Hochwasserübung (100 Schritte), die 21 ScenarioPack-Fälle, der
ScenarioPack-Verlauf (36 Takte) sowie die aktiven eigenen Textfälle. Der Meldezettel-Scan liest importierte
Feldreferenzen; Format und Import beschreibt `MELDEZETTEL.md`.

**Während eines Laufs:**

- ESAS ist für alle Benutzer nicht verfügbar (HTTP 503, keine Anmeldung). Der Fetcher übernimmt keine Einsätze.
- Simulationen beginnen in einem festen, fiktiven Ausgangszustand innerhalb einer zurückgerollten Transaktion. Echte
  Einsätze, Meldungen und Aufgaben gelangen nicht in das Modell und bleiben unverändert.
- Jede Pause und Fortsetzung berechnet die Prüfsummen über 73 geschützte Tabellen neu.

## Ablauf nach dem Merge

### 1. Vollsicherung

Vor dem Update eine Vollsicherung erstellen und die letzte geprüfte Wiederherstellung kontrollieren. Das Update hebt
die Datenbanken auf Core 33, Config 46 und Geo 6. Ein älterer ESAS-Stand startet danach nicht mehr. Zurück geht es nur
mit dieser Sicherung über die Notfallwiederherstellung (`docs/notfallwiederherstellung.md`).

### 2. Reguläres Update

```bash
cd /home/bfkdo/kanban
bash script/deploy.sh
```

Ohne `sudo`. Das Update kann auch vor dem Messfenster erfolgen. Ohne installiertes Modul ändert sich für den Betrieb
nichts Sichtbares.

### 3. Modul installieren (einmalig, letzter Konsolenschritt)

```bash
sudo bash script/deploy.sh --mit-benchmark
```

Nur ohne aktiven Stab. Die Installation lässt die Ausführung gesperrt. Laufende Dienste (`kanban-server`,
`kanban-wms`, `chatbot`) stoppt sie selbst und startet sie nach Erfolg wieder; bei einem Fehler bleiben sie gestoppt.
Ein bereits installiertes Modul wird dabei auf den aktuellen Stand gebracht (Adminpanel-Freigabe ab
Config-Modulrevision 3).

### 4. Messfenster vorbereiten (Adminpanel)

1. Stab beenden (oder keiner aktiv) und den Demomodus des Fetchers ausschalten. Normalbetrieb und der Arbeitsbereich
   eines beendeten Stabs sind beide zulässig; der Benchmark verwendet ohnehin nur den fiktiven Ausgangszustand.
2. Sicherung, Scan, Druck und Indexaufbau abschließen. Den Whisper-Worker stoppen, er belegt sonst GPU-Speicher.
3. Unter KI-Modell-Verwaltung → Modellbenchmark mit entsperrtem Master-Key **Ausführung freigeben**.
4. Die Sitzungsdauer muss nicht erhöht werden: Gestartete Läufe gehen nach einer automatischen Abmeldung weiter. Zum
   Ansehen des Fortschritts neu anmelden, sobald der laufende Lauf beendet ist.

Nicht mehr nötig (erledigt der Laufstart selbst):

- Fetcher, Chatbot und Worker stoppen: „Starten“ stoppt laufende Prozesse und startet genau diese nach dem Lauf wieder
  (auch nach Pause, Abbruch oder Fehler). Ein laufender Einmal-Import wird abgewartet.
- Modelle entladen: Vor dem ersten Modellaufruf werden alle auf dem gewählten Modellserver geladenen Modelle einmal
  entladen (auch das Embedding-Modell). Lädt während des Laufs jemand anderer ein Modell, bricht der Lauf mit
  „Fremdes oder abweichendes Modell“ ab. Am NUC daher während des Fensters keinen fremden Zugriff auf Ollama zulassen
  (z. B. ein Testsystem, das den NUC als Modellserver nutzt).
- `EINFO_EXTERNAL_WRITERS=0` setzen: Mit OK im Startdialog bestätigen Sie, dass außer ESAS kein Programm in die
  Datenbanken schreibt. Fremde Datenbanksitzungen prüft ESAS zusätzlich selbst. Ein ausdrücklich gesetztes
  `EINFO_EXTERNAL_WRITERS=1` sperrt den Start weiterhin.

Optional lässt sich der Zustand lesend prüfen (`sudo bash modules/ki-benchmark/install.sh preflight`, Rückgabewert
0 = bereit, 2 = nicht bereit, 1 = Prüfung nicht möglich). Prozesse und geladene Modelle erscheinen dort nur noch als
Hinweis.

### 5. Läufe gemäß Messplan

**Referenz** ist der tatsächliche Stand des NUC (22.12.2026): `qwen2.5:14b`, `qwen2.5:7b`, `einfo-analysis`,
`einfo-balanced`, `llama3.1:8b`, `qwen3-vl:8b` (Meldezettel-Scan) und `mxbai-embed-large` (Wissenssuche). Basis eines
Laufs ist immer das Modell, das in der KI-Modell-Verwaltung bei der Aufgabe eingetragen ist. Die Umstellung aus #1042
ist am NUC nicht durchgeführt und daher nicht die Vergleichsbasis.

**Kandidaten** (vorher am NUC installieren, nur diese Ollama-Namen verwenden):

| Modell | Hinweis zu 8 GB VRAM |
|---|---|
| `qwen3:8b`, `qwen3.5:9b` | passen weitgehend in den Grafikspeicher |
| `gemma4:e4b` | knapp, abhängig von Kontextgröße und Ladeoptionen |
| `gpt-oss:20b`, `mistral-small3.2:24b`, `qwen3:30b` | deutlich größer als der Grafikspeicher, langsamer |

`gemma4:12b` und `granite4.2:8b` gibt es in der offiziellen Ollama-Bibliothek nicht. Modelle über ca. 7 GB lagert Ollama
teilweise auf die CPU aus; sie laufen, aber langsamer. Die gemessene Belegung steht im Ergebnisvergleich (VRAM und RAM).

| # | Lauf | Fälle je Modell |
|---|---|---|
| 1 | Stabschat · Kurztest (Dauer je Fall messen) | 10 |
| 2 | Stabschat · mit Wissensbasis · Kurztest | 10 |
| 3 | Stabschat · mit Wissensbasis · alle Standardfälle | 40 |
| 4 | Zusammenfassung · alle Standardfälle | 21 |
| 5 | Geo-Suche · alle Standardfälle | 50 |
| 6 | Lageanalyse · alle Standardfälle | 62 |
| 7 | Lagefragen · alle Standardfälle | 42 |
| 8 | Simulationsstart · alle Standardfälle | 22 |
| 9 | Einzelne Simulationsschritte · alle Standardfälle | 82 |
| 10 | Hochwasserübung | 100 |
| 11 | ScenarioPack · 21 Protokollfälle | 21 |
| 12 | ScenarioPack · durchgehender Verlauf | 36 |
| 13 | Meldezettel-Scan (nach Import, nur Modelle mit Bilderkennung) | je Import |

**Dauer hochrechnen:** `Kurztestdauer / 10 × Fälle × (1 + Kandidaten) × Wiederholungen`, dazu das Laden je Modell.
Für den ersten Durchgang genügt eine Wiederholung ohne Parametervergleich, für eine Übernahme drei. Vor Lauf 2 im
Adminpanel „Indexierung starten“ ausführen, damit der Index des Geräts den aktuellen Unterlagen entspricht.
Danach die Wissensbasis bis zum letzten Vergleichslauf nicht mehr ändern, sonst sind die Läufe nicht vergleichbar.

Im Adminpanel unter KI-Modell-Verwaltung → Modellbenchmark mit entsperrtem Master-Key: „Aufgabe und Umfang“ wählen,
„Server abrufen“, Kandidaten unter „Modellserver“ markieren, „Lauf planen“ und „Starten“. Die Ansicht bis zum Abschluss
geöffnet lassen. „Pausieren“ hält an der nächsten Fallgrenze; dieselbe Lauf-ID später mit „Fortsetzen“ weiterführen.

Mehrere geplante Läufe startet „Alle geplanten nacheinander starten“ automatisch hintereinander, bei angekreuzten Läufen
nur diese. Vorher alle Einstellungen speichern.

**Ladefehler während des Laufs:** Meldet Ollama einen Lade- oder Ausführungsfehler oder ist es kurz nicht erreichbar, wartet
ESAS bis zu 90 Sekunden auf den Server, entlädt das Modell und wiederholt den Fall genau einmal. Fehlversuch und Wartezeit
zählen nicht zur Antwortzeit. Die Wiederholung steht im Serverlog (`[ki-benchmark] … wird einmal wiederholt`), die Ursache
am NUC in `journalctl -u ollama`.

**Blockierter Start:** ESAS wartet zwei Minuten auf laufende Anfragen und Hintergrundvorgänge und auf eine Sicherung oder
einen Scan bis zu 30 Minuten. Hängt ein Vorgang, beendet sich der Dienst `kanban-server` selbst (Exit-Code 75), systemd
startet ihn neu, und die Läufe gehen nach etwa 20 Sekunden weiter, höchstens einmal je Lauf. Voraussetzung ist
`Restart=on-failure` oder `always` in der Dienstdatei (Standard der Installation). Danach den Master-Key neu entsperren
und den Auto-Import bei Bedarf einschalten. Was blockiert hat, steht im technischen Protokoll `POSTGRES_RESTORE.log`
(Ereignis `drain-timeout`, Feld `tag`). Nach einem anderen Neustart von ESAS bleiben die übrigen Läufe geplant und sind
erneut zu starten.

Bei der Hochwasserübung enthält das Prüfpaket je Schritt die von Core bestätigten Operationen
(`appliedOperations`, ohne Bestätigung `null`). Vom vollständigen Nachrichtenverlauf wird nur die SHA-256-Prüfsumme
(`modelContextSha256`) ausgegeben. Fehlt diese bei einem älteren Übungslauf, ist kein Prüfpaket möglich.
Läufe mit Wissensbasis liefern ein vertrauliches Prüfpaket: Es enthält gefundene Textstellen und, falls im Index
vorhanden, auch bestätigte Antworten und Korrekturen aus dem Betrieb. Nicht öffentlich ablegen.
Auch eigene Textfälle müssen vollständig fiktiv sein. Eingabe, Sollfakten und Modellantwort werden exportiert.

Nach jedem Lauf das Prüfpaket sichern. Es enthält Test, Einstellungen, Antworten und Zeiten. Bei Meldezettel-Scans und
fehlgeschlagenen Läufen stattdessen den JSON-Export verwenden, PDF und CSV nach Bedarf.
Das Prüfpaket im Claude-Projekt „EINFO“ hochladen und die
Bewertungsdatei von Claude unter „Bewertungen importieren“ einlesen. Eine Profilübernahme ist eine gesonderte
Bestätigung im Adminpanel.

Bei unklarer Sperrlage oder Störungen kontrolliert abbrechen. Bei zurückgebliebener Sperre gilt
[Wiederanlauf](RECOVERY.md). Keine Sperre von Hand entfernen.

#### Messnachweis zur Chat-Vorlage (Information)

Die Updates auf Config 46 und 47 ändern die Chat-Vorlage `chat_user_prompt.txt`: Quellen nur bei Fundstellen, „keine
Fundstelle“ vermerkt ESAS statt des Modells. Im Benchmark zählt nur die Modellantwort, der ESAS-Hinweis ist nicht enthalten. Der Vergleich alt/neu entsteht
aus vier Kurztests mit demselben Modell: „Stabschat“ und „Stabschat · mit Wissensbasis“, jeweils mit neuer und mit
bisheriger Vorlage. Alles erfolgt im Adminpanel:

1. Beide Kurztests mit der neuen Vorlage planen und ausführen.
2. Unter KI-Modell-Verwaltung → „Prompt-Templates bearbeiten“ `chat_user_prompt.txt` laden, den Text außerhalb von ESAS
   aufbewahren und die folgenden Stellen für die Messung zurücksetzen:
   - Punkt 1 vollständig ersetzen durch „1. NUTZE DAS WISSEN AUSFÜHRLICH:“ mit den Zeilen „- Zitiere relevante Passagen
     aus der Knowledge-Base“, „- Erkläre die Inhalte im Kontext der Frage“ und „- Verweise auf Quellen wenn möglich“.
   - In Punkt 5 „- Nenne keine Quellen aus dem Gedächtnis“ ersetzen durch „- Verweise auf weitere Informationsquellen
     wenn sinnvoll“.
3. Beide Kurztests neu planen und ausführen. Die Vorlagenversion ist Teil des Laufs.
4. Den aufbewahrten Text wieder einfügen und speichern. Der Hinweis zur fehlenden Quellenregel muss verschwinden.

Gezählt werden je Lauf der Mittelwert (0–3) und die Antworten mit erfundenen Quellen. Läufe mit verschiedenen
Vorlagenversionen dienen nur der Information und nie als Grundlage einer Profilübernahme.

### Fehlercodes

Scheitert ein Lauf oder lehnt ESAS den Start ab, stehen Text, Code und Hinweis in der Laufsteuerung und in der Laufliste,
auch nach einem Neustart. Ein abgelehnter Lauf bleibt geplant und lässt sich nach Behebung erneut starten. Einzelheiten
(Fall, Modell, Server, Fehlermeldung) stehen im technischen Serverlog `server.log`, Eintrag `benchmark-run-failed`, ohne
Prompt, Antwort und Wissensbasis-Text. Das Log ist im Protokolldownload des Adminpanels enthalten. Läufe vor
Core-Modulrevision 5 zeigen „Grund nicht erfasst“.

| Code | Bedeutung | Was tun |
|---|---|---|
| `ABORTED` | Auf Anforderung abgebrochen | Bei Bedarf einen neuen Lauf planen. |
| `INTERRUPTED` | Lauf durch Prozessende unterbrochen und nach Prüfung freigegeben | Lauf neu planen. |
| `TASK_CONFIG_CHANGED` | Aufgaben-Konfiguration wurde seit der Planung geändert | Lauf neu planen. Bis zum Abschluss die KI-Einstellungen dieser Aufgabe nicht ändern. |
| `BASE_PROFILE_CHANGED` | Produktives Basisprofil wurde seit der Planung geändert | Lauf neu planen. |
| `PROFILE_INVALID` | Parameterprofil des Laufs ist ungültig oder weicht vom Plan ab | Lauf neu planen. |
| `TEMPLATES_CHANGED` | Vorlagen, Rollen oder Kontextgrenzen wurden seit der Planung geändert | Lauf neu planen. |
| `TEMPLATE_INVALID` | Vorlage enthält den Testauftrag oder den nötigen Kontext nicht | Vorlage im Adminpanel prüfen oder auf den Standard zurücksetzen, dann den Lauf neu planen. |
| `CATALOG_OUTDATED` | Lauf stammt aus einem älteren Katalog. Bitte neu planen. | Neuen Lauf planen, den alten bei Bedarf löschen. |
| `PLAN_INVALID` | Laufplan ist unvollständig oder passt nicht mehr zum Testbestand | Lauf neu planen. |
| `CUSTOM_CASE_CHANGED` | Eigener Testfall oder Scan-Referenz wurde geändert oder entfernt | Lauf neu planen. |
| `RUN_NOT_STARTABLE` | Lauf fehlt oder kann in diesem Zustand nicht gestartet werden | Laufliste neu laden und bei Bedarf einen neuen Lauf planen. |
| `SEQUENCE_INCONSISTENT` | Gespeicherter Übungsverlauf ist unvollständig oder passt nicht zum Lauf | Lauf neu planen. |
| `SERVER_CHANGED` | Konfigurierter Ollama-Server wurde seit der Planung geändert oder fehlt | Servereinstellung in der KI-Modell-Verwaltung prüfen und den Lauf neu planen. |
| `OLLAMA_VERSION_CHANGED` | Ollama-Version wurde seit der Planung oder während des Laufs geändert | Lauf neu planen. Ollama während eines Laufs nicht aktualisieren. |
| `OLLAMA_UNREACHABLE` | Ollama-Server nicht erreichbar | Ollama-Dienst, Serveradresse und Netzwerk prüfen, dann den Lauf neu planen. |
| `OLLAMA_RESPONSE_INVALID` | Ollama hat eine ungültige oder unvollständige Antwort geliefert | Ollama-Dienst prüfen und den Lauf neu planen. |
| `MODEL_MISSING` | Modell ist auf dem Server nicht installiert | Modell in der KI-Modell-Verwaltung am Server laden und den Lauf neu planen. |
| `MODEL_CHANGED` | Installiertes Modell weicht vom geplanten Stand ab | Lauf neu planen. Modelle während eines Laufs nicht aktualisieren. |
| `MODEL_LOAD_FAILED` | Modell konnte vom Server nicht geladen oder ausgeführt werden | ESAS hat das Modell entladen und den Fall einmal wiederholt. Ollama-Protokoll sowie Grafik- und Arbeitsspeicher prüfen, bei Bedarf ein kleineres Modell oder kleineren Kontext wählen und den Lauf neu planen. |
| `MODEL_UNSUPPORTED` | Modell unterstützt die Aufgabe oder den gewählten Denkmodus nicht | Anderes Modell oder anderen Denkmodus wählen und den Lauf neu planen. |
| `MODEL_NO_ANSWER` | Modell hat im Denkmodus keine Antwort geliefert | Max. Tokens der Aufgabe erhöhen oder den Denkmodus ausschalten und den Lauf neu planen. |
| `FOREIGN_MODEL` | Fremdes oder abweichendes Modell auf dem Benchmark-Server geladen | Andere Programme beenden, die den Ollama-Server nutzen, und den Lauf neu planen. |
| `MODEL_NOT_UNLOADED` | Modell konnte nicht vollständig entladen werden | Ollama-Dienst prüfen. Bei bestehender Sperre muss die Systemadministration die Wiederherstellung prüfen. |
| `TIMEOUT` | Zeitlimit überschritten | Timeout der Aufgabe erhöhen oder ein schnelleres Modell wählen und den Lauf neu planen. |
| `KNOWLEDGE_CHANGED` | Wissensbasis, Embedding-Modell oder Suchgrenzen wurden seit der Planung geändert | Lauf neu planen. Während des Laufs nicht indexieren. |
| `KNOWLEDGE_UNAVAILABLE` | Wissensbasis oder Embedding-Modell nicht verfügbar | Im Adminpanel „Indexierung starten“ ausführen, Embedding-Modell und Server prüfen, dann den Lauf neu planen. |
| `APPLICATION_UNCONFIRMED` | Anwendung oder Rücknahme eines Simulationsschritts nicht bestätigt | Systemadministration muss die Wiederherstellung prüfen. |
| `WORKER_FAILED` | Benchmark-Prozess unerwartet beendet oder nicht erreichbar | Freien Arbeitsspeicher prüfen und den Lauf neu planen. Einzelheiten stehen im Serverlog. |
| `EXECUTION_DISABLED` | Benchmark-Modul oder Ausführung nicht freigegeben | Im Benchmark „Ausführung freigeben“ wählen und den Lauf erneut starten. |
| `NOT_AUTHORIZED` | Administratorrechte nicht mehr bestätigt | Neu anmelden und den Lauf erneut starten. |
| `STAFF_ACTIVE` | Stab oder Demomodus aktiv | Stab beenden oder Demomodus ausschalten und den Lauf erneut starten. |
| `MASTER_LOCKED` | Master-Lock aktiv | Master-Key entsperren und den Lauf erneut starten. |
| `OTHER_OPERATION` | Anderer Vorgang läuft: Simulation, Meldezettel-Scan oder Sicherung | Vorgang abwarten oder beenden und den Lauf erneut starten. |
| `EXTERNAL_ACCESS` | Fremder Datenbankzugriff oder Import aktiv | Offene Datenbankprogramme (psql, pgAdmin) und andere Programme mit Datenbankzugriff schließen, laufenden Import abwarten und den Lauf erneut starten. |
| `OPEN_REQUESTS` | Offene Anfragen oder Hintergrundvorgänge wurden nicht rechtzeitig beendet | ESAS wartet darauf und startet sich bei Bedarf selbst neu. Bleibt der Fehler bestehen, den ESAS-Dienst neu starten und den Lauf erneut starten. |
| `MAINTENANCE_LOCK` | Exklusive Wartungssperre nicht erhalten oder verloren | Andere Wartung abwarten und den Lauf erneut starten. Bleibt die Sperre bestehen, muss die Systemadministration die Wiederherstellung prüfen. |
| `STORAGE_FAILED` | Laufdaten konnten nicht gespeichert oder gelesen werden | Datenbankdienst und freien Speicherplatz prüfen und den Lauf neu planen. |
| `UNKNOWN` | Unbekannter Fehler | Details im Serverlog. |

### 6. Messfenster beenden (Adminpanel)

**Ausführung sperren** wählen und die Sitzungsdauer zurücksetzen. Fetcher, Chatbot und Worker laufen nach dem letzten
Lauf bereits wieder, sofern sie vorher liefen; Whisper bei Bedarf wieder starten. Geladene Produktivmodelle lädt Ollama
bei der nächsten Anfrage selbst nach. Das Modul kann gesperrt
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
