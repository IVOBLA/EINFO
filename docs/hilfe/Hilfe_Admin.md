# ESAS/EINFO – Adminpanel

Benutzerhandbuch für Administratoren. Version 2.0, Stand 12/2026.

## Übersicht

Das Adminpanel ist die Verwaltungsoberfläche von ESAS. Es ist nur für Benutzer mit der Rolle **Admin** zugänglich und
unter `/user-admin` erreichbar.

Diese Hilfe beschreibt die Bedienung des Adminpanels. Installation, Updates, Umgebungsvariablen (`.env`) und
Fehlersuche stehen in der **Installationsanleitung** (`docs/INSTALLATION.md`), die Schnittstellen in
`API_DOKUMENTATION.md`. Wetter und Pegel sind zusätzlich in `docs/WETTER.md` und `docs/PEGEL.md` beschrieben.

### Aufbau

* **Navigation links** – die Bereiche (siehe Tabelle). Ein Klick zeigt die Abschnitte dieses Bereichs; die Unterpunkte
  springen direkt zum Abschnitt. Die Leiste lässt sich einklappen. Fahren Sie mit der Maus über eine eingeklappte
  Kopfzeile, um die Beschreibung des Abschnitts zu lesen.
* **Speichern / Abbrechen** – je Bereich gibt es **eine** Schaltfläche **Speichern** und **Abbrechen** für alle
  Abschnitte dieses Bereichs. Geänderte Abschnitte sind markiert. Wechseln Sie mit ungespeicherten Änderungen den
  Bereich, fragt ESAS nach.
* **Sofort-Aktionen** – Schaltflächen wie „Jetzt sichern“, „Testen“, „Starten/Stoppen“ oder „Initialsetup“ wirken
  sofort und brauchen kein Speichern.

| Bereich | Abschnitte |
|---|---|
| 🔑 Zugang & Benutzer | Master entsperren, Master-Key setzen, Rollen, Rechte pro Rolle, Benutzer |
| 🚒 Einsatzdaten & Import | Import-Einstellungen, Fetcher-Zugangsdaten, Zeitgesteuerte API-Calls |
| 🖨️ Protokoll & Druck | Druckanzahl, Auto-Druck |
| ✉️ E-Mail | Postfächer je Stabsstelle, Automatische Mail-Auswertung, Auswerteregeln, SMTP, Zeitgesteuerter Versand |
| 🎙️ Eingabe & Sprache | Spracheingabe, Texteingabe |
| 🤖 KI & Chatbot | Chatbot & Worker, Worker-Intervall, KI-Analyse, Modellverwaltung, Wissensbasis (RAG), Hybrid-Filter |
| 🗺️ Karte & Geodaten | Asset-Proxy & Lagekarte, PostGIS, Lagekarte-Startansicht, Wetter-Gebiet, Wetter-Einstellungen, Pegel-Quelle, DJI Live |
| 🎨 Darstellung | Farben & Wasserzeichen |
| 🛠️ Sicherung & Wartung | Sicherung, Wartung / Initialsetup, Board-Reset |

## Zugang & Benutzer

### Erststart und Master-Key

Beim allerersten Start legen Sie unter `/user-firststart` den **Master-Key** und den ersten Admin-Benutzer an. Der
Master-Key verschlüsselt die Benutzerdaten.

* **Master entsperren** – nach jedem Neustart des Servers ist die Benutzerverwaltung gesperrt. Master-Key eingeben und
  **Entsperren**; erst danach lassen sich Rollen und Benutzer verwalten.
* **Master-Key setzen** – Master-Key erstmals festlegen (nur, solange noch keiner gesetzt ist).

**Wichtig:** Den Master-Key sicher aufbewahren. Ohne ihn sind die Benutzerdaten nicht mehr lesbar.

### Rollen

Liste der Rollen (Admin, LtStb, S1 bis S6, MS …). Neue Rolle mit Namen eingeben und **Hinzufügen**, mit **✕**
entfernen. Die Rolle **Admin** kann nicht gelöscht werden.

### Rechte pro Rolle

Je Rolle und Board (Einsatzboard, Aufgabenboard, Protokoll) eine Stufe:

| Stufe | Bedeutung |
|---|---|
| none | Kein Zugriff. |
| view | Nur ansehen. |
| edit | Anlegen, bearbeiten, löschen. |

Admin hat immer **edit**. Unabhängig davon gelten feste Regeln aus der Stabsarbeit, z. B. S3 bearbeitet das Protokoll
nur, wenn LtStb/LtStbStv nicht angemeldet sind (siehe Hilfe Meldestelle).

