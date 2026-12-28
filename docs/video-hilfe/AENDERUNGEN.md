# Hilfevideos – Änderungen gegenüber der vorherigen Version

Vorherige Version: Import `c5baa86` (Produktion `f9c51dc`). Neue Version: siehe [videos/README.md](videos/README.md).

## Alle 22 Videos

* Vollständig neu aufgenommen und vertont (neuronale Offline-Stimme, ganze Sätze mit gleichmäßigem Sprechtempo,
  kein nachträgliches Beschleunigen einzelner Satzteile).
* Die tatsächlich angemeldete Stabsfunktion wird während jeder Bedienungssequenz unter dem Bild angezeigt und wechselt
  zeitgenau mit der Anmeldung.
* Einheitlich 1920 × 1080 mit fester Untertitelzone; Untertitel verdecken keine Bedienelemente.
* Personenanimationen im Stil der Originalfilme, unmittelbar nach der zugehörigen Bedienung eingeschnitten.
* Prüfbericht je Video unter [pruefberichte/](pruefberichte/).

## Meldewegvideos – fachlicher Ablauf

| Video | Bisher | Jetzt |
|---|---|---|
| 01 Meldestelle – Eingang Papier | S2 druckte und trug die Meldung zum Leiter; keine Kontrolle in ESAS | Meldestelle erfasst, druckt einmal, legt dem Leiter vor; Leiter kontrolliert, ergänzt und zeichnet am Ausdruck ab (nicht in ESAS); Meldestelle pflegt die Änderungen in ESAS ein; keine S4-Sequenz; erst dann Erledigt |
| 02 Meldestelle – Eingang digital | Abschluss-Hinweis auf Ausgänge | eingangsspezifischer Abschluss (Verteilung der Kopien) |
| 03 Stabsstelle – Ausgang Papier | Meldestelle als Vorauswahl genannt; Abschluss durch MS im selben Film | S2 erfasst, druckt, Leiter kontrolliert und zeichnet ab, S2 bringt den Ausdruck zur Meldestelle; Abschluss zeigt Film 05 |
| 04 Stabsstelle – Ausgang digital | wie 03 | S2 erfasst, Leiter kontrolliert und bestätigt digital; Abschluss zeigt Film 06 |
| 05 Meldestelle – Ausgang Papier | Meldestelle erfasste einen Ausgang ohne Stabsstelle | Ausgang stammt von S2; Meldestelle übernimmt den abgezeichneten Ausdruck, arbeitet Vermerke ein, übermittelt telefonisch und erledigt mit Abzeichnungsbestätigung |
| 06 Meldestelle – Ausgang digital | Meldestelle erfasste einen Ausgang ohne Stabsstelle | Ausgang stammt von S2, digital bestätigt; Meldestelle übermittelt und erledigt |
| 07 Stabspostfach – direkt kommuniziert | Abschluss-Hinweis auf gewöhnliche Ausgänge | Abschluss ohne Hinweis auf LtStb-Kontrolle; direkte Kommunikation klar abgegrenzt |

Weitere Korrekturen: „Abzeichnung“ statt „Auszeichnung“; E-31/SKKM-Einleitung nur im ersten Meldewegfilm; Erklärung,
dass die Druckspalte den Einzeldruck zur Vorlage nicht mitzählt.

## Themenvideos

* Schlussanimationen tragen „Animierte Szene“ statt „Animierter Meldeweg“ und einen zum Thema passenden Kontrolltext
  (u. a. 03 Abschnitte: Gliederung durch S3, Abbildung in der Lageübersicht durch S2; 12 Postfach: Versand dokumentieren).
* 05 Meldestelle: gespeicherte Meldung geht zuerst an den Leiter des Stabes.
* 15 Stabsübung: Kontrolle durch den Leiter vor der Lagebearbeitung durch S2.

## Begleitende Änderungen in ESAS (dieser PR)

* Meldestelle kann einen gespeicherten Eingang vor „Erledigt“ einmal drucken (1 Kopie) und dem Leiter vorlegen.
* Ein Einzeldruck sperrt die Inhaltsfelder für die Meldestelle nicht mehr (Einarbeiten handschriftlicher Vermerke).
* Meldungsübersicht zeigt einen Ausgang mit bestätigter manueller Abzeichnung nicht mehr als „Bestätigung ausstehend“.

## Korrektur 10.12.2026 (nach Anwenderprüfung) – nur 01, 02, 03, 04, 06, 07

