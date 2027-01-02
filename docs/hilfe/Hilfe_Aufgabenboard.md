# ESAS/EINFO – Aufgabenboard

Benutzerhandbuch für das Stabspersonal. Version 2.1, Stand 12/2026.

## Aufgaben aus Checklisten

Beim Stabsbeginn erscheinen aktive Vorlagen der gewählten Katastrophenkategorie und der allgemeinen Checkliste „Stabsbeginn“ als einzelne Aufgaben auf dem jeweiligen Rollenboard, auch wenn die Rolle noch nicht angemeldet ist. Titel, Beschreibung, Typ und Frist stammen aus der Vorlage. Die normale Erledigungs- und Überfällig-Markierung gilt auch dafür. Bei Änderung der Katastrophenkategorie kommen fehlende Aufgaben hinzu; bestehende bleiben erhalten.

**Wiederkehrende Aufgaben (↻):** Die Karte zeigt das Intervall an. Erst beim Erledigen entsteht die Folgeaufgabe mit einer neuen Frist (bisherige Frist oder Erledigungszeit, je nachdem was später liegt, plus Intervall). **Wiederholung beenden** erscheint für Schreibberechtigte der Rolle sowie LtStb/LtStbStv in der offenen Aufgabe; die Aufgabe selbst bleibt bestehen. Mit Stabsende, Löschen der offenen Aufgabe, Inaktivierung oder Entfernen der Vorlage endet die Serie. Das Zurücksetzen erledigter Aufgaben startet keine zweite Serie.

## Übersicht

Das Aufgabenboard verwaltet Aufträge und Aufgaben, die einzelnen Rollen im Stab zugewiesen sind. Es ist als
Kanban-Board mit drei Spalten aufgebaut:

| Spalte | Bedeutung |
|---|---|
| Neu | Neu erstellte Aufgaben, die noch nicht begonnen wurden. |
| In Bearbeitung | Aufgaben, an denen gerade gearbeitet wird. |
| Erledigt | Abgeschlossene Aufgaben. |

Jede Rolle (z. B. S1, S3, S4) hat ein eigenes Aufgabenboard. Die Aufgaben einer Rolle stehen nur auf deren Board.

## Rollen und Berechtigungen

Standardmäßig dürfen alle Stabsrollen (Admin, LtStb, LtStbStv, MS, S1 bis S6) auf ihrem Board Aufgaben anlegen und
bearbeiten. Der Administrator kann das im Adminpanel unter **Zugang & Benutzer → Rechte pro Rolle** ändern.

Ohne Bearbeitungsrecht für das ausgewählte eigene Board werden **+ Neu**, die Anlage über das Plus-Symbol, **Status weiter** und **Meldung aus Aufgabe erstellen** nicht angezeigt. Aufgaben und verknüpfte Meldungen bleiben lesbar; die Berechtigung anderer Rollen wird nicht auf ein fremdes Board übertragen.

### Rollenspezifische Aufgaben

* **LtStb / LtStbStv** – wechseln zwischen allen Rollen-Boards und delegieren Aufgaben an andere Rollen.
* **S1 – Personal** – Aufgaben zu Kräfteübersicht, Anforderung/Bereitstellung, Reserve, Ablöse, Unterbringungsplanung und Stabsdienstplan (SKKM S. 41). Keine eigene Personal- oder Dienstplanverwaltung. In der aktivierten S1-Desktop-Arbeitsansicht ist dasselbe Aufgabenboard für S1 eingebettet; der Rollenfilter bleibt fest auf S1.
* **S2 – Lage** – Lagemeldungen und Informationsaufgaben; Lagemeldungen von S2 laufen als Laufband am Einsatzboard.
* **S3 – Einsatz** – operative Aufträge, Koordination der Einsatzmaßnahmen, Einsatzbefehle.
* **S4 – Versorgung** – Verpflegung, Material, Betriebsmittel.
* **S5 – Öffentlichkeitsarbeit** – Medien- und Öffentlichkeitskommunikation.
* **S6 – IT/Kommunikation** – Funk, IT-Infrastruktur, Kommunikationstechnik.
* **MS – Meldestelle** – Aufgaben, die aus Protokolleinträgen entstehen.

### Rollenwechsel