### Benutzer

* **Anlegen** – Benutzername, Passwort, Anzeigename und eine oder mehrere Rollen (Mehrfachauswahl mit Strg bzw. ⌘).
* **Bearbeiten** – Anzeigename, Rollen oder Passwort ändern; das Passwort nur, wenn ein neues eingegeben wird.
* **Löschen** – mit Sicherheitsabfrage; nicht umkehrbar.

**Admin-Zugang verloren:** Keine einzelnen Benutzerdateien löschen. Ein fehlender Master-Marker bei vorhandenem
Vault, Auth-Index oder Fetcher-Zugangsdaten blockiert den Erststart (HTTP 409). Falls ein anderer Administrator und
der Master-Key verfügbar sind, das Passwort über die Benutzerverwaltung ändern.

Andernfalls einen berechtigten Systemadministrator hinzuziehen: Im Wartungsfenster den öffentlichen Zugriff sperren,
EINFO und alle schreibenden Hilfsprozesse stoppen und den vollständigen Benutzerordner `server/data/user/`
zugriffsgeschützt erhalten. Den vollständigen konsistenten Benutzerordner aus einer passenden vorhandenen Dateisicherung
wiederherstellen (einschließlich Master, Vault, Auth-Index, Rollen, gegebenenfalls Fetcher-Datei und Journal).
Keine Dateien verschiedener Sicherungsstände mischen. Dateirechte und Eigentümer prüfen, EINFO starten, Anmeldung und
Master-Unlock prüfen, erst danach den öffentlichen Zugriff freigeben. Eine Sicherung mit unbekanntem Master-Key
kann diesen nicht ersetzen. Wenn kein brauchbarer Stand vorhanden ist, die Daten erhalten und das weitere Vorgehen
mit dem Systemadministrator klären. Ein nachweislich leerer Alt-Vault kann nur mit bestehendem Master-Key über die
explizit freigegebene Wartungsfunktion wiederhergestellt werden (siehe `docs/INSTALLATION.md`).

Ein neuer Erststart ist keine Wiederherstellung bestehender Konten. Keine automatische Löschung, keine automatische
PostgreSQL-Sicherung und keine Sicherung des Einsatzarchivs.

## Einsatzdaten & Import

### Import-Einstellungen

* **Auto-Import aktivieren** – holt Einsätze automatisch aus der externen Quelle.
* **Intervall (Sekunden)** – Abstand zwischen zwei Abrufen (5 bis 3600).
* **Demomodus** – der Fetcher wird beim Import nicht gestartet (für Tests und Vorführungen mit festen Daten).

### Fetcher-Zugangsdaten

Zugangsdaten für die externe Einsatzdatenquelle. Sie gelten **für alle Benutzer**; Start und Stopp des Fetchers
verwenden immer diesen globalen Satz. Angezeigt wird, ob sie gesetzt sind und wann sie zuletzt geändert wurden.

### Zeitgesteuerte API-Calls

Automatische HTTP-Aufrufe, z. B. zum Erzeugen von Übersichtskarten:

| Feld | Bedeutung |
|---|---|
| Titel | Bezeichnung (optional). |
| URL | Ziel; für ESAS-eigene Dienste eine relative Adresse wie `/api/internal/…` verwenden. |
| HTTP-Methode | GET, POST, PUT, PATCH, DELETE. |
| Request-Body | Optional, wird unverändert gesendet. |
| Aufrufart | Intervall (Minuten) oder Uhrzeit (täglich, HH:MM). |
| Aktiv | Zeitplan ein/aus. |

Die Liste zeigt den letzten Aufruf und bei Fehlern die Ursache. Ein fehlgeschlagener Aufruf wird erst im nächsten
regulären Rhythmus wiederholt, nicht jede Minute. **Zurücksetzen** löscht den Zeitpunkt des letzten Aufrufs (der
Aufruf erfolgt dann beim nächsten Durchlauf).

## Protokoll & Druck

### Druckanzahl

Anzahl der Blätter beim Mehrkopien-Druck der Meldestelle:

* **Automatisch ermitteln** – je Empfänger („ergeht an“ und sonstiger Empfänger) ein Blatt plus eine Archivkopie.
* **Fix definiert** – genau die eingestellte **Anzahl Exemplare** (1 bis 20): Empfängerblätter, bei Bedarf leere
  Exemplare, das Archivblatt zuletzt.

### Auto-Druck