| Video | Änderung |
|---|---|
| 01 Meldestelle – Eingang Papier | Leiter kontrolliert, ergänzt und zeichnet am Ausdruck ab (nicht in ESAS); Meldestelle pflegt ein; S4-Sequenz entfernt; Austeilen der Ausdrucke |
| 02 Meldestelle – Eingang digital | S4-Sequenzen entfernt; Übersicht des Leiters (gelb), Kontrolle/Ergänzung/Bestätigung in ESAS; Übersicht der Meldestelle gelb mit Stern; Austeilen |
| 03 Stabsstelle – Ausgang Papier | S2 ohne Kanal und ohne Sachgebiet; Leiter am Zettel; S2 bringt den Zettel zur Meldestelle; Meldestelle vervollständigt, übermittelt, erledigt, teilt aus; S2-Folgesequenz entfernt |
| 04 Stabsstelle – Ausgang digital | S2 ohne Kanal und ohne Sachgebiet; Sachgebiet ergänzt nur der Leiter; S2-Folgesequenz (Priorität) entfernt |
| 06 Meldestelle – Ausgang digital | Meldestelle ergänzt den Kanal nach der Bestätigung; Austeilen |
| 07 Stabspostfach – direkt kommuniziert | Vorbelegung Leiter des Stabes und Kanal E-Mail; Meldestelle bearbeitet fertig, erledigt und teilt aus |

Begleitende ESAS-Änderungen: Kanal-Ergänzung durch die Meldestelle bis „Erledigt“; Protokolleinträge aus E-Mails mit
„ergeht an LtStb“ und Kanal „E-Mail“. 05 und alle Themenvideos sind unverändert.

## Korrektur 10.12.2026, zweite Anwenderprüfung – alle 22 Videos

Alle Videos:

* Jedes Video beginnt mit einer kurzen Anfangsanimation. Sie zeigt den zuständigen Stabsmitarbeiter am Computer.
  In den Themenvideos nennt sie außerdem die laut SKKM bzw. ÖBFV-Behelf E-31 zuständige Stabsstelle.
* Vor jedem gesprochenen Satz liegen 0,45 s Ruhe, damit die ersten Wörter nicht abgeschnitten werden.
* Es gibt keine Sätze wie „Das ist eine Simulation“, „fiktiv“ oder „Übung:“ mehr im Sprechertext.

Die Schlussanimationen der Themenvideos entfallen, weil sie nicht zum jeweiligen Thema passten.

| Video | Änderung |
|---|---|
| 02/03/04 Einsatzstellen, Abschnitte, Kräfte | SKKM-Zuständigkeit: S3 Einsatzstellen und Gliederung, S1 Stärkenübersicht, S2 Lagebild. Die Bedienung erfolgt mit den Standardrechten durch S2. |
| 05 Meldestelle – Ausgang Papier | Das Austeilen der Ausdrucke ist ergänzt. |
| 06 Scan | Der Scanvorgang ist im Detail erklärt: Passmarken, Scanner-Quelle, Upload, Leerformular oder Ergänzung (QR-Code), Prüfen gegen das Original, Kanal, Speichern in „Meldezettel-Scans“, Verwerfen. |
| 08 Aufgaben | Der Titel lautet jetzt „Aufgabenübersicht“. |
| 09 Lagekarte | Die Kachel ist ein Einsatz mit Fahrzeug und echter Kartenansicht. Danach wird die Lagekarte mit dem ESAS-Bedienfeld gezeigt. |
| 10 Wetter/Pegel | Wetterwarnungen und Pegel werden in der Lagekarte gezeigt. Den ETB-Eintrag schreibt S3. |
| 11 Protokolle | S3 arbeitet im ETB und legt einen Eintrag mit Begründung an. |
| 12 Postfach | Jede Stabsstelle hat ein eigenes Postfach; S6 ist für die Kontakte verantwortlich. Gezeigt wird das Erstellen einer E-Mail mit Kontaktvorschlag und Anhang „Vom PC“. |
| 13 Dateiablage | Jede Stabsstelle kann die Dateiablage nutzen. Gezeigt werden das Anlegen eines Ordners mit Rechten und das Hochladen einer Datei. |
| 14 Kontakte | Die allgemeinen Kontakte pflegt S6. Die Übersicht enthält Beispielkontakte. |
| 15 Stabsarbeit | Der gesamte Weg einer Meldung wird gezeigt: Erfassung, Bestätigung und Auftrag durch den Leiter, Erledigt, Austeilen der Ausdrucke, Lagebild S2, Aufgabenübersicht S4, ETB-Eintrag S3. |

## Umbenennung und Ergänzung der Meldewegfilme (10.12.2026)

Die Meldewegfilme tragen sprechende Dateinamen (Vorgabe des Anwenders); Reihenfolge bleibt:

| Bisher | Jetzt |
|---|---|
| `01-ms-eingang-papier` | `Meldestelle-Eingang-LtStb-ohne-computer` |
| `02-ms-eingang-digital` | `Meldestelle-Eingang-LtStb-mit-computer` |
| `03-stabsstelle-ausgang-papier` | `Stabsstelle-Ausgang-LtStb-ohne-computer` |
| `04-stabsstelle-ausgang-digital` | `Stabsstelle-Ausgang-LtStb-mit-computer` |
| `05-ms-ausgang-papier` | `Meldestelle-Ausgang-LtStb-ohne-computer` |
| `06-ms-ausgang-digital` | `Meldestelle-Ausgang-LtStb-mit-computer` |
| `07-stabspostfach-direkt-kommuniziert` | `Stabsstelle-Ausgang-Direkt-Email-computer` |