Die Rollenauswahl oben links wechselt zwischen den Boards:

* **LtStb / LtStbStv** – jederzeit zwischen allen Rollen-Boards.
* **S3** – wenn LtStb/LtStbStv nicht angemeldet ist.
* **Benutzer mit mehreren Rollen** – zwischen ihren eigenen Rollen.

Alle anderen sehen nur ihr eigenes Board; die Auswahl ist dann ausgegraut.

## Kopfbereich

| Element | Bedeutung |
|---|---|
| Rolle | Board-Auswahl (siehe Rollenwechsel). |
| Suche | Filtert nach Titel, Typ, Verantwortlichkeit und Beschreibung. |
| Glocke (neue Meldungen) | Anzahl der ungelesenen Protokolleinträge für diese Rolle (siehe unten). |
| Wetterwarnungen | Symbol mit Anzahl der Wetterwarnungen im Gebiet (siehe unten). |
| + Neu | Neue Aufgabe anlegen. |
| Aktualisieren | Board sofort neu laden. |

### Neue Meldungen (Glocke)

Die Glocke zeigt mit einem roten Zähler, wie viele Protokolleinträge an Ihre Rolle gerichtet und noch ungelesen sind.

* **Klick** – öffnet die Meldestelle in einem neuen Tab, gefiltert auf Einträge dieser Rolle.
* **Aktualisierung** – alle 30 Sekunden und sofort bei Änderungen.
* **Gong** – kommt bei neuen ungelesenen Meldungen.
* Solange ungelesene Meldungen vorliegen, steht im Browser-Tab „(n) Aufgaben“.

Meldungen, die Ihre eigene Rolle angelegt hat, zählen nicht als ungelesen.

### Wetterwarnungen

Das Wettersymbol **Wetter** zeigt die Anzahl ungelesener Wetterwarnungen im Gebiet; die Farbe richtet sich nach der höchsten ungelesenen Stufe (gelb, orange, rot). Neue oder inhaltlich geänderte Warnungen blinken und lösen einmal einen Ton aus. Ein Klick öffnet die Liste mit Warnart, Stufe, Zeitraum, Gemeinden, Text und Empfehlungen und bestätigt die angezeigten Warnungen als gelesen. Hervorhebung und Zähler verschwinden; über **Wetter** bleibt die Liste mit den Warnfarben erreichbar. Lesestatus und Tonfreigabe gelten je angemeldetem Benutzer, auch nach Neuladen und in anderen Fenstern.

### Töne

* **Gong bei neuen Aufgaben** – legt eine andere Rolle oder das System eine Aufgabe auf Ihrem Board an, kommt ein Gong
  und die neue Karte pulsiert etwa 9 Sekunden.
* **Kein Ton** beim Öffnen oder Neuladen der Seite, bei Aufgaben, die Sie selbst angelegt haben, und bei reinen
  Statuswechseln.

Browser spielen Töne erst ab, nachdem Sie einmal in die Seite geklickt oder eine Taste gedrückt haben.

## Neue Aufgabe anlegen

Klicken Sie auf **+ Neu** im Kopfbereich oder auf den **+**-Button rechts unten:

| Feld | Beschreibung |
|---|---|
| Titel | Kurze, aussagekräftige Bezeichnung (Pflichtfeld). |
| Typ | Art der Aufgabe (z. B. Lagemeldung, Auftrag). |
| Verantwortlich (Rolle) | An welche Rolle sich die Aufgabe richtet. |
| Frist/Kontrollzeitpunkt | Bis wann die Aufgabe erledigt sein soll; wird mit einem Standardwert vorbelegt. |
| Einsatz verknüpfen | Optional: Verknüpfung mit einem Einsatz vom Einsatzboard. |
| Notizen | Ausführliche Beschreibung oder Hinweise. |

Mit **Anlegen** erscheint die Aufgabe in der Spalte „Neu“.

## Aufgabenkarten

### Inhalt einer Karte

* Erstellungszeitpunkt
* Titel und Typ
* Notiz (bei längerem Text aufklappbar)
* Verknüpfte Meldungen (Klick öffnet den Protokolleintrag)
* Verknüpfter Einsatz (Name und Status)
* Frist

### Aufgabenkachel ein- und ausklappen