* **Variante 1: PDF-Sammeldruck (Laserdrucker)** – druckt in einem Intervall gesammelt. Einstellbar: aktiv, Drucker
  (leer = Systemstandard), Intervall (Minuten), Umfang (nur Meldungen im Intervall oder alle). Der letzte Lauf wird
  angezeigt.
* **Variante 2: Zeilendruck (Nadeldrucker)** – druckt jede neue Meldung einzeln als Text. Einstellbar: aktiv, Drucker,
  Zeichen pro Zeile, Prüfintervall (Sekunden). Die letzte Prüfung wird angezeigt.

Mit den Testdruck-Schaltflächen prüfen Sie den jeweiligen Drucker. Die Drucker müssen am Server (CUPS) eingerichtet
sein.

## E-Mail

### Postfächer je Stabsstelle

Hier richten Sie die E-Mail-Postfächer für das Menü **@** ein (Bedienung: Hilfe Postfach).

* **Postfach hinzufügen** – Rolle wählen und hinzufügen; **Entfernen** löscht die Einrichtung.
* **Empfang (IMAP)** – Server, Port, SSL/TLS, Zugangsdaten; **Abruf neuer Mails alle … Sekunden**; **aktiv**;
  **Empfang testen**.
* **Versand (SMTP)** – Server, Port, SSL (465) oder STARTTLS, Zugangsdaten. Fehlen Angaben, werden die IMAP-Daten
  verwendet.
* **Vorlage** – eine Vorlage je Stabsstelle (An, Cc, Betreff, Text, Infotyp; Platzhalter `{{datum}}`, `{{zeit}}`,
  `{{stabsstelle}}`, `{{absender}}`). Sie wird bei jeder neuen Mail und Antwort automatisch eingesetzt.
* **Bestätigung durch den LtStb notwendig** (nur Meldestelle) – Mails der MS werden als Protokolleintrag angelegt und
  erst nach der LtStb-Bestätigung versendet. Aus = „Durch MS direkt kommuniziert“.

### Auswerteregeln der automatischen Mail-Auswertung

Die automatische Mail-Auswertung verwendet ein separates Eingangspostfach.
Nur relevante Mails erzeugen eine eingehende Meldung im Geschäftsbuch und
werden nach Datumsangaben zu Wetterwarnungen durchsucht. Der Absender muss
erlaubt sein und die Summe der Gewichte aller passenden Regeln muss die
Mindestpunktzahl erreichen. Muster sind reguläre Ausdrücke ohne
Unterscheidung der Groß- und Kleinschreibung. Pro Regel zählt das Gewicht
einmal, auch wenn mehrere Muster oder Felder passen.

**Beispiel:** Bei einer Mindestpunktzahl von 2 erhält eine Mail mit dem
Betreff „Einsatz nach Starkregen“ über die Regel `alarm|einsatz|notruf`
im Feld **Betreff** zwei Punkte. Eine zusätzliche Regel mit dem Muster
`übung` im Feld **Inhalt** und Gewicht −1 senkt die Punktzahl auf 1,
wenn es sich um eine Übung handelt. Mit **Prüfen** können Sie beide
Beispiele gegen die bearbeiteten Regeln ausprobieren. Übernehmen Sie die
Regeln mit dem zentralen **Speichern**.

Bei leerer Regelliste ist jede Mail eines erlaubten Absenders relevant. Bei
zusätzlich leerer Absenderliste gilt das für jede eingehende Mail. Die
Regeln sind Teil der Config-Sicherung.

### SMTP (Systemmails)

Mailserver für Mails, die ESAS selbst verschickt (z. B. „Mail senden“ in der Einsatz-Info, zeitgesteuerter Versand):
Host, Port, STARTTLS (587) oder SMTPS/TLS (465), Benutzername und Passwort, Absenderadresse (From), Reply-To.
**Verbindungstest** prüft die Verbindung, **Test-Mail senden an** schickt eine Testnachricht.

### Zeitgesteuerter Versand

Wiederkehrende Mails mit Titel, Empfänger, Betreff, Mailtext und optionalem Anhang; **Versandart** Intervall (Minuten)
oder Uhrzeit (täglich). Die Liste zeigt den letzten Versand; **Zurücksetzen** löscht diesen Zeitpunkt.

## Eingabe & Sprache

### Spracheingabe

* **Whisper-Dienst aktiv** – Spracherkennung am Server (wirkt sofort). Status und **Neu starten**.
* **Modell** – Auswahl der am Server installierten Modelle (größer = genauer, aber langsamer). Dazu Threads (CPU),
  Sprache, maximale Aufnahmedauer.
