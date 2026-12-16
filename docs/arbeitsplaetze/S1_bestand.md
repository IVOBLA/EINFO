# AP1 – Bestandsinventar und SKKM-Abgleich

Basis vor Änderung: main `77a419bb37eab268bf4ab1423a9691ba495b642a`, Core 29 / Config 40 / Geo 3; unabhängiger offener PR #1007 (KI-Modellbenchmark), nicht Teil von AP1.
Quellen: SKKM, *Richtlinie für das Führen im Katastropheneinsatz*, Stand 15.12.2006, insbesondere S. 12–13, 41, 43–44; ÖBFV Info E-31, Version 1.0, S. 11, 22 Abschnitt 6.5 (Schichtdienstfähigkeit), S. 39–40 (Beschreibung) und S. 52 (Formblatt Stärkeübersicht). Die hochgeladenen PDFs stimmen bytegleich mit den Quellen unter chatbot/knowledge überein. Historischer Eingabenexport EINFO2 (23.10.2025) bestätigt Rollen, DnD und bestehende Dialoge; seine JSON-Architektur ist durch den SQL-Bestand überholt.

## Bestand

| Bereich | Komponente / Aktion | API / Mechanismus |
|---|---|---|
| Einheit anlegen | App.jsx: + Einheit, NewVehicleModal.jsx (Feuerwehr, Einheit, Mannschaft) | POST /api/vehicles; operationalResourceCommands.createExtra |
| Verfügbarkeit | App.jsx: Checkbox je freier Einheit/Feuerwehr; bestehende Abfrage der Dauer, Ablaufzeit | PATCH /api/vehicles/:id/availability bzw. /groups/:name/availability; operationalResourceCommands |
| Zuweisung | DraggableVehicle, BrigadeDragHandle, SortableCard, AssignedVehicleChip, App.onDragEnd | POST /api/cards/:id/assign, assign-fire-brigade, unassign; SQL-Transaktion/revision/Quellzuordnung |
| Karten / Abschnitt / freier Bereich | AddIncidentModal, IncidentInfoModal, MapModal, SortableCard; Karteninfo, Position, Mannschaft direkt auf Karte | POST /api/cards, PATCH /api/cards/:id, PATCH /api/cards/:id/personnel |
| Kräfte / Aggregation | App.totalsForColumn: aktive direkte Kartensummen (manuell vor Einheitensumme); Erledigt everVehicles/everPersonnel; Klone nicht als Fahrzeuge zählen. sectionResourceTotals: direkte und untergeordnete Kacheln gemeinsam, keine zweite Addition der Abschnittssumme. | GET /api/board, /api/vehicles, /api/groups/availability, /api/groups/alerted |
| Aufgaben | AufgApp, AufgDroppableColumn, AufgSortableCard, AufgAddModal, AufgInfoModal, TaskProtocolModal; DnD über drei Statusspalten; Weiter-Aktion, Fälligkeit, Suche | /api/aufgaben?role=…, /reorder, /status, /edit; existierende Rollen-/Revisionsprüfung |
| Meldungen | ProtokollOverview, ProtokollPage, filterProtocols, TaskProtocolModal; Status-/Druck-/Änderungsmarkierung, Lesen/Bearbeiten | useProtocolLive, protocolSnapshot; bestehende Rollenfilter, GET /api/protokoll und Schreibendpunkte |
| Kontakte, Postfach, Ablage | CornerHelpLogout, navTargets, User_Contacts, MailboxPage, FilesPage | bestehende Navigation und Serverrechte |
| Druck | App PDF (Einsatzübersicht), bestehende Meldungsdrucke | pdfExportUrl; kein eigener Personallage-Druck |
| Aktualisierung | App: subscribeOperationalRefresh/createLiveRefresh und periodischer Fallback; AufgApp gleicher Mechanismus; Meldungsübersicht: geteilter protocolSnapshot-Store | keine zusätzliche operative Datenquelle |
| Rollen | roleUtils, configRoles, boardPermissions, operationalPermissions; S1 als Sonderrecht für freie Einheiten, Aufgaben rollenbezogen nach App-Recht, keine Kartenbearbeitung ohne Board-Edit; passive Anzeige-Rollen nicht als Stabsrollen zulässig | Config-DB; authentifizierte Sitzung, Core-Scope, Master-/Betriebssperren |

