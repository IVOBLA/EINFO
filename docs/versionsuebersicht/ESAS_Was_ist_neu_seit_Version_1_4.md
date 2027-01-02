# ESAS – Was ist neu seit Version 1.4

07.12.2026 · BFKDO Feldkirchen

Diese Übersicht fasst alle Neuerungen und Verbesserungen zusammen, die nach dem Übungslauf mit ESAS v1.4
(17.–20.11.2026) umgesetzt wurden. Viele Punkte gehen direkt auf Rückmeldungen und Fehlerbilder aus diesem
Übungslauf und aus den Tests am Testsystem zurück.

**Dokumentationsstichtag:** 07.12.2026 · **Softwarestand:** ESAS nach Version 1.8 (Stand 07.12.2026).
Diese Übersicht enthält nur fachliche Änderungen, also neue Funktionen, geänderte Bedienabläufe und behobene
Fehler mit spürbarer Auswirkung. Technische Änderungen im Hintergrund sind nicht aufgeführt.

**Lesehilfe:** *Neu* = neue Funktion · *Geändert* = geänderter Bedienablauf · *Behoben* = Fehlerkorrektur mit
praktischer Auswirkung.

## 1. Auf einen Blick

* **Demomodus (behoben):** Die Filmauswahl bleibt nach der Anmeldung von LtStb und S2 sichtbar; sie erscheint erst nach dem automatischen Wechsel zur endgültigen Arbeitsansicht. Sie öffnet sich nur einmal je Anmeldung, auch wenn weitere Tabs oder Fenster geöffnet werden.

* **Checklisten-Import/-Export:** CSV (Excel) oder JSON pro Rolle; Probelauf mit Zeilenergebnissen und ausdrücklich bestätigtem Ersetzen.

* **Wiederkehrende Aufgaben (↻):** Folgeaufgabe mit neuer Frist beim Erledigen; Wiederholung gezielt beenden.

* **Checklisten-Ausgabe:** Aufgaben automatisch beim Stabsbeginn und bei neuer Katastrophenkategorie auf die Rollenboards verteilen; fehlende Aufgaben können ohne Doppelte nachgeholt werden.

* **Checklisten:** Administration der Aufgaben-Vorlagen je Katastrophenkategorie und Rolle mit Frist, Reihenfolge, Aktivität und Wiederholungsintervall. Kompakte Pflege im Adminpanel: eine direkt bearbeitbare Tabellenzeile je Eintrag mit gemeinsamen Spaltenüberschriften.

* **Stabsbeginn:** Katastrophenkategorie aus eigenem Katalog im Adminpanel auswählen, getrennt von Einsatzboard-Einsatzarten; Ausgangslage separat erfassen. Kategorie im Einsatztagebuch und als KI-Lagekontext. Bestehende Checklisten können einer neuen Kategorie zugeordnet werden.

* **Einsatzboard:** freie Bereiche als dritte Kachelart, ganze Feuerwehren per Drag & Drop zuordnen, Umschalter
  Stab/BAWZ, Kachelposition auf der Karte verschieben, Summen je Abschnitt
* **Einsatzboard unabhängig vom Stab:** Board, Lagekarte und Import laufen auch nach „Einsatz beenden“ weiter
* **Lagekarte ↔ Einsatzboard (in Prüfung):** Zeichnungen gezielt als Abschnitt, Einsatzstelle oder Bereich
  übernehmen, laufender Abgleich, Verantwortliche je Kachel
* **Protokoll:** sortierbare Übersicht, keine doppelten Meldungen, Korrektur durch die Meldestelle bis zum
  Mehrkopien-Druck, Betreff und automatische Anmerkungen für das Geschäftsbuch, interne Meldungen, handschriftliche
  Meldezettel einscannen
* **Neu: Protokolle (Button P):** Geschäftsbuch nach E-31, Einsatztagebuch (S3) mit Vorschlagseingang,
  Meldungshistorie – jeweils als CSV und Excel
* **Spracheingabe und Textunterstützung:** Diktat, Audiodateien, Textbausteine, österreichische Wortvorschläge
* **Neu:** E-Mail-Postfach je Stabsstelle (@), Dateiablage (D), automatische Mail-Auswertung mit Auswerteregeln
* **Wetter und Pegel:** Warnungen im Stab, Wetter an der Einsatzstelle, Messstationen, Pegel mit Abfluss und Trend,
  ETB-Vorschläge aus Wetter- und Pegellage
* **Adminpanel:** neu gegliedert, Hilfe zu jedem Bedienelement und ausführliche Abschnittshilfen
* **Sicherung:** getrennte interne und externe Zeitpläne, externer Sicherungsassistent mit optionaler
  GPG-Verschlüsselung, Notfallwiederherstellung auf neuem Server

## 2. Einsatzboard und Einsatzstellenverwaltung

### Drei Kachelarten

* *Neu:* Beim Anlegen (**+**) wählen Sie die **Kachelart**: **Einsatz**, **Abschnitt** oder **Freier Bereich**.
  Freie Bereiche (z. B. Bereitstellungsraum) haben eine frei wählbare Bezeichnung, Farbe, Standort und Notiz. Beim Anlegen kann die Bereichsart aus zwölf gängigen Vorschlägen (u. a. Bereitstellungsraum, Reserve, Sammelplatz) gewählt oder eine eigene Bezeichnung eingegeben werden; die Bezeichnung bleibt editierbar. Freie Bereiche
  können einem Abschnitt zugeordnet werden.
* Freie Bereiche werden in Statusseite, Lagekarte und A4-Ausdruck gekennzeichnet und im Spaltenkopf eigens
  gezählt.
* *Behoben:* Eine Kachel ohne Titel wird nicht mehr stillschweigend verworfen; ESAS weist auf das fehlende Feld hin.

### Nicht-Verfügbarkeit von Gruppen und Einheiten

* *Geändert:* Beim Deaktivieren einer Gruppe oder Einheit ist ein Grund verpflichtend anzugeben (maximal 500 Zeichen). Die Dauer bleibt optional. Der Grund wird im Einsatzboard und in der S1-Kräfteverwaltung angezeigt, solange die Nicht-Verfügbarkeit besteht.

### Abschnitte und freie Bereiche als Fläche

* *Neu:* In der ESAS-Karte lassen sich Abschnitte und freie Bereiche als Fläche zeichnen, ändern und entfernen. Es sind
  dieselben Flächen wie in der Lagekarte, jede Änderung erscheint auf beiden Karten.

### Verantwortlicher je Kachel

* *Neu (in Prüfung):* Für Einsatzstellen, Abschnitte und freie Bereiche kann der aktuell Verantwortliche mit
  Funktion und Kontaktmöglichkeit erfasst werden – aus der Kontaktdatenbank oder von Hand. Anzeige auf der Kachel,
  in der Einsatz-Info und in der Lagekarte; nicht freigegebene Kontaktmöglichkeiten bleiben verborgen.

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
  bleiben dann Einsatztagebuch, Geschäftsbuch und Dateiablage, bis ein Initialsetup oder ein neues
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

* *Neu:* Aufgabenkacheln standardmäßig kompakt (Titel und Aktionsschaltflächen); beim Überfahren mit der Maus vorübergehend ausklappen, mit Pfeil dauerhaft ein- und ausklappen. Statuswechsel, Verschieben und Detailansicht bleiben bedienbar.

* *Behoben:* Der Dialog „Aufgabe anlegen“ verliert keine Eingaben mehr, wenn die Seite langsam lädt.
* *Behoben:* Gleichzeitige Änderungen mehrerer Stellen am Aufgabenboard gehen nicht mehr verloren.
* *Geändert:* Das Ziehen einer Aufgabe nach **Erledigt** gilt wie eine Statusänderung als Abschluss (auch für das
  Einsatztagebuch). Reines Umsortieren erzeugt keinen Abschluss.
* *Neu:* Aufgabenereignisse können je nach Regelwerk als Vorschlag oder automatisch ins Einsatztagebuch übernommen
  werden.
