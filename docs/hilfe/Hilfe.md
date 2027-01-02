# ESAS/EINFO – Einsatzstellen-Übersicht

Benutzerhandbuch für das Stabspersonal. Version 2.1, Stand 12/2026.

## Übersicht

Das Einsatzboard ist die zentrale Übersicht aller laufenden Einsätze. Es ist als Kanban-Board mit drei Spalten
aufgebaut. Links daneben steht die Liste der freien Einheiten.

| Spalte | Bedeutung |
|---|---|
| Neu | Alle neu eingegangenen oder manuell angelegten Einsätze. |
| In Bearbeitung | Einsätze, die aktiv bearbeitet werden. |
| Erledigt | Abgeschlossene Einsätze. |

Jede Spalte zeigt im Kopf die Anzahl der Einsätze (⬛), Abschnitte (🗺️), freien Bereiche (📍), zugewiesenen
Einheiten (🚒) und eingesetzten Personen (👥). Links oben steht, wann das Board zuletzt geladen wurde.

Das Board kennt drei **Kachelarten**:

| Kachelart | Verwendung |
|---|---|
| Einsatz | Einzelne Einsatzstelle (manuell angelegt oder importiert). |
| Abschnitt | Gruppiert Einsätze räumlich, hat eine eigene Farbe und zeigt die Summe der Kräfte. |
| Freier Bereich | Ort ohne eigenen Einsatz, z. B. Bereitstellungsraum oder Sammelplatz; eigene Bezeichnung und Farbe, optional einem Abschnitt zugeordnet. |

Diese Hilfe öffnet sich auch auf der Statusseite, der Anmeldeseite und im Adminpanel (Button **i** rechts unten).

## Rollen und Berechtigungen

Standardmäßig gelten folgende Rechte. Der Administrator kann sie im Adminpanel unter **Zugang & Benutzer → Rechte pro
Rolle** ändern – auch für die Rolle Admin.

| Rolle | Beschreibung | Berechtigung |
|---|---|---|
| Admin | Systemadministrator | Bearbeiten |
| S2 | Lage und Information | Bearbeiten |
| LtStb | Leiter des Stabes | Bearbeiten |
| MS | Meldestelle | Nur Ansicht |
| S1 | Personal (SKKM S. 41) | Einsatzboard: Nur Ansicht; gesondertes Personalrecht |
| S3, S4, S5, S6 | Stabsstellen | Nur Ansicht |

Mit der Berechtigung **Bearbeiten** können Sie Einsätze anlegen und verschieben, Fahrzeuge zuweisen, die
Verfügbarkeit von Einheiten ändern, importieren und die erledigten Einsätze leeren. Mit **Nur Ansicht** sehen Sie
alle Informationen, können aber nichts ändern. S1 verfügt bei entsprechendem Personalrecht über die unten beschriebenen beschränkten Ressourcenaktionen; allgemeine Einsatzboard-Rechte bleiben davon getrennt. PDF-Ausgabe, manueller Import und Anlage von Einsatzkacheln werden bei fehlendem Einsatzboard-Bearbeitungsrecht ausgeblendet. In Arbeitsansichten erscheint die Kachelanlage nur bei sichtbarem Einsatzboard. Reset im Demomodus ist ausschließlich für Admin sichtbar. Ohne Recht zur Kartenstärken-Bearbeitung bleibt die Mannschaftszahl als reine Anzeige erhalten.

### Aufgaben der Rollen am Einsatzboard

* **S2 / LtStb** – legen Einsätze an und verwalten sie, weisen Fahrzeuge zu, ändern Verfügbarkeiten, importieren
  Daten und erstellen PDFs.
* **S1 – Personal** – führt die Kräfteübersicht, fordert Kräfte an, stellt Kräfte und Reserven bereit, plant und führt Ablösen durch, plant Unterbringung und führt den Stabsdienstplan (SKKM S. 41). Zuordnungen zu aktiven Abschnitten und freien Bereichen (keine Einsatzstellen) sowie Kartenstärken können mit Personalrecht bearbeitet werden; taktische Aufträge durch EL/S3 (S. 12–13, 43). Die aktivierbare Desktop-Arbeitsansicht und die bestehenden Softwarelücken sind in der **Hilfe – Arbeitsplatz S1 Personal** beschrieben.
* **S3 – Einsatz** – beobachtet den Einsatzverlauf und bereitet operative Entscheidungen vor.
* **S4 – Versorgung** – Überblick über eingesetzte Einheiten für die Logistikplanung.
* **MS – Meldestelle** – beobachtet die Lage, um eingehende Meldungen richtig zuzuordnen.

## Kopfbereich

| Element | Bedeutung |
|---|---|
| Zuletzt geladen | Uhrzeit des letzten Imports bzw. Ladens (Maus darauf zeigt die Quelle). |
| Stab / BAWZ | Umschalter der Ansicht: **Stab** zeigt nur Abschnitte und freie Bereiche, **BAWZ** alle Kacheln. Die Wahl bleibt im Browser gespeichert. Zähler, Suche und Lagekarte bleiben in beiden Ansichten vollständig; PDF und Import bei entsprechendem Bearbeitungsrecht. |
| Laufband | Aktuelle Lagemeldungen (aus den Aufgaben der Rolle S2), alle 30 Sekunden aktualisiert. Maus darauf hält es an. |
| Abschnitt | Zeigt nur die Einsätze eines Abschnitts („Alle anzeigen“ = kein Filter). Ein aktiver Filter ist farbig hinterlegt. |
| Suche | Durchsucht Titel, Typ, Ort und Notizen aller Einsatzkarten und die freien Einheiten. Nicht passende Karten werden ausgeblendet. |
| Glocke (neue Meldungen) | Anzahl der ungelesenen Protokolleinträge für Ihre Rolle. Klick öffnet die Meldestelle, gefiltert auf Ihre Rolle. |
| Wetterwarnungen | Symbol mit Anzahl ungelesener Wetterwarnungen im Gebiet, Farbe nach der höchsten ungelesenen Stufe (gelb, orange, rot). Siehe Kapitel Wetter. |
| PDF | Öffnet die aktuelle Einsatzübersicht als PDF in einem neuen Fenster. |
| Import | Löst sofort einen Import aus, ohne auf den nächsten automatischen Abgleich zu warten. |
| Lagekarte | Öffnet die Lagekarte in einem neuen Tab (siehe Kapitel Lagekarte). |
| Auto-Import | Zeigt, ob der automatische Import läuft und wann er stoppt. |