Aufgabenkacheln sind standardmäßig eingeklappt und zeigen nur Titel und Aktionsschaltflächen. Beim Überfahren mit der Maus werden Zeitstempel, Typ, Notiz, Verknüpfungen und Frist vorübergehend eingeblendet. Beim Verlassen der Karte wird sie wieder kompakt. Mit **Aufgabenkachel ausklappen** (Pfeil nach unten) bleibt die Karte dauerhaft ausgeklappt, bis **Aufgabenkachel einklappen** (Pfeil nach oben) angeklickt wird. Auf Touch-Geräten und per Tastatur wird der Pfeil verwendet. Die Kopfaktionen bleiben an derselben Stelle, die rote Hervorhebung bei Überfälligkeit bleibt sichtbar. Detaildialog, Statuswechsel und Drag & Drop bleiben in beiden Ansichten bedienbar; während des Ziehens ist die Mausvorschau ausgesetzt. Die manuell gewählte Ansicht ist rein lokal und bleibt beim Aktualisieren des Boards und beim Statuswechsel erhalten; nach einem Neuladen der Seite sind die Karten wieder eingeklappt. Dies gilt auch in Arbeitsansichten, bei reinem Leserecht und unabhängig vom Stabstatus.

### Frist und Fälligkeit

| Anzeige | Bedeutung |
|---|---|
| Normaler Text | Frist liegt noch ausreichend in der Zukunft. |
| Amber / fett | Frist nähert sich. |
| Rot mit „Überfällig“ | Frist überschritten (nur bei Neu oder In Bearbeitung). |

### Schaltflächen auf der Karte

* **Meldung** – bereitet eine Meldung für die Meldestelle vor, vorausgefüllt mit den Daten der Aufgabe.
* **Pfeil (➜)** – schiebt die Aufgabe in die nächste Spalte (Neu → In Bearbeitung → Erledigt); vor „Erledigt“ kommt
  eine Sicherheitsabfrage.

Ein Klick auf die Karte selbst öffnet die Detailansicht.

## Aufgaben verwalten

### Status ändern

* **Drag & Drop** – Karte in eine andere Spalte ziehen; vor „Erledigt“ kommt eine Sicherheitsabfrage. Innerhalb einer
  Spalte ändern Sie die Reihenfolge.
* **Pfeil (➜)** – schiebt die Karte ohne Ziehen in die nächste Spalte.

Nach einem Verschieben lädt das Board 5 Sekunden lang nicht automatisch neu, damit die sofort angezeigte Änderung
nicht überschrieben wird. Ändern mehrere Stellen gleichzeitig Aufgaben, gehen keine Änderungen verloren.

Das Ziehen nach **Erledigt** zählt wie eine Statusänderung als **Abschluss** der Aufgabe – auch für das
Einsatztagebuch: Je nach ETB-Regelwerk entsteht daraus ein Vorschlag oder ein automatischer ETB-Eintrag. Reines
Umsortieren, Wiedereröffnen oder ein Wechsel zwischen offenen Spalten erzeugt keinen Abschluss.

### Nach „Einsatz beenden“

Auch nach dem Stabsende (Meldestelle → **Einsatz beenden**) bleiben Aufgaben voll bearbeitbar: Anlegen, Ändern,
Statuswechsel, Verschieben, Löschen und Anhänge funktionieren wie im laufenden Stab. Abgeschlossen sind nur das
Einsatztagebuch und das Geschäftsbuch. Deshalb gilt nach dem Stabsende ohne stabsunabhängigen Demomodus:

- Aufgabenänderungen werden nicht mehr ins Einsatztagebuch übernommen.
- Maßnahmen aus Meldungen können nicht mehr als neue Aufgaben übernommen werden, weil keine Meldungen mehr entstehen.

Im stabsunabhängigen Demomodus können Aufgaben auch wieder mit Meldungen und ETB-Vorschlägen verknüpft werden; die Daten bleiben erhalten.

Lehnt der Server eine Änderung ab, zeigt das Board den Grund im Klartext an.

### Aufgabe löschen

In der Detailansicht gibt es eine Löschen-Schaltfläche (nur mit Bearbeitungsrecht).

**Wichtig:** Löschen ist nur bei Aufgaben mit Status **Neu** möglich. Nach einer Sicherheitsabfrage wird die Aufgabe
dauerhaft gelöscht.