`Stabsstelle-Ausgang-LtStb-mit-computer` zeigt zusätzlich: Alle Telefonate und direkten Abklärungen (z. B. Funk) einer
Stabsstelle – ausgenommen Leiter des Stabes und Meldestelle – mit Stellen außerhalb des Stabes erfasst die Stabsstelle
selbst als Eingang. ESAS vermerkt „Durch S2 direkt kommuniziert“; eine Bestätigung durch den Leiter ist nicht nötig.

## Karten in den Filmen 09 und 10 (10.12.2026)

Der isolierte Testserver hat keine echten Kartendaten. Auf Vorgabe des Anwenders zeigen die Filme deshalb zwei
Bildschirmfotos aus ESAS (`e2e/video-hilfe/assets`): die kleine Karte aus der Einsatzkachel („Ort in Karte öffnen“,
über die Kartenfläche des echten Dialogs gelegt) und die Lagekarte mit ESAS-Bedienfeld, Wetterwarnungen,
Messstationen und Pegeln (an der Adresse der Lagekarte). Kachel, Dialog, „Schließen“ und die Schaltfläche
„Lagekarte“ werden weiterhin echt bedient.

## Fassung 12.12.2026 – SKKM-Zuständigkeit, Tempo, Demomodus (Code; Produktion und Freigabe ausstehend)

**Wichtig:** Die Filme unter `videos/` sind noch die alten. Die Produktion vom 10.12.2026 (Läufe 48582651748 und
48582651891) wurde nie mit `publish_release.py` übernommen. Die folgenden Änderungen wirken erst nach einer neuen
Produktion und Freigabe.

### SKKM-Zuständigkeit am Videoanfang (Auftrag 2.1)

Quellen: BMI, *SKKM-Richtlinie für das Führen im Katastropheneinsatz* (Fassung 20.08.2026), und ÖBFV,
*Info E-31 – Behelf für die Stabsarbeit im Feuerwehrdienst* (V 1.0, 02.12.2022). Je Video stehen Abschnitt und
Seite im Katalog (`katalog.json`, Feld `zustaendigkeit_quelle`). Beide Quellen sprechen von der
„Meldesammelstelle“ (bei S6) und vom „Leiter der Stabsarbeit“; ESAS verwendet „Meldestelle“ und „Leiter des Stabes“.

| Video | Zuständig (Anfangsanimation und erster Satz) | Quelle |
|---|---|---|
| 02 Einsatzstellen | S2 – Lage (Einsatzstellenübersicht, Bezeichnung, Stand) und S3 – Einsatz (laufende Einsätze, Kräfteeinteilung) | E-31 5.2, Teil C Nr. 5 und 8; SKKM 4.5.3, 4.5.4 |
| 03 Abschnitte | S2 – Lage (Stand je Abschnitt) und S3 – Einsatz (Planung der Durchführung, Kräfte zu Abschnitten) | E-31 Teil C Nr. 5 und 8; SKKM 3.5, 4.5.4 |
| 04 Kräfte | S1 – Personal (Stärkeübersicht) und S3 – Einsatz (Kräfteeinteilung) | E-31 3.3.3, Teil C Nr. 8 und 9; SKKM 4.5.2 |
| 11 Protokolle | Meldestelle (Geschäftsbuch) und S3 – Einsatz (Einsatztagebuch) | E-31 4.1.2, 4.1.4, 4.4.2, Teil C Nr. 3 und 4; SKKM 4.10.1 |
| 05, 06, 07, Meldewege | Meldestelle | E-31 4.1, 4.2.1; SKKM 4.9, 4.10.1 |
| 09 Lagekarte | S2 – Lage | SKKM 4.5.3; E-31 3.3.3 |
| 10 Wetter und Pegel | S2 – Lage (Wetter); **Pegel nicht eindeutig geregelt**, im Video keine eigene Rolle für Pegel behauptet | SKKM 3.4.4, 4.5.3 |
| 14 Kontakte | S6 – Kommunikation (Kommunikationsverzeichnis) | E-31 3.3.3; SKKM 4.5.7 |
| 08, 12, 15 | alle (08: S3 federführend für Aufträge; 12: S6 organisiert die Kommunikation; 15: LtStb leitet) | SKKM 4.5.4, 4.5.7, 4.4 |
| 01, 13 | alle (ESAS-Bedienfunktion, in SKKM/E-31 nicht geregelt) | – |

Korrigiert gegenüber der vorherigen Fassung: 02 nannte S1 (Stärkenübersicht gehört nach E-31 zu 04), 08 nannte
„S3 kontrolliert die Durchführung“ (in den Quellen nicht belegt), 07 nannte S3 für Diktate im Einsatztagebuch (nicht
belegt), 10 schrieb S3 die ETB-Dokumentation der Wetterdaten zu (nicht belegt).

Bei 02, 03, 04 und 11 zeigt die Anfangsanimation alle zuständigen Stellen als eigene Personen am Computer mit
Namensschild; der Sprechertext sagt, wer im Video bedient.

### Gleichmäßiges Tempo (Auftrag 2.2)

