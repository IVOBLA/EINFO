# Wiederanlauf nach einem unterbrochenen Benchmark

Die Befehle gelten für die lokale Ubuntu-Installation mit dem optionalen Modul. Sie sind für die Systemadministration bestimmt. Eine Wiederherstellung startet weder Dienste noch einen Modelllauf.

1. Stab heruntergefahren lassen. Prüfen, ob ein regulärer Abschluss oder Abbruch noch möglich ist. Bei laufender Verarbeitung die Wiederherstellung nicht starten.
2. ESAS-Server, WMS und Chatbot müssen gestoppt sein. Kein Import, Restore, Backup oder anderer Datenbankzugriff darf laufen. Im Installationsverzeichnis den aktuellen Wartungsvorgang prüfen.

   ```bash
   sudo bash modules/ki-benchmark/install.sh inspect
   ```

3. Lauf-ID (`runId`), Erwerbskennung (`leaseId`), Laufstatus und letzten bestätigten Schritt prüfen. Bei `"marker":null` liegt keine offene Wartung vor. Falls nur eine Teilsperre vorliegt, bricht die Prüfung ab. Keine Sperrzeile manuell löschen.
4. Bei einem unterbrochenen Modelllauf alle betroffenen Ollama-Server anhand des Laufplans zuordnen. Der Prüfzugriff liest nur `/api/ps`. Er entlädt und löscht keine Modelle. Alle Server müssen erreichbar sein und einen leeren Modellspeicher melden. Nur ausdrücklich freigegebene Adressen ohne Zugangsdaten angeben. Das Beispiel gilt für einen lokalen Standardserver. Die Platzhalter durch die Kennungen aus Schritt 3 ersetzen.

   ```bash
   sudo bash modules/ki-benchmark/install.sh recover LAUF-ID ERWERBS-ID http://127.0.0.1:11434
   ```

   Bei mehreren Servern die weiteren Basisadressen als einzelne Argumente anhängen. Der Befehl vergleicht sie vor dem ersten Zugriff mit den Serverprüfsummen des Plans. Für einen noch nicht gestarteten Lauf sind keine Adressen erforderlich.
5. Nur nach `"recovered":true` und erfolgreichem Befehlsende erneut mit `inspect` prüfen. Unterbrochene Läufe werden als abgebrochen gekennzeichnet. Die bisherigen Ergebnisse bleiben erhalten. Ein bereits abgeschlossener oder noch wartender Lauf behält seinen Status. Dienste erst nach bestätigter Freigabe über die bestehende Betriebsführung starten.

## Wenn die Prüfung abbricht

Die Wiederherstellung prüft die ursprüngliche Installation, die drei Datenbanksperren, den Stabsstatus, offene oder vorbereitete Transaktionen, die gespeicherten Ergebnisse sowie den Inhalt der geschützten Tabellen. Ein nicht erreichbarer Server oder eine abweichende Prüfsumme gilt als ungeklärt. Bei einer Teilfreigabe bleibt die ursprüngliche Kennung maßgeblich. Den Grund beheben und mit derselben Kennung neu prüfen. Bei Datenabweichungen den Zustand sichern und fachlich prüfen lassen. Der Befehl führt keinen pauschalen Restore aus.

Die Prüfsummen erfassen die 44 operativen Core-Tabellen, 26 Config-Tabellen und drei lokalen Geo-Tabellen. Importierte Referenzschichten schützt die Verbindungssperre der eigenen Importrolle. Externe Dateien, Ausgaben an Drittsysteme und fremde privilegierte Datenbankadministratoren sind durch diese Prüfsummen nicht abgedeckt.
