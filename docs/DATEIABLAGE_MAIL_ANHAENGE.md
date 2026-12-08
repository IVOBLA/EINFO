# Dateiablage und Mail-Anhänge

- Dateien (keine Ordner) innerhalb der geöffneten Liste auf einen beschreibbaren Unterordner ziehen. Bestätigung weist auf neue Zugriffsrechte hin. Vorhandene Dateien werden nicht überschrieben; Ersteller oder Stabsleitung/Admin und Schreibrecht an Quelle/Ziel erforderlich. Datei-Metadaten bleiben erhalten.
- E-Mail: Anhänge vom PC (mehrere Dateien) oder aus der serverseitigen Dateiablage auswählen, vor dem Absenden entfernen. Aus Dateiablage: Datei markieren und Briefsymbol anklicken; Postfach öffnet Entwurf. Keine automatische Zustellung.
- Grenze: 10 Dateien, insgesamt 15 MiB Rohdaten pro Mail. SMTP-Server kann wegen MIME-Overhead kleinere Grenzen haben. Bestehende JSON-Sende-API bleibt kompatibel.
- Dateiablage-Rechte werden beim Absenden serverseitig geprüft. Core speichert Nachricht, Abrufstand, Warteschlange und Anhänge. Auch Meldestellen-Mails, die auf Bestätigung warten, verwenden diese Kopie. Config enthält die Mail-Einstellungen und verschlüsselte Zugangsdaten.
- „In Ablage“ erzeugt eine eigenständige Dateikopie mit den Zugriffsrechten des Zielordners. Das Löschen der Mail entfernt diese Kopie und bereits angelegte Protokolleinträge nicht.
- Bei verifiziert inaktivem Stab enthält die Core-Sicherung auch die Anhangsdaten. Bei aktivem oder unbekanntem Status bleiben MIME-Rohmails, Mail-Anhänge und die aus Mails übernommenen Dateikopien aus der Sicherung. Ein Stabsstart vor Abschluss führt zu einer neuen Core-Sicherung ohne diese Daten.
- Auch große eingebettete Bilder (`data:`-URLs) werden vor der Begrenzung des Core-Nachrichtentexts abgespalten. Bei der Sicherung ohne Mail-Anhänge sind ihre Bilddaten daher ebenfalls ausgeschlossen; Text und Metadaten bleiben erhalten.
- Nach einer Rücksicherung ohne Anhangsdaten bleiben Nachrichten, Abrufstand und Warteschlange nutzbar. Fehlende Anhänge werden als nicht verfügbar angezeigt. Für die Mail-Einstellungen ist die passende Config-Sicherung erforderlich.