Ist-Messung an den freigegebenen 22 Filmen (`e2e/video-hilfe/pacing_report.py`, Bericht im PR):
Sprechrate je Satz bis ±30 % vom Videomittel, in 20 von 22 Filmen Stille ≥ 2,5 s (Filmende, Papier-Animationen).

Ursachen und Behebung:

| Ursache | Behebung |
|---|---|
| Animationen per `setpts` gestaucht (Intro 18 s → 6 s ≈ Faktor 3; digital/Mail ≈ 2) | `animation_plan`: Streckfaktor höchstens ±10 %; Animationen werden 36 s lang gerendert und laufen bei langem Text in der Ruhephase weiter |
| Piper spricht kurze Sätze und Abkürzungen langsamer (±20–30 %) | jeder Satz wird gemessen und bei > 5 % Abweichung mit angepasster `length-scale` neu synthetisiert (Zielrate 4,35 Silben/s, kein `atempo`) |
| Aufnahme hält Szenen nach espeak-Dauer (105 Wörter/min), Film spricht Piper (~123 Wörter/min) | `pacing.mjs` schätzt die Sprechdauer mit derselben Tabelle und Zielrate wie die Produktion |
| Tippen mit 90 ms bzw. 25 ms je Zeichen | einheitlich `TYPE_DELAY_MS` = 70 ms |
| Stille in 15-stabsuebung bei ca. 96 s (Verteilen) | Sprechertext deckt die Bewegung ab; Test `test_animation_speech_covers_motion` |
| BAWZ, ÖBFV, E-Mail falsch ausgesprochen | `aussprache.json`: BAWZ, ÖBFV, SKKM, ETB, PDF buchstabiert; E-Mail → „Ihmäil“ u. a. (Hörprobe bei der nächsten Produktion) |

Die Workflows brechen nun mit `pacing_report.py --strict` ab, wenn ein Grenzwert verletzt ist
(Bericht `tempo-pruefung.md` im Kandidaten-Artefakt).

### Demomodus (Auftrag 2.4)

Gliederung aus dem Katalog (`gruppen`, je Video `gruppe` und `kartentitel`): drei Meldeweg-Reihen, danach Einführung.
„Papier“ heißt „ohne Computer“, „digital“ heißt „mit Computer“. Vorschaubilder: `make_posters.py` erzeugt beim Release
je Film ein JPG aus der ersten Bedienszene (statt Standbild bei 3 s, das leer/weiß war).

### Release 12.12.2026 (Produktion `fe4c297`)

Nach der ersten Produktion behoben:

- `render.py` brach in allen fünf Gruppen mit „Überlappende Sprecherabschnitte“ ab: Die espeak-Arbeitskopie war länger als die neue
  Haltezeit nach Piper-Schätzung. `pilot.spec.mjs` spricht die Arbeitskopie bei Bedarf schneller neu und hält die Szene nie kürzer als die Arbeitskopie.
- Tempo-Prüfung fand Stille von 2,5–2,6 s in Meldeweg 01/02 und 4,1 s in 05-meldestelle: Die Klicks auf „Eintrag anlegen“, Typ und Richtung
  bzw. das Ausfüllen von Von und Kanal liefen ohne Erklärung. Der Sprechertext erklärt diese Schritte jetzt.

Freigegeben aus Lauf 49023757004 (Themen) und 49023757007 (Meldewege): alle 22 Filme, Tempo-Tabelle in
`pruefberichte/tempo-pruefung.md` (22/22 ohne Abweichung), Kontaktbögen 6×5 aller Filme gesichtet, Prüfsummen und Dauer gegen die Kandidaten kontrolliert.

Nachtrag: 15-stabsuebung lag in Szene 2 knapp an der Stille-Grenze (je nach Piper-Lauf 2,35 bzw. 2,6 s). Der Sprechertext erklärt das Ausfüllen
jetzt vollständig; 15 neu freigegeben aus Lauf 49026866911 (Commit `c4519c2`).

### Korrektur 14.12.2026: Kanal beim Eingang durch eine Stabsstelle

Im Film `Stabsstelle-Ausgang-LtStb-mit-computer` (Szene „S2 trägt die Gegenstelle im Feld Von ein …“) hieß es fälschlich, S2 lasse den Kanal leer und die
Meldestelle ergänze ihn. Bei einem Eingang, den eine Stabsstelle selbst erfasst, setzt die Stabsstelle den Kanal selbst (z. B. Telefon, Funk).
Der Film zeigt jetzt die Eingabe „Telefon“ im Feld Kanal, der Sprechertext sagt es, und die Aufnahme prüft den gespeicherten Kanal. Die Hilfe der Meldestelle
und die Versionsübersicht sind angepasst. Die Software bleibt unverändert, ein leer gebliebener Kanal kann weiterhin von der Meldestelle ergänzt werden.

Neu freigegeben: `Stabsstelle-Ausgang-LtStb-mit-computer` (Lauf 49370029368, 2:57); Tempo-Prüfung ohne Abweichung, Standbilder zeigen „Telefon“ im Feld Kanal und in der Übersicht.