### Maßnahmen automatisch erledigen

Wird eine Aufgabe auf **Erledigt** gesetzt, prüft ESAS die verknüpften Protokolleinträge: Ist die Rolle der Aufgabe dort
als Verantwortlicher einer Maßnahme eingetragen, wird diese Maßnahme automatisch als erledigt markiert.

## Detailansicht

Ein Klick auf eine Karte öffnet die Detailansicht mit:

* Titel, Typ und verantwortlicher Rolle
* Frist
* Notizen
* Verknüpftem Einsatz (falls vorhanden; „nicht mehr am Einsatzboard“, wenn der Einsatz entfernt wurde)
* Verknüpften Meldungen (anklickbar)
* Herkunft (z. B. aus einem Protokolleintrag erstellt)

### Bearbeiten

Mit **Bearbeiten** ändern Sie alle Felder, mit **Speichern** übernehmen Sie die Änderungen. Zusätzlich:

* **Status** – direkt über eine Auswahl.
* **Verknüpfte Meldungen** – weitere Protokolleinträge per Häkchen verknüpfen. Angeboten werden nur Meldungen, bei
  denen Ihre Rolle Empfänger oder Verantwortlicher einer Maßnahme ist. Fest verknüpfte Einträge (aus dem
  Erstellungsablauf, „fest verknüpft“) lassen sich nicht entfernen.
* **Frist** – über Kalender und Uhrzeit ändern oder löschen.

### Dateien (Anhänge)

Im aufklappbaren Bereich der Detailansicht laden Sie Dateien zur Aufgabe hoch – per Schaltfläche oder durch Ziehen in
den Bereich. Angezeigt werden Name, Größe und Zeitpunkt; jede Datei lässt sich einzeln herunterladen oder löschen.

## Verbindung zur Meldestelle

* **Meldung aus Aufgabe** – über „Meldung“ in der Detailansicht oder auf der Karte. Das Meldeformular öffnet sich
  vorausgefüllt; nach dem Speichern ist die Meldung mit der Aufgabe verknüpft.
* **Verknüpfte Meldungen** – in der Detailansicht; „Meldung öffnen“ zeigt den Eintrag in der Meldestelle.
* **Aufgaben aus Protokolleinträgen** – Maßnahmen mit Verantwortlichem werden beim Speichern in der Meldestelle
  automatisch zu Aufgaben auf dem Board der betroffenen Rolle.

## KI-Situationsanalyse

### Änderung über den KI-Chat vorbereiten

Ist die Funktion durch den Administrator für die eigene Stabsrolle freigegeben, erkennt der Chat beim Klick auf **„Senden“** automatisch Fragen und Änderungsanweisungen. Eine konkrete Anweisung eingeben, z. B. „Lege eine Aufgabe zur Erkundung an“. Die KI darf nur freigegebene Aktionen vorschlagen: Einsatzstellen, Abschnitte und Bereiche anlegen oder bearbeiten, Einsatzstatus ändern, Fahrzeuge oder Feuerwehren zuordnen sowie Aufgaben anlegen, bearbeiten oder ihren Status ändern. Mit zusätzlicher Meldestellen- bzw. Protokollfreigabe können Meldungen und bei aktivem Stab Einsatztagebuch-Einträge angelegt werden. Geschäftszahlen werden vom vorhandenen Service vergeben; bei Meldungen angelegte Folgeaufgaben werden in der Vorschau angezeigt.

Bei mehrdeutigen Einsatztypen, Fahrzeugen, Aufgaben oder anderen Referenzen werden Auswahlmöglichkeiten angezeigt. Die passende Zuordnung auswählen oder die ursprüngliche Eingabe präzisieren; sie bleibt erhalten. Bei einer mehrdeutigen Adresse Ort oder Postleitzahl ergänzen. Ist keine eindeutige Kartenposition ermittelbar, kann ein neuer Einsatz ohne Kartenposition vorgeschlagen werden; eine Adressänderung an einem bestehenden Einsatz muss präzisiert werden. Ausdrücklich angegebene Koordinaten bleiben erhalten.