### Hinweiston

Ein kurzer Ton kündigt neue Einsätze an. Er kommt nur für Einsätze, die **neu** hinzugekommen sind und **nicht von
Ihnen selbst** angelegt oder per Sofort-Import geholt wurden. Beim Öffnen oder Neuladen der Seite und bei Änderungen
an bestehenden Einsätzen gibt es keinen Ton; geänderte Karten werden nur optisch markiert.

Browser spielen Töne erst ab, nachdem Sie einmal in die Seite geklickt oder eine Taste gedrückt haben. Klicken
Sie nach dem Öffnen daher einmal irgendwo in die Seite.

## Eine Einsatzkachel anlegen

Klicken Sie auf den **+**-Button rechts unten. Es öffnet sich das Formular **Einsatzkachel anlegen**:

* **Kachelart** – Einsatz, Abschnitt oder Freier Bereich. Bei Freier Bereich kann unter **Bereichsart** eine häufige Bezeichnung (z. B. Bereitstellungsraum, Reserve, Sammelplatz) gewählt oder eine eigene eingegeben werden. Die übernommene Bezeichnung bleibt frei bearbeitbar.
* **Typ** – Einsatzart aus der Auswahlliste (nur bei Einsätzen; die Liste pflegt der Administrator).
* **Titel** – kurze Beschreibung; bei Einsätzen vom Typ vorbelegt, bei freien Bereichen z. B. „Bereitstellungsraum“.
  Ohne Titel wird nicht gespeichert – ESAS markiert das Feld.
* **Ort** – Adresse; beim Tippen erscheinen Vorschläge aus der lokalen Geodatenbank, die Koordinaten werden
  automatisch ermittelt.
* **Notiz** – optionale zusätzliche Informationen.
* **Abschnitt** – Einsätze und freie Bereiche können einem vorhandenen Abschnitt zugeordnet werden.
* **Abschnitts- bzw. Bereichsfarbe** – Farbe von Abschnitten und freien Bereichen.
* **Verantwortlicher / Kontakt** (optional, für alle drei Kachelarten) – siehe unten.

Mit **Anlegen** wird die Kachel erstellt, mit **Drucken** zusätzlich gleich ausgedruckt.

### Verantwortlicher und Kontaktmöglichkeit

Jede Kachel kann den aktuell Verantwortlichen tragen, z. B. Einsatzleiter vor Ort, Abschnittsleiter oder Leiter
Bereitstellungsraum. Die Angabe ist freiwillig; bestehende Kacheln bleiben ohne Eintrag gültig.

* **In Kontakten suchen** – ab zwei Zeichen werden passende Kontakte aus der ESAS-Kontaktdatenbank angezeigt. Nach
  der Auswahl werden Name und Funktion übernommen; unter **Erreichbar über** wählen Sie die passende dienstliche
  Kontaktmöglichkeit (Telefon, Funkrufname, E-Mail usw.). Es wird kein neuer Kontakt angelegt.
* **Manuell** – ist die Person nicht in den Kontakten, tragen Sie Name, Funktion, Art und Kontaktmöglichkeit direkt
  ein. Diese Angaben gelten nur für diesen Einsatz.
* **Angaben entfernen** – löscht Verantwortlichen und Kontaktmöglichkeit der Kachel. Name, Funktion und
  Kontaktmöglichkeit lassen sich auch einzeln ändern.

Die Kachel zeigt den Verantwortlichen kompakt unter dem Titel (👤), die Einsatz-Info vollständig. Ist ein Kontakt
in der Kontaktdatenbank für Ihre Rolle nicht freigegeben, sehen Sie Name und Funktion, aber nicht die
Kontaktmöglichkeit („nicht freigegeben“). Wurde der Kontakt in der Kontaktdatenbank gelöscht, bleiben die Angaben
der Kachel erhalten und sind mit „Kontakt nicht mehr in der Kontaktdatenbank“ gekennzeichnet (⚠).

### Abschnitte: Fahrzeuge und Mannschaft

Abschnittskacheln zeigen die Fahrzeuge und die Mannschaft aus den direkt zugewiesenen Einheiten **und** aus allen
zugeordneten Einsätzen und freien Bereichen. Aktive Abschnitte zählen die aktuellen Kräfte aus „Neu“ und „In
Bearbeitung“, erledigte Abschnitte die historischen. Die Gesamtstärke eines aktiven Abschnitts kann von Hand
angepasst werden; gespeichert wird nur der Unterschied zur berechneten Stärke der zugeordneten Kacheln.

## Einsatzkarten verwalten

### Karten verschieben (Drag & Drop)

Ziehen Sie eine Einsatzkarte mit der Maus in eine andere Spalte:

* **Neu → In Bearbeitung** – der Einsatz wird aktiv bearbeitet.
* **In Bearbeitung → Erledigt** – der Einsatz wird abgeschlossen; es erscheint eine Sicherheitsabfrage.
* Innerhalb einer Spalte ändern Sie die Reihenfolge, z. B. für Prioritäten.