### Korrektur 14.12.2026: Sprechertexte der Meldewege gekürzt

Auf Wunsch des Anwenders entfernt bzw. geändert (in allen Meldewegfilmen, in denen der Satz vorkam):
- „Ein Ausgang entsteht immer bei einer Stabsstelle.“ in Meldestelle, Ausgang (mit Computer).
- „Sie wurde von jemand anderem neu angelegt oder geändert …“ lautet jetzt „Sie wurde vom Leiter des Stabes vervollständigt und bestätigt, der aktuelle Stand wurde noch nicht geöffnet.“
- Die Erklärung zur Spalte Druck, zum grünen/roten Kreis um die Nummer und zum gelben Stern entfällt.
- „Erledigt ist kein Versandbefehl: Die Übermittlung … Kanal.“ entfällt.
- „Eigene Änderungen werden normalerweise nicht gelb markiert.“ entfällt.

Neu freigegeben aus Lauf 49376890682: alle 7 Meldewegfilme. Zusätzlich ergänzt: Bei einer nicht farbig hinterlegten Zeile sagt der Text „Die Kurzinfo zeigt Bearbeiter und Änderungsdetails.“, damit die 5 s lange Kurzinfo nicht ohne Sprechertext steht (Tempo-Prüfung). Tempo-Tabelle 22/22 OK.

- 2026-12-14: Hinweis zur gelb hinterlegten Zeile jetzt passend zum gezeigten Ablauf (Leiter hat vervollständigt/bestätigt nur dort, wo das gezeigt wird). Neu freigegeben: Meldestelle-Eingang-LtStb-mit-computer, Stabsstelle-Ausgang-Direkt-Email-computer.

- 2026-12-14: Satz „Ein Ausgang entsteht immer bei einer Stabsstelle“ aus Stabsstelle-Ausgang-LtStb-mit/ohne-computer entfernt; beide Filme neu freigegeben.

- 2026-12-14: 08-aufgaben: Szene „Plus Neu“ um einen Satz verlängert (keine Stille ≥ 2,5 s); Film neu freigegeben.

- 2026-12-15: Aufgaben aus den Arbeitsbereichen in die Themenfilme aufgenommen (keine eigenen Arbeitsbereich-Filme): 03-abschnitte (S2 legt Bereitstellungsraum an), 04-kraefte (S1 weist die Einheit dem Bereitstellungsraum zu, S4 meldet das Eintreffen im Sprechtext), 14-kontakte (S6 pflegt Verantwortlicher/Kontakt auf der Kachel). Neu freigegeben.

## 25.12.2026: Alle 22 Filme fachlich geprüft, neu getextet und neu vertont

Auftrag: fachliche Prüfung aller Filme mit SKKM als Grundregel, bessere Sprachausgabe, kein Text doppelt, Animation nach dem Text.

### Fachliche Korrekturen

| Film | Bisher | Jetzt | Grundlage |
|---|---|---|---|
| 02 Einsatzstellen | S3 hält den Bearbeitungsstand aktuell | S2 führt die Einsatzstellenübersicht, S3 plant die Kräfte ein | E-31 Abschn. 3.3.3, Teil C Nr. 5 |
| 04 Kräfte | S2 teilte Kräfte zu; „S4 meldet das Eintreffen“ | S3 teilt zu, S1 führt Kräfteübersicht und Stärke und stellt bereit; Satz zu S4 entfernt | E-31 Teil C Nr. 8 und 9; SKKM 4.5.2 |
| 06 Meldezettel | Passmarken als Quadrate, Original links | Winkel an den Ecken, Original über dem Formular | Oberfläche und Vordruck |
| 08 Aufgaben | S3 teilt Aufgaben zu | Leiter des Stabes teilt zu und kontrolliert, S3 arbeitet Aufträge aus | SKKM 4.4 und 4.5.4 |
| 10 Wetter und Pegel | Zuständigkeit für Pegel „nicht eindeutig“ | S2 beobachtet Pegelstände | E-31 Teil C Nr. 6 (S. 36) |
| 11 Protokolle | „Leiter des Stabes bedient“, Einträge bearbeitbar | S3 führt das Einsatztagebuch; Entscheidungen trifft der Einsatzleiter; Einträge sind nicht löschbar | SKKM 4.10.1; E-31 Teil C Nr. 4 |
| 12 Postfach | Bestellung per E-Mail ohne Genehmigung und Protokoll | Rückfrage mit Eintrag ins Geschäftsbuch; Aufträge genehmigt der Leiter | E-31 Abschn. 4.2.1; SKKM 4.9 |
| 14 Kontakte | Bauhof als Verantwortlicher eines Abschnitts | Abschnittsleiter der Feuerwehr | SKKM 3.5 |
| Meldewege Ausgang | S2 bestellt Materialtransport (Aufgabe von S4); Verteilung zeigte S3 statt S4 | S2 fragt nach gesperrten Straßen; S4 ist durchgehend das ergänzte Sachgebiet | SKKM 4.5.3 und 4.5.5 |
| Meldeweg direkte E-Mail | als üblicher Weg dargestellt | nur, wenn der Leiter es so festgelegt hat; SKKM sieht den Versand über die Meldesammelstelle vor | SKKM 4.9 (S. 40) |

