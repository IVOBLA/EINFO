# ESAS/EINFO – Videohilfe für Stabspersonal

Arbeitsstand: 25.12.2026 · Fassung aller 23 Videos (Produktion `749f5d2`).

## Ziel und Abgrenzung

Die eigenständigen Filme ergänzen die bestehenden PDF-Anleitungen; sie werden ausdrücklich nicht in die EINFO/ESAS-Anwendung integriert. Sie zeigen ausschließlich die reguläre Bedienung durch Stabspersonal, in österreichischem Deutsch, an der unveränderten Originaloberfläche des jeweiligen Releases. Keine Administration, Installation, Systemkonfiguration, Datensicherung oder Wiederherstellung. Es werden ausschließlich fiktive Übungsdaten auf einer isolierten Testinstanz verwendet. Auf dem Stabsserver wird nicht aufgezeichnet oder gearbeitet.

## Videos, Prüfberichte und Änderungen

**Alle 16 Themenvideos und 7 Meldewegvideos sind neu produziert sowie fachlich und technisch geprüft. Das Anhören durch den Anwender steht aus.**

* [Übersicht mit Titel, Zuständigkeit, Lernziel, Laufzeit und Downloads](videos/README.md)
* [Prüfbericht je Video](pruefberichte/)
* [Änderungen gegenüber der vorherigen Version](AENDERUNGEN.md)
* Titel, Zuständigkeiten und Lernziele: [katalog.json](katalog.json); Prüfbewertungen: [pruefung.json](pruefung.json)

Neuerstellung: Workflows `einfo-video-hilfe.yml` (Themen) und `einfo-meldewege-aufnahmen.yml` (Meldewege) erzeugen die
Prüfkandidaten; `e2e/video-hilfe/publish_release.py` übernimmt freigegebene Kandidaten mit Prüfsummen, Übersicht,
Prüfberichten und ZIP-Paketen.

## Verbindlich seit 25.12.2026: Texte, Zuständigkeit, Aussprache

Diese Regeln gehen älteren Abschnitten dieser Datei vor.

1. **SKKM ist die Grundregel.** Maßgeblich sind die SKKM-Richtlinie (2. Auflage, Fassung 20.08.2026) und ergänzend die ÖBFV Info E-31. Jeder Film
   nennt im Katalog seine Fundstelle. Was nur eine Festlegung von ESAS oder des Anwenders ist, steht dort als solche.
2. **Die gezeigte Rolle ist die zuständige Rolle.** Wer im Film bedient, muss die Tätigkeit laut SKKM und laut Rechten in ESAS ausüben.
3. **Der Text führt.** Alle Sprechertexte stehen an einer Stelle: `e2e/video-hilfe/sprechertexte.json`. Aufnahme und Animation lesen daraus;
   die Animation hebt die Rolle hervor, von der gerade gesprochen wird, und richtet ihre Dauer nach dem Text.
4. **Kein Text doppelt.** `test_texte.py` vergleicht alle Sätze, Animationstitel und Katalogbeschreibungen miteinander und bricht bei gleichen oder
   fast gleichen Texten ab. Gleiche Bedienschritte in mehreren Meldewegen werden jeweils aus Sicht des einzelnen Weges beschrieben.
5. **Ausgänge.** Der Leiter des Stabes bestätigt jeden Ausgang, bevor die Meldestelle ihn weiterleitet. Einzige Ausnahme ist die direkte
   Kommunikation durch ein Sachgebiet selbst (Vorgabe des Anwenders vom 25.12.2026).
   Auch die Rückfrage von ESAS nach der Abzeichnung wird vor dem Anruf beantwortet, nicht erst danach.
   **Bereitstellungsraum, Reserve, Kontaktdaten.** S1 ordnet Kräfte dem Bereitstellungsraum oder der Reserve zu, aber erst, wenn ihr Eintreffen
   dort sichergestellt ist. Die Kontaktdaten in den Kacheln trägt S6 ein (Vorgaben des Anwenders vom 26.12.2026).
6. **Aussprache.** Abkürzungen stehen in `aussprache.json` in Sprechschreibweise. Neue Einträge dort ergänzen, nicht den Untertitel verbiegen.
7. **Tempo.** Der Sprecher spricht ruhig wie ein Lehrer, aber nicht schleppend: 4,7 Silben je Sekunde, 0,65 s Pause nach einem Satz, 0,9 s nach
   einer Frage (Probefilm A, vom Anwender am 28.12.2026 gewählt). Zuerst wird erklärt, dann geklickt. Werte in `aussprache.json` und `pacing.mjs`;
   ältere Zeitangaben weiter unten sind überholt.