### Einsatzdetails anzeigen und bearbeiten

Die Karten sind platzsparend verkleinert. Fahren Sie mit der Maus über eine Karte, werden die Schaltflächen sichtbar.
Ein Klick auf **?** öffnet die Einsatz-Info mit:

* Titel, Typ, Einsatz-ID, Alarmzeit, alarmierte Einheiten, Notiz
* Adresse, Koordinaten und Abschnitt
* **Verantwortlich** – Verantwortlicher und Kontaktmöglichkeit (siehe oben)
* **Lagekarte** – ob die Kachel mit einer Zeichnung der Lagekarte verknüpft ist (Kachel mit ◈). **In Lagekarte
  zeigen** springt in einer geöffneten Lagekarte zur Fläche (sonst wird die Lagekarte geöffnet); **Verknüpfung
  aufheben** löst nur die Verbindung – Kachel, Kräfte und Zeichnung bleiben bestehen.
* **Wetter an der Einsatzstelle** (aufklappbar, siehe Kapitel Wetter)
* **Uploads** – Bilder und Dateien, die zu diesem Einsatz hochgeladen wurden (Klick öffnet die Datei)

Für S6 ohne Einsatzboard-Schreibrecht ist die Einsatz-Info auf die Kontaktpflege beschränkt. Mit einem erweiterten S6-Board-Schreibrecht oder einer weiteren Rolle mit Board-Schreibrecht stehen in Arbeits- und Gesamtansicht die gleichen Kachelaktionen zur Verfügung. Das Telefonsymbol und die S6-Kontaktübersicht bleiben immer auf Kontaktpflege beschränkt; dort entfallen ETB-Übernahme, Mailversand der Einsatzkarte, Bildanforderung, Drucken und Lagekartenaktionen. Das persönliche Postfach und die Meldungs-/Aufgabenbearbeitung bleiben unverändert.

Außerhalb der Kontaktansicht erscheinen die Schaltflächen **Mail senden**, **Bearbeiten**, **Bild anfordern** und **Drucken** nur mit Bearbeitungsrecht für das Einsatzboard. **Bearbeiten** setzt zusätzlich eine bearbeitbare Kachel voraus. **Ins ETB übernehmen** erscheint nur mit eigener ETB-Bearbeitungsberechtigung. Die bestehenden Rechte werden dadurch nicht geändert.

| Schaltfläche | Funktion |
|---|---|
| Mail senden | Schickt die Einsatzinformationen per E-Mail an die vom Administrator festgelegten Empfänger. |
| Bearbeiten | Felder ändern; mit **Speichern** übernehmen. Auch über das Bleistift-Symbol direkt auf der Karte. |
| Bild anfordern | Upload-Link für Bilder von der Einsatzstelle (siehe unten). |
| Drucken | Ausdruck mit allen Einsatzinformationen und Kartenausschnitt. |

**Fahrzeug- und Personenzuweisung:** Ein Klick auf das Fahrzeug- oder Personen-Symbol in der Karte erlaubt, die
Zuordnung der Einheiten und die Anzahl der Einsatzkräfte von Hand anzupassen.

### Bild anfordern

So holen Sie Bilder von der Einsatzstelle:

1. **Bild anfordern** klicken und die Telefonnummer des Empfängers eingeben.
2. Den angezeigten QR-Code mit dem Mobiltelefon scannen. Er öffnet die Nachrichten-App (Android) mit fertiger SMS.
3. Der Empfänger bekommt einen Link zu einer Seite, auf der er Bilder direkt zu diesem Einsatz hochladen kann. Der
   Link gilt nur begrenzte Zeit.

Den Link können Sie auch kopieren und anders versenden (z. B. per E-Mail). Hochgeladene Bilder erscheinen in der
Einsatz-Info unter **Uploads**.

### Erledigte Einsätze leeren

Im Kopf der Spalte **Erledigt** räumt **🗑 Leeren** alle erledigten Karten vom Board. Sie werden archiviert und
bleiben in den Daten erhalten.

## Fahrzeuge und Einheiten

### Seitenleiste „Einheiten (frei)“

Links sehen Sie alle verfügbaren Einheiten, gruppiert nach Standort. Gruppen lassen sich auf- und zuklappen; ein
Klick auf die Überschrift „Einheiten (frei)“ klappt alle Gruppen gleichzeitig auf oder zu.

### Fahrzeug einem Einsatz zuweisen

Ziehen Sie ein freies Fahrzeug aus der Seitenleiste auf eine Einsatzkarte. Es erscheint auf der Karte und
verschwindet aus der Liste der freien Einheiten.

### Ganze Feuerwehr zuweisen

Neben jedem Standort in der Seitenleiste steht das Symbol **👥** („Gesamte Feuerwehr … zuordnen“). Ziehen Sie es
auf eine Einsatzkachel, werden alle regulären, verfügbaren Fahrzeuge dieser Feuerwehr gemeinsam zugewiesen.
Einzelne Fahrzeuge können Sie danach wie gewohnt weiter verschieben.

### Fahrzeug umweisen

Ziehen Sie den Fahrzeug-Chip von einer Einsatzkarte auf eine andere. Das Fahrzeug wird beim alten Einsatz
abgemeldet und dem neuen zugewiesen.

### Fahrzeug klonen

Betreut ein Fahrzeug gleichzeitig mehrere nahe beieinanderliegende Einsatzstellen, klonen Sie es mit einem
Doppelklick und weisen den Klon der zweiten Einsatzstelle zu. Die Mannschaftsstärke danach von Hand anpassen.

### Nächstgelegene Einheiten anzeigen

