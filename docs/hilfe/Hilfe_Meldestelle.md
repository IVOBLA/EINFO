# ESAS/EINFO – Meldestelle / Protokoll

Benutzerhandbuch für das Stabspersonal. Version 2.1, Stand 12/2026.

## Übersicht

Die Meldestelle ist das zentrale Protokollierungs- und Kommunikationswerkzeug im Stab. Hier werden alle ein- und
ausgehenden Meldungen, Aufträge und Lagemeldungen erfasst, verwaltet und archiviert.

Sie besteht aus zwei Bereichen:

* **Meldungsübersicht** – Tabelle aller Protokolleinträge mit Status- und Druckanzeige.
* **Formular** – Maske zum Anlegen und Bearbeiten einzelner Einträge.

## Rollen und Berechtigungen

Standardmäßig gelten folgende Rechte (änderbar im Adminpanel unter **Zugang & Benutzer → Rechte pro Rolle**):

| Rolle | Beschreibung | Berechtigung |
|---|---|---|
| Admin | Systemadministrator | Bearbeiten |
| LtStb, LtStbStv | Leiter des Stabes und Stellvertreter | Bearbeiten |
| MS | Meldestelle | Bearbeiten |
| S2 | Lage und Information | Bearbeiten |
| S3 | Einsatz / Operation | Bearbeiten nur, wenn LtStb und LtStbStv nicht angemeldet sind |
| S1, S4, S5, S6 | Stabsstellen | Nur Ansicht |

**Hinweis:** Solange LtStb oder LtStbStv angemeldet ist, hat S3 nur Leserechte und kann keine neuen Einträge anlegen.

Die Plus-Schaltfläche und **+ Eintrag anlegen** erscheinen nur mit wirksamem Meldungsanlagerecht. Speichern wird nur bei wirksamem Schreibrecht angezeigt. Auch Rollen mit Protokoll-Leserecht können gespeicherte Meldungen mit **Drucken (1 Kopie)** ausgeben; die Sonderregeln für die Meldestelle und Meldungen aus eigenen Aufgaben bleiben erhalten. **Erledigt** bleibt der bearbeitungsberechtigten Meldestelle vorbehalten. Stab hochfahren, Einsatz beenden und Bereichsfestlegung erscheinen nur für die berechtigte Stabsführung.

### Aufgaben der Rollen in der Meldestelle

* **MS – Meldestelle** – führt das Protokoll: erfasst alle ein- und ausgehenden Meldungen, leitet sie an die
  zuständigen Rollen weiter, überwacht die Erledigung und schließt Einträge mit **Erledigt** ab.
* **LtStb / LtStbStv** – bestätigen Einträge, geben Aufträge frei, verwerfen Meldungen, setzen die Priorität und legen
  Aufgaben aus Maßnahmen an.
* **S3 – Einsatz** – übernimmt diese Aufgaben, wenn LtStb und LtStbStv nicht angemeldet sind.
* **S2 – Lage** – empfängt Lagemeldungen; eingehende Lagemeldungen werden S2 automatisch als Maßnahme zugewiesen.
* **S1, S4, S5, S6** – empfangen Meldungen über das Empfängerfeld „ergeht an“.

## Meldungsübersicht

Die Übersicht zeigt alle Protokolleinträge als Tabelle. Ein Klick auf eine Zeile öffnet den Eintrag im Formular.
Die Liste aktualisiert sich alle 5 Sekunden selbst. Ist der Server kurz nicht erreichbar, steht oben ein Hinweis und
die zuletzt geladenen Einträge bleiben sichtbar.

### Kopfbereich

| Element | Bedeutung |
|---|---|
| Suche | Sucht in Nr., Datum, Zeit, Von, Meldetext, Meldungstyp, Kanal, Richtung, Empfängern, Rolle und Maßnahmen. |
| + Eintrag anlegen | Neuen Eintrag anlegen (nur sichtbar mit Berechtigung; für S3 nur ohne angemeldeten LtStb/LtStbStv). |
| Scan-Eingang | Nur Meldestelle, nur wenn der Meldezettel-Scan eingeschaltet ist: eingelesene Meldezettel (Zahl = noch nicht übernommene Seiten, ⟳ = Scan läuft). Siehe „Meldezettel einscannen“. |

Die Protokolleinträge als Datei (Geschäftsbuch, Meldungshistorie, jeweils CSV und Excel) gibt es auf dem Schirm
**Protokolle** (Button **P**, siehe Hilfe Protokolle).

### Filter „Offen“ / „Alle“

* **Offen** (Standard) – nur Einträge, die weder erledigt noch verworfen sind.
* **Alle** – alle Einträge einschließlich erledigter und verworfener.

Daneben steht die Anzahl der angezeigten Einträge. Öffnen Sie die Meldestelle über die Glocke (neue Meldungen) am
Einsatz- oder Aufgabenboard, ist zusätzlich auf Ihre Rolle gefiltert; „Offen“ und „Alle“ gelten dabei weiter.

### Sortierung

Ein Klick auf einen Spaltenkopf sortiert nach dieser Spalte, ein weiterer Klick kehrt die Richtung um (Pfeil ▲/▼).
Standard ist **Nr. absteigend** (neueste zuerst); weichen Sie davon ab, erscheint **Standardsortierung** zum
Zurücksetzen. Die gewählte Sortierung bleibt im Browser gespeichert.