Die Vorschau enthält das betroffene Ziel und die geplanten Werte. Erst nach Klick auf „Bestätigen“ wird die Änderung mit den vorhandenen Benutzerrechten durchgeführt. „Verwerfen“ ändert keine operativen Daten. Ein Vorschlag gilt zehn Minuten. Bei geänderten Zieldaten, einem gewechselten Arbeitsbereich, fehlenden Rechten oder gesperrtem Master muss neu geplant bzw. die Ursache behoben werden. Im Normalbetrieb und bei aktivem Stab ist die Funktion bei Freigabe verfügbar, nach Stabsende nicht. Es werden keine freien SQL-Abfragen ausgeführt.

### Dauerhaftes KI-Gedächtnis

Bei entsprechender Rollenfreigabe kann der Chat über „Senden“ auch ausdrücklich mitgeteilte Informationen merken, gezielt korrigieren oder vergessen. Zum Beispiel „Merke dir, dass meine Stabsfunktion kompakte Berichte benötigt“ (Gültigkeitsbereich Stabsfunktion) oder „Merke dir für diesen Einsatz, dass die Zufahrt gesperrt ist“ (Einsatzwissen). Der Vorschlag zeigt Thema, Inhalt und Bereich. Erst „Bestätigen“ speichert die Information. In einem neuen Chat kann nach gespeichertem Wissen gefragt werden. Abgeschlossene Fragen und Antworten werden dem angemeldeten Benutzer, seiner Stabsfunktion und dem aktuellen Einsatz zugeordnet und beim Initialsetup archiviert. „Neuer Chat“ beginnt einen neuen Gesprächskontext und übernimmt nicht den bisherigen Gesprächsverlauf. Ein Archivierungsfehler wird an der Antwort angezeigt.

Persönliche Einträge sind nur für den jeweiligen Benutzer abrufbar; rollenbezogene Einträge für die eigene Stabsfunktion. Systemweite Änderungen sind Administratoren vorbehalten. In der gemeinsamen Lageübersicht wird nur Einsatz-, System- und räumlich passendes Ortswissen verwendet. Relevantes Rollenwissen wird separat für Handlungsvorschläge dieser Stabsfunktion ausgewertet, niemals für andere Rollen. Persönliche Informationen werden ausschließlich für eigene Fragen bereitgestellt. Benutzerangaben gelten nicht automatisch als fachlich verifiziert. Abgelaufenes oder vergessenes Wissen wird nicht erneut verwendet. Einsatzwissen wird beim Initialsetup archiviert, dauerhaftes Wissen bleibt erhalten. Standortdaten können bei gesonderter Rollenfreigabe als geografisches Wissen erfasst, korrigiert oder vergessen werden. Die vorgeschlagenen Koordinaten und die Adresse müssen vor Bestätigung geprüft werden; bei nicht eindeutig ermittelbarer Position die Koordinaten in der Anweisung angeben. Geografisches Wissen bleibt beim Initialsetup erhalten und wird nur innerhalb des KI-Analysebereichs für automatische Analysen verwendet.

**Hinweis:** KI-Lageanalyse und Handlungsvorschläge sind noch nicht für den operativen Einsatzbetrieb freigegeben.

Ist die KI eingerichtet, gibt es am unteren Bildschirmrand den Reiter **KI-Analyse**. Das Panel liefert eine
Lageübersicht und Handlungsvorschläge für die aktuelle Rolle. Grundlage sind gezählte Zahlen zur ganzen Lage, die offenen
Einsatzstellen und die wichtigsten Meldungen, bei den wichtigsten Einsatzstellen auch Krankenhäuser, Heime, Schulen und ähnliche Einrichtungen im Umkreis von 500 m. Aufgaben anderer Stellen gehen nur als Anzahl ein. In die Analyse fließen Wetter- und Pegeldaten ausschließlich aus der gültigen Einsatz-BBox ein. Ist keine gültige Einsatz-BBox vorhanden, gilt der Wetterbereich des Adminpanels für beide Datenarten. Fehlen beide, werden keine Wetter- oder Pegelwerte verwendet. Fehlende Messwerte sind keine Entwarnung; nach einem Bereichswechsel wird die KI-Analyse neu erstellt.