* *Geändert:* Aufgaben sind immer bearbeitbar, auch nach **Einsatz beenden**; nur Einsatztagebuch und Geschäftsbuch
  sind dann abgeschlossen.
* *Behoben:* Abgelehnte Änderungen zeigen den Grund im Klartext statt „HTTP 409“.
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
  Meldung nicht im Mehrkopien-Druck gedruckt, nicht erledigt und nicht vom LtStb bestätigt ist; ein Einzeldruck
  (1 Kopie) zur Vorlage beim LtStb sperrt nicht, damit dessen handschriftliche Änderungen eingearbeitet werden können. Wartet eine Meldung auf die Bestätigung,
  ist nur der Druck gesperrt. Die Priorität bleibt LtStb bzw. S3 vorbehalten.
* *Neu:* Der Leiter des Stabes kann Meldungen **verwerfen**. Entscheidet er am Ausdruck, trägt es die Meldestelle nach.
  Die Meldung bleibt erhalten, ist vollständig gesperrt und in Übersicht, Ausdruck und Geschäftsbuch als
  **VERWORFEN** gekennzeichnet.
* *Neu:* Richtung **intern** für stabsinterne Meldungen; **Betreff** wird für das Geschäftsbuch erfasst.
  **Anmerkungen** werden automatisch aus Empfängern und Bearbeitungsverantwortlichen übernommen; die doppelte
  Eingabe entfällt, vorhandene Anmerkungen bleiben erhalten.
* *Neu:* Beim **Stab hochfahren** wird die **Dienststelle (Geschäftsbuch)** erfasst.
* *Neu:* Schaltfläche **Ins ETB übernehmen** im Meldungsformular und in der Einsatz-Info übernimmt eine Meldung (über ihre GZ) bzw. eine Einsatzstelle gezielt ins Einsatztagebuch.

### Druck
* *Behoben:* Auch Rollen mit Protokoll-Leserecht erhalten bei gespeicherten Meldungen **Drucken (1 Kopie)**, ohne Speichern zu dürfen.

* *Neu:* Die Meldestelle ergänzt einen leeren **Kanal** bis „Erledigt“, auch nach Druck oder Bestätigung durch den
  LtStb; Stabsstellen erfassen den Kanal nicht.
* *Neu:* Aus E-Mails erzeugte Protokolleinträge erhalten automatisch den Kanal **E-Mail** und **ergeht an LtStb**.
* *Neu:* Die Meldestelle kann einen gespeicherten **Eingang** vor „Erledigt“ einmal mit **Drucken (1 Kopie)**
  ausdrucken und dem Leiter des Stabes zur Kontrolle vorlegen. Ausgänge druckt weiterhin die erstellende Stabsstelle;
  der Mehrkopien-Druck der Meldestelle bleibt an „Erledigt“ gebunden. Handschriftliche Änderungen des Leiters des
  Stabes am Ausdruck kann die Meldestelle danach noch einarbeiten.
* *Behoben:* Ausgänge mit beim Erledigen bestätigter manueller Abzeichnung durch den LtStb wurden in der
  Meldungsübersicht weiterhin grau als „Bestätigung ausstehend“ angezeigt.
* *Neu:* Die Anzahl der Ausdrucke ist im Adminpanel automatisch (je Empfänger + Archiv) oder fix einstellbar; der
  Blattaufbau bleibt unverändert.
* *Behoben:* Das Drucken eines leeren Meldeformulars funktioniert wieder – auch direkt im Adminpanel, ohne
  Protokolleintrag.
* *Behoben:* Ausdrucke noch nicht bestätigter Meldungen und das leere Meldeformular zeigen nicht mehr
  „Bestätigt durch: LtStb (Leiter Stab)“, sondern nur „Bestätigt durch:“ mit einer leeren Linie zum händischen
  Abzeichnen – auch beim Druck aus der Meldestelle.
* *Behoben:* In Firefox blieb der Druck bei „Vorschau wird vorbereitet“ hängen; die Druck-PDF öffnet sich dort
  jetzt in einem neuen Tab.
* Direkt von einer Stabsstelle per E-Mail kommunizierte Meldungen tragen „Durch <Stelle> direkt kommuniziert“
  (mit Datum/Uhrzeit) statt einer LtStb-Bestätigung.
* Erfasst eine Stabsstelle (S1–S6) selbst einen Eingang – etwa ein Telefonat oder eine Funk-Abklärung mit einer
  Stelle außerhalb des Stabes –, steht ebenfalls „Durch <Stelle> direkt kommuniziert“ (mit Datum/Uhrzeit); eine
  Bestätigung durch den LtStb ist nicht nötig. Den Kanal (z. B. Telefon oder Funk) trägt die Stabsstelle bei diesem Eingang selbst ein; nur ein leer gebliebener Kanal wird von der Meldestelle ergänzt.

### Meldezettel einscannen

* *Neu:* Handschriftlich ausgefüllte Meldezettel lassen sich per manuellem Datei-Upload (JPEG, PNG oder PDF) oder optionalem Netzwerkscanner einlesen (**Scan-Eingang** der
  Meldestelle). Ein ausgefülltes Leerformular wird zu einem Entwurf für einen neuen Eintrag; handschriftliche
  Ergänzungen auf einer gedruckten Meldung (Rückmeldung, Maßnahmen, Erledigt, ergeht an) werden dieser Meldung
  zugeordnet. Angekreuzte Felder werden übernommen, Handschrift wird als Ausschnitt zum Abtippen angezeigt;
  übernommen wird erst mit „Speichern“. Der Scan wird danach in der Dateiablage abgelegt.
* *Behoben:* Handschriftliche Ergänzungen unter dem gedruckten Text in **Information/Auftrag** werden separat angezeigt und werden nach Abgleich und Prüfung im selben Feld angehängt und direkt dort korrigiert oder ohne KI abgetippt. Erkannte leere Von-/Kanal-Felder sind direkt bearbeitbar. Neu erkannte Empfänger und Erledigt-Häkchen werden im Formular zuverlässig übernommen; bestehende Empfänger bleiben erhalten. Bereits übereinstimmende Werte erscheinen beim erneuten Scan und beim Neuanlegen nicht als Vorschlag; unsichere oder abweichende Werte bleiben bis **Übernehmen** sichtbar und werden danach ausgeblendet. Protokollnummern werden nie als Handschrift-Vorschlag angezeigt oder aus dem Scan übernommen; neue Nummern vergibt ESAS. Rückmeldung 1 bleibt unverändert.
* *Geändert:* Die Meldezettel-Auswertung läuft im Hintergrund, damit das Einsatzboard und andere Stabsfunktionen bedienbar bleiben. Bei ausgelasteter Warteschlange wird ein neuer Scan-/Upload-Auftrag vor dem Einlesen abgewiesen und kann später erneut gestartet werden.
* *Neu:* Der Druck mit Passmarken (Voraussetzung für das Einscannen) ist im Adminpanel getrennt für das
  Leerformular und für Meldungsausdrucke einschaltbar; ausgeschaltet bleibt der Ausdruck wie bisher. Die Marken
  sind dicke Winkel auf den vier Ecken des Formularrahmens, das Formular bleibt gleich groß. Nur gedruckte Meldungen tragen einen QR-Code
  (rechts unten in der Bestätigungszeile), das Leerformular nicht.
* *Behoben:* Handyfotos von Meldezetteln (Blatt auf dem Tisch, schräg aufgenommen) werden richtig ausgerichtet;
  heller Kugelschreiber und leicht verrutschte Ankreuzfelder werden erkannt. Denkende Vision-Modelle (z. B.
  qwen3-vl) laufen beim Lesen der Handschrift nicht mehr in eine Zeitüberschreitung.
