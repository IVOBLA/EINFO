# ESAS/EINFO – Arbeitsplatz S1 Personal

Version 2.1, Stand 12/2026. AP1 – in Prüfung.

## Arbeitsansicht öffnen

Alle Module einschließlich des bisherigen Hauptmoduls können im Adminpanel einzeln abgewählt und wieder hinzugefügt werden. Ohne ausgewähltes und berechtigtes Modul wird die Gesamtansicht angezeigt. Der SKKM-Standard bleibt auf Wunsch wiederherstellbar.

Im Adminpanel unter Darstellung → Arbeitsansichten kann die S1-Arbeitsansicht für die vorhandene Rolle aktiviert und angeordnet werden. Bei berechtigter Rolle S1 öffnet die Startadresse automatisch die aktivierte Arbeitsansicht; die Auswahl **S1 – Personal** ist auch über das rechte Menü erreichbar. Über **E** im rechten Menü kehrt man jederzeit zum Einsatzboard zurück. Auf Mobilgeräten bleibt die bisherige Ansicht. Der Wechsel ändert keine Berechtigung.

## Kräfte und Personallage

Das Panel **Kräfte nach Zuordnung** zeigt die Kräfte nach ihrer bestehenden Zuordnung.

Die Kräfteverwaltung zeigt Feuerwehr, Einheit, erfasste Mannschaft, Zuordnung und Verfügbarkeit. In der Zusammenfassung steht **Erfasste Fzg.** direkt neben **Erfasste Mannschaft**; die Statusblöcke geben die Anzahl als Einheiten (Fzg.) an. Suche, Feuerwehr- und Statusfilter grenzen nur die Anzeige ein. Die Gruppierung lässt sich nach Feuerwehr, Abschnitt oder Einsatzstelle/freiem Bereich ändern. Gruppen können auf- und zugeklappt werden. Ein Strich bezeichnet eine fehlende Stärke; keine Schätzung anhand der Fahrzeugkapazität. Die Kartensummen verwenden die bestehenden Summenregeln (manuelle Kartenstärke vor Einheitensumme; Abschnittsüberschriften nicht nochmals addieren). Der Hinweis „Derzeit zugeordnet“ zeigt die Mannschaftsstärke aller aktiven Zuordnungen. Wurde die Mannschaftsstärke in einer Kachel manuell eingetragen, zählt dieser Wert. Bei Abweichungen wird die bekannte Mannschaftsstärke der zugeordneten Fahrzeuge zusätzlich angezeigt. Fehlende Angaben bedeuten: Mannschaftsstärke unbekannt.

Mit **+ Einheit** und den Verfügbarkeitsschaltern werden die bisherigen Dialoge und Vorgänge verwendet. Bei Nichtverfügbarkeit ist nach der optionalen Dauer ein Grund verpflichtend anzugeben (maximal 500 Zeichen). Grund und gegebenenfalls Ablaufzeitpunkt werden bei der Gruppe bzw. Einheit angezeigt. In der Feuerwehr-Gruppenzeile kann S1 die Gesamtmannschaft eingeben und mit Enter, Tab oder Klick außerhalb des Feldes speichern (auch am Spaltentrenner). Während der Speicherung erscheint „Speichern …“. Bei einem Fehler bleibt die Eingabe mit Fehlermeldung sichtbar; Mit **Aktuelle Stärke laden** wird nach einem Speicherfehler der aktuelle Vergleichswert geladen, ohne den Entwurf zu löschen. Danach die Eingabe prüfen und erneut speichern. Escape verwirft die nicht gespeicherte Eingabe. Die Änderung ist möglich, solange keine Einheit der Feuerwehr einer Kachel zugeordnet ist. Eine Erhöhung über die ursprüngliche Fahrzeugstärke legt „Mannschaft“ an oder erhöht den vorhandenen Eintrag. Beim Senken wird zuerst diese Zusatzmannschaft bis null reduziert; darunter werden die Fahrzeugstärken möglichst gleichmäßig vermindert (kein negativer Wert). Bei erneuter Erhöhung werden die ursprünglichen Fahrzeugstärken zuerst wiederhergestellt. Bei fehlenden Stärken oder einer gefilterten Teilgruppe ist keine Änderung möglich. Für die Mannschaft einzelner bereits vorhandener Einheiten existiert kein eigener Bearbeitungsdialog; die bisherige manuelle Kartenstärke ist in der Kartenansicht erreichbar.

## Reserve und Bereitstellen

S1 führt die Kräfteübersicht, fordert Kräfte an, stellt diese bereit, bildet Reserven, plant und führt Ablösen durch, plant Unterbringung und führt einen Stabsdienstplan (SKKM Richtlinie für das Führen im Katastropheneinsatz, S. 41). Eine Reserve steht dem Einsatzleiter zur freien Verfügung und ist nach ihrem Einsatz neu zu bilden (S. 12–13). Verantwortlich für taktische Aufträge ist EL/S3 (S. 43); S4 stellt Unterkünfte bereit (S. 44).

Vorhandene freie Bereiche mit der Bezeichnung **Reserve** oder **Bereitstellungsraum** werden gesondert erkannt. Andere freie Bereiche werden in der Kräfteübersicht, im Status und im Filter als **Sonstige** bezeichnet. Der Begriff Bereitstellungsraum ist in der SKKM nicht geregelt; er erscheint in der Übersicht nur, wenn ein entsprechender freier Bereich vorhanden ist. Sind zugeordnete Kräfte nicht verfügbar, wird die tatsächlich verfügbare Einheitenanzahl und bekannte Mannschaftsstärke zusätzlich angezeigt. Mit Schreibrecht Personal lassen sich freie bzw. bereits einem Abschnitt oder freien Bereich zugeordnete Kräfte per Drag & Drop direkt auf alle aktiven Abschnitts- und freien Bereichskacheln im Panel **Kräfte nach Zuordnung** ziehen oder aus der Bereitstellung lösen; keine taktische Einsatzzuweisung. Einheitenstärke und Anzahl der Reserve zeigen eine Verschiebung in den Einsatz unmittelbar nach der bestehenden Datenaktualisierung.