Ein Klick auf das Fahrzeug-Symbol einer Einsatzkarte lässt die nächstgelegenen freien Einheiten in der Seitenleiste
kurz pulsieren; die zugehörigen Gruppen klappen automatisch auf.

### Fahrzeugverfügbarkeit ändern

* **Einzelnes Fahrzeug** – Verfügbarkeits-Schalter neben dem Fahrzeug. Optional mit Dauer, z. B. „30“ für 30 Minuten
  oder „2h“ für 2 Stunden; danach ist das Fahrzeug automatisch wieder verfügbar.
* **Ganzer Standort** – Schalter neben dem Gruppennamen; alle Fahrzeuge des Standorts werden nicht verfügbar.
* Für beide Schalter gilt: Nach der optionalen Dauer ist der Grund der Nicht-Verfügbarkeit verpflichtend anzugeben (maximal 500 Zeichen). Ohne Grund oder bei Abbruch bleibt die Verfügbarkeit unverändert. Der Grund wird bei der Gruppe bzw. Einheit angezeigt. Nach Wiederverfügbarkeit entfällt die Anzeige.

### Neues Fahrzeug anlegen

Über **+ Einheit** erfassen Sie ein neues Fahrzeug mit Standort, Fahrzeugname und Mannschaftsstärke.

### Farbkodierung der Einheiten

| Farbe | Bedeutung |
|---|---|
| Grüner Rand | Einheit verfügbar, nicht alarmiert. |
| Blauer Rand | Einheit alarmiert, noch nicht im Einsatz. |
| Roter Rand | Einheit im Einsatz. |

## Import und Export

* **Automatischer Import** – Einsätze werden automatisch aus externen Quellen übernommen; Einstellungen im Adminpanel.
  Der Import läuft unabhängig vom Stab, auch nach „Einsatz beenden“.
* **Import** – sofortiger Import ohne Warten auf den nächsten Abgleich. Sofort-Importe lösen keinen Hinweiston aus.
* **PDF** – Einsatzübersicht als PDF.
* **Lagejournal** – die Änderungen an Lage und Einsatzstellen stehen auf dem Schirm **Protokolle** (Button **P**)
  als CSV und Excel zur Verfügung (früher Schaltfläche „Log (CSV)“).

## Kartenansicht in der Einsatz-Info

Die Einsatz-Info zeigt eine Karte (OpenStreetMap) mit dem Einsatzort:

* **Aktueller Einsatz** – roter Pin.
* **Andere aktive Einsätze** – blaue Pins.
* **Zugewiesene Fahrzeuge** – eigene Symbole; Fahrzeuge mit GPS werden alle 5 Sekunden aktualisiert.
* **Fahrzeuge ohne GPS** – lassen sich per Drag & Drop auf der Karte positionieren.
* **Kachelposition** – mit Bearbeitungsrecht lässt sich die Markierung jeder Kachel (Einsatz, Abschnitt, freier
  Bereich) an den tatsächlichen Standort ziehen. Die Position wird gespeichert und protokolliert; schlägt das
  Speichern fehl, springt die Markierung zurück. Fahrzeuge mit GPS oder manueller Position bleiben unverändert.

### Abschnitte und freie Bereiche als Fläche

Die ESAS-Karte (Schaltfläche **Karte** auf der Kachel) zeigt alle Flächen von Kacheln in **Neu** und **In
Bearbeitung** in der Kachelfarbe und mit Bezeichnung. Es sind dieselben Flächen wie in der Lagekarte: Was Sie hier
zeichnen, erscheint dort, und umgekehrt.

Mit Bearbeitungsrecht am Einsatzboard stehen in der Karte eines Abschnitts oder freien Bereichs bereit:

| Schaltfläche | Wirkung |
|---|---|
| Fläche zeichnen | Eckpunkte anklicken, mit Doppelklick abschließen. Danach lassen sich die Punkte noch verschieben. |
| Fläche bearbeiten | Punkte ziehen. Die kleinen Punkte dazwischen fügen Eckpunkte ein, **Entf** löscht den gewählten Punkt. |
| Fläche speichern / Abbrechen | Übernimmt bzw. verwirft die Zeichnung. Erst nach dem Speichern sehen sie andere. |
| Fläche entfernen | Löscht die Fläche nach einer Sicherheitsabfrage aus ESAS und aus den Lagekarten. Kachel und Kräfte bleiben. |

Hat die Kachel weder Position noch Adresse, übernimmt sie die Position aus der Fläche. Ändern Sie die Farbe der Kachel,
ändert sich eine in dieser Farbe gezeichnete Fläche mit. Hat inzwischen jemand anderer die Fläche geändert, meldet
ESAS das und überschreibt nichts von selbst. Ist die Kachel in der Lagekarte mit einem Symbol verknüpft, heben Sie
zuerst in der Einsatz-Info die Verknüpfung auf. Flächen lassen sich auch nach „Einsatz beenden“ bearbeiten.

Die Kartenkacheln werden am Server zwischengespeichert; bereits angezeigte Gebiete funktionieren daher auch ohne
Internet.

## Lagekarte

Der Button **Lagekarte** im Kopfbereich öffnet die Lagekarte (lagekarte.info) in einem neuen Tab. ESAS ergänzt sie
um ein eigenes Bedienfeld **ESAS**:

* **Verschieben** – an der Kopfzeile „ESAS“ ziehen; Doppelklick setzt die Position zurück.
* **Minimieren** – Knopf **–** bzw. **+** in der Kopfzeile.
* **⌖ Zum Einsatzgebiet** – richtet die Karte auf das Einsatzgebiet aus.

Beim Öffnen springt die Lagekarte automatisch auf das Einsatzgebiet (Standard: Bezirk). Hat jemand die Karte schon
verschoben oder ein Projekt mit eigener Ansicht geladen, bleibt diese. Welches Gebiet gilt, legt der Administrator
im Adminpanel unter **Karte & Geodaten → Lagekarte-Startansicht** fest.

