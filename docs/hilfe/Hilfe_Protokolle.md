# ESAS/EINFO – Protokolle (Geschäftsbuch und Einsatztagebuch)

Benutzerhandbuch für das Stabspersonal. Version 2.1, Stand 12/2026.

## Übersicht

Der Schirm **Protokolle** (Button **P** rechts unten, Adresse `/#/protokolle`) bündelt die Journale des Stabs:

| Journal | Inhalt | Datei |
|---|---|---|
| Einsatztagebuch (ETB) | Eigenständige Chronologie wesentlicher Ereignisse, Entscheidungen und Maßnahmen (S3). | Einsatztagebuch.csv / .xlsx |
| Geschäftsbuch – Übersicht | Eine Zeile je Geschäftszahl (GZ) mit aktuellem Bearbeitungsstand. | Geschaeftsbuch.csv / .xlsx |
| Geschäftsbuch – Meldungshistorie | Fortlaufendes Meldungsjournal: eine Zeile je Anlage, Änderung, Druck, Erledigung oder Verwerfen. | protocol.csv / .xlsx |
| Lagejournal | Änderungen an Lage und Einsatzstellen. | Lage_log.csv / .xlsx |

Jede Karte nennt Dateiname und den **tatsächlichen Zeitraum** der enthaltenen Einträge (oder einen Hinweis, wenn
das Journal leer ist). **Aktualisieren** liest den Stand neu ein.

Geschäftsbuch und Einsatztagebuch folgen der ÖBFV Info E-31 und der SKKM-Richtlinie für das Führen im
Katastropheneinsatz: Das Geschäftsbuch (Meldesammelstelle) registriert jede ein- und ausgehende Meldung mit GZ; das
Einsatztagebuch (S3) hält nur die wesentlichen Ereignisse fest und ist kein Abbild aller Meldungen.

## Berechtigungen

Den Zugriff steuert die Recht-Spalte **protokolle** im Adminpanel (**Zugang & Benutzer → Rechte pro Rolle**):

| Stufe | Wirkung |
|---|---|
| none | Kein Zugriff; der Button P ist ausgeblendet, der Schirm meldet „Keine Berechtigung“. |
| view | Journale ansehen und als CSV/Excel herunterladen; Einsatztagebuch lesen. |
| edit | Zusätzlich Einträge im Einsatztagebuch anlegen, bearbeiten und Vorschläge entscheiden. |

Jeder Aufruf und jeder Download wird am Server geprüft.

## Herunterladen

* **CSV herunterladen** – Semikolon-getrennt, UTF-8; Zellen werden so geschrieben, dass Excel sie nicht als Formel
  ausführt.
* **Excel (.xlsx)** – echte Excel-Datei. Der Browser kann Excel nicht selbst starten: Datei nach dem Download aus
  der Download-Liste öffnen.

Geschäftsbuch-Spalten in E-31-Reihenfolge: GZ, Datum/Uhrzeit der Registrierung, Ein/Aus, Absender/Adressat,
Betreff, Anmerkungen (inkl. Weiterleitung/Auszeichnung); Dienststelle und Ereignis stehen als Kopfangaben am Ende
jeder Zeile. Betreff und Dienststelle werden in der Meldestelle erfasst. Die Anmerkungen werden automatisch aus
„ergeht an“ (Weiterleitung) und den Verantwortlichen der Maßnahmen (Bearbeitung) gebildet. Bisherige manuelle
Anmerkungen bleiben zusätzlich erhalten. Eine Federführung wird nicht automatisch unterstellt (siehe Hilfe Meldestelle).

## Einsatztagebuch (ETB)

**ETB öffnen** öffnet das Einsatztagebuch als großes Fenster (fast bildschirmfüllend). Es gliedert sich in drei
farblich getrennte Bereiche:

| Bereich | Farbe | Inhalt |
|---|---|---|
| Vorschläge | gelb | Automatisch erkannte Ereignisse, die S3 übernehmen oder verwerfen kann. |
| Einsatztagebuch – Einträge | grau | Alle vorhandenen ETB-Einträge. |
| Neuer ETB-Eintrag | blau | Eingabemaske für einen neuen Eintrag. |

Vorschläge und Einträge sind zunächst eingeklappt; die Anzahl steht im Kopf. Jede Zeile ist kompakt; ein Klick
(oder Enter) zeigt die Details.

### Neuer Eintrag

* **Richtung** – Eingang, Ausgang oder Intern.
* **Absender/Empfänger** – bei eingehenden Informationen der Absender, bei ausgehenden Absender und Empfänger. Jeder
  Eintrag führt einen verbindlichen Absender; ist er automatisch, wird er als „Absender (automatisch)“ angezeigt.
* **Information** – Freitext mit Textbausteinen, Wortvorschlägen und Spracheingabe (Mikrofon) wie in der
  Meldestelle.
* **Ereigniszeit (optional)** – Datum/Uhrzeit im Format TT.MM.JJJJ HH:MM mit deutschem Kalender; ohne Angabe gilt
  die Erfassungszeit.
* **Anmerkungen** – optional.
* **Anhänge auswählen** – mehrere Dateien (bis 20 Dateien, 200 MB je Upload). Sie werden in der Dateiablage im
  Ordner `ETB` abgelegt (Name `ETB-<Nr> - <Originalname>`, Eigentümerrolle S3). Schlägt ein Upload fehl, steht
  **Upload erneut versuchen** zur Verfügung.

Die laufende Nummer (Lfd. Nr.) vergibt ESAS je Ereignis fortlaufend.

### Einträge bearbeiten