### Texte, Stimme, Animation

- Alle Sprechertexte sind neu formuliert und stehen in `e2e/video-hilfe/sprechertexte.json`. Kein Satz, kein Animationstitel und keine
  Beschreibung im Katalog kommt zweimal vor; `test_texte.py` prüft das bei jeder Produktion.
- Stimme „Thorsten“ jetzt in der Qualitätsstufe high, mit Lautschrift für rund 100 Fachwörter und Abkürzungen (z. B. Einsatztagebuch,
  Stabsstelle, E-Mail, SKKM). Das Sprechtempo liegt bei rund 4,7 Silben je Sekunde.
  Pausen zwischen Sätzen sind 0,45 s lang.
- Jede Animation besteht aus Abschnitten, die mit dem gesprochenen Text wechseln. Die Rolle, von der gesprochen wird, ist hervorgehoben;
  „alle Stabsfunktionen“ zeigt auch wirklich alle.

### Freigabe

- Produktion `346af8d`, Läufe 51775723697 (Themen) und 51775723668 (Meldewege); Film 02 aus `5167047`, Lauf 51786703555. Tempo-Prüfung 22/22 ohne Abweichung.
  Sie bewertet Sätze ab 8 Silben (bisher ab 6), weil sich bei kürzeren Sätzen die Rate nicht verlässlich messen lässt.
- Maschinelle Hörprüfung mit Spracherkennung: In den neuen Filmen werden 93 % der Wörter richtig erkannt. In vier alten Filmen (03, 05, 11, 12)
  waren es 86 %. „Kürzel“ und „Einsatztagebuch“ fielen in der ersten Produktion auf und sind in dieser Fassung berichtigt.
- Je Szene zwei Standbilder gesichtet. Das weiße Startbild (rund 0,4 s) am Beginn der Bedienung ist entfernt.

### In der Aufnahme aufgefallen, an ESAS nicht geändert

- S1 darf mit Personalrecht laut Server und Hilfe die Stärke auf der Einsatzkachel ändern, die Oberfläche bietet es S1 dort nicht an.
  Film 04 zeigt deshalb den Weg über die Arbeitsansicht S1.

### 25.12.2026, Nachtrag: Rauschen am Satzende behoben

- **Meldung des Anwenders:** Rauschen, vor allem zwischen den Szenen.
- **Ursache:** Die Lautschrift wurde als Block an die Sprachausgabe Piper übergeben. Piper hängt an einen solchen Block einen leeren Satz an und
  verstärkt dessen Grundrauschen auf volle Lautstärke. So folgte auf fast jeden Satz ein kurzer Rauschstoß, in allen 22 Filmen.
- **Behebung:** Die Lautfolge geht jetzt direkt an das Stimmmodell. Es entsteht kein leerer Satz mehr.
- **Nebenwirkung des Fehlers:** Der Rauschstoß zählte bei der Tempomessung mit, die Sätze wurden dadurch zu schnell gesprochen. Das Tempo ist neu eingestellt.
- **Neue Prüfung:** `pacing_report.py` meldet Rauschstöße am Satzende und bricht die Produktion ab.
- **Zusätzlich behoben:** Ton und Untertitel liefen bis zum Filmende um 0,15 bis 0,5 s auseinander, auch schon in den Fassungen davor. Jede Szene
  hatte eine eigene komprimierte Tonspur, an jeder Naht kamen Füllproben dazu. Der Ton wird jetzt erst am Schluss in einem Durchgang komprimiert.
  `pacing_report.py` lässt höchstens 0,12 s Abstand zu.
- **Freigabe:** Alle 22 Filme neu aus Produktion `b34e678`, Läufe 51823389925 (Themen) und 51823389894 (Meldewege); sie ersetzen die Fassung oben.
  Tempo-Prüfung 22/22 ohne Abweichung. 172 Szenenübergänge und 456 Sprechpausen gemessen, alle ohne Restgeräusch.

### 25.12.2026: Neuer Film 16, Stabsübung mit Leiter ohne Computer

- **Vorgabe des Anwenders:** Die Stabsübung soll es auch für den Fall geben, dass der Leiter des Stabes keinen Computer hat.
- **Neu:** `16-stabsuebung-ohne-computer`, im Demomodus direkt nach der Stabsübung. Eigenes Beispiel (Sturm, versperrte Zufahrt, Stromausfall)
  mit eigenen Texten. Ablauf: erfassen, Einzelausdruck, Entscheidung und Unterschrift am Blatt, Übertragung durch die Meldestelle, Abschluss,
  Verteilung, Lage (S2), Aufgabe (S4), Einsatztagebuch (S3).
- **Festlegung aus ESAS:** Speichert die Meldestelle eine Maßnahme mit verantwortlicher Stelle, legt der Server die Aufgabe automatisch an. Der
  Leiter muss dafür nicht angemeldet sein.
