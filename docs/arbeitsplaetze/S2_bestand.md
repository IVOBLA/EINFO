# S2 – Bestandsinventar vor Korrektur AP1/AP3 (13.12.2026)

Basis: main 9fccbf6 (PR #1015). Der unabhängige Benchmark-PR #1007 bleibt unberührt.
Quellen: SKKM 15.12.2006 S. 41–43, ÖBFV E-31 S. 11 (Aufteilung der Übersichten), hochgeladener historischer Eingabenexport (Rollenrechte, DnD und bestehende Dialoge; SQL ersetzt JSON-Datenhaltung).

| Gegenstand | Bestand / Fundstelle | Bewertung |
|---|---|---|
| Neuinstallation S2 | server/db/seeds/User_roles.json, server/db/seedData.mjs | einsatzboard, aufgabenboard, protokoll jeweils edit; bereits vorhanden |
| Config-DB | server/services/configRoles.mjs: load/save, roles und role_app_permissions | Gespeicherte Rechte massgeblich, keine automatische Änderung; konkrete produktive Konfiguration nicht abgefragt |
| Admin-SKKM-Standard | server/utils/roleApps.mjs: skkmRights (im Adminpanel verwendet) | umgesetzt: einsatzboard, aufgabenboard und protokoll jeweils edit |
| Einsatzstellen, Abschnitte, freie Bereiche | server/routes/operationalBoardRoutes.mjs: POST /cards, PATCH /cards/:id, POST /cards/:id/move, DELETE /cards/erledigt | requireBoardEdit, server/server.js boardPermission; S2 edit erlaubt, S1 ohne Board-edit abgewiesen |
| Lagekarte | operationalBoardRoutes.mjs /lagekarte/links; server/server.js /api/lagekarte | bestehende Authentifizierung und Board-Rechte; Integration unverändert |
| Aufgaben | server/routes/operationalTaskRoutes.mjs, operationalPermissions.mjs | edit gemäss Konfiguration und Rollenprüfung |
| Protokoll | server/routes/operationalProtocolRoutes.mjs, operationalPermissions.mjs | edit gemäss bestehender Konfiguration |
| Einheiten-Endpunkt | GET /api/vehicles, operationalBoardRoutes.mjs: resourceView; server/services/operationalUnits.mjs list | Zuordnungsverlauf dort noch nicht projiziert; auch Ressourcenprojektion prüfen |
| Transfer | operationalBoardRoutes.mjs assign, assign-fire-brigade, unassign; operationalBoardCommands.mjs assign/unassign | personalOnly prüft Ziel und Quellen in Core-Transaktion; taktische Zuordnung verboten; hasPersonnelEditPermission verlangt derzeit zusätzlich Board-view/edit, widerspricht explizitem personal-only-Auftrag |
| Kartenstärke | PATCH /cards/:id/personnel über requireFreeUnitsEdit | Sonderrecht aus AP1, im neuen Auftrag auf Kartenänderungsverbot prüfen |

SKKM S. 42: S2 führt die Einsatzstellenübersicht und Lagekarte unter Mitwirkung der übrigen Sachgebiete. S3-Boardrechte bleiben unverändert. Keine eigene S2-Arbeitsansicht.
