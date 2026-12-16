# ESAS/EINFO – Kontakte

Benutzerhandbuch für das Stabspersonal. Version 2.1, Stand 12/2026.

## Übersicht

Kontakte ist das zentrale Adressbuch des Stabs: Ansprechpersonen mit Telefonnummern, E-Mail-Adressen, Funktionen und
Organisationen. Für jeden Kontakt lässt sich festlegen, welche Rollen ihn sehen.

Sie erreichen die Kontakte über den Button **K** rechts unten oder die Adresse `/#/kontakte`. Kontakte mit E-Mail-Adresse
stehen auch im Postfach als Empfänger zur Auswahl (Button „Kontakte“ beim Schreiben). Im Einsatzboard können Kontakte als
**Verantwortlicher** einer Einsatzstelle, eines Abschnitts oder eines freien Bereichs gewählt werden; dabei wird die
passende Kontaktmöglichkeit übernommen. Wer einen Kontakt nicht sehen darf („Sichtbar für“), sieht auf der Kachel nur
Name und Funktion, nicht die Kontaktmöglichkeit.

## Berechtigungen

| Aktion | Wer |
|---|---|
| Kontakte ansehen | Alle angemeldeten Benutzer – jeweils die Kontakte, die für ihre Rolle sichtbar sind. |
| Kontakt anlegen | Alle angemeldeten Benutzer. |
| Kontakt bearbeiten, aktivieren/deaktivieren | Alle, für deren Rolle der Kontakt sichtbar ist, sowie Admin. |
| Kontakt löschen | Nur Admin. |
| Export (CSV, JSON) | Alle – exportiert werden die für Sie sichtbaren Kontakte. |
| Import | Nur Admin. |

## Sichtbarkeit („Sichtbar für“)

Beim Anlegen oder Bearbeiten legen Sie unter **Sichtbar für** fest, wer den Kontakt sieht:

* **alle Rollen** (Standard) – jeder angemeldete Benutzer sieht den Kontakt.
* **bestimmte Rollen** – Häkchen bei **alle Rollen** entfernen und die Rollen anhaken. Nur diese Rollen und der Admin
  sehen den Kontakt. Ihre eigene Rolle wird beim Speichern automatisch ergänzt, damit Sie den Kontakt nicht verlieren.

Wer einen Kontakt sieht, sieht ihn vollständig (alle Telefonnummern und E-Mail-Adressen). Für alle anderen Rollen
erscheint er nicht in der Liste. Der Admin sieht immer alle Kontakte.

## Kontaktliste

### Spalten

| Spalte | Bedeutung |
|---|---|
| Name | Anzeigename des Kontakts. |
| Funktion | Funktion der Person (z. B. Bürgermeister, Einsatzleiter). |
| Organisation | Organisation oder Behörde. |
| Kanäle | Telefonnummern und E-Mail-Adressen (Typ: Wert); primäre zuerst. |
| Sichtbar für | Rollen, die den Kontakt sehen („alle“ = alle Rollen). |
| Status | Aktiv oder Inaktiv. |
| Aktionen | Ansehen, Bearbeiten, Aktivieren/Deaktivieren, Löschen (je nach Berechtigung). |

### Suche und Filter

* **Suche** – über Name, Funktion, Organisation und Notizen; die Liste filtert sofort.
* **Nur aktiv** – (Standard an) zeigt nur aktive Kontakte; abhaken, um auch inaktive zu sehen.
* **Funktion** / **Organisation** – Auswahl aus den Werten, die bei Ihren sichtbaren Kontakten tatsächlich vorkommen.
* **Filter zurücksetzen** – erscheint bei aktivem Funktions- oder Organisationsfilter. Wird ein gewählter Wert nicht
  mehr verwendet, wird der Filter automatisch zurückgesetzt.

### Schaltflächen im Kopfbereich

| Schaltfläche | Funktion |
|---|---|
| Aktualisieren | Liste neu laden. |
| Export CSV | Alle für Sie sichtbaren Kontakte als CSV-Datei (für Excel: Strichpunkt-getrennt, Umlaute korrekt). |
| Export JSON | Dieselben Kontakte als JSON – vollständige Sicherung, verlustfrei wieder importierbar. |
| Import | Nur Admin: Kontakte aus CSV oder JSON einlesen (siehe unten). |
| + Neu | Neuen Kontakt anlegen. |