* **Fachbegriffe** – optionale Liste von Ortsnamen und Fahrzeugkürzeln, die die Erkennung verbessert.
* **Audiodateien** – maximale Dateigröße und Dauer. Braucht ffmpeg am Server (Hinweis, falls es fehlt).
* **Browser-Erkennung** – **Nur lokale Erkennung im Browser erlauben** (empfohlen: kein Audio an Dritte; Chrome/Edge ab
  Version 139).
* **Bevorzugter Weg** – Browser oder Whisper zuerst (für Rollen mit beiden).
* **Freigabe je Rolle** – je Rolle: Browser (lokal), Whisper, Audiodateien. Für die Meldestelle z. B. „Audiodateien“
  bei MS anhaken.

### Texteingabe

* **Wortvorschläge aus dem Wörterbuch (Österreich)** – ein/aus. Fehlt die Wortliste, zeigt das Panel den Befehl zum
  Erzeugen (`node script/build_wordlist.mjs`).
* **Rechtschreibprüfung im Browser** – ein/aus, mit Sprache (Standard de-AT).

Beides gilt für alle Benutzer im Feld „Information/Auftrag“ der Meldestelle.

## KI & Chatbot

Diese Abschnitte sind nur wirksam, wenn die KI installiert ist. ESAS funktioniert auch ohne KI vollständig.

### Chatbot & Worker

Status von Chatbot und Worker mit **Starten** / **Stoppen** und **Status aktualisieren**. Der Worker verarbeitet im
Hintergrund (Simulation, Aufbereitung).

### Worker-Intervall

Abstand der Worker-Durchläufe in Sekunden. Eine Änderung übernimmt ein laufender Worker nach etwa 10 Sekunden.

### KI-Analyse

* **KI-Analyse aktivieren** – automatische Lageanalyse für das Panel „KI-Analyse“ am Aufgabenboard.
* **Intervall (Minuten)** – Abstand der Analysen (0 = nur auf Anforderung).
* **RAG-Wissensdatenbank einbeziehen** – zusätzlich Inhalte aus der Wissensbasis (SOPs, Richtlinien); besser, aber
  langsamer.

Wetter- und Pegeldaten fließen automatisch ein, wenn sie in den Wetter- bzw. Pegel-Einstellungen für die KI
freigegeben sind.

### Modellverwaltung

* **System-Status** – GPU- und CPU-Auslastung, Temperatur, VRAM, Arbeitsspeicher; Verlauf mit wählbarem Zeitraum.
* **Globales Modell-Override** – ein Modell für alle Aufgaben (leer = je Aufgabe eigenes Modell).
* **Task-Konfigurationen** – je Aufgabe (Chat, Fragen zur Lage, Analyse, Zusammenfassung, Simulation …) Modell,
  Temperature, Max Tokens, Timeout, GPU-Layer, Kontextgröße u. a.
* **Geo / BBOX-Filter**, **RAG / Context Limits** – Grenzen für Adress- und Wissenssuche; **Auf Defaults
  zurücksetzen**.
* **Modell testen** und Liste der **verfügbaren Ollama-Modelle**.

### Wissensbasis (RAG)

Dokumente, die der Chatbot als Wissen nutzt: **Neue Dateien hochladen** (optional in einen Unterordner), Liste mit Pfad,
Größe und Änderungsdatum, einzelne Dateien löschen. Nach dem Hochladen wird neu indiziert; das kann einige Minuten
dauern.

### Hybrid-Filter

Steuert, wie die Lage für die KI-Analyse aufbereitet wird:

* **Context-Modus** – regelbasiert (R1 bis R5) oder LLM-Zusammenfassung (zusätzlicher KI-Aufruf).
* **Regeln** – R1 Abschnitte-Priorität, R2 Protokoll-Relevanz (Scoring-Faktoren, eigene Faktoren), R3 Trends,
  R4 Ressourcen-Status, R5 Stabs-Fokus; je Regel ein/aus und Grenzwerte.
* **Szenario-Konfiguration** – Art des Ereignisses, geografischer Bereich, Wetter.
* **Letzte Analyse-Details** und **Gelernte Gewichte** (mit **Gelernte Gewichte zurücksetzen**).

## Karte & Geodaten

### Asset-Proxy & Lagekarte

ESAS lädt die Lagekarte (lagekarte.info) über einen Zwischenspeicher, damit sie auch bei Internetausfall öffnet.