Vorschläge erscheinen nur, wenn die KI in den Einsatzdaten einen Anlass dafür findet. Eine leere Liste ist keine Entwarnung.
Gemeldete Menschen in Not und Rettungswege soll die KI zuerst behandeln. Erledigte Maßnahmen und bestehende Aufgaben soll sie
nicht noch einmal vorschlagen. Das gelingt nicht immer. ESAS vergleicht die Vorschläge deshalb mit den Aufgaben der eigenen Rolle:

| Vergleich | ESAS |
|---|---|
| Der Vorschlag enthält gegenüber einer offenen Aufgabe nichts Neues | blendet ihn aus |
| Er ähnelt einer offenen Aufgabe | zeigt „Ähnliche Aufgabe vorhanden“ mit Titel und Status |
| Er ähnelt einer erledigten Aufgabe | zeigt „Möglicherweise schon erledigt“ mit dem Titel |

Der Vergleich beruht auf gleichen Wörtern. Anders formulierte Aufgaben und Aufgaben anderer Stellen erkennt er nicht. Vor dem
Anlegen einer Aufgabe daher prüfen, ob es sie schon gibt. Trotz Hinweis kann der Vorschlag richtig sein, etwa wenn sich die Lage geändert hat.

### Rückmeldungen und Lernen

„Hilfreich“ und „Nicht hilfreich“ speichern Ihre Bewertung dauerhaft. Eine Begründung und fachlich korrigierte Inhalte helfen bei der späteren Auswahl von Vorschlägen. Erst wenn die Aufgabe tatsächlich erstellt wurde, wird die Übernahme positiv bewertet. Fehlschläge werden angezeigt. Ist automatisches Lernen aktiviert, werden vergleichbare Erfahrungen aus vergangenen Einsätzen berücksichtigt; die aktuelle Lage und fachliche Sicherheitsregeln haben immer Vorrang.

Bewertungen gelten nur für die eigene Rolle; andere Rollen und ihre Vorschläge beeinflussen sie nicht. Bereits bewertete, ähnliche Vorschläge blendet ESAS bei der nächsten Analyse aus. Vorschläge mit hoher oder kritischer Priorität bleiben davon ausgenommen und können erneut erscheinen.

### Lageübersicht

| Schweregrad | Bedeutung |
|---|---|
| Gering (grün) | Keine kritischen Ereignisse. |
| Mittel (gelb) | Situationen, die Aufmerksamkeit brauchen. |
| Hoch (orange) | Erhebliche Vorfälle oder Ressourcenengpässe. |
| Kritisch (rot) | Sofortiger Handlungsbedarf. |

### Handlungsvorschläge

Die Vorschläge sind nach Dringlichkeit geordnet. Je Vorschlag:

* **Aufgabe anlegen** – übernimmt den Vorschlag als neue Aufgabe.
* **Hilfreich** – Rückmeldung, dass der Vorschlag nützlich war.
* **Nicht hilfreich** – Rückmeldung und Vorschlag ausblenden.

### Fragen stellen

Im Panel können Sie Fragen zur aktuellen Lage stellen (Senden mit Strg+Enter). ESAS liest dafür bei jeder Frage den
aktuellen Stand aus der Datenbank: Einsatzstellen und Abschnitte, Kräfte und Einheiten, Meldungen und Aufgaben. Das
Einsatztagebuch kommt dazu, wenn Sie ausdrücklich danach fragen. Wetter, Pegel und Wissensbasis werden passend zur Frage
ergänzt.

**Leserechte:** Der Chat sieht nur, was Ihre Stabsrolle in ESAS selbst lesen darf, also die eigenen Aufgaben. LtStb und
LtStbStv sehen die Aufgaben aller Stellen, S3 nur, solange keiner von beiden angemeldet ist. Fehlt das Leserecht, sagt der
Chat das. Kontakte, E-Mails, Dateiablage und Zeichnungen der Lagekarte kennt der Chat nicht.

**Direkte Antworten:** Zählungen und einfache Listen beantwortet ESAS selbst, z. B. „Wie viele Einsätze sind offen?“, „Welche
Aufgaben habe ich noch offen?“, „Was steht in Meldung 8?“ oder „Welche Fahrzeuge sind frei?“. Darunter steht „Direkt aus der
ESAS-Datenbank, ohne KI-Modell“. Diese Antworten kommen auch, während die KI-Analyse läuft. Andere Fragen und Anweisungen
brauchen das KI-Modell. Der Chat bittet dann, sie nach der Analyse noch einmal zu senden.