* *Neu:* Meldezettel können auch als **PDF** eingelesen werden – hochgeladen (auch mehrseitig, je Seite ein Eintrag,
  z. B. aus „Scan to Mail“) oder vom Netzwerkscanner, wenn dieser kein JPEG liefert. Schwarz/Weiß-PDFs von
  Multifunktionsgeräten werden unterstützt.
* *Behoben:* Die Handschrift-KI liest auch das Feld **Information/Auftrag** und hellen Kugelschreiber zuverlässiger:
  Bei fehlenden oder unvollständigen Vorschlägen erfolgen alternative Bildaufbereitung und bei klar getrennten Meldungszeilen eine zeilenweise Auswertung. Nicht vollständig erkannte Felder werden gekennzeichnet; Teilvorschläge werden nicht automatisch übernommen. **KI erneut starten** wiederholt fehlerhafte Felder, erfolgreiche Vorschläge bleiben erhalten.
* *Neu:* **Vorrang für den Scan auf der GPU:** Läuft die Handschrift-KI auf demselben Rechner wie Chat und
  Lageanalyse, wird das Chat-Modell für den Scan entladen; Chat- und Analyse-Anfragen warten, bis alle Scan-Aufträge
  abgearbeitet sind. Danach wird das Scan-Modell entladen und das Chat-Modell wieder geladen.
* *Neu (optional):* **Handschrift mit KI** – die KI liest die Handschrift eingescannter Meldezettel und füllt leere
  Felder als Vorschlag vor; jeder Vorschlag wird vor dem Speichern geprüft.

## 6. Geschäftsbuch und Einsatztagebuch

* *Neu:* Eigener Schirm **Protokolle** (Button **P**, Recht „protokolle“): Geschäftsbuch, Einsatztagebuch und
  Meldungshistorie jeweils als **CSV** und echte **Excel-Datei**. Jede Karte zeigt den tatsächlichen Zeitraum der
  enthaltenen Einträge.
* *Neu:* **Geschäftsbuch** nach ÖBFV Info E-31 / SKKM-Richtlinie mit GZ, Datum/Uhrzeit, Ein/Aus, Absender/Adressat,
  Betreff und Anmerkungen sowie Dienststelle und Ereignis.
* *Neu:* **Einsatztagebuch (ETB, S3)** als eigenständige Chronologie mit eigenem Nummernkreis je Ereignis: Einträge
  erfassen und bearbeiten (Verlauf bleibt nachvollziehbar), Anhänge (bis 20 Dateien/200 MB je Upload, abgelegt im
  Ordner `ETB` der Dateiablage), Spracheingabe und Textbausteine, deutscher Kalender.
* *Geändert:* **Ins ETB übernehmen** (Meldung, Einsatz-Info) befüllt den neuen ETB-Eintrag mit den Angaben der
  Meldung (Richtung, Absender/Empfänger, Betreff und Information, Datum/Uhrzeit) bzw. der Einsatzstelle (Typ, Titel,
  Adresse, Notiz); vor dem Speichern änderbar.
* *Neu:* **Vorschlagseingang:** Ereignisse aus Meldungen, Einsatzstellen, Aufgaben, Wetter und Pegel erscheinen je
  nach Regelwerk als Vorschlag. S3 übernimmt, ergänzt oder verwirft mit **Nicht relevant**.
* *Neu:* Im ETB-Regelwerk sind Einsatzstellen nach **Kachelart** getrennt einstellbar (Einsatz, Abschnitt, Freier
  Bereich), jeweils für Anlegen, Statuswechsel und Einheitenzuordnung. Der ETB-Text nennt die Kachelart.
* *Neu:* Stabsbeginn und -ende werden automatisch und unveränderlich eingetragen; jeder Eintrag führt einen
  verbindlichen Absender.

## 7. Lagekarte

* *Neu:* Einsätze, Abschnitte, freie Bereiche und Fahrzeuge aus ESAS erscheinen als Ebenen; beim Überfahren der
  Markierungen werden Informationen angezeigt.
* *Neu:* Das ESAS-Bedienfeld ist minimierbar und verschiebbar; Einsätze und Fahrzeuge sind einzeln ein- und
  ausblendbar.
* *Neu:* Die Lagekarte springt beim Öffnen automatisch auf das Einsatzgebiet (Startansicht im Adminpanel).
* *Neu:* Automatische Sicherung alle 5 Minuten im Format „Lagekarte“ ohne sichtbaren Export-Dialog, Download der
  letzten Sicherung, Ebene **Einzugsgebiete** mit Gewässerzuordnung.
* *Behoben:* Einsatz- und Fahrzeugmarkierungen lagen in der Lagekarte rund 21 km zu weit südlich.
* *Neu (in Prüfung):* Gezeichnete Flächen und Symbole können per Rechtsklick gezielt als **Einsatzabschnitt**,
  **Einsatzstelle** oder **freier Bereich** übernommen oder mit einer bestehenden Kachel verknüpft werden – über
  den gewohnten Dialog des Einsatzboards. Gewöhnliche Zeichnungen bleiben unberührt.
* *Neu (in Prüfung):* Verknüpfte Flächen werden abgeglichen: Umbenennung in ESAS ändert die Beschriftung,
  Grenzänderungen in der Karte gehen an ESAS, verknüpfte Flächen erscheinen in allen geöffneten Lagekarten.
  Gleichzeitige Änderungen werden als Konflikt angezeigt, bei ESAS-Ausfall bleiben Änderungen ausstehend.
  Schnitte an verknüpften Flächen werden abgeglichen; Popup, Benutzergruppen und Sperre bleiben bei ESAS-Änderungen erhalten.
  Nach einem Schnitt bleiben keine überzähligen Teilflächen mehr auf der Karte.
  Nur Stabsstellen mit Bearbeitungsrecht sehen die schreibenden ESAS-Kontextmenüeinträge.
* *Neu (in Prüfung):* Exportierte Lagekarte-Dateien enthalten verknüpfte Flächen als normale Zeichnungen und sind
  ohne ESAS weiter verwendbar; optional mit einer Momentaufnahme von Einsatzstellen, Abschnitten und Fahrzeugen,
  Verantwortliche nur bei ausdrücklicher Auswahl.
* *Geändert:* Eine ungültige oder unvollständige Datei ersetzt die automatische Sicherung nicht mehr; die
  vorherige Sicherung bleibt zusätzlich erhalten.

## 8. Wetterwarnungen und Pegeldaten

* *Neu:* Wetterwarnungen im Gebiet als Symbol im Einsatz- und Aufgabenboard; neue oder inhaltlich geänderte Warnungen blinken und lösen einmal einen Ton aus. Der Lesestatus gilt je Benutzer über Browserfenster und Neustarts hinweg; gelesene Warnungen sind ohne Hervorhebung weiterhin abrufbar.
* *Neu:* **Wetter an der Einsatzstelle** in der Einsatz-Info (aktuell, nächste 3 h, nächste 48 h).
* *Neu:* Wetterebenen in der Lagekarte: Warnungen, Wetter-Raster, Messstationen (TAWES).
* *Behoben:* Ist das Wetter-Gebiet über Gemeinden festgelegt, deckt das Wetter-Raster nur noch die gewählten
  Gemeinden (plus Rand) ab statt des ganzen umgebenden Rechtecks. Gemeinden wie „Sankt Urban“ (Gemeindeliste) und
  „St. Urban“ (GeoSphere) werden richtig zugeordnet – sie erscheinen in der Karte und erhalten ihre Warnungen.
* *Neu:* **Pegel** an Flüssen und Seen mit Abfluss in m³/s, Trend und Wasserführung (HQ1–HQ100) in Lagekarte und
  KI.
* *Behoben:* Die KI-Lageanalyse erhält den Hinweis auf einen stark steigenden Abfluss auch dann, wenn der Pegel
  bereits HQ1 oder mehr erreicht hat.
* *Neu:* Datenquellen für Wetter und Pegel sind umschaltbar (anderes Bundesland, anderer Dienst); Standard ist
  Kärnten. Ein Ausfall des Nowcasts wird erkannt und für 3 h aus der Prognose ersetzt.
