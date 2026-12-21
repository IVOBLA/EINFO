# NUC-Prüfpaket für die 100-Schritte-Hochwasserübung

## Geltungsbereich

Die Installation lässt die Ausführung gesperrt. Dieses Paket erteilt keine Freigabe und ändert weder SQL-Berechtigungen noch Modellparameter. Die Offline-Prüfung benötigt nur Node.js 22 und die Dateien `targetEvidence.mjs`, `metrics.mjs` und `longExercise.mjs` aus demselben Stand. Für die eigentliche Übung ist das vollständige optionale ESAS-Modul erforderlich. Die nachfolgenden Laufschritte gelten erst nach Freigabe der Ausführung mit `sudo bash modules/ki-benchmark/install.sh enable` im Wartungsfenster. Nach dem Messfenster wird sie mit `sudo bash modules/ki-benchmark/install.sh disable` wieder gesperrt. Beide Befehle protokollieren Zeitpunkt, Systembenutzer und Rechner. Keine SQL-Einstellungen von Hand ändern.

Die Übung prüft Simulationsschritte im normalen Modus. Sie ersetzt weder die Prüfung der experimentellen Simulation noch die Abnahme von Chat, Lageanalyse, Zusammenfassungen, Wissenssuche und Scan. Keine Lasttests auf dem Stabsserver.

## Laufende Prozesse prüfen

Vor Beginn den Fetcher einschließlich Einzelabrufen, Chatbot, Worker und den Aufbau des Wissensindex vollständig beenden. ESAS verfolgt eigene gestartete Prozesse bis zum Schließen. Nach einem Serverneustart sind verwaiste Prozesse sowie weitere Instanzen und eigenständige Dienste separat auf dem Zielgerät zu prüfen. Bei unklarer Zuordnung keine Freigabe erteilen. Eine bereits versandte Stoppanforderung bestätigt noch keinen Stillstand.

## Vorbereitung und Herkunft

1. Freigegebenes Wartungsfenster, verantwortliche Personen, Datum, PR, tatsächlich eingesetzten Commit, ESAS-Version und den geplanten Modellserver dokumentieren. Eine Bearbeitung oder Aktualisierung zwischen Beginn und Abschluss macht einen neuen Vergleich erforderlich.
2. Auf dem NUC im Installationsverzeichnis ein privates Verzeichnis außerhalb der Installation für die Nachweise anlegen. Den Verzeichnispfad für spätere Schritte aufheben. Das Inventar läuft ohne Administratorrechte. Keine Kennwörter, Cookies oder operativen Inhalte ergänzen.

   ```bash
   umask 077
   nachweise=$(mktemp -d "$HOME/ESAS-Nachweis.XXXXXXXX")
   printf '%s\n' "$nachweise"
   node modules/ki-benchmark/targetEvidence.mjs inventory > "$nachweise/vorher.json"
   ```

3. CPU, RAM, GPU, VRAM, Treiber und Softwarestand gegen den Zielrechner prüfen. Ein fehlender Wert bleibt offen. Bei getrenntem Ollama-Rechner dessen Hardware separat erheben. Ein lokales Inventar beschreibt ausschließlich den Rechner zum Abfragezeitpunkt. Für die Freigabe zusätzlich die tatsächliche Modellversion, den Digest, die Quantisierung, das gespeicherte Profil und die Promptversion festhalten.
4. Eine reguläre Sicherung und den letzten geprüften Wiederherstellungsnachweis kontrollieren. Ausgangszustand mit geschützten internen Nachweisen festhalten. Dazu gehören aktiver Arbeitsbereich, Anzahl und Nummernkreise der Einsätze und Meldungen, Aufgaben, Journale, Konfiguration, lokales Wissen und ausstehende externe Ausgaben. Keine Rohdaten in einen öffentlichen Bericht übernehmen.

## Übung im Adminpanel