Mit Schreibrecht lassen sich bei bestehenden Einträgen Information, Anmerkungen, Richtung, Absender/Empfänger und
Ereigniszeit ändern (**Bearbeiten** → **Änderungen speichern**) und weitere Anhänge hinzufügen. Nummer,
Registrierungszeit, Ersturheber und Verweise bleiben unverändert; jede Änderung wird mit Vorher-/Nachher-Stand
gespeichert.

### Vorschläge

Je nach **ETB-Regelwerk** (Adminpanel → Protokoll & Druck) erscheinen Ereignisse aus Meldungen, Einsatzstellen,
Aufgaben sowie aus Wetter- und Pegellage als Vorschlag:

* **Übernehmen** – Information prüfen oder ergänzen und als ETB-Eintrag übernehmen.
* **Nicht relevant** – verwirft den Vorschlag; der Standardgrund „Nicht relevant“ wird revisionssicher gespeichert,
  eine eigene Begründung ist optional.
* **Mehrfachauswahl** – einzelne Vorschläge oder alle offenen Vorschläge über das Kästchen im Tabellenkopf auswählen. **Ausgewählte verwerfen** verwirft nach Bestätigung alle markierten Vorschläge gemeinsam mit dem Grund „Nicht relevant“. Bereits übernommene Einträge bleiben unverändert. Nur mit Schreibberechtigung verfügbar.
* **Wetter- oder Pegellage ins ETB übernehmen** – lädt die aktuellen Wetter- und Pegeldaten und übernimmt sie als
  Lageaufnahme mit Quellbeleg.

Einsatzstellen unterscheidet das Regelwerk nach **Kachelart**. Für **Einsatz**, **Abschnitt** und **Freier Bereich**
ist jeweils getrennt einstellbar, ob Anlegen, Statuswechsel und Einheitenzuordnung nicht, als Vorschlag oder
automatisch ins ETB kommen. Vorschlag und ETB-Text nennen die Kachelart, z. B. „Abschnitt erstellt – Nord“.

Technische Quellangaben erscheinen nicht in den fachlichen Anmerkungen und Exporten.

### Gezielt übernehmen

Im Meldungsformular und in der Einsatz-Info gibt es die Schaltfläche **Ins ETB übernehmen**. Sie öffnet das
Einsatztagebuch mit einem neuen Eintrag, der auf die Meldung (GZ) bzw. die Einsatzstelle verweist und schon
vorbefüllt ist:

| Quelle | Übernommen wird |
|---|---|
| Meldung | Richtung (Eingang/Ausgang/Intern), bei Eingang der Absender („Von“), bei Ausgang der externe Empfänger, Betreff und Information als ETB-Information, Datum und Uhrzeit der Meldung als Ereigniszeit |
| Einsatzstelle | Typ, Titel und Adresse als ETB-Information, Notiz als Anmerkung |

Alle Angaben lassen sich vor dem Speichern ändern. Übernommen wird der Stand, der im Formular angezeigt wird. Nach dem
Speichern bleibt nur der Verweis stehen – ein zweiter Eintrag muss neu ausgefüllt werden.

### Stabsbeginn und Stabsende

Beginn und Ende der Stabsarbeit trägt ESAS automatisch und unveränderlich ein („Stab hochfahren“ bzw. „Einsatz
beenden“ in der Meldestelle).

## Betriebszustände

| Zustand | Protokolle-Schirm |
|---|---|
| Normalbetrieb (kein Stab) | Journale lesbar und herunterladbar. Für ETB-Einträge zuerst einen Einsatz eröffnen („Zum Erfassen zuerst einen Einsatz eröffnen“). |
| Aktiver Stab | Volle Funktion; Vorschläge werden erzeugt. |
| Beendeter Stab | Journale bleiben lesbar und herunterladbar; es entstehen keine neuen Einträge oder Vorschläge („Einsatz beendet: Es werden keine neuen Vorschläge erzeugt“). |
| Stabsunabhängiger Demomodus | ETB kann unabhängig vom Stabstatus erfasst und bearbeitet werden; neue automatische Einträge und Vorschläge entstehen ab Aktivierung (gemäß ETB-Regelwerk). Rollenrechte bleiben unverändert. |

Mit jeder automatischen Core-Sicherung werden Einsatztagebuch und Geschäftsbuch zusätzlich als CSV und Excel
gesichert; **Archive** im Adminpanel legt sie ins Einsatzarchiv.

## Hinweise und Fehlermeldungen

| Meldung | Bedeutung / Abhilfe |
|---|---|
| Keine Berechtigung für Protokolle | Recht „protokolle“ fehlt – Administrator kontaktieren. |
| … – noch nicht vorhanden | Das Journal enthält noch keine Daten; Download erst danach möglich. |
| Stabsstart noch nicht abgeschlossen | Das Hochfahren läuft noch; kurz warten und aktualisieren. |

## Navigation

Rechts unten: **i** öffnet diese Hilfe, **E** Einsatzboard, **A** Aufgabenboard, **M** Meldestelle, **K** Kontakte,
**@** Postfach, **D** Dateiablage, **⚙** Adminpanel (nur Admin); der rote Button meldet ab. Der Button der gerade
geöffneten Seite wird ausgeblendet.

## Einsatztagebuch: KI-Änderungsvorschlag
Bei entsprechender Rollen- und KI-Aktionsfreigabe kann ein ETB-Eintrag im Aufgabenboard vorbereitet werden. Nur bei aktivem Stab bzw. erlaubtem Demomodus kann der vorhandene ETB-Service einen bestätigten Eintrag speichern. Die Vorschau prüfen, insbesondere Richtung, Information, Ereigniszeit und gegebenenfalls GZ oder Einsatzstellenbezug.