## Aufgaben und Meldungen

Das S1-Aufgabenboard verwendet die bisherigen Aufgaben, Statusspalten, Fälligkeiten, Detaildialoge und DnD-Aktionen. Die Meldungsübersicht verwendet den bestehenden S1-Rollenfilter und die bestehenden Kennzeichnungen. Ein Klick öffnet den bisherigen Meldungsdialog. Kontakte, Postfach und Dateiablage bleiben in der Navigation erreichbar. Bestehende Rechte, Master-Lock und Stabsstatus gelten unverändert.

## Panels und Druck

Panels können ausgeblendet, wieder eingeblendet, maximiert und in der Höhe verändert werden; Inhalte scrollen unabhängig. Die Einsatzübersicht als PDF ist über die Gesamtansicht verfügbar. Es gibt keinen gesonderten Personallage-Druck.

## Bestandslücken

Kein eigener Stabsdienstplan, keine Ablöse-, Anforderungs- oder Unterbringungsverwaltung, keine neue Personendatenverwaltung. Vorhandene Aufgaben und Meldungen dienen der Kommunikation. Die SKKM-Aufgaben bleiben auch bei fehlender Softwarefunktion bestehen (S. 41).

Der farblich abgesetzte Zusammenfassungsbereich zeigt die statischen Gesamtwerte. Jede Tabellenüberschrift sortiert auf- oder absteigend; ein erneuter Klick kehrt die Richtung um. Gruppen bleiben zusammen, fehlende Werte stehen zuletzt. Unter Darstellung → Arbeitsansichten legt Admin die Einsatzzeit-Grenzwerte in Minuten fest (Standard Gelb ab 240, Rot ab 480). Die Zeitfelder werden entsprechend grün, gelb oder rot markiert; die Gruppenfarbe richtet sich nach der längsten bekannten Einsatzdauer. Die Farben sind Orientierungshilfe, keine verbindlichen Ablösezeiten.

Die Einsatzdauer wird in Echtzeit angezeigt (keine eigene Übungsuhr). Die längste Einsatzdauer je Feuerwehr unterstützt die Ablöseplanung. Die historische Zuordnung wird anhand der aktuellen Kachelbezeichnung ausgewertet. Das Zeitfenster reicht sieben Tage zurück.

Feuerwehren sind standardmässig zugeklappt. Gruppen- und Fahrzeugzeilen sind farblich unterscheidbar und verwenden dieselben sieben Spalten. Statusfarben ergänzen den Text. Die Spalte **Einheiten (Fzg.)** befindet sich ganz rechts; der blau umrandete Ziehbereich enthält bei Feuerwehren die Gesamtanzahl der Fahrzeuge (auch bei gefilterter Anzeige wird die gesamte Feuerwehr gezogen) und bei einzelnen Fahrzeugen deren Bezeichnung; die Anzahl der Einheiten und Mannschaftssumme stehen in den jeweiligen Spalten. Ein Stern kennzeichnet eine unvollständige Mannschaftssumme. Verfügbarkeit wird in der Statusspalte geändert. Die Zuordnung erfolgt per Drag-and-drop auf die Kacheln rechts; das Entfernen einer zugeordneten Einheit erfolgt weiterhin über das X am Fahrzeug. Kräfteverwaltung und Kräfte nach Zuordnung stehen standardmäßig nebeneinander (Standard zwei Drittel links, ein Drittel rechts). Der senkrechte Spaltentrenner lässt sich per Maus oder Pfeiltasten verschieben. Auch bei ausgeblendetem Zuordnungspanel sind die gültigen Ablageziele in der Kräfteverwaltung verfügbar. Einsatzstellen sind weder Quelle noch Ziel einer Personalverschiebung. Freie Reservebereiche werden von S2 angelegt. Kartenänderungen benötigen das Einsatzboard-Schreibrecht.

## Persönliche Panelanordnung

Mit dem Zahnrad **Arbeitsansicht konfigurieren** im Kopfbereich lässt sich jedes freigegebene Panel links, rechts oder über die gesamte Breite anordnen. Die Reihenfolge wird durch Ziehen der Panelbezeichnungen oder mit ↑ und ↓ geändert. Der senkrechte Spaltentrenner kann mit Maus oder Pfeiltasten in allen Arbeitsansichten verschoben werden, sofern ein Panel in einer Spalte angeordnet ist. Nur im geöffneten Konfigurationsbereich erscheint **Layout speichern**; diese Schaltfläche speichert Anordnung und Spaltenbreite persönlich für diese Arbeitsansicht; **Standardlayout wiederherstellen** setzt sie zurück. Die Darstellung ändert keine Berechtigungen oder Einsatzdaten, auch bei beendetem Stab.

In Arbeitsansichten erscheinen Abschnittsfilter und globale Suche nur bei sichtbarem Einsatzboard. PDF, Import und Lagekarte entfallen in der Kopfzeile der Arbeitsansichten; in der Gesamtansicht bleiben sie verfügbar. Ein freigegebenes Kartenpanel bleibt nutzbar.