* **Modus** – **Online-First** (online laden, bei Ausfall aus dem Zwischenspeicher) oder **Nur Cache**; je Adresse
  überschreibbar.
* **URL für Button „Lagekarte“** – Ziel des Buttons am Einsatzboard.

### PostGIS

Verbindung zur Geodatenbank (Gemeinden, Adressen, Einzugsgebiete): Host, Port, Datenbank, Schema, Benutzer, SSL-Modus,
Timeouts, Protokollierung, Verfügbarkeitsprüfung. Ohne PostGIS fehlen Gemeindegrenzen, Einzugsgebiete und die
Gewässersuche; der Rest läuft weiter.

### Lagekarte-Startansicht

Wohin die Lagekarte beim Öffnen springt:

* **Wetter-Gebiet** (Standard) – das Gebiet aus „Wetter-Gebiet“.
* **Aktive Einsatzstellen** – Rechteck um alle Einsätze in „Neu“ und „In Bearbeitung“; ohne Einsätze das Wetter-Gebiet.
* **Eigenes Rechteck** – West, Süd, Ost, Nord in Grad.
* **Aus** – Lagekarte wie bisher.

Dazu **Höchstens heranzoomen bis Stufe** (5 bis 19). Unten steht, welches Gebiet derzeit gilt. Die Ansicht wird nur
gesetzt, solange die Karte noch auf ihrer Ausgangsansicht steht; ein geladenes Projekt oder eine Verschiebung hat
Vorrang.

### Wetter-Gebiet

Gebiet für Wetterdaten, Warnungen und Messstationen: **Gemeinden** aus PostGIS wählen (mit Rand in km) oder ein
**Rechteck** eingeben; dazu Rasterabstand (km) und Bezeichnung (z. B. „Bezirk Feldkirchen“). Die Anzahl der
Rasterpunkte wird angezeigt – ein feineres Raster bedeutet mehr Abrufe.

### Wetter-Einstellungen

* **Status** – Stand und Fehler je Datenart (Warnungen, gemessen, Nowcast, Prognose, Messstationen) mit Anbieter;
  **Jetzt abrufen**.
* **Anbieter** – je Aufgabe umschaltbar: Warnungen (GeoSphere / aus), gemessen, Nowcast, Prognose (GeoSphere,
  Open-Meteo, aus), Messstationen (GeoSphere TAWES, Land Kärnten Niederschlag …, mehrere möglich).
* **Open-Meteo** – Adresse, API-Schlüssel (nur kommerziell), Modelle.
* **Stationsquellen** – je Quelle Adresse, Bezeichnung, Feldzuordnung.
* **GeoSphere** – Warnungen, Datensätze, Messstationen (Adressen, Abrufintervalle, Parameter).
* **Gewässer**, **Schwellwerte für Hinweise**, **KI** (Freigabe für Chat, Lageanalyse, Simulation; Hinweis auf
  Hochwasserprognosen), **Einsatzstellen**, **Hinweis im Stab** (Warnsymbol und Ton, ab welcher Stufe).

Eigene Werte sind als „eigener Wert“ markiert; **Standard** setzt einen Wert zurück.

### Pegel-Quelle

Woher die Pegelstände kommen; mehrere Quellen gleichzeitig möglich (z. B. Land Kärnten Flüsse und Seen, eHYD-WFS).
Je Quelle stehen Adresse, Stand und Fehler. **Auf Standard zurücksetzen** stellt die Auslieferung wieder her. Weitere
Quellen (anderes Bundesland) werden in `Config-Modul pegel` ergänzt.

### DJI Live

Öffnet den externen DJI-Viewer (Drohnenbilder) unter `/dji-live/`. ESAS hostet keine DJI-Logik und speichert keine
DJI-Zugangsdaten.

## Darstellung

**Farben & Wasserzeichen:** Farben der Oberfläche und ein Wasserzeichen-Bild (Pfad, Größe, Position, Graustufen) mit
Vorschau. **Auf Standard setzen** stellt das Auslieferungsdesign wieder her.

## Sicherung & Wartung

### Sicherung