## Kontakt anlegen

Klicken Sie auf **+ Neu** oben rechts.

| Feld | Beschreibung |
|---|---|
| Anzeigename | Pflichtfeld. Name der Person oder des Kontakts. |
| Aktiv | Ob der Kontakt aktiv ist (in der Standardansicht sichtbar). |
| Funktion | Auswahl oder „— Anderen Wert eingeben —“ für freien Text. |
| Organisation | Auswahl oder „— Anderen Wert eingeben —“ für freien Text. |
| Notizen | Zusätzliche Informationen. |
| Sichtbar für | Alle Rollen oder bestimmte Rollen (siehe Sichtbarkeit). |
| Kanäle | Telefonnummern und E-Mail-Adressen. |

Neu eingegebene Funktionen und Organisationen stehen danach in der Auswahl zur Verfügung.

### Kanäle erfassen

Mit **+ Kanal** fügen Sie beliebig viele Kanäle hinzu:

* **Typ** – Telefon oder E-Mail.
* **Wert** – Telefonnummer oder E-Mail-Adresse.
* **Label** – optionale Bezeichnung (z. B. „Büro“, „Mobil“, „Notfall“).
* **Primär** – Hauptkanal; steht in der Liste zuerst.

## Kontakt ansehen

**Ansehen** öffnet die Detailansicht mit Name, Funktion, Organisation, Status, „Sichtbar für“, Notizen und allen
Kanälen mit Typ, Wert und Label.

## Kontakt bearbeiten

**Bearbeiten** öffnet das Formular mit allen Daten; alle Felder lassen sich ändern. Mit **Speichern** übernehmen.

## Kontakt aktivieren / deaktivieren

**Deaktivieren** bzw. **Aktivieren** schaltet den Status sofort um.

* **Aktiv** – erscheint in der Standardansicht („Nur aktiv“).
* **Inaktiv** – nur sichtbar, wenn „Nur aktiv“ abgehakt ist.

Deaktivierte Kontakte werden nicht gelöscht und lassen sich jederzeit wieder aktivieren.

## Kontakt löschen

**Löschen** (nur Admin) entfernt den Kontakt nach einer Sicherheitsabfrage.

**Wichtig:** Löschen ist endgültig; alle Daten einschließlich der Kanäle werden entfernt. Kacheln, die den Kontakt als
Verantwortlichen führen, bleiben unverändert; ihre Angaben sind danach als „Kontakt nicht mehr in der
Kontaktdatenbank“ gekennzeichnet.

## Import (nur Admin)

1. **Import** klicken und eine CSV- oder JSON-Datei wählen (z. B. einen früheren Export).
2. ESAS zeigt, wie viele Kontakte die Datei enthält, und fragt, wie vorhandene Kontakte behandelt werden. Als
   „vorhanden“ gilt ein Kontakt mit gleichem Namen und gleicher Organisation.
   * **OK** – vorhandene Kontakte aktualisieren und neue anlegen.
   * **Abbrechen** – vorhandene unverändert lassen, nur neue anlegen.
3. Das Ergebnis steht über der Liste: „Import: x neu, y aktualisiert, z übersprungen“.

Der Import läuft in einem Schritt: Bei einem Fehler wird nichts übernommen.

## Protokollierung

Alle Aktionen im Kontaktbereich werden in einem Audit-Log festgehalten: Lesen der Liste und der Details, Anlegen,
Bearbeiten, Löschen, Aktivieren, Deaktivieren, Export und Import. Das Log enthält Zeit, Benutzer, Rolle, Aktion und Kontakt. Es ist
nur über den Administrator einsehbar.

## Navigation

Rechts unten befinden sich auf jeder Seite dieselben runden Buttons:

| Button | Ziel |
|---|---|
| E | Einsatzstellen-Übersicht |
| A | Aufgabenboard |
| M | Meldestelle / Protokoll |
| @ | Postfach (E-Mail) |
| D | Dateiablage |
| P | Protokolle – Geschäftsbuch, Einsatztagebuch, Journale (nur mit Recht „protokolle“) |
| ⚙ | Adminpanel (nur Admin) |
| i | Diese Hilfe |
| roter Button | Abmelden (Maus darauf zeigt den angemeldeten Benutzer) |

Einen **+**-Button rechts unten gibt es hier nicht; neue Kontakte legen Sie mit **+ Neu** oben rechts an.