8. **Stimme.** Qwen3-TTS, Mann, vom Anwender am 28.12.2026 aus sechs Hörproben gewählt. Die Stimme ist künstlich erzeugt und gehört keiner echten
   Person. Sie spricht jede Szene als ganzen Absatz, damit die Betonung zusammenhängt. Atemgeräusche werden entfernt.
   Die geprüfte Sprache liegt je Film in `e2e/video-hilfe/sprache/`. Wer einen Sprechertext ändert, muss danach `sprache_erzeugen.py` ausführen
   (Anleitung in der Datei); sonst bricht `test_voice.py` ab.

## Produktionsvorgaben

- Je Kapitel ein lokales MP4 (H.264, 1920 × 1080), deutsche Sprecherstimme (vorzugsweise österreichisches Deutsch), synchronisierte deutsche WebVTT-Untertitel, hervorgehobene Klicks/Bedienelemente, gleichbleibender, unbeschnittener Bildausschnitt ohne Zoom.
- Einheitliche Kapitelüberschrift, Kennzeichnung „Übung – fiktive Daten“, Versionsstand/Commit und auf die aktuelle Anwenderhilfe abgeglichener Sprechertext.
- Keine realen Namen, Telefonnummern, E-Mail-Adressen, Kennwörter, GPS-Daten oder Einsatzmeldungen, keine externen Videoplattformen. Keine Live-Verbindung zu Wetter-, Mail- oder sonstigen Produktivdiensten für Aufnahmen.
- Ein Klick muss das tatsächlich dargestellte Element auslösen. Keine nachgebaute Oberfläche, keine erfundenen Funktionen, keine Aufzeichnung von Adminschritten. Rollenwechsel nur durch fachlich berechtigte Rollen.
- Ausgegraute Schaltflächen und Einschränkungen erklären, nicht umgehen. Vorschläge (Scan/Sprache/KI) werden vor Übernahme geprüft.
- Jede Aufnahme mit fachlichen Assertions gegen den isolierten Testserver; Fehlversuche, Wartezeiten und personenbezogene Inhalte werden nicht veröffentlicht.

## Technische Umsetzung und Abnahme

1. Isolierter SQL-Testserver und Browserkontexte aus dem bestehenden Playwright-Testaufbau. Separater Aufnahmejob, keine Lasttests.
2. Rohaufnahmen und Untertitel als CI-Artefakt, ohne automatische Veröffentlichung. Sprechertext anhand der tatsächlichen Bedienfolge finalisieren und vertonen; MP4 konvertieren und prüfen.
3. Pro Kapitel Dauer, Bild, Ton, Untertitel, Bedienung und Rolle prüfen. Erst abgenommene Dateien in den eigenständigen Videobestand übernehmen; keine Platzhalter als fertige Videos ausliefern.
4. Eigenständige MP4/VTT-Dateien im Ordner `docs/video-hilfe/videos/` bereitstellen. Keine Einbindung in EINFO/ESAS, keine Änderung der Oberfläche, der Hilfe-Schaltflächen, PDF-/DOCX-Handbücher oder des Deploymentablaufs. Lokale Wiedergabe ohne Internetzugriff.
5. Kapitelübersicht, Dateinamen, Dauer und Herkunft der Aufnahmen dokumentieren.
6. Freigabe erst nach vollständiger Abnahme; PR bis dahin als Entwurf führen.

## Produktionsworkflow

`EINFO Videohilfe – Produktion` verwendet fünf voneinander unabhängige isolierte PostgreSQL/PostGIS-Testinstanzen
und zeichnet die 15 Kapitel mit der echten Clientoberfläche auf. Die fiktiven Antworten für Scan, Sprache, Mail und
Wetter werden ausdrücklich als Simulation bezeichnet; es werden keine externen Dienste kontaktiert. Die
Arbeitskopie trägt eine einfache Zeitstimme (eSpeak NG); die fertigen Filme bekommen die geprüften Sprachaufnahmen aus `e2e/video-hilfe/sprache/`. Der Renderer prüft
Full-HD, Tonspur und Untertitel. Das MP4 enthält die Untertitelspur und zusätzlich wird eine VTT-Datei ausgeliefert.
Das Artefakt `videohilfe-gesamt` enthält alle erfolgreich erstellten Kapitel; bei Fehlern ist die CI rot.
Die endgültige Bereitstellung der eigenständigen Videos erfolgt erst nach Abnahme.