Bei allen anderen Fragen nennt die KI die Fundstelle, z. B. „laut Meldung 11, 10:20“. Unter „Quellen“ steht, wie viele
Einsatzstellen und Meldungen sie erhalten hat. Bei großen Lagen passen nicht alle ausführlich hinein. Wichtige Angaben vor
einer Entscheidung immer im Einsatzboard oder Protokoll prüfen. Fragen zur Stabsarbeit, z. B. „Wer koordiniert eine
Medienanfrage?“, beantwortet die KI aus der Wissensbasis, auch wenn kein Einsatz angelegt ist.

„Dazu gibt es in ESAS keinen Eintrag“ soll die KI nur schreiben, wenn weder Einsatzstellen noch Meldungen oder Aufgaben zur
Frage passen. Auch diese Auskunft kann falsch sein. Bei wichtigen Fragen im Einsatzboard oder Protokoll nachsehen.

| Modus | Verwendet |
|---|---|
| Automatisch | Einsatzdaten und Wissensbasis, bei Fragen nach Orten und Einrichtungen die Geo-Datenbank |
| Lage | Einsatzdaten und Wissensbasis |
| GEO | nur Geo-Datenbank, Einsatzstellen als Bezugspunkt |
| Allgemein | nur Wissensbasis, keine Einsatzdaten |

Der Chat ist als Dialog aufgebaut: Ihre Fragen stehen rechts, die Antworten der KI links darunter – in zeitlicher
Reihenfolge (Frage, Antwort, Frage, Antwort …). Das Eingabefeld für die nächste Frage steht immer unter der letzten
Antwort. Eine laufende Antwort erscheint schon während der Erzeugung. Im Chat gibt es keine Schaltflächen
„Hilfreich“/„Nicht hilfreich“ – diese gelten nur für die Handlungsvorschläge. Das Panel lässt rechts Platz für die
runden Schaltflächen, sie verdecken keine Bedienelemente mehr.

Eine ausdrücklich formulierte Regel für Handlungsvorschläge mit dem Zusatz „→ merke dir das“ wird bei entsprechender Freigabe als Rollenwissen zur Bestätigung angeboten. Handlungsvorschläge sind auf konkreten aktuellen, rollenspezifischen Handlungsbedarf beschränkt. Es gibt keine Mindestanzahl; bei fehlendem Bedarf sind keine Vorschläge erforderlich. Routinetätigkeiten, bereits erledigte oder automatisch laufende Tätigkeiten und hypothetische Gefahren ohne aktuellen Bezug sind kein Anlass für zusätzliche Aufgaben. Konkrete Gefahrenhinweise und sicherheitskritische Datenlücken bleiben relevant.

Bei erkannten Geo-Listenfragen (z. B. „Liste kritische Infrastruktur im Einsatzbereich“) werden die Daten direkt aus PostGIS ausgegeben. Die Antwort nennt die tatsächliche Trefferzahl und die Zahl der angezeigten Einträge (maximal 500 je Abfrage); bei einer Begrenzung sind weitere Einträge vorhanden. Mit „Seite 2“ (bzw. der angegebenen nächsten Seite) können diese im selben Chat abgefragt werden. Bei Bezirksfragen werden die importierten Bezirksgrenzen verwendet; fehlen diese, wird die Abfrage nicht als vollständiges Ergebnis ausgegeben. „Im Bezirk“ ohne Namen (z. B. „Liste die kritische Infrastruktur im Bezirk auf“) bezieht sich auf den im Adminpanel festgelegten eigenen Bezirk; die Antwort nennt ihn mit dem Zusatz „(eigener Bezirk)“. Ist keiner festgelegt, fragt ESAS „Welcher Bezirk ist gemeint?“. Bei einem Tippfehler im Bezirks- oder Gemeindenamen gibt ESAS keine Liste aus, sondern schlägt bis zu drei ähnliche Namen vor („Meinten Sie …?“). Stellen Sie die Frage dann mit dem richtigen Namen erneut. Vorhandene Koordinaten, Kategorien und Kontaktinformationen werden angezeigt. Eine fehlgeschlagene Datenbankabfrage ist kein Nachweis dafür, dass keine Objekte vorhanden sind. GEO-Listen können auch ohne Listenbefehl abgefragt werden, etwa „Kritische Infrastruktur im Bezirk Feldkirchen“ oder „Altenwohnheime im Bezirk Feldkirchen“. Ortsnamen sind keine Objektkategorien; eindeutige Gemeindenamen können abgekürzt werden. Mit „Gemeinde Villach“ oder „im Bezirk Feldkirchen“ ändern Sie bei einer Folgefrage das Gebiet, nicht die Objektart. Strukturierte GEO-Abfragen geben ausschließlich aktuelle Datenbankergebnisse aus; bei fehlenden Daten oder Fehlern werden keine Einrichtungen ergänzt. Fragen nach aktuellen Beeinträchtigungen gehören zur Einsatzlage.