### Ebenen im ESAS-Bedienfeld

| Ebene | Inhalt |
|---|---|
| Einsätze | Einsatzstellen, Abschnitte und freie Bereiche aus dem Einsatzboard (rot, alle 30 Sekunden aktualisiert). Maus darauf zeigt Titel und Details. Mit einer Zeichnung verknüpfte Kacheln erscheinen zusätzlich als Fläche (siehe unten). |
| Fahrzeuge | Fahrzeugpositionen (blau; GPS bzw. von Hand gesetzt). Fahrzeuge ohne Position werden nicht gezeigt. Maus darauf zeigt Details. |
| Einzugsgebiete | Teilgebiete der Gewässer (ab mittlerer Zoomstufe). Klick auf ein Teilgebiet zeigt das gesamte oberliegende Einzugsgebiet. Mit **Gewässer suchen** (z. B. „Tiebel“) springen Sie zu einem Gewässer. |
| Wetterwarnungen | Gemeinden mit Wetterwarnung, Farbe nach Stufe; Klick zeigt Text, Auswirkungen und Empfehlungen. |
| Wetter-Raster | Gemessene und erwartete Werte als farbige Fläche. Kennwert auswählbar: Niederschlag 1 h / 24 h (gemessen), nächste 3 h, nächste 48 h, Schneefall, Böen, Wind, Temperatur, Schneefallgrenze. Legende mit Stand der Daten. |
| Messstationen | Wetterstationen mit aktueller Temperatur; Klick zeigt Wind, Niederschlag (Messintervall, 1 h, 24 h) und weitere Messwerte. |
| Pegel (aktuell) | Pegel an Flüssen und Seen. Beschriftung: Abfluss in m³/s mit Trendpfeil (▲ steigend, ▼ fallend, ▶ gleichbleibend), bei Seen Wasserstand in cm. Farbe nach Wasserführung (blau normal, gelb ab HQ1, orange ab HQ5, rot ab HQ30, violett ab HQ100). Klick zeigt Abfluss, Mittelwert, nächste HQ-Stufe, Wasserstand, Wassertemperatur, Verlauf und Niederschlag im Einzugsgebiet. Blasse Marker = Messung älter als 3 Stunden. |

Alle Pegel- und Wetterwerte sind **Messwerte bzw. Prognosen der Wetterdienste – keine Abflussprognose**. Offizielle
Hochwasserwarnungen kommen vom Hydrographischen Dienst des Landes.

### Zeichnungen mit dem Einsatzboard verknüpfen

Gezeichnet wird wie gewohnt mit den Werkzeugen der Lagekarte. Eine Zeichnung wird nur dann zu einer ESAS-Kachel,
wenn Sie das ausdrücklich wählen. Klicken Sie dazu mit der **rechten Maustaste** auf die Fläche bzw. das Symbol;
im Kontextmenü der Lagekarte stehen zusätzlich die ESAS-Einträge:

| Eintrag | Wirkung |
|---|---|
| ESAS: Als Einsatzabschnitt übernehmen | Nur für Flächen. Öffnet in einem eigenen Fenster den gewohnten Dialog **Einsatzkachel anlegen**, vorbefüllt mit Kachelart und Beschriftung. Erst mit **Anlegen** entsteht die Kachel; die Fläche bleibt als Zeichnung bestehen und ist danach verknüpft. |
| ESAS: Als Einsatzstelle übernehmen / Als freien Bereich übernehmen | Ebenso für Flächen oder Symbole (Punkte). |
| ESAS: Mit bestehender Kachel verknüpfen … | Auswahl einer vorhandenen, noch nicht verknüpften Kachel. Es wird nichts neu angelegt; Status, Kräfte und Bezeichnung der Kachel bleiben. |
| ESAS: Kachel öffnen | Öffnet die Einsatz-Info der verknüpften Kachel (mit Verantwortlichem, Bearbeiten usw.). |
| ESAS: Bezeichnung in ESAS übernehmen … | Erscheint, wenn die Beschriftung in der Karte von der Kachel abweicht. Öffnet die Bearbeitung der Kachel mit der Beschriftung als Vorschlag – übernommen wird erst mit **Speichern**. |
| ESAS: Verknüpfung aufheben | Löst nur die Verbindung (Sicherheitsabfrage). Kachel, Kräfte und Zeichnung bleiben. |

Wird der Dialog abgebrochen oder geschlossen, bleibt die Zeichnung eine gewöhnliche Zeichnung – es entsteht keine
Kachel. Kreise und Linien können nicht übernommen werden. Blockiert der Browser das ESAS-Fenster, erlauben Sie
Pop-ups für die Lagekarte.

**Abgleich:** Die Bezeichnung führt ESAS – eine Umbenennung der Kachel ändert die Beschriftung der Fläche in allen
geöffneten Lagekarten. Verschieben Sie die Grenze einer verknüpften Fläche, übernimmt ESAS die neue Fläche
automatisch; die Position der Kachel folgt der Fläche nur, solange sie nicht von Hand gesetzt wurde. Verknüpfte
Flächen erscheinen in allen geöffneten Lagekarten (auch bei anderen Stabsstellen). Zeichenvorgänge ändern nie
den Status oder die Kräfte einer Kachel; gewöhnliche Zeichnungen haben keinerlei Auswirkung auf ESAS.
Mit dem nativen Schneidewerkzeug können Sie eine verknüpfte Fläche auch ausschneiden; Innenringe und
getrennte Teilflächen werden als eine verknüpfte Geometrie abgeglichen. Der Schnitt ist keine Löschung.
Popup-Inhalt, Gruppen und die native Sperre bleiben bei einer Umbenennung oder Grenzänderung aus ESAS
erhalten. Auch beim Schneiden oder automatischen Einblenden neu verknüpfter Flächen bleiben die
bestehenden Benutzergruppen einschließlich ihrer Sichtbarkeit erhalten. Die Sperre verhindert lokale Bearbeitung, nicht die Übernahme eines bestätigten ESAS-Stands.
Bei bereits beschrifteten Punkt-Symbolen wird die Beschriftung ebenfalls aktualisiert, ohne Symbol und Drehung
zu ändern. Punkt-Symbole ohne vorhandene native Beschriftung erhalten derzeit nicht automatisch eine Beschriftung.
Stabsstellen ohne Bearbeitungsrecht am Einsatzboard sehen die schreibenden ESAS-Kontextmenüeinträge nicht.

