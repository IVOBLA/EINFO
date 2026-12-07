# ESAS – Was ist neu seit Version 1.4

07.12.2026 · BFKDO Feldkirchen

Diese Übersicht fasst alle Neuerungen und Verbesserungen zusammen, die nach dem Übungslauf mit ESAS v1.4
(17.–20.11.2026) umgesetzt wurden. Viele Punkte gehen direkt auf Rückmeldungen und Fehlerbilder aus diesem
Übungslauf und aus den Tests am Testsystem zurück.

**Dokumentationsstichtag:** 07.12.2026. **Softwarestand:** `main` nach PR #959 (Commit 6e942aa), Versionskennung
ESASV1.8 und Folgestand, Datenbankschema Core v22 · Config v34 · Geo v1. **Vergleichsbasis:** Stand des Übungslaufs
(ESAS v1.4, vor PR #788). Die vollständige Zuordnung aller Änderungen zu Pull Requests und Handbüchern steht in
`docs/AENDERUNGEN_SEIT_V1_4.md`.

**Lesehilfe:** *Neu* = neue Funktion · *Geändert* = geänderter Bedienablauf · *Behoben* = Fehlerkorrektur mit
praktischer Auswirkung · *Technisch* = Änderung im Hintergrund ohne neue Bedienung.

## 1. Auf einen Blick

* **Einsatzboard:** freie Bereiche als dritte Kachelart, ganze Feuerwehren per Drag & Drop zuordnen, Umschalter
  Stab/BAWZ, Kachelposition auf der Karte verschieben, Summen je Abschnitt
* **Einsatzboard unabhängig vom Stab:** Board, Lagekarte und Import laufen auch nach „Einsatz beenden“ weiter
* **Protokoll:** sortierbare Übersicht, keine doppelten Meldungen, Korrektur durch die Meldestelle bis zum ersten
  Druck, Betreff und Anmerkungen für das Geschäftsbuch, interne Meldungen
* **Neu: Protokolle (Button P):** Geschäftsbuch nach E-31, Einsatztagebuch (S3) mit Vorschlagseingang,
  Meldungshistorie – jeweils als CSV und Excel
* **Spracheingabe und Textunterstützung:** Diktat, Audiodateien, Textbausteine, österreichische Wortvorschläge
* **Neu:** E-Mail-Postfach je Stabsstelle (@), Dateiablage (D), automatische Mail-Auswertung mit Auswerteregeln
* **Wetter und Pegel:** Warnungen im Stab, Wetter an der Einsatzstelle, Messstationen, Pegel mit Abfluss und Trend,
  ETB-Vorschläge aus Wetter- und Pegellage
* **Adminpanel:** neu gegliedert, Hilfe zu jedem Bedienelement und ausführliche Abschnittshilfen
* **Datenbank:** PostgreSQL/PostGIS mit den drei Datenbanken Core, Config und Geo
* **Sicherung:** getrennte interne und externe Zeitpläne, externer Sicherungsassistent mit optionaler
  GPG-Verschlüsselung, Notfallwiederherstellung auf neuem Server
* **Installation:** `deploy.sh --fullsetup` mit Bundeslandauswahl, optionaler DDNS-Einrichtung und fail2ban

## 2. Einsatzboard und Einsatzstellenverwaltung

### Drei Kachelarten

* *Neu:* Beim Anlegen (**+**) wählen Sie die **Kachelart**: **Einsatz**, **Abschnitt** oder **Freier Bereich**.
  Freie Bereiche (z. B. Bereitstellungsraum) haben eine frei wählbare Bezeichnung, Farbe, Standort und Notiz und
  können einem Abschnitt zugeordnet werden.
* Freie Bereiche werden in Statusseite, Lagekarte und A4-Ausdruck gekennzeichnet und im Spaltenkopf eigens
  gezählt.
* *Behoben:* Eine Kachel ohne Titel wird nicht mehr stillschweigend verworfen; ESAS weist auf das fehlende Feld hin.

### Ansicht Stab / BAWZ

* *Neu:* Ein Umschalter links neben der Abschnittsauswahl wechselt zwischen **Stab** (nur Abschnitts- und freie
  Bereichskacheln) und **BAWZ** (alle Kacheln, bisherige Ansicht). Die Wahl wird im Browser gemerkt.
* Zähler, Suche, Lagekarte, PDF und Import bleiben in beiden Ansichten vollständig.

### Position, Summen und Hinweiston

* *Neu:* Markierungen aller Kachelarten lassen sich mit Bearbeitungsrecht in der Karte der Einsatz-Info an den
  tatsächlichen Standort ziehen; die Änderung wird gespeichert und protokolliert.
* *Neu:* Abschnittskacheln zeigen Fahrzeuge und Mannschaft aus direkt zugewiesenen Ressourcen und allen zugeordneten
  Einsätzen und freien Bereichen. Die Gesamtstärke eines aktiven Abschnitts kann von Hand angepasst werden.
* *Geändert:* Der Hinweiston kommt nur noch für neue Einsätze, die nicht vom angemeldeten Benutzer selbst angelegt
  oder sofort importiert wurden – nicht bei jedem Aktualisieren und nicht für bereits importierte Einsätze.
* *Geändert:* Die Schaltfläche **Log (CSV)** im Kopfbereich ist entfallen; die Journale stehen unter **Protokolle**.

### Einsatzboard unabhängig vom Stab

* *Geändert:* Einsatzboard, Lagekarte und Fetcher/Import laufen auch nach **Einsatz beenden** weiter. Gesperrt
  bleiben dann Einsatztagebuch, Geschäftsbuch, Aufgaben und Dateiablage, bis ein Initialsetup oder ein neues
  **Stab hochfahren** erfolgt. Die Meldung nach Stabsende nennt diesen Weg.
* *Geändert:* **Board zurücksetzen** (Adminpanel) löscht alle Einsatzdaten des Boards endgültig – wie nach einer
  Neuinstallation. Einsatztagebuch und Geschäftsbuch bleiben erhalten.

## 3. Fahrzeuge, Feuerwehren und Mannschaften

* *Neu:* Alle regulären Fahrzeuge einer Feuerwehr lassen sich gemeinsam per Drag & Drop einer Einsatzstelle
  zuordnen; einzelne Fahrzeuge können danach weiter verschoben werden.
* *Geändert:* Fahrzeugbezeichnungen in den Stammdaten wurden an die GPS-Bezeichnungen angeglichen. Fahrzeugstammdaten
  (ID, Bezeichnung, Feuerwehr, Mannschaftsstärke) pflegt der Administrator im Adminpanel.
* *Geändert:* Fahrzeuge ohne GPS-, manuelle oder Zuordnungsposition werden in Karte und Lagekarte nicht angezeigt.
* *Behoben:* Eine neue Alarmierung setzt eine Gruppe wieder auf „alarmiert“, auch wenn sie vorher auf „nicht
  alarmiert“ stand.
* *Geändert:* Initialsetup bzw. Stab hochfahren entfernen manuell gesetzte Fahrzeugpositionen; Gruppenstandorte
  bleiben unverändert.

## 4. Aufgabenboard

* *Behoben:* Der Dialog „Aufgabe anlegen“ verliert keine Eingaben mehr, wenn die Seite langsam lädt.
* *Behoben:* Gleichzeitige Änderungen mehrerer Stellen am Aufgabenboard gehen nicht mehr verloren.
* *Geändert:* Das Ziehen einer Aufgabe nach **Erledigt** gilt wie eine Statusänderung als Abschluss (auch für das
  Einsatztagebuch). Reines Umsortieren erzeugt keinen Abschluss.
* *Neu:* Aufgabenereignisse können je nach Regelwerk als Vorschlag oder automatisch ins Einsatztagebuch übernommen
  werden.
* *Geändert:* Nach **Einsatz beenden** sind Aufgaben bis zum nächsten Stabsbeginn gesperrt.
* Wetterwarnungen werden auch im Aufgabenboard angezeigt (siehe Kapitel 8).

## 5. Meldestelle und Protokoll

### Übersicht

* *Neu:* Jede Spalte der Meldungsübersicht ist per Klick auf den Spaltenkopf sortierbar; die Sortierung bleibt im
  Browser gespeichert, **Standardsortierung** stellt „Nr. absteigend“ her. Priorisierte Meldungen stehen nur bis zur
  Erledigung oben.
* *Behoben:* Der Filter **Offen/Alle** wirkt zuverlässig auch zusammen mit dem Rollenfilter.
* *Behoben:* Die Übersicht zeigt nicht mehr zeitweise „0 Einträge“; Protokollnummern werden eindeutig vergeben, auch
  wenn Stellen, Simulation und Mail-Eingang gleichzeitig Meldungen anlegen.

### Keine doppelten Meldungen

* *Behoben:* Ein Speichervorgang kann nur einmal ausgelöst werden (Maus oder Strg+S). Wird nach einem Fehler erneut
  gespeichert, erkennt ESAS die bereits angelegte Meldung.
* *Neu:* Eine inhaltlich gleiche Meldung innerhalb von 10 Minuten (gleiche Richtung, Typ, An/Von, Text) führt zu
  einer Rückfrage.

### Bearbeitung und Bestätigung

* *Geändert:* Die Meldestelle kann Datum, Zeit, Typ, An/Von, Kanal, Richtung und Information bearbeiten, solange die
  Meldung nicht gedruckt, nicht erledigt und nicht vom LtStb bestätigt ist. Wartet eine Meldung auf die Bestätigung,
  ist nur der Druck gesperrt. Die Priorität bleibt LtStb bzw. S3 vorbehalten.
* *Neu:* Richtung **intern** für stabsinterne Meldungen; **Betreff** und **Anmerkungen/Auszeichnung** werden für das
  Geschäftsbuch erfasst.
* *Neu:* Beim **Stab hochfahren** wird die **Dienststelle (Geschäftsbuch)** erfasst.
* *Neu:* Schaltfläche **Ins ETB übernehmen** im Meldungsformular und in der Einsatz-Info übernimmt eine Meldung (über ihre GZ) bzw. eine Einsatzstelle gezielt ins Einsatztagebuch.

### Druck

* *Neu:* Die Anzahl der Ausdrucke ist im Adminpanel automatisch (je Empfänger + Archiv) oder fix einstellbar; der
  Blattaufbau bleibt unverändert.
* *Behoben:* Das Drucken eines leeren Meldeformulars funktioniert wieder – auch direkt im Adminpanel, ohne
  Protokolleintrag.
* Direkt von einer Stabsstelle per E-Mail kommunizierte Meldungen tragen „Durch <Stelle> direkt kommuniziert“
  (mit Datum/Uhrzeit) statt einer LtStb-Bestätigung.

## 6. Geschäftsbuch und Einsatztagebuch

* *Neu:* Eigener Schirm **Protokolle** (Button **P**, Recht „protokolle“): Geschäftsbuch, Einsatztagebuch und
  Meldungshistorie jeweils als **CSV** und echte **Excel-Datei**. Jede Karte zeigt den tatsächlichen Zeitraum der
  enthaltenen Einträge.
* *Neu:* **Geschäftsbuch** nach ÖBFV Info E-31 / SKKM-Richtlinie mit GZ, Datum/Uhrzeit, Ein/Aus, Absender/Adressat,
  Betreff und Anmerkungen sowie Dienststelle und Ereignis.
* *Neu:* **Einsatztagebuch (ETB, S3)** als eigenständige Chronologie mit eigenem Nummernkreis je Ereignis: Einträge
  erfassen und bearbeiten (Verlauf bleibt nachvollziehbar), Anhänge (bis 20 Dateien/200 MB je Upload, abgelegt im
  Ordner `ETB` der Dateiablage), Spracheingabe und Textbausteine, deutscher Kalender.
* *Neu:* **Vorschlagseingang:** Ereignisse aus Meldungen, Einsatzstellen, Aufgaben, Wetter und Pegel erscheinen je
  nach Regelwerk als Vorschlag. S3 übernimmt, ergänzt oder verwirft mit **Nicht relevant**.
* *Neu:* Stabsbeginn und -ende werden automatisch und unveränderlich eingetragen; jeder Eintrag führt einen
  verbindlichen Absender.
* *Technisch:* Mit jeder Core-Sicherung werden Einsatztagebuch und Geschäftsbuch als CSV und Excel mitgesichert und
  auch extern übertragen.

## 7. Lagekarte

* *Neu:* Einsätze, Abschnitte, freie Bereiche und Fahrzeuge aus ESAS erscheinen als Ebenen; beim Überfahren der
  Markierungen werden Informationen angezeigt.
* *Neu:* Das ESAS-Bedienfeld ist minimierbar und verschiebbar; Einsätze und Fahrzeuge sind einzeln ein- und
  ausblendbar.
* *Neu:* Die Lagekarte springt beim Öffnen automatisch auf das Einsatzgebiet (Startansicht im Adminpanel).
* *Neu:* Automatische Sicherung alle 5 Minuten im Format „Lagekarte“ ohne sichtbaren Export-Dialog, Download der
  letzten Sicherung, Ebene **Einzugsgebiete** mit Gewässerzuordnung.
* *Behoben:* Markierungen lagen in der WMS-Projektion rund 21 km zu weit südlich.

## 8. Wetterwarnungen und Pegeldaten

* *Neu:* Wetterwarnungen im Gebiet als Symbol im Einsatz- und Aufgabenboard; neue oder höhere Warnungen blinken und
  lösen einmal einen Ton aus.
* *Neu:* **Wetter an der Einsatzstelle** in der Einsatz-Info (aktuell, nächste 3 h, nächste 48 h).
* *Neu:* Wetterebenen in der Lagekarte: Warnungen, Wetter-Raster, Messstationen (TAWES).
* *Neu:* **Pegel** an Flüssen und Seen mit Abfluss in m³/s, Trend und Wasserführung (HQ1–HQ100) in Lagekarte und
  KI.
* *Neu:* Datenquellen für Wetter und Pegel sind umschaltbar (anderes Bundesland, anderer Dienst); Standard ist
  Kärnten. Ein Ausfall des Nowcasts wird erkannt und für 3 h aus der Prognose ersetzt.
* *Neu:* Wetter- und Pegellage erzeugen während des aktiven Stabs ETB-Vorschläge nach einstellbaren Regeln
  (Adminpanel → ETB-Regelwerk).
* Hinweis: Pegel- und Wetterwerte sind Messwerte bzw. Prognosen der Dienste – keine Abflussprognose.

## 9. E-Mail-Postfächer und automatische Mail-Verarbeitung

* *Neu:* E-Mail-Postfach je Stabsstelle (Button **@**): Eingang und Gesendet, Lesen, Antworten, neue E-Mail, Suche,
  Löschen. Jede Stelle sieht ihr Postfach, LtStb und LtStbStv sehen alle.
* *Neu:* Empfänger aus **Kontakte**, Editor mit Formatierung, Mailvorlage (Signatur) je Stabsstelle, Textbausteine
  und Spracheingabe.
* *Neu:* Anhänge vom PC oder aus der Dateiablage (bis 10 Dateien/15 MiB); empfangene Anhänge herunterladen oder in
  die Dateiablage übernehmen.
* *Neu:* Mails beim Senden oder Empfangen per Schalter ins Protokoll übernehmen; Antworten auf protokollierte Mails
  werden automatisch als eingehende Meldung mit Verweis angelegt.
* *Behoben:* Der automatische Protokolleintrag für Antworten auf protokollierte Mails scheiterte mit
  „UNAUTHORIZED“, weil ein Teil-Router die interne Anmeldung des Postfach-Dienstes zurücksetzte. Nach
  „Einsatz beenden“ wird eine solche Antwort weiterhin bewusst nicht ins Geschäftsbuch übernommen.
* *Neu:* Für die Meldestelle ist einstellbar, dass Mails erst nach Bestätigung durch den LtStb versendet werden.
* *Neu:* **Automatische Mail-Auswertung** eines separaten Eingangspostfachs (lokaler Ordner, IMAP, POP3): Eine Mail
  ist relevant, wenn der Absender erlaubt ist und die Gewichte der zutreffenden **Auswerteregeln** zusammen die
  **Mindestpunktzahl** (Standard 1) erreichen; bei leerer Regelliste genügt ein erlaubter Absender. Relevante Mails
  werden als eingehende Meldung übernommen und auf Wetterwarnungen geprüft.
* *Technisch:* Abrufe ohne neue Mail werden nur noch kompakt protokolliert.

## 10. Dateiablage

* *Neu:* Zentrale Dateiablage (Button **D**) im Stil des Windows-Explorers: Zurück/Vor, Ebene höher, Adresszeile,
  Detailliste, Sortieren, Ordner anlegen, Hochladen (bis 200 MB je Datei), Herunterladen, Umbenennen, Löschen,
  Vorschau für PDF und Bilder.
* *Neu:* Freigabe je Ordner und Rolle: kein Zugriff, Lesen, Schreiben; Unterordner erben. Die anlegende Stelle hat
  in ihrem Ordner immer Lesen und Schreiben, der LtStb sieht alles.
* *Neu:* Dateien per Drag & Drop in einen beschreibbaren Unterordner verschieben; Ordner mit einem Klick bzw.
  Fingertipp öffnen.
* *Neu:* Ordner `ETB` mit den Anhängen des Einsatztagebuchs (Eigentümer S3).
* *Geändert:* Nach **Einsatz beenden** ist die Dateiablage bis zum nächsten Stabsbeginn gesperrt.

## 11. Kontakte

* *Geändert:* „Unmaskierte/Maskierte Rollen“ wurde durch **Sichtbar für** ersetzt (Standard: für alle sichtbar).
* *Neu:* Export als CSV (Excel) oder JSON; Import durch den Administrator mit Abgleich über Name + Organisation und
  Konfliktanzeige.
* *Geändert:* Die Auswahllisten Funktion und Organisation zeigen nur tatsächlich verwendete Werte; ein nicht mehr
  verwendeter Filter wird zurückgesetzt.
* *Neu:* Kontakte stehen im Postfach als Empfänger zur Auswahl und sind auch im Adminpanel verwaltbar.

## 12. Spracheingabe und Textunterstützung

* *Neu:* Mikrofon-Button im Feld **Information/Auftrag** (Meldestelle, ETB, Mail); bei Browser-Erkennung erscheint
  der Text live. Pegelanzeige und Mikrofonauswahl (Zahnrad).
* *Neu:* Zwei Erkennungswege – Browser (nur lokal) oder Whisper am ESAS-Server; Freigabe je Rolle im Adminpanel.
* *Neu:* **Audiodatei** (Funk-Mitschnitt, Sprachmemo) per Button oder Drag & Drop in Text umwandeln – auch für die
  Meldestelle. Das Ergebnis wird nur als Text zum Übernehmen angeboten.
* *Neu:* Textbausteine (Kürzel → Langtext), Wortvorschläge aus einer österreichischen Wortliste (ab 3 Buchstaben,
  bis zu 6 Vorschläge) und Rechtschreibprüfung – alles im Adminpanel schaltbar.
* *Behoben:* Android/Chrome ohne lokales Deutsch-Modell wird sauber erkannt; typische Whisper-Phantomtexte werden
  verworfen.
* Hinweis: Das Mikrofon funktioniert nur, wenn ESAS über https:// aufgerufen wird.

## 13. Adminpanel

* *Geändert:* Neun Bereiche mit Navigation links; je Bereich genau ein **Speichern** und **Abbrechen**,
  ungespeicherte Änderungen sind markiert, beim Verlassen kommt eine Rückfrage.
* *Geändert:* Alle Abschnitte sind ein- und ausklappbar und beim Öffnen eines Bereichs eingeklappt;
  **Alle aufklappen/einklappen**; die Sprungnavigation öffnet das Ziel. Ausnahme: „Master entsperren“ bei aktivem
  Master-Lock.
* *Neu:* **Hoverhelp für jedes Bedienelement** (Maus, Tastatur mit F1, langes Drücken am Touchscreen) und
  ausführliche Hilfe zu jedem Abschnitt über **?** in der Kopfzeile.
* *Neu:* Einstellungen u. a. für Sitzungen, Einsatzparameter, Stammdaten (Fahrzeuge, Einsatzarten, Standorte,
  Wetter-Kategorien), Druckanzahl, ETB-Regelwerk, Postfächer, Auswerteregeln, Spracheingabe, Texteingabe,
  KI-Kontextparameter, Websuche, Wetter, Pegel und Lagekarte.
* *Neu:* Rolleneigenschaft **Anzeige** für Lagebildschirme: keine automatische Abmeldung nach Inaktivität (nur für
  Rollen mit reinen Leserechten).
* *Geändert:* Die Fachrechte der Rolle Admin sind wie bei anderen Rollen einstellbar; neue Recht-Spalte
  **protokolle** für den Protokolle-Schirm.
* *Behoben:* Zeitgesteuerte API-Calls an interne Adressen gehen immer an den eigenen Server und werden bei Fehlern
  nicht mehr minütlich wiederholt.

## 14. PostgreSQL-/PostGIS-Datenbankarchitektur

* *Technisch:* Alle operativen Daten liegen in PostgreSQL: **Core** (Einsätze, Meldungen, Aufgaben, Journale),
  **Config** (Einstellungen, Benutzer, Stammdaten) und **Geo** (PostGIS: Adressen, Gemeinden, Gewässer,
  Einzugsgebiete, bestätigte Orte). Die frühere Speicherung in JSON/CSV-Dateien für den laufenden Betrieb entfällt.
* *Technisch:* Getrennte Datenbankrollen und Zugangsdaten, Migrationen mit Versionsprüfung, eindeutige Nummernkreise
  und transaktionale Speicherung; Bearbeitungssperren zwischen Stellen bleiben erhalten.
* *Technisch:* Adressen kommen ausschließlich aus der lokalen Geo-Datenbank.
* Für Anwender ändert sich die Bedienung nicht; Übersichten und Nummern bleiben auch bei gleichzeitiger Arbeit
  vieler Stellen konsistent.

## 15. Datensicherung und Archivierung

* *Neu:* Getrennte automatische Sicherungspläne für **Core**, **Dateien**, **Config** und **System** – jeweils intern
  und extern, mit eigenen Intervallen für Normalbetrieb und aktiven Stab, Startzeit, Aufbewahrung und optionaler
  Sicherung bei Stabsbeginn und -ende. Zwei Hauptschalter für interne und externe Automatik.
* *Geändert:* Core- und Dateisicherungen werden auch bei aktivem Stab **nie verschoben**; Config-, Geo- und
  Systempakete werden bei aktivem Stab zurückgestellt.
* *Neu:* **Vorhandene Sicherungen** als Tabelle mit einer Zeile je Sicherung, Filter, Download, Journale,
  Rücksichern sowie **Intern löschen** und **Extern löschen**.
* *Neu:* **Manuelle Sicherung:** Operatives Paket (Core + Dateien), Config oder Vollpaket (inkl. Geo); Pakete laufen
  im Wartungsfenster bei inaktivem Stab.
* *Neu:* **Archive** erzeugt „<Einsatztitel>_<Datum>.zip“ mit rücksicherbaren Dumps von Core und Config sowie
  Einsatztagebuch, Geschäftsbuch-Übersicht und Meldungshistorie als CSV und Excel (nur nach Stabsende).
* *Geändert:* Initialsetup entfernt nach einem geprüften Archiv alle operativen Daten einschließlich ETB und
  Geschäftsbuch sowie Simulationsreste; Konfiguration, Benutzer, Dateiablage und Postfächer bleiben.

## 16. Externe Sicherung und Schlüsselverwaltung

* *Neu:* Sechsstufiger Assistent **Externe Sicherung einrichten**: Ziel, SSH-Zugangsschlüssel (von ESAS erzeugt,
  öffentlicher Teil zum Kopieren/Herunterladen), Prüfung des Server-Fingerabdrucks, optionale GPG-Verschlüsselung,
  Verbindungstest mit Testdatei und SHA-256, externe Automatik.
* *Neu:* GPG ist abschaltbar. Ohne GPG werden die Dateien verschlüsselt übertragen, liegen am Ziel aber
  unverschlüsselt – der Assistent weist darauf hin.
* *Neu:* Externen Bestand abrufen, extern herunterladen und extern löschen – nur über die geprüfte SSH-Verbindung.

## 17. Rücksicherung und Notfallwiederherstellung

* *Neu:* Rücksicherung je Datenbank (Core, Config, Geo) oder als System-/Vollpaket direkt im Adminpanel – aus einer
  vorhandenen Sicherung oder per Upload; Systempakete verlangen zusätzlich die SHA-256 aus der unabhängigen
  Sicherungsinformation.
* **Korrektur gegenüber der bisherigen Übersicht:** Vor einer Rücksicherung wird **keine** automatische
  Sicherheitssicherung des aktuellen Stands erstellt. Bei Bedarf vorher manuell sichern.
* *Neu:* Klare Statusanzeige der Restore-Freigabe (HTTP-Fehler, Zeitüberschreitung, fehlende Freigabe) mit
  erneuter Prüfung; laufende abgebrochene Anfragen werden abgewartet.
* *Neu:* **Notfallwiederherstellung:** Recovery-Bootstrap, letztes Vollpaket und dessen externe Kopie im Überblick,
  Bestätigung der Schlüsselverwahrung und der letzten Testwiederherstellung, herunterladbare Notfallanleitung.
* *Neu:* Wiederherstellung auf einem neuen Ubuntu-Server über `fullsetup` im Recovery-Modus; nach der
  Wiederherstellung wartet die externe Automatik auf einen erfolgreichen Verbindungstest.

## 18. Initialsetup

* *Geändert:* Initialsetup (Adminpanel) und **Stab hochfahren** (Meldestelle) archivieren zuerst und setzen dann den
  operativen Arbeitsbereich zurück; Nummernkreise beginnen wieder bei 1.
* *Behoben:* Reste einer früheren Simulation (Szenario, ausstehende Aufträge, KI-Gedächtnis) werden vollständig
  entfernt.
* *Geändert:* Nach **Einsatz beenden** entsperrt das Initialsetup ETB, Geschäftsbuch, Aufgaben und Dateiablage
  wieder (Normalbetrieb).

## 19. Installation und Deployment

* *Neu:* `deploy.sh --fullsetup` als Einstieg für Neuinstallationen auf leerem Ubuntu (24.04/26.04): ESAS-Verzeichnis,
  Datenbanken, Geo-/Hydro-Import, Whisper (alle Modelle), CUPS, ffmpeg, HTTPS; KI-Komponenten optional.
* *Neu:* Bundeslandauswahl (Standard Kärnten) mit passender Erstkonfiguration von Wettergebiet, Lagekarte und
  Pegelquelle; optionale DDNS-Einrichtung; GitHub-Token für private Repositories per Datei.
* *Neu:* fail2ban mit Jails für SSH, nginx-Scans und Anmeldeversuche; Option für nie zu sperrende Adressen.
* *Geändert:* Versionsanzeige aus den ESASV-Tags; Updates starten die Dienste ohne Passwortabfrage neu und funktionieren
  auch bei gestopptem Dienst; Laufzeitdaten bleiben beim Git-Deployment erhalten.
* *Behoben:* Diverse Installationsfehler (psql-Pager, CRLF in deploy.conf, OSM-Download, Kärnten-Zuschnitt).

## 20. Stabilität, Sicherheit und Performance

* *Behoben:* Eine verspätete Serverantwort überschreibt bei langsamem Netz keine bereits erfolgte Anmeldung mehr.
* *Technisch:* Gemeinsamer Live-Datenbestand (ein Socket, ein Polling) und sitzungsgebundener Cache reduzieren
  Anfragen bei langsamem Netz.
* *Technisch:* Rollenbasierte Echtzeit-Ereignisse, Origin-Prüfung, interne Dienstauthentifizierung, Sicherheits-Header,
  Mail-Relay nur für Admin, keine internen Fehlerdetails in Antworten.
* *Technisch:* Strukturierte technische Logs (EINFO, WMS, Backup, Restore) mit Download als ZIP im Adminpanel.
* *Technisch:* Sicherheitsupdates der Abhängigkeiten und Major-Updates (u. a. puppeteer, maplibre-gl, vitest).
* *Technisch:* Automatische Playwright-Funktionstests bilden den Übungslauf nach (Protokolle aller Stellen,
  Übersichten, Rechte).

## 21. KI und Chatbot

* *Neu:* Besseres Sprachmodell für den Chat, optionale Websuche mit vorrangigen Quellen (nur Chat, nicht
  Simulation); hilfreiche Webinhalte können in die Wissensbasis übernommen werden.
* *Geändert:* Adressen kommen ausschließlich aus der lokalen Geodatenbank (nicht aus der Wissensbasis).
* *Neu:* KI-Kontextparameter und Wetter-/Pegeldaten für Chat und Lageanalyse im Adminpanel einstellbar.
* *Technisch:* Chatbot-Endpunkte werden nur aufgerufen, wenn der Chatbot läuft; ESAS ist ohne KI voll funktionsfähig.

## Offene bzw. noch nicht freigegebene Punkte

Diese Punkte sind **nicht** als fertig freigegebene Funktionen zu verstehen:

* Last- und Langzeitabnahme (Lastmatrix, 5-Stunden-Lauf) sowie die fachliche Gesamtabnahme des EINFO3-Stands sind
  noch offen.
* Öffentliche HTTPS-Abnahme der Testdomain, reale DDNS-Kommunikation und reale Geo-Importe der übrigen sieben
  Bundesländer sind noch nicht abgenommen.
* Notfallwiederherstellung: Neustart des gesamten Ersatzservers und Ausfall während des Datenbanktauschs sind noch
  offene Abnahmefälle.
* KI, Simulation und experimentelle Szenariopakete sind zurückgestellt und nicht für den Einsatzbetrieb freigegeben.