* *Neu:* ETB-Vorschläge einzeln oder gesammelt auswählen und nach Bestätigung gemeinsam verwerfen.
* *Neu:* Wetter- und Pegellage erzeugen während des aktiven Stabs ETB-Vorschläge nach einstellbaren Regeln
  (Adminpanel → ETB-Regelwerk). Verwendete Schwellwerte und Einheiten werden angezeigt, Pegel sind aus
  einer Liste wählbar; Standardregeln mit Hysterese können wiederhergestellt werden. Pegelvorschläge
  lassen sich auf das Einsatzgebiet, nachgewiesene Oberlieger, das Pegelgebiet oder Einzelpegel begrenzen.
* Hinweis: Pegel- und Wetterwerte sind Messwerte bzw. Prognosen der Dienste – keine Abflussprognose.

## 9. E-Mail-Postfächer und automatische Mail-Verarbeitung

* *Neu:* E-Mail-Postfach je Stabsstelle (Button **@**): Eingang und Gesendet, Lesen, Antworten, neue E-Mail, Suche,
  Löschen. Jede Stelle sieht ihr Postfach, LtStb und LtStbStv sehen alle.
* *Neu:* Mehrfachauswahl mit Kontrollkästchen, Bereichsauswahl mit Umschalt, Auswahl aufheben, ausgewählte oder sämtliche Nachrichten des aktuellen Ordners nach Sicherheitsabfrage löschen (auch bei aktiver Suche).
* *Neu:* Empfänger aus **Kontakte**, Editor mit Formatierung, Mailvorlage (Signatur) je Stabsstelle, Textbausteine
  und Spracheingabe.
* *Neu:* Anhänge vom PC oder aus der Dateiablage (bis 10 Dateien/15 MiB); empfangene Anhänge herunterladen oder in
  die Dateiablage übernehmen.
* *Neu:* Mails beim Senden oder Empfangen per Schalter ins Protokoll übernehmen; Antworten auf protokollierte Mails
  werden automatisch als eingehende Meldung mit Verweis angelegt.
* *Behoben:* Antworten auf protokollierte Mails werden wieder automatisch ins Protokoll übernommen (vorher
  Fehlermeldung „UNAUTHORIZED“). Nach „Einsatz beenden“ wird eine solche Antwort bewusst nicht übernommen.
* *Neu:* Für die Meldestelle ist einstellbar, dass Mails erst nach Bestätigung durch den LtStb versendet werden.
* *Neu:* **Automatische Mail-Auswertung** eines separaten Eingangspostfachs (lokaler Ordner, IMAP, POP3): Eine Mail
  ist relevant, wenn der Absender erlaubt ist und die Gewichte der zutreffenden **Auswerteregeln** zusammen die
  **Mindestpunktzahl** (Standard 1) erreichen; bei leerer Regelliste genügt ein erlaubter Absender. Relevante Mails
  werden als eingehende Meldung übernommen und auf Wetterwarnungen geprüft.

## 10. Dateiablage

* *Neu:* Zentrale Dateiablage (Button **D**) im Stil des Windows-Explorers: Zurück/Vor, Ebene höher, Adresszeile,
  Detailliste, Sortieren, Ordner anlegen, Hochladen (bis 200 MB je Datei), Herunterladen, Umbenennen, Löschen,
  Vorschau für PDF und Bilder.
* *Neu:* Freigabe je Ordner und Rolle: kein Zugriff, Lesen, Schreiben; Unterordner erben. Die anlegende Stelle hat
  in ihrem Ordner immer Lesen und Schreiben, der LtStb sieht alles.
* *Neu:* Dateien per Drag & Drop in einen beschreibbaren Unterordner verschieben; Ordner mit einem Klick bzw.
  Fingertipp öffnen.
* *Neu:* Ordner `ETB` mit den Anhängen des Einsatztagebuchs (Eigentümer S3).
* *Neu:* Der Ordner „Meldezettel-Scans“ enthält automatisch abgelegte Scans nach dem Speichern einer Meldung; bei fehlgeschlagener Ablage kann diese im Scan-Eingang ohne doppelte Meldung wiederholt werden.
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
* *Neu:* Live-Diktat mit Whisper: Der Text erscheint satzweise nach jeder kurzen Sprechpause statt erst nach
  **Stopp**. Pausenlänge und maximale Blocklänge sind im Adminpanel einstellbar.
* *Neu:* **Audiodatei** (Funk-Mitschnitt, Sprachmemo) per Button oder Drag & Drop in Text umwandeln – auch für die
  Meldestelle. Das Ergebnis wird nur als Text zum Übernehmen angeboten.
* *Neu:* Textbausteine (Kürzel → Langtext), Wortvorschläge aus einer österreichischen Wortliste (ab 3 Buchstaben,
  bis zu 6 Vorschläge) und Rechtschreibprüfung – alles im Adminpanel schaltbar.
* *Behoben:* Android/Chrome ohne lokales Deutsch-Modell wird sauber erkannt; typische Whisper-Phantomtexte werden
  verworfen.
* *Behoben:* Whisper schreibt keine Geräuschbeschreibungen wie „\*Hupen\*“ oder „\*Telefon klingelt\*“ mehr ins Feld.
* *Behoben:* Bei der Spracherkennung des Browsers (Chrome/Edge) werden Satzanfänge, Hauptwörter und
  Stabsfunktionen (S1–S6, LtStb) großgeschrieben.
* *Behoben:* Die Rechtschreibprüfung markiert Fehler auch in Firefox (Standardsprache jetzt „de“) und auch in
  diktiertem oder aus Audiodateien übernommenem Text.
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
* *Behoben:* Zeitgesteuerte Aufrufe funktionieren wieder zuverlässig und werden bei Fehlern nicht mehr minütlich
  wiederholt; die Fehlerursache wird angezeigt.

### Anmeldung

* *Behoben:* Eine verspätete Serverantwort überschreibt bei langsamem Netz keine bereits erfolgte Anmeldung mehr.
* *Neu:* Logfiles für die Fehlersuche lädt der Administrator unter **Sicherung & Wartung → Wartung** als ZIP herunter.

## 14. Datensicherung und Archivierung

* *Neu:* Getrennte automatische Sicherungspläne für **Core**, **Dateien**, **Config** und **System** – jeweils intern
  und extern, mit eigenen Intervallen für Normalbetrieb und aktiven Stab, Startzeit, Aufbewahrung und optionaler
  Sicherung bei Stabsbeginn und -ende. Zwei Hauptschalter für interne und externe Automatik.
* *Geändert:* Core- und Dateisicherungen werden auch bei aktivem Stab **nie verschoben**; Config-, Geo- und
  Systempakete werden bei aktivem Stab zurückgestellt.
* *Neu:* **Vorhandene Sicherungen** als Tabelle mit einer Zeile je Sicherung, Filter, Download, Journale,
  Rücksichern sowie **Intern löschen** und **Extern löschen**.
* *Neu:* **Manuelle Sicherung:** Operatives Paket (Core + Dateien), Config oder Vollpaket (inkl. Geo); Pakete laufen
  im Wartungsfenster bei inaktivem Stab.
* *Neu:* **Archive** erzeugt „<Einsatztitel>_<Datum>.zip“ mit rücksicherbaren Datenbanksicherungen (Core, Config) sowie
  Einsatztagebuch, Geschäftsbuch-Übersicht und Meldungshistorie als CSV und Excel (nur nach Stabsende).
* *Geändert:* Initialsetup entfernt nach einem geprüften Archiv alle operativen Daten einschließlich ETB und
  Geschäftsbuch sowie Simulationsreste; Konfiguration, Benutzer, Dateiablage und Postfächer bleiben.

## 15. Externe Sicherung und Schlüsselverwaltung