**Maus auf einer verknüpften Fläche** zeigt Bezeichnung, Kachelart, Verantwortlichen und – sofern für Ihre Rolle
freigegeben – die Kontaktmöglichkeit.

**Im ESAS-Bedienfeld** steht die Anzahl verknüpfter Objekte und der Zustand der Verbindung:

* **Synchronisierung unterbrochen / Änderung(en) ausstehend** – ESAS ist gerade nicht erreichbar. Sie können normal
  weiterzeichnen; Grenzänderungen werden gesendet, sobald die Verbindung wieder besteht.
* **Konflikt** – jemand anderer hat dieselbe Fläche inzwischen geändert. Wählen Sie **ESAS-Stand laden** (Ihre
  Änderung wird verworfen) oder **Meinen Stand senden** (Ihre Fläche ersetzt die andere). Nichts wird still
  überschrieben.
* **Zeichnung entfernt** – Sie haben eine verknüpfte Zeichnung gelöscht. Die ESAS-Kachel und ihre Kräfte bleiben;
  wählen Sie **Verknüpfung aufheben** oder **Zeichnung wiederherstellen**.
* Wird eine verknüpfte Kachel archiviert, gelöscht oder im Einsatzboard von der Lagekarte gelöst, bleibt die
  Zeichnung als gewöhnliche Zeichnung erhalten. Nur **Fläche entfernen** in der ESAS-Karte nimmt sie auch aus den
  Lagekarten.
* **Anzeige wartet, bis der Dialog der Lagekarte geschlossen ist** – ESAS fügt Flächen nie ein, während ein Dialog
  der Lagekarte offen ist oder gerade gezeichnet bzw. bearbeitet wird.

### Export und Weitergabe

Verknüpfte Flächen sind gewöhnliche Lagekarte-Zeichnungen. Eine mit **Daten exportieren** (Format „Lagekarte“)
gespeicherte Datei ist für die Weitergabe an lagekarte.info ohne ESAS, ohne ESAS-Konto und ohne Verbindung
zu ESAS vorgesehen. Der unabhängige Nachweis mit der unveränderten Original-Lagekarte ist noch offen (A11/A12). Ob die Datei zusätzlich eine Verknüpfungskennung enthält, legt der
Administrator fest (Adminpanel → Lagekarte – Startansicht); sie enthält nie Kachel-IDs, Benutzer- oder
Kontaktdaten.

**ESAS-Ebenen in Export aufnehmen** (ESAS-Bedienfeld) legt beim nächsten Export zusätzlich eine Momentaufnahme als
eigenständige Kartenobjekte (Kreise mit Beschriftung) in die Datei:

* **Einsatzstellen** und **Abschnitte/Bereiche** – Kacheln mit Position, die nicht schon als verknüpfte Fläche
  enthalten sind (keine Doppelobjekte).
* **Fahrzeuge** – aktuelle Fahrzeugpositionen.
* **Verantwortliche/Kontakte** – nur wenn ausdrücklich angehakt: Verantwortlicher und freigegebene
  Kontaktmöglichkeit als Objektinformation (Klick auf das Objekt).

Die Momentaufnahme wird nur in die Datei geschrieben; die Karte selbst bleibt unverändert. Wird eine exportierte
Datei wieder eingelesen, bleiben gewöhnliche Zeichnungen gewöhnliche Zeichnungen. Eine Verknüpfung wird nur
wiederhergestellt, wenn sie eindeutig zur eigenen ESAS-Kachel gehört und die Fläche unverändert ist; Kopien,
abweichende oder fremde Flächen werden zu gewöhnlichen Zeichnungen. Es wird dabei nie eine Kachel angelegt.

### Sicherung der Lagekarte

* **Auto-Export (5 min)** – sichert die Lagekarte alle 5 Minuten am Server (Format „Lagekarte“, über
  „Daten importieren“ wieder einlesbar). Läuft nur, solange die Lagekarte geöffnet und ESAS angemeldet ist. Die
  Sicherung enthält immer die Verknüpfungen, aber keine Momentaufnahme.
* **Jetzt sichern** – sofortige Sicherung; läuft gerade der ESAS-Abgleich, wartet die Sicherung kurz
  auf dessen Abschluss, damit sich die nativen Import- und Exportdialoge nicht überschneiden.
* **Aktuelle Sicherung herunterladen** – lädt die zuletzt gesicherte Datei herunter.

Eine ungültige oder unvollständige Datei überschreibt nie die vorhandene Sicherung; die jeweils vorherige
Sicherung bleibt zusätzlich erhalten.

## Wetter

Bei einem über Gemeinden definierten Wettergebiet zeigt das Wetterraster nur Rasterzellen, die das gewählte Gemeindegebiet einschließlich des im Adminpanel eingestellten Randes berühren. Das umgebende Rechteck wird nicht vollständig angezeigt. Abweichende Schreibweisen wie „Sankt Urban“ und „St. Urban“ werden bei der Zuordnung der Wetterwarnungen berücksichtigt.

