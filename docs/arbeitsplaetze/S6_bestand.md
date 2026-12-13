# AP6 – S6 Kommunikation: Bestand und SKKM-Abgleich

Basis: main 45ce319e, auf ausdrücklichen Anwenderwunsch im bestehenden PR #1023.
Quelle: hochgeladene SKKM-Richtlinie 15.12.2006, S. 46; ÖBFV E-31 und historische EINFO2-Anforderungen geprüft.

| SKKM-Aufgabe | Vorhandene Funktion / Fundstelle | Lücke |
|---|---|---|
| Stab ausstatten, Verbindungen erfassen | Verantwortlicher/Kontakt (ResponsibleContactField, IncidentInfoModal, tileResponsible), Kontakte (contactsDb) | Kein Frequenz-/Verbindungsverzeichnis, keine Infrastrukturinventur |
| Interne/externe Kommunikation organisieren | ProtokollOverview, Aufgabenboard, Kontaktkanäle | Kein eigenständiger Kommunikationsplan |
| Geschäftsbuch und Ablage führen | Protokoll, JournalDownloadsPage, Dateiablage | Gemeinsames Journalrecht protokolle umfasst auch S3-ETB; kein getrenntes Journalrecht |
| Meldesammelstelle betreiben | vorhandene Rolle MS, Protokoll, protocolTaskRules | MS bleibt organisatorisch und in der Simulation unverändert |
| Führungsmittellage | Einsatzboard, Aufgaben, Meldungen | Keine eigene Führungsmittellage |

Aufgaben: AufgAddModal/operationalTaskCommands/operationalTasks verwenden Titel, Beschreibung, Rolle, Status und vorhandene Verweise; keine eigenständige Aufgabentyp-/Vorlagenverwaltung. server/db/seeds/task-config.json konfiguriert LLM-Aufgaben/Modelle, nicht operative Aufgabentypen; KI-Vorschlagskategorien in SituationAnalysisPanel sind keine operative Vorlagendatenbank. Gilt gleichermaßen für S4; ein S4-Bestandsdokument ist auf dieser Basis noch nicht vorhanden.
Rollen: Config-Rollen (configRoles, roleApps), Board-Rechte (boardPermissions), Meldungs-/Aufgabenrechte (operationalPermissions). Standardseed User_roles.json enthält kein S6; Admin legt Rolle an und setzt SKKM-Standard. Bestehende Rollen werden nicht automatisch verändert.
Kontakte: Sichtbarkeit wird je Leser/Bearbeiter von contactsDb geprüft; Admin muss Kontakte/Kanäle für S6 freigeben, damit diese übernommen werden können. Verborgene Kanäle bleiben maskiert.
Simulation: simulationRolePolicy kennt S6 und schließt MS aus; bestehende Prompt-Rollenbeschreibung Kommunikation/Technik sowie Funkkanäle/IT widerspricht SKKM nicht. Kein neuer LLM-Schreibpfad für Kartenkontakte. Kommunikationsplan, Frequenzverzeichnis, Führungsmittellage, Infrastrukturinventar, Aufgabenarten und eigenständige Journalrechte werden nicht implementiert.