* *Neu:* Sechsstufiger Assistent **Externe Sicherung einrichten**: Ziel, SSH-Zugangsschlüssel (von ESAS erzeugt,
  öffentlicher Teil zum Kopieren/Herunterladen), Prüfung des Server-Fingerabdrucks, optionale GPG-Verschlüsselung,
  Verbindungstest mit Testdatei und SHA-256, externe Automatik.
* *Neu:* GPG ist abschaltbar. Ohne GPG werden die Dateien verschlüsselt übertragen, liegen am Ziel aber
  unverschlüsselt – der Assistent weist darauf hin.
* *Neu:* Externen Bestand abrufen, extern herunterladen und extern löschen – nur über die geprüfte SSH-Verbindung.

## 16. Rücksicherung und Notfallwiederherstellung

* *Neu:* Rücksicherung je Datenbank (Core, Config, Geo) oder als System-/Vollpaket direkt im Adminpanel – aus einer
  vorhandenen Sicherung oder per Upload; Systempakete verlangen zusätzlich die SHA-256 aus der unabhängigen
  Sicherungsinformation.
* **Korrektur gegenüber der bisherigen Übersicht:** Vor einer Rücksicherung wird **keine** automatische
  Sicherheitssicherung des aktuellen Stands erstellt. Bei Bedarf vorher manuell sichern.
* *Neu:* Klare Anzeige, warum eine Rücksicherung gerade nicht möglich ist, mit erneuter Prüfung.
* *Neu:* **Notfallwiederherstellung:** Recovery-Bootstrap, letztes Vollpaket und dessen externe Kopie im Überblick,
  Bestätigung der Schlüsselverwahrung und der letzten Testwiederherstellung, herunterladbare Notfallanleitung.
* *Neu:* Nach einem Totalausfall kann ESAS auf einem neuen Server wiederhergestellt werden (Notfallanleitung);
  danach startet die externe Sicherung erst nach einem erfolgreichen Verbindungstest.

## 17. Initialsetup

* *Geändert:* Initialsetup (Adminpanel) und **Stab hochfahren** (Meldestelle) archivieren zuerst und setzen dann den
  operativen Arbeitsbereich zurück; Nummernkreise beginnen wieder bei 1.
* *Behoben:* Reste einer früheren Simulation (Szenario, ausstehende Aufträge, KI-Gedächtnis) werden vollständig
  entfernt.
* *Geändert:* Nach **Einsatz beenden** entsperrt das Initialsetup ETB, Geschäftsbuch und Dateiablage
  wieder (Normalbetrieb).

## 18. KI und Chatbot

- Zusammenhängende Gespräche: Folgefragen können auf vorherige Fragen und Antworten im selben Chat Bezug nehmen. Mit „Neuer Chat“ wird der Gesprächskontext zurückgesetzt.
* *Geändert:* Der Fragen-Chat der KI-Situationsanalyse ist als Dialog aufgebaut (Frage, Antwort, Frage, Antwort,
  darunter die Eingabe für die nächste Frage); die Schaltflächen „Hilfreich“/„Nicht hilfreich“ gibt es im Chat nicht
  mehr (bei den Handlungsvorschlägen bleiben sie). Die runden Schaltflächen am rechten Rand verdecken das Panel nicht
  mehr.

* *Geändert:* Der Chat nennt Quellen, Paragraphen und Seitenzahlen nur noch, wenn sie in der Wissensbasis gefunden wurden. Findet die Suche nichts, ergänzt ESAS unter der Antwort „Hinweis: Keine Fundstelle in der Wissensbasis.“ Selbst angepasste Chat-Vorlagen bleiben unverändert; das Adminpanel weist auf die aktuelle Regel hin.
* *Behoben:* Fachfragen mit „nächste …“ (z. B. „Übergabe an die nächste Schicht“) werden nicht mehr als Ortssuche behandelt. „Nächstes Krankenhaus“ sucht weiterhin nach Orten.
* *Neu:* Der Lage-Chat beantwortet Fragen zu Einsatzstellen, Meldungen, Einheiten und eigenen Aufgaben mit dem aktuellen
  Stand und nennt die Fundstelle. Er zeigt nur, was die eigene Stabsrolle in ESAS lesen darf.
* *Neu:* Zählungen und einfache Listen beantwortet ESAS im Lage-Chat selbst, ohne KI-Modell und auch während einer
  laufenden KI-Analyse.
* *Geändert:* Im Modus „Allgemein“ antwortet der Lage-Chat ohne Einsatzdaten, nur mit der Wissensbasis.
* *Verbessert:* Der KI sind im Lage-Chat keine Beispielnummern mehr vorgegeben, die sie irrtümlich als Fundstelle nennen
  konnte. Fragen zur Stabsarbeit sind auch ohne angelegten Einsatz vorgesehen.
* *Verbessert:* Der Stabschat erhält Entfernungen und Suchbereich bei Ortsfragen eindeutig beschriftet und bei Fundstellen
  nur den Dateinamen statt eines Zahlenwerts, den er als Seite ausgeben konnte.
* *Behoben:* Die KI kannte den LtStb als „Leiter Technischer Einsatzleitung“ mit Aufgaben des Einsatzleiters. Richtig ist:
  Leiter der Stabsarbeit und Stellvertreter des Einsatzleiters.
* *Verbessert:* Die Vorgaben für die Lageanalyse sind neu und kürzer. Die KI soll erledigte Maßnahmen als erledigt nennen
  und nicht noch einmal vorschlagen, Offenes als offen anführen, Annahmen kennzeichnen und Vorschläge nur
  für Stabsstellen mit Bedarf machen. Selbst angepasste Vorlagen bleiben unverändert.
* *Verbessert:* Die Lageanalyse soll gemeldete Menschen in Not und Rettungswege zuerst behandeln und bei Bahn, Trinkwasser
  und Strom die jeweils zuständige Stelle nennen.
* *Neu:* Übungen lassen sich im Adminpanel unter „KI & Chatbot“, Abschnitt „Übung“, starten, anhalten, fortsetzen und
  beenden. Dort stehen auch Übungszeit, Gefahren und die letzten Ereignisse.
* *Behoben:* ESAS verwarf richtige KI-Vorschläge, wenn eine offene Aufgabe zufällig dieselbe Zahl enthielt.
* *Neu:* Ähnelt ein KI-Vorschlag einer vorhandenen Aufgabe der eigenen Rolle, steht das dabei: „Ähnliche Aufgabe vorhanden“
  oder „Möglicherweise schon erledigt“. Ausgeblendet wird er nur, wenn er gegenüber einer offenen Aufgabe nichts Neues enthält.
* *Verbessert:* Der Lage-Chat soll „Dazu gibt es in ESAS keinen Eintrag“ erst schreiben, wenn weder Einsatzstellen noch
  Meldungen oder Aufgaben zur Frage passen.
* *Verbessert:* Die Zusammenfassung der Lage soll einen Trend oder Ausblick nur noch nennen, wenn die Daten ihn stützen.
* *Neu:* Entfernungen im Lage-Chat haben einen genannten Bezugspunkt, zum Beispiel eine Einsatzstelle oder Adresse. Ist der
  Ort nicht eindeutig, fragt ESAS nach. Neue Objektarten sind unter anderem Hydranten, Saugstellen, Löschteiche, Pumpwerke
  und Defibrillatoren.
* *Neu:* „Welche Einsatzstellen liegen in der Nähe eines Krankenhauses?“ liefert Einsatzstelle, Einrichtung und Entfernung.
* *Verbessert:* Einrichtungen, die in OpenStreetMap nur als Gebäude eingetragen sind, erscheinen jetzt in Geo-Listen und
  Zählungen.
* *Verbessert:* Die Lageanalyse beruht auf richtigen Zahlen zu Einsatzstellen und Kräften, auf allen offenen Einsatzstellen,
  soweit Platz ist, und auf Einrichtungen in deren Nähe. Aufgaben anderer Stellen gehen nur als Anzahl ein.