### Wetterwarnungen im Stab

Das Wettersymbol **Wetter** im Kopfbereich (auch am Aufgabenboard) zeigt die Anzahl der ungelesenen Wetterwarnungen im Gebiet. Die Farbe richtet sich nach der höchsten ungelesenen Stufe: gelb, orange, rot.

* Kommt eine **neue oder inhaltlich geänderte Warnung** dazu, blinkt das Symbol und es kommt **einmal ein Ton**.
* Ein Klick öffnet die Liste mit Warnart, Stufe, Zeitraum, betroffenen Gemeinden, Text und Empfehlungen. Damit gilt
  die Warnung als gelesen – Blinken, Hervorhebung und ungelesener Zähler werden zurückgesetzt. Gelesene Warnungen bleiben über **Wetter** mit ihren Warnfarben sichtbar. Der Benutzerstatus bleibt nach Neuladen erhalten und wird zwischen Fenstern synchronisiert. Unveränderte Abrufe lösen keinen neuen Ton aus.
* Kommende (noch nicht begonnene) Warnungen sind als „kommend“ gekennzeichnet.

Ab welcher Stufe gewarnt wird und ob ein Ton kommt, stellt der Administrator ein.

### Wetter an der Einsatzstelle

In der Einsatz-Info (Einsätze mit Koordinaten) zeigt **Wetter an der Einsatzstelle** die Werte am nächsten Punkt
des Wetter-Rasters und die Warnungen der Gemeinde. Zugeklappt sehen Sie die aktuelle Temperatur und die Zahl der
Warnungen; aufgeklappt:

| Bereich | Werte |
|---|---|
| Aktuell | Temperatur, Wind, Niederschlag letzte Stunde und letzte 24 Stunden |
| Nächste 3 h | Niederschlag, Böen |
| Nächste 48 h | Niederschlag, Schneefall, Böen, Tiefst- und Höchsttemperatur, Schneefallgrenze |

Darunter stehen der Stand der Daten und die Quelle. Liegt die Einsatzstelle außerhalb des Wetter-Gebiets, steht ein
entsprechender Hinweis.

## Betrieb mit und ohne Stab

| Zustand | Einsatzboard |
|---|---|
| Normalbetrieb | Board, Lagekarte und Import voll nutzbar. |
| Aktiver Stab („Stab hochfahren“ in der Meldestelle) | Die Katastrophenkategorie wird aus dem eigenen Katalog im Adminpanel gewählt (getrennt von Einsatzarten des Einsatzboards); die Ausgangslage bleibt ein eigener Text. Wie Normalbetrieb; Ereignisse am Board können zusätzlich Vorschläge für das Einsatztagebuch erzeugen. |
| Beendeter Stab („Einsatz beenden“) | Board, Lagekarte und Import laufen **weiter**. Aufgaben bleiben bearbeitbar. Einsatztagebuch, Geschäftsbuch und Dateiablage sind gesperrt, bis ein Initialsetup oder ein neues „Stab hochfahren“ erfolgt. |

**ESAS vorübergehend gesperrt:** Während eines KI-Benchmarks oder einer Rücksicherung ist keine Anmeldung möglich. Der Anmeldeschirm nennt den Grund und gibt die Anmeldung nach dem Ende von selbst frei. Die Seite muss dafür nicht neu geladen werden.

**Board zurücksetzen** (nur Adminpanel) löscht alle Einsatzdaten des Boards endgültig. **🗑 Leeren** in der Spalte
„Erledigt“ räumt dagegen nur die erledigten Karten vom Board.

## Navigation

Rechts unten befinden sich auf jeder Seite dieselben runden Buttons:

| Button | Ziel |
|---|---|
| + | Neue Einsatzkachel anlegen (nur mit Bearbeitungsrecht). |
| E | Einsatzboard (auf anderen Seiten) |
| A | Aufgabenboard |
| M | Meldestelle / Protokoll |
| K | Kontakte |
| @ | Postfach (E-Mail) |
| D | Dateiablage |
| P | Protokolle – Geschäftsbuch, Einsatztagebuch, Journale (nur mit Recht „protokolle“) |
| ⚙ | Adminpanel (nur Admin) |
| i | Diese Hilfe |
| roter Button | Abmelden (Maus darauf zeigt den angemeldeten Benutzer) |

Der Button der gerade geöffneten Seite wird ausgeblendet.

## Statusseite

Unter **/status** gibt es eine kompakte, schreibgeschützte Übersicht für Monitore, z. B.
`https://einsatz.bfkdo-fe.at/status?font=1`. Sie zeigt:

* Anzahl aktiver Einheiten und eingesetztes Personal,
* Anzahl aktiver Einsätze und Gesamtzahl aller Einsätze,
* alle drei Spalten mit kompakten Einsatzkarten.

Die Seite aktualisiert sich selbst. Mit Zusätzen an der Adresse passen Sie sie an:

| Zusatz | Wirkung |
|---|---|
| `?font=2` | Größere Schrift (Zahl = Faktor, z. B. 1.5). |
| `?abschnitt=Name` | Nur die Einsätze eines Abschnitts (auch `bereich=`). |
| `?print=1` | Öffnet nach dem Laden den Druckdialog. |

Mehrere Zusätze werden mit `&` verbunden, z. B. `/status?font=1.5&abschnitt=Nord`.

## Stabsunabhängiger Demomodus

Bei sichtbarem Hinweis **DEMOMODUS AKTIV** sind die arbeitsbezogenen Stabstatus-Sperren aufgehoben.
Der Admin aktiviert oder deaktiviert diesen Modus unter Import-Einstellungen auch ohne eingerichteten Arbeitsbereich. Master-Lock und laufende Änderungen sperren den Wechsel. Alle Änderungen werden im aktuellen Datenbestand gespeichert. Die Rollenrechte und der echte Stabstatus bleiben unverändert.

