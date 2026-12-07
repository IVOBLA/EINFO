# EINFO3-Notfallwiederherstellung

Bewahren Sie diese Anleitung, ein aktuelles Vollpaket einschließlich Geo und dessen SHA-256-Prüfsumme getrennt vom Stabserver auf. Verwahren Sie den privaten GPG-Recovery-Schlüssel auf einem separaten, geschützten Rechner. Bewahren Sie den passenden Bootstrap separat auf, wenn das Vollpaket als **Recovery eingeschränkt** gekennzeichnet ist.

## Nach Serververlust

1. Stellen Sie einen leeren Ubuntu-24.04-Server bereit. Beschaffen Sie den EINFO-Checkout und den Zugriff auf das Installationsrepository. Bei neueren Paketen steht der benötigte Commit unter `software.gitCommit` in `package-manifest.json`. Der Installer verwendet diesen Stand, wenn er in der Historie des mit `--branch` gewählten Branches liegt. Ältere Pakete ohne Commit verwenden den gewählten Branch und benötigen übereinstimmende Datenbankschemata.
2. Entschlüsseln Sie bei Bedarf das äußere GPG-Archiv auf dem Recovery-Rechner. Prüfen Sie die aufbewahrte SHA-256 gegen das entschlüsselte TAR. Verwenden Sie nur ein vertrauenswürdiges Paket.
3. Extrahieren Sie nach der SHA-256-Prüfung die verschlüsselte Hülle mit `tar -xOf vollpaket.tar ./bootstrap.gpg > bootstrap.gpg` oder verwenden Sie die separat gesicherte Hülle. Entschlüsseln Sie die Hülle auf dem Recovery-Rechner. Stellen Sie den entschlüsselten Bootstrap auf dem Ersatzserver kurzzeitig in einem für Root geschützten Verzeichnis unter `/run` mit Eigentümer Root und Modus 600 bereit.
4. Starten Sie den Installer. Wählen Sie KI, Domain, HTTPS und DDNS entsprechend dem Ersatzserver. Geo- und Hydro-Daten kommen aus dem Vollpaket.

   ```bash
   sudo bash script/deploy.sh --fullsetup --ohne-ki \
     --recovery-package /pfad/vollpaket.tar \
     --recovery-bootstrap /run/einfo-transfer/bootstrap.json \
     --recovery-sha256 PRUEFSUMME \
     --domain einsatz.example.org
   ```

5. Entfernen Sie die bereitgestellte Klartextdatei unter `/run` nach erfolgreichem Abschluss. Die für den Betrieb benötigte Konfiguration liegt root-geschützt unter `/etc/einfo/database`. Die Sicherung und die verschlüsselte Hülle bleiben erhalten.
6. Melden Sie sich mit dem wiederhergestellten Konto neu an. Prüfen Sie Rollen, Geschäftsbuchnummern, Einsätze, Journale, Anhänge und Lagekarte. Richten Sie beim externen Sicherungsziel die SSH-Identität wieder ein, bestätigen Sie den Hostschlüssel anhand eines unabhängig erhaltenen Fingerabdrucks und importieren Sie bei aktivierter GPG-Option den öffentlichen Empfängerschlüssel. Führen Sie den Verbindungstest durch.

## Unterbrechung

Der Installer schreibt die erreichte Phase in `/var/lib/einfo-recovery/progress.log`. Wiederholen Sie den Aufruf mit demselben Paket und Bootstrap. Existiert `server/data/conf/postgres-restore-recovery.json`, bleiben die Dienste gesperrt. Prüfen Sie dann die protokollierten Phasen und Datenbank-OIDs vor einem weiteren Versuch anhand der [Anleitung zur PostgreSQL-Rücksicherung](postgresql-full-restore.md).