* *Verbessert:* Der Stabschat findet Fachbegriffe der Stabsarbeit zuverlässiger.
* *Verbessert:* Bezirksfragen ohne Namen nutzen den eigenen Bezirk; bei Tippfehlern schlägt ESAS den richtigen Namen vor.
* *Neu:* Besseres Sprachmodell für den Chat, optionale Websuche mit vorrangigen Quellen (nur Chat, nicht
  Simulation); hilfreiche Webinhalte können in die Wissensbasis übernommen werden.
* *Geändert:* Adressen kommen ausschließlich aus der lokalen Geodatenbank (nicht aus der Wissensbasis).
* *Neu:* Alle Einstellungen des Bereichs „KI & Chatbot“ lassen sich im Adminpanel in eine Datei exportieren und wieder
  importieren. Vor dem Import zeigt ESAS die Unterschiede, die Abschnitte sind einzeln wählbar.
* *Neu:* KI-Kontextparameter und Wetter-/Pegeldaten für Chat und Lageanalyse im Adminpanel einstellbar.
* *Behoben:* Die KI berücksichtigt Wetter- und Pegelwerte ausschließlich im gültigen Einsatzrechteck, ersatzweise im Wetterbereich; ohne gültigen Bereich werden keine Werte übernommen. Die Lagekarte bleibt davon unverändert.
* *Neu:* Je KI-Aufgabe (Chat, Lageanalyse, Simulation, Zusammenfassung …) und für die Wissensbasis ist im
  Adminpanel wählbar, auf welchem Rechner die KI läuft. So kann z. B. die Lageanalyse auf einen zweiten KI-Rechner
  ausweichen, damit der Chat im Einsatz die Grafikkarte des Stabsservers für sich hat.
* *Neu:* Das **Embedding-Modell** der Wissensbasis ist im Adminpanel unter „Knowledge-Basis (RAG)“ wählbar.
  „Ingest starten“ speichert die Auswahl und baut den Index damit neu auf; bis dahin sucht der laufende Chatbot mit dem bisherigen Modell weiter.
* *Neu:* Bei der Wissensbasis zeigt das Adminpanel den Zeitpunkt des letzten Ingests, das verwendete Embedding-Modell und
  den Umfang des Index.
* *Neu:* **Denkmodus** je KI-Aufgabe im Adminpanel: Ein dafür geeignetes Modell überlegt vor der Antwort. Das dauert
  länger und ist standardmäßig aus.
* *Behoben:* Die Wissensbasis lässt sich wieder vollständig neu aufbauen. Danach findet der Chatbot auch später
  hinzugefügte Unterlagen, z. B. das SKKM-Skriptum 2025, den SKKM-Leitfaden für das Risikomanagement, das ÖBFV-Heft 122
  sowie das Kärntner Katastrophenhilfe- und Feuerwehrgesetz. Passt der Suchindex nicht zum eingestellten Modell, weist
  das Adminpanel darauf hin.
* *Neu:* **Übungen laufen nach einem Drehbuch.** Einsatzstellen, Ereignisse, Fristen und Vorräte gibt das Szenario vor. Handelt
  die zuständige Stelle rechtzeitig, entspannt sich die Lage. Bleibt zum Beispiel die Anforderung von Sandsäcken aus, spitzt
  sie sich zu und es kommen weitere Einsatzstellen dazu.
* *Neu:* Anforderungen und Fragen des Stabes werden passend zum Szenario beantwortet, etwa mit einer Teillieferung oder einer
  Rückfrage nach dem Ort.
* *Neu:* Eine Übung läuft nur, solange mindestens eine Stabsstelle angemeldet ist. Sonst steht die Übungszeit.
* *Neu:* Für nicht angemeldete Stellen handelt ESAS rechtzeitig selbst: Es erteilt Aufträge, führt deren Aufgaben, teilt die
  nächstgelegene Einheit zu und bestätigt Meldungen.
* *Geändert:* Eigene Szenariovorlagen brauchen ein Drehbuch. Ohne Drehbuch lassen sie sich nicht mehr starten.

* *Neu:* Bei expliziter Freigabe im Adminpanel kann der KI-Chat Änderungen am Einsatz- und Aufgabenboard vorbereiten. Sie werden erst nach Prüfung der Vorschau und ausdrücklicher Bestätigung durchgeführt.

* *Neu:* Ausdrücklich bestätigtes Benutzer-, Rollen-, Einsatz- und systemweites Wissen kann gespeichert, korrigiert und vergessen werden. Das Adminpanel bietet Suche, Gültigkeit, Verifizierung und Historie.

## Offene bzw. noch nicht freigegebene Punkte

Diese Punkte sind **nicht** als freigegebene Funktionen zu verstehen:

* Die fachliche Gesamtabnahme des aktuellen Stands ist noch offen.
* Lagekarte ↔ Einsatzboard: der Nachweis, dass exportierte Dateien in der unveränderten Original-Lagekarte auf
  einem Rechner ohne ESAS vollständig dargestellt und bearbeitet werden, steht noch aus.
* KI und Simulation sind nicht für den Einsatzbetrieb freigegeben.

## Stabsunabhängiger Demomodus

**Neu:** Im Adminpanel kann der Stabstatus für Vorführungen und Schulungen als Arbeitssperre ausgeschaltet werden. Geschäftsbuch, Meldestelle, Aufgaben und Einsatztagebuch einschließlich Vorschlägen sind dann unabhängig vom tatsächlichen Stabstatus verwendbar. Die Anzeige DEMOMODUS AKTIV kennzeichnet diesen Betrieb. Es wird kein eigener Datenbestand verwendet; alle Änderungen bleiben gespeichert. Nach dem Anmelden bietet ESAS im Demomodus die vorhandenen Schulungsvideos mit Vorschau zur Auswahl an; das Fenster kann ohne Video geschlossen werden.

**Neu:** Im Demomodus zeigt der Anmeldeschirm als Balkendiagramm, wie oft sich jede Stabsstelle bereits angemeldet hat. Die Zahlen lassen sich im Adminpanel unter Import-Einstellungen zurücksetzen. Gezählt wird ab dem Update.


## Ergänzung 11.12.2026 – in Prüfung

- Geo-Listen im KI-Chat zeigen die tatsächliche Trefferzahl und erlauben weitere Ergebnisse per Seitenangabe. Bezirksfragen werden von Einsatzbereichsfragen unterschieden.
- Explizite Vorgaben für Handlungsvorschläge können nach Bestätigung als Rollenwissen gespeichert werden. Handlungsvorschläge richten sich ausschließlich nach aktuellem, rollenspezifischem Handlungsbedarf; ohne Bedarf bleibt die Liste leer.

## Arbeitsplatz S1 Personal (in Prüfung, 13.12.2026)