1. Stab und Demo beenden. Im geplanten Arbeitsbereich bleiben. Externe Schreiber, Import, Fetcher, Chatbot, Worker und laufende Indexierung stoppen. Sicherung, Scan, Druck und weitere Änderungen müssen abgeschlossen sein. Prüfen, dass nur die erforderlichen Modellserver bereitstehen und keine anderen Modellläufe aktiv sind. Bei unklarer Prozesslage nicht starten.
2. Mit gültiger Admin-Sitzung und entsperrtem Master-Key unter KI-Modell-Verwaltung den Modellbenchmark öffnen. Bei fehlender Steuerung die Prüfung abbrechen. Der Schalter für Katalog und Ergebnisse ersetzt keine Ausführungsfreigabe.
3. Das konfigurierte Modell für Simulationsschritte und zunächst eine Wiederholung wählen. Für den Vergleich „Server abrufen“ wählen, unter „Modellserver“ die installierten Modelle prüfen und die Kandidaten markieren. Nach einem Serverwechsel bleiben bereits markierte Modelle ausgewählt. Die angezeigte Dateigröße entspricht nicht dem tatsächlichen Grafikspeicherbedarf. Mit „Lauf planen“ die Planung anfordern und die Lauf-ID sowie die erwartete Schrittzahl aufzeichnen. Jedes Modell benötigt je Wiederholung genau 100 Schritte.
4. „Starten“ bestätigen und den Status beobachten. Die Annahme der Anfrage bestätigt noch keinen erfolgreichen Start. Die Ansicht geöffnet lassen. Während der Wartung verlängern Status und Steuerung die Sitzung nicht. Ist die verbleibende Sitzungsdauer unzureichend, die Übung rechtzeitig pausieren und die Freigabe abwarten. Dieselbe Lauf-ID später mit „Fortsetzen“ weiterführen.
5. Bei unklarer Sperrlage, unerwarteten externen Ausgaben oder Störungen kontrolliert abbrechen. Keinen weiteren Lauf beginnen. Bei zurückgebliebener Sperre gilt [Wiederanlauf](RECOVERY.md). Keine Sperre von Hand entfernen. Abgebrochene Läufe liefern keine vollständige Messung.
6. Nach regulärem Abschluss die Freigabe aller Sperren und die Entladung der Modelle prüfen. Ausgangszustand und externe Ausgaben erneut vergleichen. Differenzen vor weiterer Nutzung klären. PDF, CSV und JSON derselben Lauf-ID geschützt ablegen.

## Offline-Auswertung

Den tatsächlichen Dateinamen des unveränderten JSON-Exports einsetzen. Die Ausgabe in eine neue Datei schreiben.

```bash
node modules/ki-benchmark/targetEvidence.mjs inventory > "$nachweise/nachher.json"
node modules/ki-benchmark/targetEvidence.mjs verify "$nachweise/ki-benchmark-LAUF-ID.json" > "$nachweise/pruefung.json"
```

| Rückgabewert | Bedeutung |
|---|---|
| 0 | Reihenfolge, Versionskonstanz und technische Pflichtnachweise im Export sind vollständig. |
| 1 | Datei, Abschluss, Laufumfang, Reihenfolge oder Versionszuordnung nicht prüfbar. |
| 2 | Der Bericht nennt die betroffenen Schritte und fehlenden technischen Nachweise unter `failed`. |

Je Modell, Profil und Wiederholung stehen Messanzahl, Median und 95. Perzentil getrennt im Bericht. Die Laufzeiten sind Millisekunden. Werte für RAM und VRAM sind Byte. Sensorwerte beziehen sich auf die Maxima je Fall. Bei fehlenden Messungen steht die Anzahl auf null und die Perzentile bleiben leer. Die Wiederholungen beginnen mit Index 0. Die Prüfsumme identifiziert die untersuchte Datei. Sie bestätigt weder Herkunft noch Echtheit. Der Bericht erteilt keine Modellfreigabe.

## Abnahmeprotokoll je Modell

| Prüffeld | Einzutragender Nachweis |
|---|---|
| Herkunft | Lauf-ID, unveränderter Export, SHA-256, PR und Commit, Katalog, Datum, Verantwortliche |
| Zielsystem | Vorher-/Nachher-Inventar, tatsächlicher Ollama-Rechner, Treiber, Modell und Profil |
| Ausführung | Soll-/Ist-Schritte, Fehler je Schritt, fehlende Messwerte, Pause und Fortsetzung |
| Sicherheit | SQL-Rücknahmen, Datenvergleich, keine externe Weitergabe, Sperren frei, Modelle entladen |
| Fachprüfung | Rückfragen, Zuständigkeiten, kritische Fakten, Verlauf, unbelegte Angaben, Prüfer und Datum |
| Entscheidung | Offene Punkte, begründete Empfehlung oder Ablehnung, gesonderte Freigabe und Rückfallplan |

Mock-Läufe getrennt ablegen. Die Felder `originVerified` und `modelApproval` bleiben im technischen Bericht immer falsch. Die Fachprüfung und Bestätigung der echten Hardware erfolgen separat. Ohne belastbare Nachweise bleiben die produktiven Einstellungen unverändert.