## SKKM-Abgleich (Ausgangsbestand)

| SKKM-Aufgabe | ESAS-Funktion | Rechte S1 | Bewertung | Quelle |
|---|---|---|---|---|
| Kräfteübersichten / Personallage | Einheiten, Karten, Abschnittssummen | lesend nach Rollenrichtlinie; freie Einheiten anlegen und Verfügbarkeit ändern | teilweise; Übersicht verteilt, nullable Mannschaft wird zu 0 projiziert | SKKM S. 41; E-31 S. 11, 39–40, 52 |
| Kräfte anfordern/bereitstellen | Aufgaben, Meldungen, freie Einheiten, Zuordnung | Aufgaben je Rolle; keine Zuordnung ohne allgemeines Board-Edit | Abweichung: Bereitstellen eingeschränkt; Anforderung über vorhandene Meldung/Aufgabe, keine eigene Anforderungsverwaltung | SKKM S. 41 |
| Reserven bilden/bereitstellen | vorhandene frei benannte Bereiche und Zuordnungen | keine Zuordnung ohne Board-Edit | Abweichung; keine strukturierte Reserve-Kategorie, daher keine automatische Interpretation beliebiger Bereiche | SKKM S. 41, 12–13 |
| Ablösen | Aufgaben und befristete Nichtverfügbarkeit | vorhandene Aufgabenrechte, Verfügbarkeit | teilweise; keine eigene Ablöseplanung | SKKM S. 41; E-31 S. 22, Abs. 6.5 |
| Unterbringung planen | Aufgaben/Meldungen | vorhandene Rechte | Lücke: keine eigene Unterbringungsplanung; Bereitstellung von Unterkünften S4, nicht S1 | SKKM S. 41, 44 |
| Dienstplan Stab | Aufgaben/Meldungen | vorhandene Rechte | Lücke: kein Dienstplan; keine Ersatzmaske | SKKM S. 41; E-31 S. 22, Abs. 6.5 |
| Einsatzplanung und Aufträge | Einsatzboard, Meldungen | allgemeines Board-Edit, nicht automatisch S1 | taktische Rechte nicht durch Arbeitsplatz erweitern | SKKM S. 43 |
| Verpflegung | KI-Rollenbeschreibung | falsche Zuordnung S1 | Abweichung: Verpflegung gehört zur Versorgung, korrigieren | SKKM S. 44; E-31 S. 22, Abs. 6.5 |

## Abgrenzung / Bestandslücken

- Keine operative Bearbeitungsmaske für bereits registrierte einzelne Einheiten oder deren Mannschaftsstärke (Anlegen und Verfügbarkeit vorhanden; manuelle Kartenstärke separat vorhanden). Keine neue Maske.
- Befristete Nichtverfügbarkeit und `unavailableUntil` existieren; kein neues Feld.
- Kein eigenes Personallage-Druckformular. Vorhandenes Einsatzübersichts-PDF bleibt verfügbar.
- Kein Dienstplan, keine Ablöseplanung, keine Unterbringungs- oder Anforderungsverwaltung, keine Personendaten.
- „Bereitstellungsraum“: SKKM nicht geregelt (Begriff nicht vorhanden); nur bestehende frei benannte Karten. Keine neue Kategorie/Status.
- S2-Einsatztagebuch bzw. strategische Führungszuordnung in KI-Beschreibungen: SKKM S. 43 bzw. Führungsfunktionen; außerhalb der S1-Korrektur in den zuständigen AP prüfen.


## SKKM-Abgleich nach Umsetzung (noch in Prüfung)