- **Offener Befund in ESAS:** Auf der Seite Protokolle steht dunkle Schrift auf fast schwarzer Kopfzeile. Ursache ist die Grundeinstellung
  `col_surface: "#04000f"` in `server/db/seeds/ui_theme.json`. Sichtbar ist das nur dort, weil andere Seiten eine eigene Hintergrundfarbe setzen.
  Die Filme 10, 11, 15 und 16 zeigen die Kopfzeile unverändert. Die Farbe wurde nicht geändert, die Entscheidung liegt beim Anwender.
- **Rauschprüfung:** Eine stimmhaft endende letzte Silbe („Kommunikation“) gilt nicht mehr als Rauschstoß.

### 25.12.2026: Ausgänge erst nach Bestätigung durch den Leiter

- **Vorgabe des Anwenders:** Der Leiter des Stabes bestätigt jeden Ausgang, bevor die Meldestelle ihn weiterleitet. Ausgenommen ist nur die
  direkte Kommunikation durch ein Sachgebiet selbst.
- **Berichtigt:** Im Film „Stabsstelle – Ausgang ohne Computer“ kam die Prüfung des Kürzels erst nach dem Anruf beim Bauhof. Sie steht jetzt davor.
- **Ergänzt:** Beide Filme „Meldestelle – Ausgang“ sagen ausdrücklich, dass ein unbestätigter Ausgang liegen bleibt. Der Film zur direkten E-Mail
  nennt diese als einzige Ausnahme. Ein Test hält die Reihenfolge fest.
- **Freigabe:** Alle 23 Filme neu aus Produktion `621e237`, Läufe 51834086054 (Themen) und 51834086065 (Meldewege); sie ersetzen die Fassungen
  oben. Tempo-Prüfung 23/23 ohne Abweichung. 184 Szenenübergänge und 493 Sprechpausen gemessen, alle ohne Restgeräusch.

### 26.12.2026: Auch die Rückfrage von ESAS kommt vor dem Anruf

- **Beanstandung des Anwenders:** Beim Meldungsausgang wurde weiterhin telefoniert, bevor die Bestätigung des Leiters geprüft war.
- **Ursache:** In den Filmen „Stabsstelle – Ausgang ohne Computer“ und „Meldestelle – Ausgang ohne Computer“ wurde das Kürzel zwar vorher
  angesehen, die Rückfrage von ESAS nach der Abzeichnung aber erst nach dem Anruf beantwortet.
- **Berichtigt:** Prüfen, „Erledigt“, Rückfrage mit „Ok“, erst dann der Anruf. Im Film „Meldestelle – Ausgang mit Computer“ zeigt die Aufnahme jetzt
  zuerst den Hinweis „Bestätigt durch“, bevor die Meldestelle weiterarbeitet.
- **Test:** `test_scene_order.py` verlangt jetzt die beantwortete Rückfrage vor dem Anruf.

### 26.12.2026: S1 ordnet erst nach dem Eintreffen zu, S6 trägt die Kontaktdaten ein

- **Vorgabe des Anwenders:** Bereitstellungsraum und Reserve besetzt S1, aber erst, wenn das Eintreffen der Kräfte sichergestellt ist. Die
  Kontaktdaten in den Kacheln trägt S6 ein.
- **Film 04:** Neue Szene vor der Zuordnung: S1 liest in der eigenen Arbeitsansicht die Meldung, dass die Feuerwehr eingetroffen ist. Erst danach
  berichtigt S1 die Stärke und ordnet zu. Für die Reserve gilt derselbe Ablauf.
- **Filme 03 und 14:** Zuständigkeit von S1 und S6 ausdrücklich genannt.
- **Stand in ESAS (nicht geändert):** Ein Merkmal „eingetroffen“ gibt es nicht, ESAS prüft das Eintreffen also nicht selbst. Nachweis ist die Meldung.

- **Freigabe:** Die sechs geänderten Filme (03, 04, 14 und drei Ausgangsfilme) stammen aus Produktion `8a43a44`, Läufe 51920892036 (Themen) und
  51920892073 (Meldewege). Die übrigen 17 bleiben aus `621e237`. Tempo-Prüfung 23/23 ohne Abweichung.

### 26.12.2026: Neue Sprecherstimme

- **Beanstandung des Anwenders:** Die Betonung war immer noch nicht ganz richtig. Aus fünf Hörproben hat er Probe B gewählt.
- **Neu:** Alle 23 Filme spricht jetzt Supertonic 3, Sprecher 5 (männlich, mittlere Tonlage), weiterhin lokal und ohne Internetdienst. Das Modell
  liest den ganzen Satz als Text. Die bisherige Stimme bekam eine Lautschrift, deren Betonungen oft nicht zum Satz passten.
- **Aussprache:** Statt rund 100 Lautschriften genügen gut 20 Sprechschreibweisen in `aussprache.json`, z. B. für „S1“, „Stab“, „Häkchen“,
  „BAWZ“ und „Dateiablage“. Gefunden wurden sie, indem eine Spracherkennung alle 500 Sätze gegengehört hat. In den fertigen Filmen versteht sie
  99,5 % der Buchstaben. Ob die Betonung stimmt, kann sie nicht beurteilen; das hört der Anwender.