**Priorität:** Als Priorität markierte Einträge stehen immer ganz oben – aber nur, bis sie erledigt sind. Danach
sortieren sie normal.

### Einsatz-Panel

Über der Liste steht das aufklappbare Einsatz-Panel mit dem **Einsatztitel**. Aufgeklappt zeigt es Ausgangslage und
Wetterlage des laufenden Einsatzes. Ändern dürfen LtStb/LtStbStv (S3, wenn LtStb nicht angemeldet ist).

| Schaltfläche | Funktion |
|---|---|
| Stab hochfahren | Beginnt einen neuen Einsatz: Der bisherige Arbeitsbereich wird geprüft archiviert und zurückgesetzt (Initialsetup), Nummernkreise beginnen bei 1, Reste einer früheren Simulation und manuell gesetzte Fahrzeugpositionen werden entfernt. Einsatztitel, **Dienststelle (Geschäftsbuch)**, **Katastrophenkategorie** (Pflichtauswahl aus dem Katalog), Ausgangslage und Wetter werden getrennt übernommen; der Stabsbeginn wird mit Katastrophenkategorie automatisch ins Einsatztagebuch eingetragen. Ist der Katalog leer, ist „Keine Katastrophenkategorie“ möglich; im Adminpanel unter Stammdaten → Katastrophenkategorien anlegen. |
| Einsatz beenden | Beendet die Stabsarbeit (mit Sicherheitsabfrage); das Stabsende wird automatisch ins Einsatztagebuch eingetragen. |
| Bereich auf Karte auswählen | Rechteck des Einsatzgebiets auf einer Karte aufziehen (für die KI-Auswertung). |
| BBox löschen | Entfernt das gewählte Rechteck. |

Beim Stabsbeginn werden aktive Checklisten der Katastrophenkategorie und „Stabsbeginn (jede Katastrophenkategorie)“ automatisch auf die Aufgabenboards aller zugeordneten Stabsrollen ausgegeben. Ein Ausgabefehler verhindert den Stabsbeginn nicht. LtStb und Admin können während des aktiven Stabs mit **Checkliste erneut ausgeben** fehlende Aufgaben nachholen; bereits vorhandene oder gelöschte Aufgaben werden nicht erneut angelegt.

**Wichtig:** „Stab hochfahren“ setzt die Einsatzdaten zurück. Nur zu Beginn eines neuen Einsatzes verwenden.

### Nach „Einsatz beenden“

Einsatzboard, Lagekarte, Import und Aufgaben laufen weiter. Ohne stabsunabhängigen Demomodus kommt in Meldestelle/Geschäftsbuch, Einsatztagebuch und übriger
Dateiablage **nichts mehr dazu**: Speichern wird mit dem Hinweis „Stab beendet … Initialsetup (Normalbetrieb)
ausführen oder Stab neu hochfahren“ abgelehnt. Vorhandene Einträge bleiben lesbar und auf dem Schirm **Protokolle**
herunterladbar.

Ist **DEMOMODUS AKTIV** sichtbar, entfällt diese stabsabhängige Sperre. Alle gespeicherten Änderungen verbleiben im bestehenden Datenbestand, auch nach Deaktivierung.

### Spalten der Tabelle

| Spalte | Bedeutung |
|---|---|
| ✓ | Erledigungs- und Bestätigungsstatus (siehe unten). |
| NR. | Protokollnummer; bei Bezug auf einen anderen Eintrag „Nr./Bezug“. Kreis und Farbe zeigen Bestätigung und offene Maßnahmen (siehe unten). |
| Druck | Anzahl der Blätter aus dem Mehrkopien-Druck (Verteilung). Einzeldrucke **Drucken (1 Kopie)** zur Vorlage werden nicht mitgezählt. |
| Datum / Zeit | Datum und Uhrzeit des Eintrags. |
| Kanal | Übermittlungsweg (Funk, Telefon, Mail …). |
| Richtung | Eingang oder Ausgang. |
| Von | Absender der Meldung. |
| Information | Anfang des Meldetexts. |
| Meldungstyp | Info, Auftrag oder Lage. |

### Statusanzeige in der Spalte „✓“

| Symbol | Farbe | Bedeutung |
|---|---|---|
| ✕ | Rot | Verworfen – vollständig gesperrt. Der Meldetext ist durchgestrichen und trägt den Vermerk **VERWORFEN**. |
| ✓ | Grün | Von der Meldestelle erledigt – endgültig, nicht mehr änderbar. |
| ★ | Amber | Von LtStb oder LtStbStv bestätigt, von der Meldestelle noch nicht erledigt. |
| (leer) | – | Weder bestätigt noch erledigt. |

### Anzeige der Protokollnummer

| Anzeige | Bedeutung |
|---|---|
| Grüner Kreis | Bestätigt, alle Maßnahmen erledigt. |
| Roter Kreis | Bestätigt, aber offene Maßnahmen. |
| Graue Nummer | Bestätigung ausstehend (weder digital bestätigt noch die manuelle Abzeichnung beim Erledigen bestätigt). |
| Rote Nummer (ohne Kreis) | Offene Maßnahmen, nicht bestätigt. |
| Schwarze Nummer | Nicht bestätigt, aber keine Bestätigung nötig; keine offenen Maßnahmen. |

