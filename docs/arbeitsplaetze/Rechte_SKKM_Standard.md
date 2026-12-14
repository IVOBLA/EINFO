# SKKM-Standardrechte – AP3 Zwischenstand

Quelle: SKKM-Richtlinie 15.12.2006. Konkrete ESAS-App-Schlüssel werden von der SKKM nicht geregelt; folgende Standards sind fachliche Ableitungen.

| Rolle | personal | einsatzboard | aufgabenboard | protokoll | protokolle | Quelle |
|---|---|---|---|---|---|---|
| S1 | edit | Bestand | Bestand | Bestand | Bestand | S. 41 |
| S3 | none | edit | edit | edit | edit | S. 43 |
| übrige nicht-passive Rollen | none | Bestand | Bestand | Bestand | Bestand | S. 39–46; weitere APs |

Personalrecht kann manuell erweitert werden. Bestehende Rechte werden nicht automatisch überschrieben; Rücksetzung betrifft nur diese fachlich definierten Schlüssel. S3-Standard bei Neuanlage im Adminpanel. ETB-Schreibrecht umfasst auch Journalzugriff.

## S2
S2: Einsatzboard edit (SKKM S. 42); Aufgabenboard und Protokoll edit entsprechen dem bestehenden Installationsstandard in server/db/seeds/User_roles.json. Nach dem Update S2-Rechte im Adminpanel prüfen, gegebenenfalls „Auf SKKM-Stand“ zurücksetzen. Gespeicherte Rechte werden nicht automatisch geändert. Keine Änderung der Lagekartenintegration oder S3-Rechte.

## S6 (SKKM S. 46)

| personal | einsatzboard | aufgabenboard | protokoll | protokolle | kachelkontakt |
|---|---|---|---|---|---|
| none | view | edit | edit | none | edit |

Das Kontaktrecht ist unabhängig von taktischem Bearbeiten, nur none/edit, für andere Rollen explizit konfigurierbar. Keine automatische Änderung bestehender Rollen; keine Schreibrechte für Anzeige-Rollen.

## Ausnahmen bei Arbeitsansichtsmodulen

`mailbox` ist an S5 gebunden und verwendet die vorhandene rollenbezogene Postfach-API statt der generischen App-Rechtematrix. `contacts` ist an S6 und Board-Lese- oder Board-Schreibrecht gebunden (`server/services/configWorkplaces.mjs`, `moduleAccess`); `kachelkontakt: edit` berechtigt unabhängig davon zur Kontaktbearbeitung. Eine bloße Ersetzung der Rollenprüfung durch `kachelkontakt` würde S6 die lesende Kontaktübersicht ohne Kontakt-Schreibrecht entziehen und anderen Rollen ein bislang nicht freigegebenes Modul anbieten. Derzeit deshalb bewusst keine Funktionsänderung; die unabhängige Kontaktbearbeitungsberechtigung bleibt im Adminpanel erweiterbar.
