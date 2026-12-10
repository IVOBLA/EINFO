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