Der Kreis erscheint nur bei bestätigten Einträgen. Maus auf die Nummer zeigt Details: Anzahl der Drucke, offene
Aufgaben, Bestätigung bzw. „direkt kommuniziert“.

### Zeilendarstellung

* **Gelb hinterlegt** – Eintrag wurde von jemand anderem neu angelegt oder geändert, seit Sie ihn zuletzt geöffnet
  haben. Maus darauf zeigt, wer was geändert hat. Nach dem Öffnen verschwindet die Markierung.
* **Rot hinterlegt** – wie gelb, aber der Eintrag ist als **Priorität** markiert.
* **Grau** – ausgehende Meldung an externe Empfänger, deren Bestätigung noch aussteht. Nach bestätigter manueller
  Abzeichnung beim Erledigen ist die Zeile nicht mehr grau.

## Neuen Eintrag anlegen

Klicken Sie auf **+ Eintrag anlegen** oder den **+**-Button rechts unten.

### Kopfbereich des Formulars

* **Protokoll-Nr.** – wird beim Speichern automatisch vergeben.
* **ZU** – optionaler Bezug auf einen anderen, bereits vergebenen Protokolleintrag.

### Datum und Uhrzeit

* **Datum** – Kurzformen wie „101025“ werden zu „10.10.2025“ ergänzt.
* **Uhrzeit** – Kurzformen wie „915“ werden zu „09:15“ ergänzt.

### Typ

* **Info** – allgemeine Information
* **Auftrag** – konkreter Auftrag an eine oder mehrere Rollen
* **Lage** – Lagemeldung / Lagebericht

### Von, Priorität, Kanal, Richtung

* **Von** – Name oder Stelle, von der die Meldung kommt. Für Stabsstellen (außer MS) wird beim Anlegen die eigene
  Rolle vorbelegt. Bereits verwendete Namen werden vorgeschlagen.
* **Priorität** – markiert den Eintrag als wichtig: er steht in der Übersicht oben, bis er erledigt ist, und trägt
  im Ausdruck den Vermerk „PRIORITÄT“. Ändern dürfen LtStb/LtStbStv (S3, wenn LtStb nicht angemeldet ist).
* **Kanal** – Übermittlungsweg (Funk, Telefon, Mail …); bereits verwendete Kanäle werden vorgeschlagen.
* **Richtung** – **Eingang** (Meldung empfangen), **Ausgang** (Meldung gesendet) oder **intern** (stabsinterne
  Meldung; Von und „ergeht an“ sind dann nicht Pflicht).

### Geschäftsbuch: Betreff und automatische Anmerkungen

* **Betreff (Geschäftsbuch)** – kurze Bezeichnung des Geschäftsfalls für die Spalte Betreff im Geschäftsbuch.
* **Anmerkungen** – werden automatisch aus „ergeht an“ (Weiterleitung) und den Verantwortlichen der Maßnahmen
  (Bearbeitung) gebildet, z. B. „Weiterleitung: S1, S4; Bearbeitung: S3“. Eine gesonderte Eingabe entfällt.
  Mehrere Verantwortliche werden ausgewiesen, ohne automatisch eine Federführung festzulegen.
  Bisherige manuelle Anmerkungen bleiben erhalten und werden im Formular nur angezeigt.

Beide Angaben erscheinen im Geschäftsbuch (Schirm Protokolle) nach ÖBFV Info E-31.

### Information/Auftrag

Im großen Textfeld steht der vollständige Meldetext. Beim Schreiben helfen:

| Hilfe | Bedienung |
|---|---|
| Textbausteine | Kürzel tippen, Vorschläge erscheinen unter dem Feld; **Tab** übernimmt den obersten, mit ↑/↓ wählen und **Enter**, **Esc** schließt. |
| Wortvorschläge | Ab 3 Buchstaben Vorschläge aus der österreichischen Wortliste (Markierung „Wort“), Übernahme wie oben. |
| Rechtschreibprüfung | Tippfehler werden rot unterstrichen; Korrektur per Rechtsklick. |
| Sprechen | Mikrofon-Button: gesprochener Text erscheint an der Cursorposition (live mitgeschrieben). Bei Whisper erscheint der Text satzweise nach jeder kurzen Sprechpause (Live-Diktat, im Adminpanel schaltbar); nach **Stopp** wird nur noch der letzte Satz erkannt („Erkenne …“). **Stopp** beendet. Das Zahnrad daneben wählt das Mikrofon (gilt für diesen Browser), die Pegelanzeige zeigt, ob Ton ankommt („Kein Signal – Mikrofon prüfen“). Die Spracherkennung des Browsers (Chrome/Edge) liefert Deutsch fast nur klein und ohne Satzzeichen: ESAS schreibt Satzanfänge, Hauptwörter (laut Wortliste) und Stabsfunktionen (S1–S6, LtStb) automatisch groß; Satzzeichen bitte selbst ergänzen. Whisper schreibt Groß-/Kleinschreibung und Satzzeichen selbst. Geräuschbeschreibungen wie „\*Hupen\*“ entfernt ESAS. |
| Audiodatei | Funk-Mitschnitt oder Sprachmemo (wav, mp3, m4a, ogg …) auswählen oder **direkt auf das Feld ziehen**. Die Datei wird im Hintergrund in Text umgewandelt; das Ergebnis erscheint darunter zum Prüfen – **Übernehmen** fügt es an der Cursorposition ein, **Verwerfen** verwirft es. |

