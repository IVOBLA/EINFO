# Wetter- und Pegellage im Einsatztagebuch

Während eines hochgefahrenen Stabs prüft EINFO die bereits eingelesenen Wetter-
und Pegeldaten regelmäßig. Änderungen erzeugen Vorschläge für berechtigte
ETB-Bearbeiter. Die Erkennung erfordert keine aktive Einsatzstelle.

- Offizielle Warnungen werden über ihre Anbieter-ID und ihre betroffenen
  Gemeinden verglichen. Warnstufe, Gültigkeit, Text und Gebiet werden
  berücksichtigt. Fehlende, alte oder fehlerhafte Quellantworten begründen
  keine Entwarnung.
- Wetter-Messwerte und Pegel werden mit dem vorherigen geeigneten Stand
  verglichen. Nowcast und Prognose werden anhand gleicher, vollständiger
  Zeitfenster verglichen. Für kumulierte Niederschlagswerte gelten die
  vorhandenen Schwellwerte nur bei der zugehörigen Fensterdauer.
- Im Adminpanel unter **Protokoll & Druck → ETB-Regelwerk** lassen sich
  absolute und relative Änderungen, Hysterese, Gefährdungsrichtung,
  Schwellwerte, räumliche Pegel-Geltungsbereiche und Einsatztyp-Zuordnungen einstellen. Ein Wert
  von 0 bei einer Änderungsgrenze schaltet diesen Vergleich aus. Bei
  vorliegenden stationseigenen Kennwerten können diese verwendet werden.
- Je Pegelregel gilt standardmäßig **Einsatzgebiet und relevante Zuflüsse**. Maßgeblich
  ist das im aktiven Stab in der Meldestelle gesetzte Einsatzrechteck (BBox); ohne
  dieses wird das konfigurierte Wetterrechteck verwendet, ohne zusätzlichen Pegelrand.
  Alternativ nur das Einsatzgebiet, das gesamte konfigurierte Pegelgebiet (mit Rand)
  oder einen einzelnen geladenen Pegel wählen. Der Geltungsbereich wirkt auf
  Schwellwerte, Änderungen und Trends zugleich. Bei fehlendem Rechteck liefern
  die gebietsbezogenen Modi keine Vorschläge. Oberlieger werden aus den vorhandenen
  gerichteten PostGIS-Teileinzugsgebieten bestimmt, nicht anhand der Luftlinie.
  Außerhalb liegende Pegel desselben Ziel-Teilgebiets sind nicht sicher
  flussaufwärts zuordenbar und werden nicht ergänzt. Die Auswertung ist auf
  geladene Pegel und die Auflösung/Abdeckung des Gewässernetzes begrenzt; ohne
  Geo-Nachweis werden nur Pegel im Gebiet berücksichtigt. Manuelle ETB-Übernahmen
  bleiben bewusst unabhängig von den automatischen Regeln.

- Die Zuordnung zu Einsatzstellen verwendet die Koordinaten und, wo vorhanden,
  die Gemeindegrenzen aus der bestehenden Geo-Infrastruktur. Pegel werden
  Einsatzstellen in derselben bekannten Gemeinde zugeordnet. Einsatzabschnitte
  aus dem Board werden, soweit zugewiesen, im Vorschlag aufgeführt.

Im ETB können berechtigte Mitarbeiter während des Stabsbetriebs auch aktuelle
Wetter- und Pegeldaten laden, den gewünschten Stand auswählen und eine
Beurteilung, Entscheidungen und Maßnahmen hinzufügen. Ändert sich der Stand
seit der Auswahl, kann die Liste neu geladen werden.

Die Bestätigung und das Speichern der Lageaufnahme erfolgen in derselben
Core-Transaktion. Auch nach späterer redaktioneller Bearbeitung des ETB-Texts
bleibt der ausgewählte Datenstand im ursprünglichen Quellbeleg erhalten.
CSV und die darauf aufbauenden Excel- und Sicherungsexporte führen den
Quellbeleg in den Anmerkungen. Verwerfen oder Stabsende verwirft den
unbestätigten Lageinhalt. Das operative Archiv übernimmt die bestätigten
Quellbelege mit den ETB-Einträgen.

Die Vergleichsdatei unter `weather/etb-comparison.json` hält nur den letzten
Auswertungsstand für die aktuelle Stabsgeneration. Sie dient der
Duplikatkontrolle nach einem Dienstneustart. Die Wetter- und Pegeldienste
laufen unabhängig von der ETB-Auswertung weiter.