## Meldestelle – sieben getrennte Meldewege (09.12.2026)

Die Einführung in Kapitel 05 wird durch [sieben eigenständige Meldewegfilme](videos/meldewege/README.md) ergänzt. Die Unterscheidung erfolgt nach anlegender Rolle, Richtung und Bestätigungsweg. Jede Variante enthält mehrere kurze bewegte 2D-Personenszenen, Sprechertext und Untertitel. Die sieben Filme zeigen neu aufgezeichnete Originalbilder und Bildfolgen der echten ESAS-Oberfläche aus fachlich geprüften Aufnahmejobs. Die animierten Personenszenen zeigen ausschliesslich den physischen Meldeweg und werden klar von der Softwarebedienung unterschieden. Meldungen anderer Stabsstellen werden als **Ausgang** erläutert; auch Ausgänge der Meldestelle unterliegen der besonderen Bestätigungs- und Abschlussbehandlung. Eine aus dem Stabspostfach direkt kommunizierte Meldung wird gesondert behandelt.

Alle 15 Einführungskapitel enthalten jetzt jeweils zwei bewegte, thematisch passende 2D-Personenszenen. Die ursprüngliche ESAS-Originalaufnahme und die deutsche Sprecherstimme bleiben erhalten; die Animationen sind kurze Zwischenszenen, keine Ersatzoberfläche. Kapitel 05 ist die Einführung; die sieben Einzelmeldewege wurden separat mit Originalabläufen überarbeitet. Bei 03–06 wird die tatsächliche externe Übermittlung über den gewählten Kanal ausdrücklich vom Protokollabschluss getrennt. Variante 07 zeigt den nach dem freigegebenen Fehlerfix erfolgreich geprüften Abschluss der direkt kommunizierten Postfachmeldung.


## Überarbeitung aller 22 Filme – 10.12.2026

Die Bedienung wird in beiden Aufnahmeverfahren bewusst verlangsamt. Der Mauszeiger liegt vor Klicks mindestens 1,4 Sekunden auf dem Ziel; nach Aktionen bleibt der Zustand mindestens 1,8 Sekunden sichtbar. Schritte erhalten mindestens acht Sekunden und eine zusätzliche Lesepause von 2,5 Sekunden nach Erklärung beziehungsweise letzter Aktion. Sprechertexte erläutern auch Zweck, Entscheidung und Kontrolle, nicht nur den nächsten Klick. Sprachtempo der CI-Arbeitsvertonung: 125 Wörter pro Minute.

- Einheitlicher Browser-Viewport 1920 × 1080, Gerätefaktor 1. Keine wechselnde Vergrößerung, kein Cropping, kein dynamischer Zoom. Im Full-HD-Endbild hat die Bedienung eine feste unverzerrte Fläche von 1728 × 972 Pixeln; darunter bleibt Platz für Untertitel. Eingebettete Untertitel sind standardmäßig deaktiviert, separate VTT-Dateien bleiben verfügbar.
- Meldewege speichern zu jedem Originalbild einen Zeitstempel in Millisekunden und die beabsichtigte Schrittdauer. Der Schnitt muss diese Zeiten respektieren; insbesondere dürfen statische Bilder bei Pausen nicht herausgekürzt werden.
- Die fertigen Filme müssen weiterhin mehrere kurze bewegte 2D-Personenszenen und eine natürliche deutsche Sprecherstimme enthalten. CI-Arbeitsfassungen ersetzen diese finalen Dateien nicht automatisch.
- Abnahme für jedes Kapitel: Klick und nachfolgender Zustand erkennbar, Erklärung vollständig und verständlich, Bildausschnitt unverändert, kein Eingabefeld verdeckt, Animationen und Sprecherstimme erhalten, alle MP4/VTT synchron, SHA256 und Dauerangaben aktualisiert.

Die 22 neuen MP4/VTT wurden als technisch geprüfte Prüfkandidaten übernommen. Eine vollständige audiovisuelle Abnahme ist noch offen.

## Verbindliche Nachproduktion nach PR #997