Welche Hilfen zur Verfügung stehen, legt der Administrator fest (Adminpanel → **Eingabe & Sprache**; Spracheingabe und
Audiodateien je Rolle). Die Spracheingabe braucht eine HTTPS-Verbindung und die Freigabe des Mikrofons im Browser.

**Rückmeldung 1** – optionale erste Rückmeldung.

### Empfänger („ergeht an“)

Mindestens ein Empfänger muss gewählt sein.

* **Alle** – wählt alle internen Rollen aus bzw. ab.
* **Einzelne Rollen** – EL, LtStb, S1 bis S6.
* **Sonstiger Empfänger** (Name/Gruppe) – Freitext für Empfänger außerhalb des Stabs (z. B. Bürgermeister,
  Leitstelle). Bei **Ausgang** Pflichtfeld.

**Wichtig:** Eine Meldung mit Richtung **Ausgang** an einen Empfänger außerhalb des Stabs ist
**bestätigungspflichtig** (siehe Kapitel Bestätigung).

### Maßnahmen

Bis zu 5 Maßnahmen je Eintrag:

* **Maßnahme** – was zu tun ist.
* **Verantwortlich** – wer es tun soll (Vorschläge aus bereits verwendeten Namen).
* **Erledigt** – Häkchen, wenn die Maßnahme abgeschlossen ist.
* **Pfeil (→)** – legt aus der Maßnahme sofort eine Aufgabe am Aufgabenboard der verantwortlichen Rolle an (nur
  LtStb/LtStbStv, S3 wenn LtStb nicht angemeldet ist).

### Automatisch beim Speichern

* **Aufgaben aus Maßnahmen** – für jede Maßnahme mit Verantwortlichem wird eine Aufgabe am Aufgabenboard dieser Rolle
  angelegt, falls es noch keine gibt.
* **Eingehende Lagemeldung** – bei Typ „Lage“ und Richtung „Eingang“ wird S2 als Verantwortlicher in die erste freie
  Maßnahmen-Zeile eingetragen (schon beim Ausfüllen, sofern S2 noch nicht eingetragen ist).

## Einträge aus dem Postfach

Mit **Ins Protokoll** im Postfach (Button **@**) wird eine E-Mail als Eingang oder Ausgang ins Protokoll übernommen
(Details in der Hilfe zum Postfach). Schickt eine Stabsstelle eine E-Mail aus ihrem eigenen Postfach und übernimmt sie
dabei ins Protokoll, gilt sie als **„Durch \<Rolle\> direkt kommuniziert“** – eine Bestätigung durch den LtStb ist
dann nicht nötig. Der Vermerk steht im Formular und beim Darüberfahren über die Protokollnummer.

## Eingang durch eine Stabsstelle

Alle Telefonate und direkten Abklärungen (z. B. über Funk), die eine Stabsstelle – ausgenommen Leiter des Stabes und
Meldestelle – mit Stellen außerhalb des Stabes führt, erfasst die Stabsstelle selbst als **Eingang** in ESAS.
Erfasst eine Stabsstelle (S1 bis S6) einen Eingang, gilt er wie eine aus dem Postfach versendete E-Mail als
**„Durch \<Rolle\> direkt kommuniziert“** mit Datum und Uhrzeit des Speicherns. Eine Bestätigung durch den LtStb ist
nicht nötig; der Vermerk steht unten im Formular, am Ausdruck und beim Darüberfahren über die Protokollnummer.
Den **Kanal** (z. B. Telefon oder Funk) trägt die Stabsstelle bei diesem Eingang selbst ein. Bleibt er leer, kann ihn die
Meldestelle bis „Erledigt“ ergänzen. Erfassen Meldestelle oder Leiter des Stabes einen Eingang, gilt
weiterhin der normale Ablauf.

## Meldezettel einscannen

Handschriftlich ausgefüllte Meldezettel können über den Netzwerkscanner eingelesen werden. Voraussetzung: der
Administrator hat den **Meldezettel-Scan** eingeschaltet (Adminpanel → Eingabe & Sprache → Meldezettel-Scan) und die
Blätter wurden **mit Passmarken** gedruckt – dicke schwarze Winkel auf den vier Ecken des Formularrahmens. Gedruckte
Meldungen tragen zusätzlich einen QR-Code (rechts unten in der Bestätigungszeile), das Leerformular nicht. Das Blatt darf
in jeder Lage (auch quer oder kopfüber) eingelegt werden.
Blätter ohne Passmarken können nicht eingelesen werden.

| Blatt | Ergebnis beim Einlesen |
|---|---|
| **Leerformular** (handschriftlich ausgefüllt) | Entwurf für einen **neuen Eintrag** |
| **Gedruckte Meldung** mit handschriftlichen Ergänzungen | **Ergänzung** genau dieser Meldung (Protokollnummer und Blatt aus dem QR-Code) |

**Ablauf (nur Meldestelle):**