- Die Übersicht zeigt Status, letzte erfolgreiche Läufe und nächste Termine. Unter **Automatische Sicherungspläne** schalten Sie interne und externe Automatik getrennt ein oder aus. Die Einzelpläne bleiben beim Pausieren erhalten. Aktivierung, Intervalle, Startzeiten, Aufbewahrung und Stabsereignisse lassen sich je Ziel einstellen. Speichern Sie Änderungen über **Speichern** im Bereich.
- Unter **Externes Sicherungsziel & Schlüsselverwaltung** richten Sie Host, Port, Benutzer und Zielverzeichnis ein. EINFO kann einen vorhandenen SSH-Schlüssel verwenden oder einen Ed25519-Schlüssel erzeugen. Hinterlegen Sie nur den öffentlichen Schlüssel beim Anbieter. Vergleichen Sie den Host-Fingerabdruck mit einer vertrauenswürdigen Angabe und bestätigen Sie ihn. Importieren Sie den öffentlichen GPG-Empfänger und testen Sie anschließend Anmeldung und Schreibrecht.
- **Vorhandene Sicherungen** zeigt Dateien, SQL-Dumps und Pakete gemeinsam mit lokalen und zuletzt bekannten externen Statuswerten. Filtern Sie nach Typ und Speicherort oder ändern Sie die Datumsreihenfolge.
- **Manuelle Sicherung** bietet **Operatives Paket – Core und Dateien**, **Config – Einstellungen** und **Vollpaket – einschließlich Geo**. Die Auswahl steht unabhängig vom Automatikschalter zur Verfügung. Für manuelle Pakete bestätigen Sie einen Wartungszeitraum bei inaktivem Stab. Ein Vollpaket mit geschütztem Bootstrap erscheint als **Recovery vorbereitet**. Fehlt der Bootstrap, können Sie das Vollpaket zusätzlich bestätigen. Es erscheint als **Recovery eingeschränkt** und benötigt bei Serververlust einen separat gesicherten Bootstrap derselben Installation.
- Unter **Notfallwiederherstellung** prüfen Sie den Bootstrap, das Alter des letzten Vollpakets und dessen zuletzt bestätigte externe Übertragung. Bestätigen Sie getrennt, dass die privaten Schlüssel außerhalb des Stabservers liegen, und tragen Sie das Datum einer tatsächlich erfolgreichen Testwiederherstellung ein. Laden Sie die Notfallanleitung herunter und bewahren Sie sie zusammen mit den externen Sicherungsunterlagen auf.
- Für die **Rücksicherung** wählen Sie eine vorhandene lokale Sicherung oder laden eine Datei hoch. Prüfen Sie Ziel, Herkunft und den Hinweis zum Datenverlust. System- und Vollpakete erfordern zusätzlich eine unabhängig bestätigte SHA-256-Prüfsumme. Während laufender Schreibvorgänge kann EINFO den Restore ablehnen. Nach Ende der Vorgänge ist ein erneuter Versuch möglich.

### Wartung / Initialsetup

* **Initialsetup** – setzt alle Daten auf den Stand aus `data/initial/` zurück: Protokoll, Aufgaben und weitere Dateien
  werden ersetzt, das Einsatzboard archiviert und geleert, Einsatz-Uploads gelöscht. Benutzer, Konfiguration,
  Dateiablage und Postfächer bleiben. Dasselbe macht „Stab hochfahren“ in der Meldestelle.
* **Archive** – erstellt ein ZIP-Archiv der Daten und lädt es herunter.
* **Logfiles herunterladen** – alle Logdateien als ZIP.

**Wichtig:** Das Initialsetup löscht die Einsatzdaten. Vorher sichern.

### Board-Reset

**Einsatzboard zurücksetzen** archiviert das Einsatzboard und leert es (mit Rückfrage). Die Aktion wirkt sofort.

## Wichtige Adressen

| Adresse | Inhalt |
|---|---|
| `/` | Einsatzboard |
| `/aufgaben` | Aufgabenboard |
| `/#/protokoll` | Meldestelle |
| `/#/kontakte`, `/#/postfach`, `/#/dateien` | Kontakte, Postfach, Dateiablage |
| `/status` | Statusseite (Zusätze siehe Hilfe Einsatzboard) |
| `/user-login`, `/user-admin`, `/user-firststart` | Anmeldung, Adminpanel, Erststart |
| `/Hilfe.pdf`, `/Hilfe_Meldestelle.pdf`, `/Hilfe_Aufgabenboard.pdf`, `/Hilfe_Kontakte.pdf`, `/Hilfe_Postfach.pdf`, `/Hilfe_Dateiablage.pdf`, `/Hilfe_Admin.pdf` | Hilfen (i-Button) |

## Navigation

Rechts unten öffnet **i** diese Hilfe; der rote Button meldet ab. Mit den Buttons **E**, **A**, **M**, **K**, **@**
und **D** wechseln Sie zu den übrigen Seiten.