Alle 22 Vorversionen müssen ersetzt werden. Die Aufnahme erfolgt mit 105 Wörtern pro Minute, 2,5 Sekunden vor und 3,5 Sekunden nach Bedienaktionen sowie mindestens zwölf Sekunden pro Schritt und vier Sekunden Lesepause. Keine Zeitraffung. Jede Originalaufnahme wird in derselben unverzerrten Fläche von 1728 × 972 Pixeln innerhalb des Full-HD-Endbildes gezeigt; keine wechselnden Zoomstufen. Untertitel ausschließlich außerhalb der Bedienfläche in einer separat gestalteten Untertitelzone oder als optionaler externer VTT-Track; kein eingebrannter Text über Feldern.

Fachgrundlagen damals: BMI, SKKM-Richtlinie für das Führen im Katastropheneinsatz (Stand 15.12.2006, Kapitel 3 und 4.5); ÖBFV Info E-31 (Geschäftsbuch, Einsatztagebuch und Meldeverkehr). Die Filme erklären jeweils Zweck, Zuständigkeit, Bedienung, Ergebnis und fachliche Kontrolle; ESAS unterstützt, ersetzt aber nicht das Führungsverfahren.

**Schnittfreigabe je Film:** Für jede Sequenz müssen Start-/Endzeit, Sprechertext, sichtbare Rolle, sichtbarer Bildschirm bzw. animierte Handlung und fachlicher Zweck dokumentiert werden. Keine generischen oder themenfremden Personenszenen, keine irreführenden Aufnahmen aus einem anderen Kapitel. Aktionen, Bestätigung und Ergebnis müssen zeitlich zusammenpassen; wenn eine Funktion nur erläutert wird, ausdrücklich als solche kennzeichnen. Keine längeren schwarzen oder leeren Bilder. Szenenwechsel erst nach vollständiger Erklärung und Lesepause. Natürliche deutsche Stimme und passende Personenszenen erhalten. Jede finale Datei vollständig ansehen und gegen die Drehbuchliste prüfen; erst danach MP4/VTT, Dauer, Prüfsummen und Downloadübersicht aktualisieren. Arbeitsfassungen sind keine freigegebenen Videos.

### Ergänzung: Meldungsübersicht in allen sieben Meldewegfilmen

Die Übersicht ist Teil jedes Meldewegs. Eine andere berechtigte Rolle öffnet die neu eingegangene Zeile, kontrolliert die Hervorhebung und öffnet die Meldung. Beim digitalen Meldeweg wird danach dieselbe Übersicht aus Sicht desselben Benutzers erneut gezeigt, um die erneute Hervorhebung nach fremder Änderung zu demonstrieren. Druck und Abschluss werden anhand der tatsächlichen Nummer und Statusanzeige erläutert. Nach Abschluss zeigt der Filter **Alle** den grünen Haken.

| Anzeige | Bedeutung laut ProtokollOverview.jsx |
|---|---|
| Gelbe Zeile | Neuer oder geänderter Stand durch andere, noch nicht geöffnet; auch neu erledigte Maßnahmen können eine Markierung auslösen. |
| Hellrote Zeile | Priorisierte, hervorgehobene Meldung. |
| Zeile ohne Markierung | Gesehener Stand; eigene Änderungen werden normalerweise nicht hervorgehoben. |
| Graue Schrift | Erforderliche Bestätigung ausstehend. |
| Gelber Stern | LtStb oder Stellvertreter digital bestätigt, noch nicht durch die Meldestelle erledigt. |
| Grüner Haken | Durch Meldestelle erledigt. |
| Kreis um Nummer | Digitale Bestätigung; rot bei offenen Maßnahmen, sonst grün. |
| Rote Nummer ohne Kreis | Offene Maßnahmen, sofern nicht die graue Anzeige für ausstehende Bestätigung Vorrang hat. |
| Druck | Erfasste Druckanzahl, nicht Bestätigung oder Versandnachweis. |
| Mouseover | Zeile: letzter Bearbeiter und verfügbare Änderungsdetails; Nummer: Druckanzahl und Statusdetails einschließlich direkter Kommunikation. |

Die Aufnahme zeigt echte Zustände des jeweiligen Meldewegs, keine erfundenen Statussymbole. Die Sichtprüfung muss die tatsächliche Übereinstimmung von Erklärung und Bild sicherstellen. Priorisierung wird nur als solche beschrieben, wenn sie im Film tatsächlich sichtbar ist, sonst als allgemeine Erklärung kenntlich machen.