1. In der Meldungsübersicht **Scan-Eingang** öffnen.
2. Zettel in den Einzug legen (oder auf das Glas), Quelle wählen und **Meldezettel scannen** drücken. Die Seiten
   erscheinen nacheinander in der Liste. Alternativ direkt mit **Dateien hochladen** ein oder mehrere Fotos oder Scans (JPEG, PNG oder PDF – ein mehrseitiges PDF ergibt je Seite einen Eintrag) einlesen. Dafür ist keine Scanner-Adresse erforderlich. Ein Handyfoto genügt: das ganze Blatt mit allen vier Eckwinkeln aufnehmen, möglichst gerade von oben, ohne Schatten und ohne Blitz-Spiegelung; der Tisch im Hintergrund stört nicht. Auch heller Kugelschreiber wird erkannt.
3. **Öffnen** zeigt das normale Formular, darüber den eingescannten Zettel:
   * angekreuzte Felder sind schon gesetzt – beim Leerformular **Typ**, **Richtung**, **ergeht an** und **erledigt**,
     bei gedruckten Meldungen nur neu angekreuzte **ergeht an** und **erledigt**;
   * beschriebene Felder stehen als **Handschrift-Ausschnitt** über dem Formular und werden abgetippt;
   * ist **Handschrift mit KI** eingeschaltet, liest die KI die Ausschnitte im Hintergrund („KI liest die
     Handschrift …“) und füllt **leere** Felder vor (beim Leerformular auch Datum und Uhrzeit). Beim Neuanlegen
     verschwinden vollständig erkannte, vorbefüllte Felder aus den Vorschlägen. Nur noch nicht übernommene,
     abweichende oder unsichere Werte werden als Ausschnitt angeboten. Mit **Übernehmen** wird der Wert ins
     Originalfeld eingetragen und der Vorschlag ausgeblendet, auch bei Teilvorschlägen; Korrekturen erfolgen direkt
     im Formular. Die **Protokoll-Nr** wird nie als Vorschlag angezeigt oder aus dem Scan übernommen: Neue Nummern
     vergibt ESAS beim Speichern, bei gedruckten Meldungen gilt die Zuordnung zum Ausdruck. **ZU** bleibt ein
     eigenes Feld. KI-Vorschläge können falsch sein – die Formularwerte mit dem Zettel überprüfen (bei Bedarf **Ganze Seite anzeigen**). Vor der Bildübertragung prüft ESAS den eingestellten Ollama-Server, das installierte Modell und (sofern vom Server gemeldet) dessen Vision-Fähigkeit. Fehlt ein Text oder ist er unvollständig, versucht ESAS eine kontrastverstärkte Auswertung und bei klar getrennten Meldungszeilen die zeilenweise Erkennung. Nicht vollständig erkannte Felder werden gekennzeichnet; Teilvorschläge werden nicht automatisch vorbefüllt. Dauert die Erkennung eines Felds zu lange, bleibt der bis dahin erkannte Text als Teilvorschlag stehen; nicht gelesene Zeilen sind mit [?] markiert. Mit **KI erneut starten** werden fehlende bzw. fehlerhafte Felder erneut gelesen, bereits erfolgreiche Vorschläge bleiben erhalten. Bei einem Verbindungsfehler erst die Verbindung wiederherstellen. Bei „Modell nicht installiert“ oder „Modell unterstützt keine Bilder (Vision)“ muss der Admin unter KI-Modell-Verwaltung → Aufgabe „Scan“ ein installiertes Vision-Modell auf dem gewählten Server einstellen. Danach erneut starten oder die Ausschnitte manuell abtippen;
   * **Hinweise** (z. B. „Kein Typ angekreuzt“, „Meldung wurde nach dem Druck geändert“) bitte beachten.
4. Alles mit dem Zettel vergleichen und **Speichern**. Erst damit wird übernommen – mit allen üblichen Regeln
   (Pflichtfelder, Sperre nach Druck oder Bestätigung). Danach liegt der Scan in der **Dateiablage** im Ordner
   **„Meldezettel-Scans“** („Meldung \<Nr\> Scan \<Datum Uhrzeit\>“) und verschwindet aus dem Scan-Eingang.
   Kann der Scan nicht abgelegt werden (z. B. fehlende Schreibrechte im Ordner), bleibt er mit „Gespeichert als
   Meldung NR …“ im Scan-Eingang – dort **Erneut ablegen** (es entsteht kein zweiter Eintrag).
5. Nicht benötigte Seiten mit **Verwerfen** entfernen.

**Gut zu wissen:**