**Entfernungen und Umkreis:** Als Bezugspunkt gelten Koordinaten, eine Einsatzstelle (Nummer, Titel oder Adresse), eine Adresse, eine Gemeinde oder ein Bezirk, z. B. „Welche Schulen liegen im Umkreis von 2 km um E-6?“. Die Antwort nennt den Bezugspunkt, alle Entfernungen sind Luftlinie. Ohne Ortsangabe rechnet ESAS vom Mittelpunkt der Einsatzstellen und schreibt das dazu. Ist der Ort unbekannt oder mehrdeutig oder hat die Einsatzstelle keine Koordinaten, fragt ESAS nach. „Welche Einsatzstellen liegen in der Nähe eines Krankenhauses?“ liefert Einsatzstelle, Einrichtung und Entfernung (ohne Angabe im Umkreis von 1 km). Ort, Abschnitt und Status der Einsatzstellen lassen sich einschränken, z. B. „Welche neuen Einsatzstellen in Musterdorf …“. Gesucht werden können auch Hydranten, Saugstellen, Löschteiche, Löschwasserbehälter, Hochbehälter, Wassertürme, Pumpwerke, Kläranlagen, Kraftwerke, Defibrillatoren, Sammelplätze und Sirenen, soweit sie in OpenStreetMap eingetragen sind. Bei Löschwasser ist der örtliche Hydrantenplan maßgeblich.

Fragen und Antworten bleiben im geöffneten Chat sichtbar. Folgefragen (z. B. „Und dort?“) beziehen sich auf das bisherige Gespräch. Der KI wird aus technischen Gründen ein begrenzter aktueller Gesprächsausschnitt übergeben; aktuelle Einsatzdaten haben Vorrang. Mit **Neuer Chat** beginnen Sie ohne bisherigen Gesprächskontext. Beim Rollen- oder Benutzerwechsel, beim Wechsel des operativen Arbeitsbereichs (z. B. neuer Stab) oder beim Neuladen beginnt ein neuer Verlauf; der Chatverlauf wird nicht dauerhaft als Einsatzdokument gespeichert. Die bisherigen Zugriffs- und Betriebsregeln der KI gelten unverändert.

### Analyseintervall

Analysen laufen automatisch in einem einstellbaren Abstand; das Panel zeigt „Nächste Analyse in: …“ bzw.
„Analyse läuft...“. Die Schaltfläche **Neu analysieren** startet sofort eine Analyse. Die KI läuft am Server im Stab
und braucht kein Internet.

## Aktualisierung

Das Board lädt alle 30 Sekunden selbst neu. **Aktualisieren** im Kopfbereich lädt sofort.

## Navigation

Rechts unten befinden sich auf jeder Seite dieselben runden Buttons:

| Button | Ziel |
|---|---|
| + | Neue Aufgabe anlegen (nur mit Bearbeitungsrecht) |
| E | Einsatzstellen-Übersicht |
| M | Meldestelle / Protokoll |
| K | Kontakte |
| @ | Postfach (E-Mail) |
| D | Dateiablage |
| P | Protokolle – Geschäftsbuch, Einsatztagebuch, Journale (nur mit Recht „protokolle“) |
| ⚙ | Adminpanel (nur Admin) |
| i | Diese Hilfe |
| roter Button | Abmelden (Maus darauf zeigt den angemeldeten Benutzer) |

Der Button der gerade geöffneten Seite wird ausgeblendet.
