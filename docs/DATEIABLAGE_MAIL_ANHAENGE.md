# Dateiablage und Mail-Anhänge

- Dateien (keine Ordner) innerhalb der geöffneten Liste auf einen beschreibbaren Unterordner ziehen. Bestätigung weist auf neue Zugriffsrechte hin. Vorhandene Dateien werden nicht überschrieben; Ersteller oder Stabsleitung/Admin und Schreibrecht an Quelle/Ziel erforderlich. Datei-Metadaten bleiben erhalten.
- E-Mail: Anhänge vom PC (mehrere Dateien) oder aus der serverseitigen Dateiablage auswählen, vor dem Absenden entfernen. Aus Dateiablage: Datei markieren und Briefsymbol anklicken; Postfach öffnet Entwurf. Keine automatische Zustellung.
- Grenze: 10 Dateien, insgesamt 15 MiB Rohdaten pro Mail. SMTP-Server kann wegen MIME-Overhead kleinere Grenzen haben. Bestehende JSON-Sende-API bleibt kompatibel.
- Dateiablage-Rechte werden beim Absenden serverseitig geprüft. Anhänge werden als unveränderliche Kopie im mailbox/<Rolle>/outgoing-attachments/<ID> gespeichert und in der bestehenden ESAS-Dateisicherung berücksichtigt. Auch Meldestellen-Mails, die auf Bestätigung warten, verwenden diese Kopie. Bestehende IMAP-Anhänge bleiben im bisherigen Speicher.
- Anhänge werden in der gesendeten Nachricht angezeigt und beim bestehenden Protokoll-Export als Namen erfasst.
- Regressionstests für Verschieben und bestätigungspflichtigen Mailversand. HTTP-Multipart-/Browser-/SMTP-Integration und Restore gesondert testen. Kein echter Mailversand im Test.