* Die Scan-Auswertung erfolgt im Hintergrund, damit andere Stabsfunktionen bedienbar bleiben. Sind bereits acht Scan- oder Upload-Aufträge in Bearbeitung oder in der Warteschlange, wird ein weiterer Auftrag vor dem Einlesen mit „Scan-Auswertung ausgelastet – bitte erneut versuchen“ abgewiesen. Warten Sie, bis ein Auftrag abgeschlossen ist, und starten Sie den Scan bzw. Datei-Upload erneut. Bereits eingelesene Seiten bleiben im Scan-Eingang.
* Bei gedruckten Meldungen werden beim Druck **leere** Felder (Von, Kanal, Rückmeldung 1, Externer Empfänger,
  Maßnahmen, Verantwortlich) ausgewertet; Von und Kanal dürfen nur ergänzt werden, wenn auch der aktuelle
  Wert noch leer ist. Neu geschriebener Text unter dem gedruckten Inhalt im Feld **Information/Auftrag**
  wird als eigener Handschrift-Ausschnitt angezeigt. Übereinstimmender Drucktext wird aus dem Vorschlag
  entfernt. Mit **In Information/Auftrag ergänzen** wird der Vorschlag im ursprünglichen Feld unter dem
  bisherigen Text angehängt. Ergänzungen können direkt dort korrigiert oder auch ohne KI abgetippt werden.
  Erkannte, noch leere Von-/Kanal-Felder sind ebenfalls direkt bearbeitbar. Rückmeldung 1 bleibt unverändert.
  Neu erkannte Empfänger unter **ergeht an** und Häkchen bei **Erledigt** erscheinen unmittelbar im
  Formular, bestehende Empfänger bleiben gesetzt. Der Hinweis über übernommene Ankreuzfelder entspricht
  dem aktuellen Formularstand.
  Bereits übereinstimmende, vollständig erkannte Feldwerte erscheinen beim erneuten Scan nicht nochmals
  als Vorschlag; Abweichungen sowie unvollständige Erkennungen bleiben sichtbar. Die normalen Feldsperren
  bleiben bestehen: beim Speichern darf nur eine dem Scan zugeordnete Ergänzung des jeweiligen Kernfelds
  übernommen werden, der bisherige Meldungstext bleibt erhalten. Bei älteren Ausdrucken ist ein klarer
  Abstand zum Drucktext nötig; im Zweifel die ganze Seite prüfen. Änderungen an Datum, Uhrzeit, Typ oder
  Richtung werden nicht übernommen.
* Schief oder kopfüber eingezogene Blätter werden automatisch ausgerichtet.
* Nicht auswertbare Seiten bleiben mit Begründung in der Liste (z. B. „Passmarken nicht gefunden“, „QR-Code nicht
  lesbar“) – Blatt gerade einlegen und erneut scannen.
* Es kann immer nur ein Scan gleichzeitig laufen. Nicht übernommene Seiten werden nach 7 Tagen sowie beim
  Initialsetup bzw. Start eines neuen Stabs entfernt.
* Meldungen, deren Blatt länger als eine Seite ist, können nicht eingelesen werden.
* Ein Ausdruck aus einem früheren Arbeitsbereich wird nicht einer Meldung mit zufällig gleicher Nummer zugeordnet
  („gehört zu einer Meldung aus einem früheren Arbeitsbereich“).

## Bestätigung

Einträge können von berechtigten Rollen bestätigt werden (Feld **bestätigt:** unten im Formular). Die Bestätigung wird
mit Rolle, Benutzer und Zeit gespeichert und im Ausdruck gezeigt.

| Rolle | Darf bestätigen |
|---|---|
| LtStb, LtStbStv | jederzeit |
| S3 | nur, wenn weder LtStb noch LtStbStv angemeldet ist |

Eine Bestätigung kann nur die Rolle zurücknehmen, die sie gesetzt hat. Ausnahme: S3 kann eine LtStb-Bestätigung
zurücknehmen, wenn LtStb/LtStbStv gerade nicht angemeldet ist.

### Wann ist eine Bestätigung Pflicht?

Eine Meldung ist bestätigungspflichtig, wenn

* die Richtung **Ausgang** ist, **und**
* mindestens ein Empfänger außerhalb des Stabs angegeben ist (Sonstiger Empfänger oder eine nicht interne Rolle),
* **und** sie nicht aus dem Postfach einer Stabsstelle „direkt kommuniziert“ wurde.

Solange die Bestätigung fehlt, kann die Meldestelle den Eintrag **bearbeiten, aber nicht drucken**.

### Hinweisbanner im Formular

| Banner | Bedeutung |
|---|---|
| Amber – in Bearbeitung | Ein anderer Benutzer bearbeitet diesen Eintrag gerade; Änderungen sind gesperrt. |
| Amber – Rollensperre | Der Eintrag wurde von einer anderen Rolle bestätigt; nur diese Rolle kann ihn ändern. |
| Amber – Bestätigung | Bestätigungspflichtige ausgehende Meldung ohne Bestätigung: Druck für die MS gesperrt, Bearbeiten möglich. |
| Grün – Erledigt | Von der Meldestelle erledigt; keine Änderungen mehr möglich. |
| Rot – VERWORFEN | Vom Leiter des Stabes verworfen, mit Name, Zeit und Grund; keine Änderungen mehr möglich. |

## Was nach dem Speichern noch geändert werden kann

Nach dem ersten Speichern sind **Datum, Uhrzeit, Typ, Von, Kanal, Richtung und Information** gesperrt (grau
hinterlegt; Maus darauf zeigt den Grund).

**Ausnahme Meldestelle:** Die MS darf diese Felder weiter ändern, solange der Eintrag

* noch **nicht im Mehrkopien-Druck** gedruckt wurde – ein Einzeldruck **Drucken (1 Kopie)** sperrt nicht, damit die MS
  handschriftliche Änderungen des Leiters des Stabes am vorgelegten Ausdruck noch einarbeiten kann,
* noch **nicht erledigt** ist und
* noch **nicht bestätigt** ist (LtStb-Bestätigung, manuelle Bestätigung durch die MS oder „direkt kommuniziert“).

Empfänger, Maßnahmen und Rückmeldung bleiben bis zum Abschluss änderbar.