- **Tempo:** Zielrate 4,8 Silben je Sekunde, das entspricht dem natürlichen Tempo der Stimme. Die Silbenzählung ist genauer („Feuerwehr“ zählt drei).
- **Lautstärke:** Feste Verstärkung statt Aussteuern je Satz. Fester Startwert, dadurch klingt derselbe Satz in jeder Produktion gleich.
- **Freigabe:** Alle 23 Filme aus Produktion `ace8e5c`, Läufe 51933865183 (Themen) und 51933865154 (Meldewege); sie ersetzen alle früheren
  Fassungen. Tempo-Prüfung 23/23 ohne Abweichung, 185 Szenenübergänge und 500 Sprechpausen ohne Restgeräusch.

### 26.12.2026: Ruhiger Unterrichtstakt

- **Vorgabe des Anwenders:** Bild und Sprache waren etwas zu schnell. Es sind Schulungsvideos, der Sprecher soll wie ein Lehrer sprechen.
- **Sprache:** 3,9 statt 4,8 Silben je Sekunde. Die Stimme spricht dafür nur wenig langsamer als natürlich, danach wird die fertige Sprache bei
  gleicher Tonhöhe um rund 15 bis 20 % gedehnt. Das Modell allein so stark zu bremsen ging nicht: Es wiederholte in etwa 2 von 100 Sätzen Wörter
  oder schwieg bis zu 2,5 s. Pausen an Komma und Doppelpunkt dauern mindestens 0,45 s.
- **Pausen:** 0,8 s zwischen Sätzen (vorher 0,45 s), 1,1 s nach einer Frage, rund 1,8 s zwischen zwei Szenen. Die Werte stehen in
  `aussprache.json` unter `pausen` und gelten für Aufnahme und Vertonung.
- **Bild:** Zuerst erklären, dann zeigen: Die erste Handlung einer Szene beginnt erst, wenn der Sprecher angefangen hat. Klicks haben mehr Abstand,
  der Mauszeiger gleitet, statt zu springen, und getippt wird langsamer. Personen bewegen sich so lange, wie die Erklärung dauert.
- **Neue Prüfung:** Eine Pause über 1,0 s innerhalb eines Satzes gilt als Fehler, auch vor dem ersten Wort. Die Produktion verwirft solche Versuche.
- **Freigabe:** Alle 23 Filme aus Produktion `749f5d2`, Läufe 52010368261 (Themen) und 52010368277 (Meldewege); sie ersetzen alle früheren
  Fassungen. Gesamtdauer 50 statt 38 Minuten. Tempo-Prüfung 23/23 ohne Abweichung, 185 Szenenübergänge und 500 Sprechpausen ohne Restgeräusch.
  Alle 500 Sätze einzeln gegengehört, keine Wiederholung und kein Stocken gefunden.

### 28.12.2026: Neue Sprecherstimme mit besserer Betonung

- **Beanstandung des Anwenders:** Die Betonung war weiterhin nicht gut. Mehrere Fassungen je Satz mit der bisherigen Stimme zu vergleichen brachte
  nichts. Aus sechs Hörproben anderer Modelle hat er Probe 3 gewählt: Qwen3-TTS, Mann. Die Stimme ist künstlich erzeugt und gehört keiner echten Person.
- **Betonung:** Jede Szene wird als ganzer Absatz gesprochen, nicht mehr Satz für Satz. Umschreibungen wie „Staab“ oder „Hähkchen“ sind nicht mehr nötig.
- **Kein Einatmen:** Atemgeräusche in den Sprechpausen werden stumm geschaltet (Vorgabe des Anwenders).
- **Tempo:** 4,7 statt 3,9 Silben je Sekunde, 0,65 s Pause nach einem Satz, 0,9 s nach einer Frage. Gewählt aus drei Fassungen von Film 01, weil die
  bisherigen Werte mit dieser Stimme schleppend klangen. Das Tempo der fertigen Sprache wird nur noch wenig verändert.
- **Produktion:** Die geprüfte Sprache liegt je Film in `e2e/video-hilfe/sprache/`. Die CI lädt kein Sprachmodell mehr, und jede Neuproduktion klingt
  genau wie die freigegebene. Neue oder geänderte Texte spricht `sprache_erzeugen.py`, `test_voice.py` meldet fehlende Sätze.
- **Freigabe:** Alle 23 Filme aus Produktion `c42b809`, Läufe 52323829427 (Themen) und 52323829389 (Meldewege); sie ersetzen alle früheren
  Fassungen. Gesamtdauer 43 statt 50 Minuten. Tempo-Prüfung 23/23 ohne Abweichung. Die Spracherkennung erkannte 99,9 % der Buchstaben wie in den
  Untertiteln, je Film mindestens 99,5 %. Aus jeder der 208 Szenen wurde ein Standbild gesichtet. Das Anhören durch den Anwender steht aus.