Solange der Demomodus aktiv ist, zeigt der Anmeldeschirm neben den Anmeldefeldern das Balkendiagramm **Anmeldungen bisher**. Es nennt je Stabsstelle bzw. Benutzer, wie oft die Anmeldung erfolgte, die häufigsten zuerst. Gezählt wird jede erfolgreiche Anmeldung, auch außerhalb des Demomodus. Wer sich noch nie angemeldet hat, scheint nicht auf. Der Admin kann die Zahlen unter Import-Einstellungen zurücksetzen.

Ist der Demomodus aktiv, öffnet sich nach dem Anmelden das Fenster **Demomodus – Schulungsvideo auswählen**. Es zeigt alle vorhandenen Schulungsvideos mit einem Vorschaubild aus der ersten Bedienszene, in dieser Reihenfolge gegliedert: **Meldeweg, wenn der Leiter des Stabes mit Computer arbeitet** (Meldestelle: Eingang · Stabsstelle: Ausgang · Meldestelle: Ausgang), **Meldeweg, wenn der Leiter des Stabes ohne Computer arbeitet** (dieselben drei Filme), **Direkte Kommunikation durch Stabsstelle** (Stabsstelle: Ausgang per E-Mail) und danach **Einführung** (16 Themen, darunter die Stabsübung einmal mit und einmal ohne Computer beim Leiter des Stabes). Beim Darüberfahren läuft die Vorschau ohne Ton an; ein Klick spielt das Video mit Ton und Untertiteln ab. **Zurück zur Auswahl** führt zur Übersicht zurück. Wer kein Video sehen möchte, schließt das Fenster mit **✕**, der Taste Esc oder einem Klick neben das Fenster. Das Fenster erscheint nur einmal je Anmeldung, und zwar direkt danach. Beim Neuladen der Seite und in weiteren Browser-Tabs oder Fenstern erscheint es nicht erneut. Wird der Demomodus erst nach dem Anmelden aktiviert, erscheint es bei der nächsten Anmeldung. Auf der Statusseite (passive Anzeige) erscheint es nicht.

## Persönliche Panelanordnung

Die Höhe eines Panels lässt sich am unteren Ziehgriff mit der Maus oder den Pfeiltasten ↑ und ↓ verändern; Pos1/Ende wählen die kleinste bzw. größte Höhe. Die kleinen Symbolschaltflächen **Maximieren**/**Wiederherstellen** und **Ausblenden** haben einen Hover-Hinweis. Bei geöffneten Dialogen bleibt der senkrechte Spaltentrenner hinter dem Dialog.

Mit dem Zahnrad **Arbeitsansicht konfigurieren** im Kopfbereich lässt sich jedes freigegebene Panel links, rechts oder über die gesamte Breite anordnen. Die Reihenfolge wird durch Ziehen der Panelbezeichnungen oder mit ↑ und ↓ geändert. Der senkrechte Spaltentrenner kann mit Maus oder Pfeiltasten in allen Arbeitsansichten verschoben werden, sofern ein Panel in einer Spalte angeordnet ist. Nur im geöffneten Konfigurationsbereich erscheint **Layout speichern**; diese Schaltfläche speichert Anordnung, Spaltenbreite und manuell eingestellte Panelhöhen persönlich für diese Arbeitsansicht; **Standardlayout wiederherstellen** setzt sie zurück. Die Darstellung ändert keine Berechtigungen oder Einsatzdaten, auch bei beendetem Stab.

In Arbeitsansichten erscheinen Abschnittsfilter und globale Suche nur bei sichtbarem Einsatzboard. Der Umschalter **Stab / BAWZ** erscheint nur, wenn das Einsatzboard, die Abschnittskacheln oder die S6-Kontaktübersicht sichtbar sind. Wird ein anderes Panel maximiert oder werden alle betroffenen Panels ausgeblendet, verschwindet auch der Umschalter; die gespeicherte Wahl bleibt erhalten. PDF, Import und Lagekarte entfallen in der Kopfzeile der Arbeitsansichten; in der Gesamtansicht bleiben sie verfügbar. Ein freigegebenes Kartenpanel bleibt nutzbar.

## Anmeldung und Startansicht

**S5 – Öffentlichkeitsarbeit:** Das Modul **Postfach (E-Mail)** bindet das bereits eingerichtete S5-Postfach direkt in die Arbeitsansicht ein. Die Freischaltung und Modulauswahl erfolgen im Adminpanel unter **Darstellung → Arbeitsansichten**. E-Mail-Berechtigungen und das separate Postfach bleiben unverändert; weitere Postfächer werden im S5-Panel nicht angezeigt.

Nach erfolgreicher Anmeldung am Desktop öffnet ESAS automatisch die aktivierte, für die zugewiesene Stabsstelle freigegebene Arbeitsansicht. Bei mehreren Arbeitsansichten hat die primäre Stabsrolle Vorrang, danach gilt die Reihenfolge der zugewiesenen Rollen. Die freigegebenen Ansichten werden vor dem Wechsel geladen; bei einer vorübergehenden Verbindungsstörung wird die Abfrage wiederholt. Geräte mit breitem Bildschirm und Touch-Bedienung unterstützen die Arbeitsansichten ebenfalls. Ohne verfügbare Arbeitsansicht oder auf Mobilgeräten bleibt der bisherige Einstieg in das Aufgabenboard; die primäre Administratorrolle startet weiterhin im Adminpanel. Die Gesamtansicht bleibt über das rechte Menü erreichbar und wird nicht erneut automatisch umgeleitet.