**Kanal ergänzen:** Stabsstellen erfassen den Kanal bei Ausgängen nicht; bei einem von ihnen erfassten Eingang tragen sie ihn selbst ein. Ist er leer, ergänzt ihn die Meldestelle bis „Erledigt“ –
auch nach einem Druck oder einer Bestätigung durch den LtStb; in diesem Fall ist nur das Feld **Kanal** änderbar.
Ein bereits eingetragener Kanal und per E-Mail direkt kommunizierte Meldungen bleiben unverändert; bei einem von einer
Stabsstelle erfassten Eingang ergänzt die Meldestelle nur einen leer gebliebenen Kanal.

## Erledigt – Abschluss durch die Meldestelle

Die Schaltfläche **Erledigt** sieht nur die Rolle MS. Sie schließt einen Eintrag endgültig ab.

**Wichtig:** Ein erledigter Eintrag kann nicht mehr bearbeitet werden. Dieser Schritt ist nicht umkehrbar.

### Ablauf im Normalfall (Eintrag bestätigt oder nicht bestätigungspflichtig)

1. Der Eintrag wird gespeichert.
2. Er wird als erledigt markiert und gesperrt.
3. Er wird automatisch gedruckt (siehe Kapitel Drucken).
4. Die Übersicht wird wieder angezeigt.

### Sonderfall: ausgehende Meldung ohne digitale Bestätigung

Fehlt bei einer bestätigungspflichtigen Meldung die digitale Bestätigung, fragt ESAS vor dem Abschluss:

„Die Meldestelle bestätigt, dass diese Meldung bereits durch LtStb manuell abgezeichnet wurde und das originale
Meldungsformular dem Archiv beiliegt!“

* **OK** – Abschluss; im Ausdruck steht „Der Benutzer \[Name\] bestätigt, dass der LtStb manuell abgezeichnet hat!“.
* **Abbrechen** – zurück zum Formular, um zuerst die digitale Bestätigung einzuholen.

## Verwerfen – Entscheidung des Leiters des Stabes

Mit **Verwerfen** wird eine gespeicherte Meldung ungültig, die noch nicht erledigt ist. Sie wird **nicht gelöscht**:
Protokollnummer, Inhalt und Verlauf bleiben erhalten.

| Rolle | Darf verwerfen |
|---|---|
| LtStb, LtStbStv | jederzeit bis „Erledigt“ |
| S3 | nur, wenn weder LtStb noch LtStbStv angemeldet ist (wie bei der Bestätigung) |
| MS | nur, wenn der Leiter des Stabes die Meldung **am Ausdruck** verworfen hat. Die Meldestelle bestätigt das im Dialog. Nicht möglich, wenn der Leiter des Stabes die Meldung schon in ESAS bestätigt hat. |

1. Meldung öffnen und **Verwerfen** wählen.
2. Auf Wunsch einen **Grund** eintragen und mit **Meldung verwerfen** bestätigen.

Danach gilt:

* Die Meldung ist **vollständig gesperrt**, auch für den Leiter des Stabes und die Meldestelle. Das lässt sich nicht
  rückgängig machen. Ist der Inhalt doch nötig, legen Sie eine neue Meldung an.
* Formular, Übersicht (Filter **Alle**), Ausdruck, Geschäftsbuch und Meldungshistorie zeigen **VERWORFEN** mit Name,
  Zeit und Grund.
* Sie wird nicht mehr verteilt: **Erledigt** und der Mehrkopien-Druck sind gesperrt. **Drucken (1 Kopie)** liefert ein
  Blatt mit dem Vermerk **VERWORFEN** für die Ablage.
* Eine E-Mail der Meldestelle, die auf die Bestätigung wartet, wird nicht versendet.
* Bereits angelegte Aufgaben bleiben bestehen. Neue Aufgaben entstehen daraus nicht.

Nach „Einsatz beenden“ ist kein Verwerfen mehr möglich, weil das Geschäftsbuch dann abgeschlossen ist.

## Drucken

| Rolle | Druckverhalten |
|---|---|
| MS – Eingang vor „Erledigt“ | **Drucken (1 Kopie)** – eine einzelne Kopie des gespeicherten Eingangs, um die Meldung dem Leiter des Stabes zur Kontrolle vorzulegen. Handschriftliche Änderungen des Leiters des Stabes am Ausdruck kann die Meldestelle danach noch einarbeiten. |
| MS – Ausgang vor „Erledigt“ | kein Druck; Ausgänge werden von der erstellenden Stabsstelle gedruckt. |
| MS – verworfene Meldung | **Drucken (1 Kopie)** – ein Blatt mit dem Vermerk **VERWORFEN** für die Ablage; kein Mehrkopien-Druck. |
| MS – nach „Erledigt“ | **Drucken** – Mehrkopien-Druck gemäß Empfängerliste (erneut druckbar). |
| alle anderen | **Drucken (1 Kopie)** – eine einzelne Kopie, auch vor dem Abschluss (mit Sicherheitsabfrage). |
| Admin | zusätzlich **Leer drucken** – leeres Meldungsformular zum handschriftlichen Ausfüllen (mit Passmarken, wenn im Adminpanel eingestellt). |

**Anzahl der Kopien beim Mehrkopien-Druck** (vom Administrator eingestellt, Adminpanel → Protokoll & Druck →
Druckanzahl):