| SKKM-Aufgabe | Vorhandene ESAS-Funktion | Rechte S1 nach Änderung | Ergebnis | Quelle |
|---|---|---|---|---|
| Kräfteübersichten, Personallage | Kräftepanel, Karten-/Abschnittsstärken | lesen; mit Personalrecht bestehende Kartenstärke und freie Einheiten bearbeiten | implementiert; fehlende Stärken separat | SKKM S. 41, E-31 S. 11, 39–40, 52 |
| Anfordern und Bereitstellen | Aufgaben, Meldungen, Einheit anlegen, bestehende freie Bereiche | Personalrecht für Bereitstellung, sonst Rollenrecht | implementiert; keine eigene Anforderungsverwaltung | SKKM S. 41 |
| Reserve bilden und bereitstellen | vorhandene ausdrücklich benannte Reserve-Bereiche; Summe, DnD | Personalrecht erlaubt nur freie/Reserve-/Bereitstellungskräfte; Einsatz durch taktisches Recht | implementiert; keine neue Kategorie | SKKM S. 41, 12–13 |
| Ablösen | Aufgaben und befristete Verfügbarkeit | vorhandenes Personal-/Aufgabenrecht | Bestandslücke eigene Ablöseplanung | SKKM S. 41; E-31 S. 22 |
| Unterbringung planen | Aufgaben/Meldungen | vorhandene Rechte; korrigierte KI-Beschreibung | Bestandslücke eigene Planung; S4 stellt Unterkünfte bereit | SKKM S. 41, 44 |
| Dienstplan Stab | Aufgaben/Meldungen | vorhandene Rechte | Bestandslücke eigener Dienstplan | SKKM S. 41 |
| Taktische Aufträge | unveränderte Einsatzboard-Rechte | kein taktisches Recht allein durch S1-Personalrecht | getrennt; bestehende S2-Standardrechte im zuständigen AP prüfen | SKKM S. 43 |

Prüfstand: vier gezielte S1-Tests erfolgreich; lokaler Gesamt-Serverlauf 826 erfolgreich, 20 übersprungen, 44 Fehler im Sicherungs-/GPG-Bereich identisch auf unverändertem main (Vergleich der betroffenen Testdateien: 21 erfolgreich, 44 Fehler). CI-Server/Installer/PostgreSQL-Restore des ersten Commits waren erfolgreich. Zwei bereits auf dem ersten Commit fehlschlagende GEO-Intent-Tests durch Minimalkorrektur der Teilzeichenfolge „kran“ in „Krankenhäuser“ behoben; keine neue Funktion. Chatbot 276/276. Playwright-Funktionsprüfung und Codex-Review offen; keine Lasttests.

### Nachprüfung Sicherung (erweiterter Arbeitsauftrag)

43 der 44 identischen lokalen Fehler entstanden, weil `/tmp` im Ausführungsumfeld auf tmpfs liegt (Dateisystemtyp 0x01021994). Die produktive Prüfung weist tmpfs/ramfs als Sicherungs- und Restore-Ziel absichtlich ab. Die unveränderten drei Testdateien mit einem privaten Testverzeichnis auf ext4 ergeben 64/65 erfolgreiche Tests. Der verbleibende GPG-Test scheitert vor der Anwendung: das Ausführungsumfeld untersagt AF_UNIX-Sockets (EPERM), daher kann gpg-agent auch auf ext4 nicht starten. Der echte GPG-Test bleibt aktiv und wird in regulärer CI mit GPG-Agent ausgeführt; keine Abschwächung/Überspringen. Der Servertest-Runner wählt bei RAM-Dateisystemen ein festplattenbasiertes privates temporäres Verzeichnis und räumt es nach dem Lauf auf. Produktions-Sicherungs- und Restore-Prüfungen bleiben unangetastet.

Vollständiger lokaler Servertest mit dem neuen Runner: **870 erfolgreich / 20 übersprungen / 1 fehlgeschlagen (GPG-Agent EPERM)** bei 891 Tests. Der GPG-Test sowie alle regulären Serverprüfungen waren in GitHub CI für Commit 817cd97 erfolgreich (867 bestanden, 23 übersprungen, 0 Fehler).

Nachprüfung Commit `c1e49ec`: GitHub CI **870 bestanden, 23 übersprungen, 0 Fehler** (893); echter GPG-Test und beide Tests zur Tempordnerwahl bestanden. Fallback innerhalb des Checkouts. Vorheriger Commit `c3d1b7f`: Fullsetup, PostgreSQL-Restore, verschlüsselte Übertragung, Disaster-Recovery erfolgreich. Beim Folgelauf trat ein sporadischer HTTPS-Verbindungsfehler nach erfolgreichem nginx-Reload auf (curl 7); der Installer prüft die tatsächliche HTTPS-Bereitschaft nun mit begrenzten Wiederholungen, weiterhin mit strenger Hostname-/CA-Prüfung und ohne HTTP-Fallback. Die 12 bestehenden Installer-Argument-/Sicherheitstests bestehen. Keine Lasttests.