* **Neu:** Konfigurierbare Desktop-Arbeitsansicht S1 mit Kräfteübersicht, Kräfte nach Zuordnung, bestehenden Aufgaben und Meldungen. Die Gesamtansicht bleibt erreichbar. Die Freischaltung erfolgt im Adminpanel unter Darstellung → Arbeitsansichten.
* **Geändert:** S1 kann mit den bestehenden Zuordnungsaktionen freie Kräfte direkt per Drag-and-drop auf aktive Abschnitts- und freie Bereichskacheln im Panel „Kräfte nach Zuordnung“ (keine Einsatzstellen) ziehen. Taktische Einsatzzuweisungen bleiben unverändert berechtigt; die Personallage folgt SKKM S. 41, 12–13 und 43.
* **Neu:** Gesamtmannschaft je Feuerwehr direkt in S1 ändern, solange keine Einheit einer Kachel zugeordnet ist. Zusatzmannschaft wird automatisch angelegt oder angepasst; bei Unterschreiten der ursprünglichen Fahrzeugstärke werden die Abzüge auf Fahrzeuge verteilt.
* **Neu:** Einsatzdauer je Einheit und längste Einsatzdauer je Feuerwehr für die Ablöseplanung; kompakte, farblich gegliederte Kräfteverwaltung mit Ziehbereichen rechts neben dem Zuordnungspanel mit verschiebbarem Spaltentrenner; Zuordnung per Drag-and-drop; farblich abgesetzte Summen (übrige freie Bereiche unter „Sonstige“), konfigurierbare gelbe/rote Einsatzzeit-Grenzwerte und auf-/absteigende Sortierung über alle Spaltenüberschriften.
* **Geändert:** Alle Arbeitsansichten: Panelhöhe am unteren Rand mit der Maus oder Pfeiltasten ändern; kleine Symbolschaltflächen für Maximieren/Wiederherstellen und Ausblenden. Der senkrechte Spaltentrenner liegt nicht mehr über geöffneten Dialogen.
* **Geändert:** S1 zeigt „Aktuell Beteiligt“ als Summe der Kräfte und Fahrzeuge im Einsatz, Bereitstellungsraum, in der Reserve und unter Sonstige. Frei verfügbare und nicht verfügbare freie Kräfte werden nicht mitgezählt. Kompakte Bereichskacheln zeigen Fahrzeuganzahl, Mannschaftsstärke und die zugeordnete Rahmenfarbe. Such- und Filterleiste steht direkt über der Tabelle; Nicht verfügbar steht ganz rechts.
* **Behoben:** Die S1-Gesamtmannschaft wird auch beim Klick außerhalb des Feldes gespeichert; fehlgeschlagene Eingaben bleiben zur Korrektur sichtbar.
* **Behoben:** Fehlende Mannschaftsstärken werden im Arbeitsplatz nicht als bestätigte Null ausgegeben; Kartensummen folgen den bisherigen Board-Regeln.
* **Geändert:** SKKM-Abgrenzung in bestehenden KI-Rollenbeschreibungen für S1: Unterbringung planen, Unterkünfte durch S4 bereitstellen (S. 41, 44). Keine neue Personalverwaltung.


## Rollenverwaltung (13.12.2026)

* **Behoben:** Unzulässige Kombinationen von Anzeige-Rolle und Stabsrolle oder Schreibrechten werden bereits im Adminpanel verhindert. Bei einer aktiven Anzeige-Rolle ist edit gesperrt. Speicherfehler zeigen die konkrete Ursache; ungespeicherte Eingaben bleiben erhalten.

## Arbeitsplatz S3 Einsatz und allgemeine Arbeitsansichten (in Prüfung, 13.12.2026)

* **Neu:** Vorhandene Stabsrollen können ihre Desktop-Arbeitsansicht aus dem Modulkatalog zusammenstellen; das Adminpanel zeigt fehlende Modulrechte an. Jedes Modul einschließlich des Hauptmoduls ist einzeln abwählbar; ohne berechtigtes Modul bleibt die Gesamtansicht verfügbar.
* **Neu:** S3 arbeitet mit Einsatzboard, Kräfteeinteilung, Aufgaben, Meldungen, Lagekarte und Einsatztagebuch ohne zusätzliche operative Datensätze. Die Kräfteübersicht erscheint ausschließlich im Modul Kräfteverwaltung, nicht zusätzlich im Einsatzboard. Eine Auswahl „Zuweisen an …“ ergänzt Drag-and-drop für Feuerwehren.
* **Geändert:** Aktivierte und berechtigte Arbeitsansichten werden an der Startadresse automatisch geöffnet und sind über das Menü erreichbar.
* **Geändert:** Eindeutig definierte SKKM-Standardrechte können im bestehenden Rollenpanel erweitert, verringert und zurückgesetzt werden. Abweichungen sind sichtbar. Das Einsatztagebuch ist fachlich S3 zugeordnet (SKKM S. 43).

- 13.12.2026 – Arbeitsansichten: Persönliche Panelreihenfolge, Position links/rechts/gesamte Breite und verschiebbare Spaltentrennung für alle Arbeitsplätze; Standardlayout wiederherstellbar.

- 13.12.2026 – S1: Nach einem Speicherfehler kann die aktuelle Mannschaftsstärke geladen werden, ohne den eingegebenen Entwurf zu verwerfen.

- 13.12.2026 – Arbeitsansichten: Kompaktes Zahnrad im Kopfbereich; Layout speichern nur bei geöffneter Konfiguration. Abschnittsfilter und Suche nur bei sichtbarem Einsatzboard; PDF, Import und Lagekarte bleiben in der Gesamtansicht.

- 13.12.2026 – S3: Im ETB-Panel offene Vorschläge mit aufklappbaren Details, Übernehmen und Verwerfen statt Kurzansicht vorhandener Einträge; bisherige Dialogschaltflächen bleiben erhalten.

- 14.12.2026 – Arbeitsansichten: Stab/BAWZ-Umschalter nur bei sichtbarem Einsatzboard, Abschnittskacheln oder Kontaktübersicht. Manuell eingestellte Panelhöhen werden mit **Layout speichern** persönlich gespeichert und beim Öffnen wiederhergestellt.

## Arbeitsplatz S5 – Öffentlichkeitsarbeit (14.12.2026)

* **Neu:** Bestehendes S5-E-Mail-Postfach direkt als auswählbares Arbeitsansichtsmodul; keine zusätzlichen Mailrechte oder Social-Media-Anbindung.

## Arbeitsplatz S6 – Kommunikation

S6 kann Meldungen, Aufgaben und das lesbare Einsatzboard in einer persönlichen Arbeitsansicht kombinieren. Das gesonderte Kontaktrecht ermöglicht die Pflege von Verantwortlichen und Kontaktmöglichkeiten ohne taktische Änderungen.

- Berechtigungsabhängige Schaltflächen auch in Einsatzboard, Meldestelle, Aufgabenboard und Dateiablage: nicht erlaubte Aktionen werden ausgeblendet, reine Anzeigen bleiben bestehen.
- Einsatz-Info: Ausgabe- und Bildanforderungsschaltflächen nur mit Einsatzboard-Bearbeitungsrecht; ETB-Übernahme nur mit ETB-Bearbeitungsrecht.
- S6: Ohne Board-Schreibrecht ist die Einsatz-Info auf Kontaktpflege beschränkt. Mit erweitertem S6-Recht oder Personalunion mit Board-Schreibrecht stehen in Arbeits- und Gesamtansicht dieselben Kachelaktionen bereit. Telefonsymbol und Kontaktübersicht bleiben auf Kontaktpflege beschränkt. Die Kontaktübersicht startet mit **Handlungsbedarf**.
- S6: Konfigurierbare Kontaktübersicht nicht archivierter Kacheln mit Kontaktstatus, Filter, Suche und direkter Kontaktbearbeitung. Im Stabmodus nur Abschnitte und freie Bereiche, im BAWZ-Modus auch Einsatzstellen.

- Aktive Arbeitsansichten öffnen sich am Desktop automatisch direkt nach der Anmeldung. Auch breite Touch-Bildschirme werden unterstützt. Bei vorübergehenden Verbindungsproblemen wird die Auswahl erneut geladen, statt auf eine falsche Ansicht zu wechseln.

- Geografische Infrastrukturfragen erkennen Krankenhäuser, Polizeiinspektionen und Feuerwehrhäuser ohne Verwechslung mit Ortsnamen.

## Optionaler KI-Modellbenchmark – noch nicht freigegeben

* Fehlgeschlagene Fälle lassen sich unter einer neuen Lauf-ID wiederholen. Die ursprünglichen Ergebnisse bleiben erhalten.

* Die Laufplanung kann bei jedem Modell einen Parameter gegenüber dem Basisprofil variieren. Die Anzeige schätzt die maximale Schrittzahl vor der Planung. Die GPU-Automatik lässt die Layerzahl offen.

* Für abgeschlossene Läufe können Administratoren die Modellantwort je Fall mit dem Prüfkriterium vergleichen und eine begründete Bewertung speichern. Vergleiche und Exporte berücksichtigen die jüngste Revision. Rohantworten, Prüferkennung und Begründung bleiben intern.