* **automatisch** – je Empfänger in „ergeht an“ ein Blatt, zusätzlich immer eine Kopie „Archiv“;
* **fix** – genau die eingestellte Anzahl Blätter: Empfängerblätter, bei Bedarf leere Exemplare, das Archivblatt
  zuletzt.

**Wichtig:** Bestätigungspflichtige ausgehende Meldungen kann die Meldestelle erst nach der Bestätigung (digital oder
manuell beim Erledigen) drucken.

**Bestätigungszeile im Ausdruck:** Ist die Meldung bestätigt, steht dort, wer wann bestätigt hat (bzw. der Vermerk zur
manuellen Abzeichnung oder „Durch … direkt kommuniziert“). Ist sie noch nicht bestätigt, steht nur **„Bestätigt
durch:“** mit einer leeren Linie zum händischen Abzeichnen – es wird kein Name und keine Rolle vorgedruckt.

**Firefox:** Die Druck-PDF öffnet sich in einem neuen Tab; dort mit dem Druck-Symbol oder Strg+P drucken. Erscheint
der Tab nicht, Pop-ups für ESAS erlauben. Chrome und Edge öffnen den Druckdialog direkt.

Ist im Adminpanel der Druck mit Passmarken eingeschaltet, tragen die Blätter dicke schwarze Winkel auf den
Rahmenecken, gedruckte Meldungen zusätzlich einen QR-Code (für das Einscannen, siehe „Meldezettel einscannen“). Das Formular bleibt gleich groß.

Ist ein automatischer Druck eingerichtet (Sammeldruck als PDF oder Zeilendruck auf einem Nadeldrucker), druckt der
Server neue Meldungen zusätzlich selbstständig aus.

## Bearbeitungssperre

Öffnet jemand einen Eintrag zum Bearbeiten, ist er für alle anderen gesperrt. Im Formular erscheint ein
amber-farbenes Banner; beim Speichern kommt die Meldung „… – Änderungen sind derzeit gesperrt.“ Die Sperre endet,
sobald der andere Benutzer das Formular schließt.

## Meldung aus einer Aufgabe

Aus dem Aufgabenboard lässt sich eine Meldung für die Meldestelle vorbereiten. Das Formular öffnet sich mit den
Daten der Aufgabe und einem hellblauen Banner „Meldung aus Aufgabe vorbereitet: \[Titel\]“. Nach dem Speichern ist die
Meldung mit der Aufgabe verknüpft.

Ändert und speichert eine andere Rolle als MS oder LtStb eine solche Meldung, fragt ESAS: „Sind Sie sicher?
Änderungen sind nur durch die Meldestelle oder den Leiter des Stabes möglich!“. Die Rolle, die die Aufgabe angelegt
hat, kann die vorbereitete Meldung direkt drucken (1 Kopie).

## Aktionen im Formular

| Aktion | Taste | Beschreibung |
|---|---|---|
| Speichern | Strg+S | Speichern und zur Übersicht. |
| Speichern/Neu | Strg+Shift+S oder Strg+Enter | Speichern und sofort ein neues Formular. |
| Abbrechen | Esc | Formular schließen ohne zu speichern. |
| Drucken | – | Drucken je nach Rolle (siehe Kapitel Drucken). |
| Erledigt | – | Nur MS: endgültig abschließen und automatisch drucken. |
| Leer drucken | – | Nur Admin: leeres Formular drucken (auch im Adminpanel ohne Protokolleintrag möglich). In der Zeile „Bestätigt durch:“ steht eine leere Linie zum händischen Abzeichnen. |
| Ins ETB übernehmen | – | Öffnet einen neuen ETB-Eintrag mit Verweis auf die gespeicherte Meldung (GZ), vorbefüllt mit Richtung, Absender/Empfänger, Betreff und Information sowie Datum/Uhrzeit; vor dem Speichern änderbar (siehe Hilfe Protokolle). |

## Navigation

Rechts unten befinden sich auf jeder Seite dieselben runden Buttons:

| Button | Ziel |
|---|---|
| + | Neuen Protokolleintrag anlegen |
| E | Einsatzstellen-Übersicht |
| A | Aufgabenboard |
| K | Kontakte |
| @ | Postfach (E-Mail) |
| D | Dateiablage |
| P | Protokolle – Geschäftsbuch, Einsatztagebuch, Journale (nur mit Recht „protokolle“) |
| ⚙ | Adminpanel (nur Admin) |
| i | Diese Hilfe |
| roter Button | Abmelden (Maus darauf zeigt den angemeldeten Benutzer) |

Der Button der gerade geöffneten Seite wird ausgeblendet.

## Meldung über den KI-Chat vorbereiten
Bei entsprechender Rollen- und KI-Aktionsfreigabe kann eine Meldung im Aufgabenboard über „Änderung vorbereiten“ erstellt werden. Datum, Uhrzeit, Richtung, Absender/Empfänger, Meldungsart, Information und Empfänger prüfen. Folgeaufgaben werden angezeigt. Erst die Bestätigung legt die Meldung mit automatisch vergebener Geschäftszahl an. Eine mögliche Doppelerfassung wird nicht automatisch bestätigt. Die gewöhnliche Bearbeitung, Bestätigung und Weiterleitung in der Meldestelle bleiben unverändert.

Die Arbeitsansicht S6 zeigt Meldungen an S6 über dieselben bestehenden Meldewege und Berechtigungen.