* „Server abrufen“ zeigt Basismodell und Zeitlimit. Über „Modellserver“ lassen sich geeignete installierte Vergleichsmodelle auf mehreren Servern auswählen. Die Planung prüft, ob die ausgewählten Versionen noch vorhanden sind.
* „Prüfpaket“ und „Bewertungen importieren“ ermöglichen eine Fachprüfung durch Claude. Die Bewertung reicht von 0 bis 3 Punkten. Bei gleicher Qualität entscheidet die Laufzeit.
* Für Stabschat und Zusammenfassung zeigt „Profil prüfen“ nach einem vollständigen Qualitätsvergleich die bisherigen und neuen Werte. Erst die Bestätigung ändert die Einstellungen. „Rückfall prüfen“ bietet den gesicherten Stand an, solange die Aufgabe unverändert ist und das Modul installiert bleibt.
* Nur bei gesonderter Ausführungsfreigabe zeigt das Adminpanel Kurztests und vollständige Standardläufe für Stabschat und Zusammenfassungen. Planung und Start sind getrennt. Die Steuerung zeigt Fortschritt und Restzeit und unterstützt Pause, Fortsetzung und kontrollierten Abbruch. Die Installation lässt die Ausführung gesperrt.

* Unter „KI-Modell-Verwaltung“ können Administratoren mit „Benchmark deaktivieren“ den Zugriff auf Katalog und Ergebnisse sperren. „Benchmark aktivieren“ öffnet ihn wieder. Gespeicherte Daten bleiben erhalten. Die Schalter erscheinen nur bei entsprechend eingerichtetem Zusatzmodul.
* Ein bedingt sichtbarer Administrationsbereich für den KI-Modellbenchmark stellt Standardfälle, eigene Testfälle und deren Revisionen, die Freigabe manuell geprüfter Scan-Referenzen sowie vorhandene Ergebnisexporte bereit. Produktive Modellparameter werden nicht automatisch übernommen. Ergebnisexporte enthalten vorhandene Laufzeit-, Token-, OCR- und Retrieval-Messwerte; nicht gemessene Werte bleiben unbekannt. Zusätzlich gibt es einen lesbaren PDF-Ergebnisbericht mit Stichprobenumfängen, Zeit- und Token-Quantilen und Qualitätskennzeichen je Vergleichsgruppe. Er enthält keine Modell-Rohantworten und stellt keine Modellfreigabe dar. Bei lokalen Messungen zeigen die Exporte auch die höchste beobachtete CPU- und GPU-Auslastung sowie die belegten RAM- und VRAM-Werte des gesamten Rechners. Die Anzahl der Stichproben hilft bei der Einordnung. Für entfernte Server bleiben diese Angaben leer. Mit „Ergebnisse“ sehen Administratoren für jede Aufgabenart die Formatquoten, offenen und gescheiterten Pflichtprüfungen, Laufzeiten und Systemwerte der getesteten Modelle. „Versionen“ zeigt die genauen Modell-, Profil- und Testrevisionen.
* Die Admin-Hilfe beschreibt den geprüften Wiederanlauf nach einem Prozessabbruch. Die Referenzmessung berücksichtigt den gespeicherten Denkmodus der jeweiligen Aufgabe.
* Der PDF-Bericht erklärt, wann die Zeit bis zum ersten sichtbaren Antwortteil messbar ist.
* Die Ausführung von Modellbenchmarks geben Administratoren im Adminpanel mit „Ausführung freigeben“ frei (entsperrter Master-Key, kein aktiver Stab) und sperren sie nach dem Messfenster mit „Ausführung sperren“. Jede Freigabe und Sperre wird mit Zeitpunkt und Benutzer protokolliert.
* Messläufe zur Simulation entfallen, weil die Übung nach dem Drehbuch rechnet. Frühere Simulationsläufe bleiben lesbar.
* Zusätzlich lassen sich Lageanalyse und Lagefragen als Kurztest oder mit allen Standardfällen sowie die aktiven eigenen Fälle einer Textaufgabe ausführen.
* Die Laufliste nennt je Lauf Aufgabe, Modell, Zeitpunkt und Status. Weitere Aktionen stehen unter „Mehr“. Läufe mit überholten Testfällen sind ausgeblendet und lassen sich mit „Ältere Läufe anzeigen“ einblenden. Administratoren können einzelne oder mehrere ausgewählte Läufe nach Rückfrage löschen. Schlägt ein Lauf fehl oder lehnt ESAS den Start ab, stehen Grund und Handlungshinweis im Adminpanel, auch nach einem Neustart. Die Modellauswahl erscheint als Tabelle, Testkatalog und Eingabeformulare sind aufklappbar.
* Während eines Benchmarks oder einer Rücksicherung nennt der Anmeldeschirm den Grund der Sperre und gibt die Anmeldung danach von selbst frei.
* Der Benchmark lässt sich auch nach einem beendeten Stab ausführen, ohne Initialsetup. Ein aktiver Stab oder ein eingeschalteter Demomodus verhindert den Start weiterhin.
* Beim Start eines Benchmarklaufs stoppt ESAS Fetcher, Chatbot und Worker selbst und startet sie nach dem Lauf wieder; geladene Modelle auf dem Modellserver werden vorher entladen. Läuft beim Start noch ein anderer Vorgang, wartet ESAS und versucht es selbst erneut. Endet er nicht, startet ESAS sich einmal neu und setzt die Läufe fort. Gestartete Läufe gehen auch nach einer automatischen Abmeldung weiter. Fällt ein Modell während des Laufs kurz aus, lädt ESAS es neu und wiederholt den Fall einmal.
* Der Stabschat lässt sich zusätzlich mit der eigenen Wissensbasis messen („Stabschat · mit Wissensbasis“). Das Modell erhält dabei dieselben Fundstellen wie im Betrieb. Das Prüfpaket zeigt je Frage die gefundenen Abschnitte und ist als vertraulich gekennzeichnet. Hat sich die Wissensbasis geändert, zeigt der Vergleich „nicht vergleichbar – Wissensbasis geändert“.
* Die Referenzantworten der 40 Stabschat-Fragen sind anhand der hinterlegten Fachunterlagen geprüft und nennen die maßgebliche Quelle.
* Die Gruppen „Lagefragen · mit Einsatzdaten“ und „Lagefragen · mit Wissensbasis“ messen den Lage-Chat in ESAS mit einer erfundenen Übungslage bzw. mit der eigenen Wissensbasis.
* Die „Geo-Suche“ (bisher „Wissenssuche“) ist als Kurztest und mit allen 50 Fällen ausführbar. Sie prüft Orts- und Einrichtungsfragen mit einem fiktiven Bestand.
* Ausgefüllte Meldezettel lassen sich als ZIP-Datei im Adminpanel importieren. Der neue Lauf „Meldezettel-Scan“ zeigt je Bildmodell, wie viele Zeichen, Wörter und Felder richtig gelesen wurden.
* Mehrere geplante Läufe lassen sich mit „Alle geplanten nacheinander starten“ automatisch hintereinander ausführen. Nach einem Fehler folgt wahlweise der nächste Lauf.
* „Messplan importieren“ plant mehrere Läufe aus einer Datei. Vorher prüft ESAS, ob Einstellungen und Modelle zum Messplan passen. Bei Bedarf stellt ESAS das Embedding-Modell um und baut den Wissensindex neu auf. Gestartet wird erst in der Laufliste.
* Verfängt sich ein Modell in einer endlosen Wiederholung, zählt die Antwort als nicht abgeschlossen. Der Lauf geht weiter.
* Prüfpaket und JSON-Export nennen den Test und alle KI-Einstellungen des Laufs, das Prüfpaket auch die gemessenen Zeiten. Der Dateiname enthält Test und Zeitpunkt.
* Offen: echte Messung am Zielrechner und fachliche Gesamtabnahme. Das Zusatzmodul ist keine Voraussetzung für ESAS.
