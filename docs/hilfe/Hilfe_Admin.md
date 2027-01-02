# ESAS/EINFO – Adminpanel

Benutzerhandbuch für Administratoren. Version 2.1, Stand 12/2026.

## Übersicht

Das Adminpanel ist die Verwaltungsoberfläche von ESAS. Es ist nur für Benutzer mit der Rolle **Admin** zugänglich und
unter `/user-admin` erreichbar (Button **⚙** in der Navigation rechts unten).

Diese Hilfe beschreibt die Bedienung des Adminpanels. Installation, Updates, Umgebungsvariablen (`.env`) und
Fehlersuche stehen im **Installationshandbuch** (`docs/INSTALLATION.md`), die Schnittstellen in
`API_DOKUMENTATION.md`. Wetter und Pegel sind zusätzlich in `docs/WETTER.md` und `docs/PEGEL.md` beschrieben.

Dokumentationsstand: 07.12.2026, Softwarestand `main` nach PR #959 (EINFO3, PostgreSQL-Architektur mit den
Datenbanken Core, Config und Geo).

### Aufbau

* **Navigation links** – neun Bereiche. Ein Klick auf einen Bereich zeigt dessen Abschnitte; die Unterpunkte springen
  direkt zum Abschnitt und klappen ihn auf. Mit **☰** lässt sich die Leiste auf Symbole verkleinern.
* **Abschnitte** – beim Öffnen eines Bereichs sind alle Abschnitte **eingeklappt**. Ein Klick auf die Kopfzeile klappt
  auf bzw. zu; **Alle aufklappen** und **Alle einklappen** stehen in der Kopfleiste. Eingeklappte Abschnitte behalten
  ungespeicherte Eingaben. Ausnahme: **Master entsperren** ist geöffnet, solange der Master-Lock aktiv ist.
* **Speichern / Abbrechen** – je Bereich gibt es in der Kopfleiste **ein** **Speichern** und **ein** **Abbrechen** für
  alle Abschnitte. Geänderte Abschnitte werden genannt (● Ungespeichert). Beim Bereichswechsel oder Schließen des
  Browsers mit ungespeicherten Änderungen fragt ESAS nach.
* **Sofort-Aktionen** – Schaltflächen wie „Testen“, „Starten/Stoppen“, „Sicherung starten“, „Rücksichern“,
  „Initialsetup“ oder „Board zurücksetzen“ wirken sofort und brauchen kein Speichern.
* **Leeres Meldeformular drucken** – in der Kopfzeile; erzeugt ein leeres Formular ohne Protokolleintrag.

| Bereich | Abschnitte |
|---|---|
| 🔑 Zugang & Benutzer | Master entsperren, Master-Key setzen, Rollen, Rechte pro Rolle, Sitzungseinstellungen, Benutzer |
| 🚒 Einsatzdaten & Import | Import-Einstellungen, Einsatzparameter, Stammdaten (inkl. Kontakte verwalten), Fetcher-Zugangsdaten, Zeitgesteuerte API-Calls |
| 🖨️ Protokoll & Druck | Druckanzahl, Auto-Druck, ETB-Regelwerk |
| ✉️ E-Mail | Postfächer je Stabsstelle, Automatische Mail-Auswertung, Auswerteregeln, SMTP (Systemmails), Zeitgesteuerter Versand |
| 🎙️ Eingabe & Sprache | Spracheingabe, Texteingabe (inkl. Textbausteine) |
| 🤖 KI & Chatbot | Chatbot & Worker, Worker-Intervall, KI-Analyse, KI-Aktionen, KI-Gedächtnis, geografisches KI-Gedächtnis, Lernen aus Rückmeldungen, Modellverwaltung (inkl. KI-Kontextparameter), Szenariovorlagen, Wissensbasis (RAG), Hybrid-Filter, Websuche, Export und Import |
| 🗺️ Karte & Geodaten | Asset-Proxy & Lagekarte, PostGIS, Lagekarte-Startansicht, Wetter-Gebiet, Wetter-Einstellungen, Pegel-Quelle, Pegel-Einstellungen, DJI Live |
| 🎨 Darstellung | Farben & Wasserzeichen, Arbeitsansichten |
| 🛠️ Sicherung & Wartung | Sicherung, Wartung / Initialsetup, Board-Reset |

### Hilfe im Adminpanel (Hoverhelp)

Jedes Bedienelement des Adminpanels hat eine eigene Kurzhilfe, jeder Abschnitt eine ausführliche Hilfe:

* **Maus** – mit dem Mauszeiger kurz über einem Feld, einer Schaltfläche, einem Schalter oder Link verweilen. Die
  Hilfe nennt Zweck und Wirkung und, soweit relevant, Einheit und zulässigen Bereich, Standardwert, Abhängigkeiten,
  Auswirkungen im laufenden Betrieb, den Grund für einen deaktivierten Zustand und Warnungen bei destruktiven Aktionen.
* **Tastatur** – beim Wechsel mit **Tab** erscheint die Hilfe des fokussierten Elements; **F1** blendet sie ein und
  aus, **Esc** schließt sie.
* **Touchscreen** – Element **lange drücken** (ca. 0,6 Sekunden). Die Hilfe erscheint, die Funktion wird dabei
  **nicht** ausgelöst.
* **?** in der Kopfzeile eines Abschnitts – öffnet die ausführliche Panel-Hilfe mit Zweck, Funktionsweise,
  Voraussetzungen, Einrichtung, Auswirkungen, Verhalten bei aktivem und inaktivem Stab, Empfehlungen, Fehlerbehebung
  und Sicherheit sowie der Liste **aller Bedienelemente** des Abschnitts. So sind auch die Hilfen deaktivierter
  Elemente erreichbar. Die Hilfe ist scrollbar und schließt mit **×**, **Esc** oder einem Klick daneben.

Die Texte der Hoverhelp und die folgenden Kapitel stammen aus derselben Quelle und stimmen daher überein.

### Betriebszustände

Viele Einstellungen wirken je nach Zustand des Stabs unterschiedlich:

| Zustand | Bedeutung | Auswirkungen auf die Administration |
|---|---|---|
| Normalbetrieb | Kein Stab hochgefahren (z. B. nach dem Initialsetup). | Alle Funktionen verfügbar; manuelle Sicherungspakete im Wartungsfenster möglich. |
| Aktiver Stab | „Stab hochfahren“ in der Meldestelle ist erfolgt. | Core- und Dateisicherungen laufen im Intervall „Stab“ weiter und werden nie verschoben; Config-, Geo- und Systempakete sowie manuelle Pakete sind zurückgestellt bzw. gesperrt; Archivieren ist gesperrt. |
| Beendeter Stab | „Einsatz beenden“ in der Meldestelle ist erfolgt. | Einsatzboard, Lagekarte, Fetcher/Import und Aufgaben laufen weiter; Einsatztagebuch, Geschäftsbuch und Dateiablage sind bis zum Initialsetup oder einem neuen „Stab hochfahren“ gesperrt. Archivieren ist möglich. |

### Was löscht welche Aktion?

| Aktion | Einsatzboard, Einheiten, GPS | Einsatztagebuch und Geschäftsbuch | Konfiguration, Benutzer, Dateiablage, Postfächer |
|---|---|---|---|
| Archive | bleibt (nur ZIP-Erstellung) | bleiben | bleiben |
| Board zurücksetzen | **endgültig gelöscht** | bleiben | bleiben |
| Initialsetup | **gelöscht** (vorher geprüftes Archiv) | **gelöscht** (vorher geprüftes Archiv) | bleiben |

Vor einer Rücksicherung erstellt ESAS **keine** automatische Sicherung des aktuellen Stands. Bei Bedarf vorher unter
**Sicherung → Manuelle Sicherung** sichern.

<!-- BEGIN: ADMIN-PANELHILFE (generiert) -->

## Allgemeine Bedienelemente

Diese Elemente gibt es in allen Bereichen des Adminpanels.

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Navigation ein-/ausklappen | Blendet die linke Navigationsleiste auf schmale Symbole ein oder wieder aus. Mehr Platz für breite Tabellen. | Im Betrieb: Nur Darstellung, der Zustand wird im Browser gemerkt |
| Bereich wählen | Öffnet einen der neun Bereiche des Adminpanels und zeigt dessen Abschnitte. Bei ungespeicherten Änderungen im aktuellen Bereich fragt ESAS vor dem Wechsel nach. | Im Betrieb: Der zuletzt geöffnete Bereich wird im Browser gemerkt |
| Zum Abschnitt springen | Springt zum gewählten Abschnitt des Bereichs und klappt ihn auf. | – |
| Leeres Meldungsformular drucken | Erzeugt ein leeres Protokoll-/Meldungsformular als PDF zum Ausdrucken, z. B. als Reserve bei Ausfall eines Arbeitsplatzes. In Firefox öffnet sich die PDF in einem neuen Tab und wird dort gedruckt; Chrome/Edge öffnen den Druckdialog direkt. | Im Betrieb: Ändert keine Daten |
| Alle aufklappen | Klappt alle Abschnitte des geöffneten Bereichs auf. Beim nächsten Öffnen eines Bereichs sind die Abschnitte wieder eingeklappt. | – |
| Alle einklappen | Klappt alle Abschnitte des Bereichs ein. Ungespeicherte Entwürfe bleiben erhalten. | – |
| Abschnitt auf-/zuklappen | Öffnet oder schließt den Abschnitt. Beim Überfahren der eingeklappten Kopfzeile wird die Kurzbeschreibung angezeigt. | Im Betrieb: Eingeklappte Abschnitte bleiben aktiv; ungespeicherte Änderungen gehen nicht verloren |
| Speichern | Speichert alle geänderten Abschnitte des geöffneten Bereichs nacheinander. Schlägt ein Abschnitt fehl, werden die anderen trotzdem gespeichert und der Fehler angezeigt. | Deaktiviert, wenn keine Änderungen vorliegen, gespeichert wird oder der Master-Lock aktiv ist |
| Abbrechen | Verwirft alle ungespeicherten Änderungen dieses Bereichs und stellt den zuletzt gespeicherten Stand wieder her. | Deaktiviert, wenn keine Änderungen vorliegen oder gespeichert wird |

## Zugang & Benutzer

Abschnitte: Master entsperren, Master-Key setzen, Rollen, Rechte pro Rolle, Sitzungseinstellungen, Benutzer.

### Master entsperren

**Zweck:** Entsperrt nach einem Neustart des EINFO-Dienstes die verschlüsselte Benutzer- und Rollenverwaltung.

**Funktionsweise:** Benutzer und Rollen sind mit dem Master-Key verschlüsselt. Nach dem Neustart kennt der Server den Schlüssel nicht; bis zur Eingabe sind Anmeldung neuer Sitzungen eingeschränkt und alle schützenden Admin-Funktionen gesperrt (Master-Lock). Solange der Lock aktiv ist, ist dieser Abschnitt automatisch geöffnet.

**Voraussetzungen:** Master-Key wurde beim Erststart (/user-firststart) oder unter „Master-Key setzen“ festgelegt. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Master-Key eingeben und „Entsperren“ klicken. Eine Speicherung ist nicht nötig.

**Auswirkungen:** Nach dem Entsperren sind Rollen, Benutzer und alle gesperrten Eingaben des Adminpanels wieder bedienbar.

**Betriebsabhängigkeiten:** Unabhängig vom Stab; nach jedem Dienstneustart (auch nach Updates über deploy.sh) erneut erforderlich.

**Empfehlungen:** Master-Key an einem sicheren Ort (Tresor, Passwortmanager der Organisation) hinterlegen und mindestens zwei Personen bekannt machen.

**Fehlerbehebung:** „Falscher Master-Key“: Groß-/Kleinschreibung prüfen. Bleibt der Lock trotz richtigem Key, Dienststatus und Logs prüfen (Wartung → Logfiles herunterladen).

**Sicherheit:** Der Master-Key schützt alle Zugangsdaten. Nie per E-Mail oder Chat übermitteln.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Master-Key | Master-Key zum Entsperren der verschlüsselten Benutzerverwaltung nach einem Server-Neustart. | Abhängig von: Master-Key wurde bei der Ersteinrichtung gesetzt; **Achtung:** Den Master-Key nie weitergeben; ohne ihn sind Benutzerdaten nicht lesbar |
| Entsperren | Prüft den Master-Key und entsperrt Rollen, Benutzer und alle gesperrten Admin-Funktionen. | Im Betrieb: Gilt bis zum nächsten Neustart des EINFO-Dienstes |

### Master-Key initial setzen

**Zweck:** Legt einmalig den Master-Key und den ersten Admin-Benutzer an.

**Funktionsweise:** Der Master-Key verschlüsselt die Benutzerdatei; gleichzeitig wird ein Admin-Konto erzeugt. Ist bereits ein Master-Key vorhanden, wird die Eingabe abgelehnt.

**Voraussetzungen:** Neuinstallation ohne vorhandenen Master-Key. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** 1. Neuen Master-Key eingeben. 2. Admin-Benutzername und Passwort festlegen. 3. „Setzen“ klicken.

**Auswirkungen:** Danach ist die Benutzerverwaltung entsperrt und der Admin kann sich anmelden.

**Betriebsabhängigkeiten:** Nur bei der Ersteinrichtung relevant; unabhängig vom Stab.

**Empfehlungen:** Langen, zufälligen Master-Key verwenden; Admin-Passwort getrennt davon wählen.

**Fehlerbehebung:** „Bereits gesetzt“: Abschnitt „Master entsperren“ verwenden.

**Sicherheit:** Ein verlorener Master-Key kann nicht wiederhergestellt werden – Benutzerdaten wären dann neu anzulegen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Neuer Master-Key | Legt den Master-Key fest, mit dem die Benutzerdaten verschlüsselt werden. Nur verfügbar, solange noch kein Master-Key existiert. | **Achtung:** Sicher aufbewahren (z. B. Tresor/Passwortmanager). Ein verlorener Master-Key kann nicht wiederhergestellt werden |
| Admin-Benutzername | Benutzername des ersten Administrators, der mit dem Master-Key angelegt wird (z. B. admin). | – |
| Admin-Passwort | Passwort des ersten Administrators. | **Achtung:** Ein starkes, eindeutiges Passwort verwenden |
| Setzen | Legt Master-Key und ersten Admin-Benutzer an. Danach ist die Benutzerverwaltung entsperrt. | – |

### Rollen

**Zweck:** Definiert die Stabsstellen (LtStb, S1–S6, MS …) und weitere Rollen, die Benutzern zugeordnet werden.

**Funktionsweise:** Rollen steuern Rechte, Postfächer, Ordnerfreigaben der Dateiablage, die Simulation fehlender Rollen und die Anzeige im Protokoll. Die Rolle Admin ist fest und kann nicht entfernt werden.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Neue Rolle eingeben → „Hinzufügen“; danach unter „Rechte pro Rolle“ Rechte vergeben und unter „Benutzer“ zuordnen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Neue Rollen erscheinen in Auswahllisten (Benutzer, Postfächer, „Sichtbar für“, Freigaben). Entfernte Rollen verlieren alle Rechte.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit. Rollen nicht während laufender Stabsarbeit entfernen.

**Empfehlungen:** Bezeichnungen der SKKM-Richtlinie verwenden (S1–S6, LtStb, LtStbStv, MS). Für Lagebildschirme eine eigene Anzeige-Rolle anlegen.

**Fehlerbehebung:** Erscheint beim Speichern ein Fehler, nennt die Fußzeile den Abschnitt und die Ursache (z. B. ungültiger Wert, fehlende Berechtigung, Master-Lock). Wert korrigieren und erneut speichern; bei Serverfehlern unter „Wartung“ die Logfiles herunterladen.

**Sicherheit:** Vor dem Entfernen prüfen, ob Benutzer, Postfächer oder Freigaben die Rolle noch verwenden.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Rolle entfernen | Entfernt die Rolle aus der Liste. Benutzer mit dieser Rolle verlieren die zugehörigen Rechte. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Deaktiviert, wenn es sich um die Rolle Admin handelt oder der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird; **Achtung:** Vorher prüfen, ob noch Benutzer, Postfächer oder Ordnerfreigaben die Rolle verwenden |
| Neue Rolle | Kurzbezeichnung der neuen Stabsstelle oder Anzeige-Rolle, z. B. S7 oder LAGE-TV. Wird in Rollenauswahl, Protokoll und Aufgabenboard angezeigt. | – |
| Rolle hinzufügen | Übernimmt die eingegebene Rolle in die Liste. Rechte danach unter „Rechte pro Rolle“ vergeben. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |

### Rechte pro Rolle

**Zweck:** Legt je Rolle und Anwendung fest, ob Benutzer nichts sehen (none), nur lesen (view) oder bearbeiten (edit) dürfen.

**Funktionsweise:** Die Tabelle enthält eine Spalte je Anwendung (Einsatzboard, Aufgabenboard, Protokoll, Protokolle/Journale, Postfach, Dateiablage, Kontakte …) und die Spalte „Anzeige“. Die Server-Routen prüfen diese Stufen bei jedem Zugriff. „protokolle“ steuert den Zugriff auf ETB/Geschäftsbuch-Journale und deren Downloads.

**Voraussetzungen:** Rollen sind angelegt. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Je Zelle die Stufe wählen. „Anzeige“ nur bei eigenen Rollen ohne Schreibrechte aktivieren. Stabsrollen und Admin sind dafür gesperrt. Bei aktiver Anzeige ist edit deaktiviert; zuerst Anzeige abwählen, wenn Schreibrechte benötigt werden. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Geänderte Rechte gelten beim nächsten Laden der Benutzerrechte (spätestens nach Neuanmeldung). Fehlende Rechte blenden Menüpunkte aus bzw. sperren Schaltflächen.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Nach dem Minimalprinzip vergeben: Stabsstellen edit nur für ihre Arbeitsbereiche; Meldestelle edit im Protokoll; Anzeige-Rollen nur view.

**Fehlerbehebung:** Benutzer sieht eine Funktion nicht: Stufe der Rolle prüfen und Benutzer neu anmelden lassen. Die Rollenverwaltung zeigt bei abgelehnten Änderungen die konkrete Validierungsursache; der Entwurf bleibt erhalten. Erscheint beim Speichern ein Fehler, nennt die Fußzeile den Abschnitt und die Ursache (z. B. ungültiger Wert, fehlende Berechtigung, Master-Lock). Wert korrigieren und erneut speichern; bei Serverfehlern unter „Wartung“ die Logfiles herunterladen.

**Sicherheit:** Die Fachrechte des Admin sind einstellbar, der Zugang zum Adminpanel bleibt immer erhalten. Anzeige-Rollen werden nicht automatisch abgemeldet.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Auf SKKM-Standard zurücksetzen | Setzt nur eindeutig definierte fachliche Standardrechte zurück. Andere Rechte bleiben erhalten. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Kachel-Kontakt | Bearbeiten erlaubt ausschließlich Verantwortlichen und Kontakt auf allen nicht archivierten Kacheln (SKKM S. 46). Kein Zugriff sperrt dieses Sonderrecht; taktisches Board-Schreibrecht bleibt unabhängig. S6-Standard: bearbeiten. Sichtbarkeit der Stammkontakte bleibt unverändert. Personalunion: S2 mit Board-Schreibrecht und S6 mit Kontaktrecht behält die bestehenden S2-Rechte. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Im Betrieb: Wirkt nach Aktualisierung der Rollenrechte; Anzeige-Rollen haben kein Schreibrecht; Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Zugriffsstufe je Anwendung | Legt für Rolle und Anwendung (Einsatzboard, Aufgabenboard, Protokoll, Protokolle/Journale, Postfach …) die Stufe fest: none = kein Zugriff, view = nur lesen, edit = lesen und bearbeiten. Bei „protokolle“ erlauben view und edit die CSV-/Excel-Downloads der Journale. „personal“ gilt standardmäßig für S1 und kann für weitere nicht-passive Rollen mit Einsatzboard-Zugriff erweitert werden: edit erlaubt Kräfteverwaltung, Kartenstärke und Zuordnungen zu aktiven Abschnitten und freien Bereichen (keine Einsatzstellen; SKKM S. 41, 12–13); view/none sperren diese Schreibvorgänge, sofern kein allgemeines Einsatzboard-Schreibrecht besteht. Ohne explizite Einstellung gilt das bisherige S1-Personalrecht. Bei aktivierter Anzeige-Rolle ist edit nicht auswählbar. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Im Betrieb: Wirkt bei der nächsten Anmeldung bzw. beim nächsten Abruf der Benutzerrechte; Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Anzeige-Bildschirm | Kennzeichnet eine reine Anzeige-Rolle (z. B. Lagebildschirm). Benutzer dieser Rolle werden nicht nach Inaktivität abgemeldet. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Abhängig von: Nur für eigene Anzeige-Rollen mit reinen Leserechten verwenden, nicht für Stabsrollen; Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird; außerdem ist das Aktivieren bei Stabsrollen, Admin oder vorhandenen Schreibrechten gesperrt. Zum Ändern auf edit zuerst Anzeige deaktivieren; **Achtung:** Ein Anzeige-Bildschirm bleibt dauerhaft angemeldet – nur an gesicherten Plätzen einsetzen |

### Sitzungseinstellungen

**Zweck:** Legt fest, wann inaktive Benutzer automatisch abgemeldet werden.

**Funktionsweise:** Der Server merkt sich die letzte Aktivität jeder Sitzung und entfernt in regelmäßigen Abständen (Sitzungsbereinigung) Sitzungen, deren Inaktivität die Grenze überschreitet. Anzeige-Rollen sind ausgenommen.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Abgemeldete Benutzer müssen sich neu anmelden; ungespeicherte Eingaben in offenen Dialogen gehen dabei verloren.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Im Stab großzügig (z. B. 60–240 Minuten) wählen, damit Stabsstellen in ruhigen Phasen nicht abgemeldet werden.

**Fehlerbehebung:** Benutzer werden zu früh abgemeldet: Wert erhöhen bzw. Anzeige-Rolle für Lagebildschirme verwenden. Erscheint beim Speichern ein Fehler, nennt die Fußzeile den Abschnitt und die Ursache (z. B. ungültiger Wert, fehlende Berechtigung, Master-Lock). Wert korrigieren und erneut speichern; bei Serverfehlern unter „Wartung“ die Logfiles herunterladen.

**Sicherheit:** Zu lange Zeiten erhöhen das Risiko unbeaufsichtigter, angemeldeter Arbeitsplätze.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Automatische Abmeldung nach Inaktivität | Nach dieser Zeit ohne Bedienung wird ein Benutzer abgemeldet (ausgenommen Anzeige-Rollen). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–10080 Minuten; Im Betrieb: Gilt für alle angemeldeten Sitzungen ab der nächsten Sitzungsbereinigung |
| Intervall der Sitzungsbereinigung | Wie oft der Server abgelaufene Sitzungen entfernt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 5–300 Sekunden |

### Benutzer

**Zweck:** Verwaltet Benutzerkonten, Kennwörter, Anzeigenamen und Rollen.

**Funktionsweise:** Benutzer werden verschlüsselt gespeichert. Ein Benutzer kann mehrere Rollen haben; die Rechte ergeben sich aus den Rollen. Anlegen und Löschen wirken sofort, Änderungen an einem bearbeiteten Benutzer mit „Speichern“.

**Voraussetzungen:** Master-Key entsperrt, Rollen angelegt. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Neu: Benutzername, Passwort, Anzeigename, Rollen → „Anlegen“. Ändern: „Bearbeiten“ → Felder ändern → „Speichern“.

**Auswirkungen:** Gelöschte Benutzer können sich sofort nicht mehr anmelden. Rollenänderungen wirken bei der nächsten Anmeldung.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit. Die Zugangsdaten aller Stabsstellen werden zentral hier gepflegt.

**Empfehlungen:** Je Stabsstelle ein eigenes Konto; keine gemeinsamen Admin-Konten für den Stabsbetrieb.

**Fehlerbehebung:** Eingaben gesperrt: Master entsperren. „Benutzer existiert“: anderen Benutzernamen wählen.

**Sicherheit:** Starke Passwörter verwenden, Passwörter nicht im Klartext weitergeben, den eigenen Benutzer nicht löschen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Benutzername | Anmeldename des neuen Benutzers. Muss eindeutig sein. | – |
| Passwort | Anfangspasswort des neuen Benutzers. | **Achtung:** Passwort nur auf sicherem Weg weitergeben |
| Anzeigename | Name, der in Protokoll, Aufgaben und Kopfzeile angezeigt wird (optional). | – |
| Rollen des neuen Benutzers | Eine oder mehrere Rollen (Strg/Cmd-Klick für Mehrfachauswahl). Die Rollen bestimmen Rechte, Postfach und Dateiablage-Freigaben. | – |
| Benutzer anlegen | Legt den Benutzer mit den eingegebenen Daten an. Wirkt sofort beim Klick, ohne „Speichern“. | Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Rollen ändern | Rollen des bearbeiteten Benutzers. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Anzeigename ändern | Neuer Anzeigename des Benutzers. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Neues Passwort | Optional: neues Passwort setzen. Leer lassen, um das bisherige zu behalten. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Benutzer bearbeiten | Öffnet die Bearbeitung von Rollen, Anzeigename und Passwort dieses Benutzers. | Deaktiviert, wenn bereits ein anderer Benutzer bearbeitet wird oder der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Benutzer löschen | Löscht das Benutzerkonto nach Rückfrage. Wirkt sofort beim Klick, ohne „Speichern“. | Deaktiviert, wenn es der eigene Benutzer ist oder der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird; **Achtung:** Nicht rückgängig zu machen. Der Benutzer kann sich sofort nicht mehr anmelden |

## Einsatzdaten & Import

Abschnitte: Import-Einstellungen, Einsatzparameter, Stammdaten, Fetcher-Zugangsdaten, Zeitgesteuerte API-Calls.

### Import-Einstellungen

**Zweck:** Steuert den automatischen Import von Einsätzen aus der externen Einsatzquelle ins Einsatzboard und den stabsunabhängigen Demomodus.

**Funktionsweise:** Der Fetcher holt Einsatzdaten mit den globalen Zugangsdaten ab; der Auto-Import liest sie im eingestellten Intervall ein, legt neue Einsatzstellen an und aktualisiert bestehende. Bereits importierte Einsätze lösen keinen Hinweiston erneut aus.

**Voraussetzungen:** Fetcher-Zugangsdaten gesetzt (außer Demomodus). Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** 1. Fetcher-Zugangsdaten eintragen. 2. Auto-Import aktivieren. 3. Intervall wählen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Neue Einsätze erscheinen automatisch im Einsatzboard und als Ebene in der Lagekarte.

**Betriebsabhängigkeiten:** Der Import läuft unabhängig vom Stab: im Normalbetrieb, bei aktivem Stab und auch nach „Stab beenden“. Nach Stabsende kommen dadurch im Normalbetrieb keine Einträge ins ETB oder Geschäftsbuch. Im stabsunabhängigen Demomodus sind die Arbeitsfunktionen unabhängig vom tatsächlichen Stabstatus verfügbar. ESAS zählt jede Anmeldung; solange dieser Demomodus aktiv ist, zeigt der Anmeldeschirm die Anmeldungen je Stabsstelle als Balkendiagramm.

**Empfehlungen:** Intervall 30–60 Sekunden; Demomodus nur für Schulung und Tests.

**Fehlerbehebung:** Keine neuen Einsätze: Fetcher-Zugangsdaten, Fetcher-Status (Einsatzparameter → Auto-Stopp) und Logs prüfen.

**Sicherheit:** Nur Zugangsdaten mit Leserechten für die Einsatzquelle verwenden. Demomodus verändert vorhandene Einsatzdaten dauerhaft; die Aktivierung wird protokolliert. Das Balkendiagramm am Anmeldeschirm ist ohne Anmeldung sichtbar: Es zeigt Stabsstelle und Anzeigename, nie den Benutzernamen für die Anmeldung.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Auto-Import aktivieren | Liest die vom Fetcher abgeholten Einsatzdaten automatisch in festen Abständen ein und legt neue Einsätze im Einsatzboard an. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Abhängig von: Fetcher-Zugangsdaten müssen gesetzt sein (außer im Demomodus); Im Betrieb: Der Import läuft unabhängig vom Stab – auch im Normalbetrieb und nach Stabsende |
| Import-Intervall | Abstand zwischen zwei automatischen Importläufen. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 5–3600 Sekunden; Abhängig von: Auto-Import aktiv |
| Stabsunabhängiger Demomodus | Aktiviert oder deaktiviert den stabsunabhängigen Arbeitsmodus sofort. ETB, Vorschläge, Meldestelle und Aufgaben sind unabhängig vom Stabstatus bearbeitbar; Rechte und tatsächlicher Stabstatus bleiben unverändert. | Standard: Deaktiviert; Abhängig von: Nur Admin; Deaktiviert, wenn Master-Lock aktiv oder Änderung läuft; **Achtung:** Nutzt den bestehenden Datenbestand. Änderungen bleiben auch nach Deaktivierung erhalten; nur für bewusste Vorführungen und Schulungen |
| Anmeldezahlen zurücksetzen | Setzt die Zahl der Anmeldungen aller Stabsstellen und Benutzer nach Rückfrage auf null. Die Zahlen erscheinen bei aktivem stabsunabhängigem Demomodus als Balkendiagramm am Anmeldeschirm. | Abhängig von: Nur Admin; Deaktiviert, wenn Master-Lock aktiv, Vorgang läuft oder noch keine Anmeldung gezählt; **Achtung:** Die bisherigen Zahlen lassen sich nicht wiederherstellen. Benutzer, Rechte und laufende Anmeldungen bleiben unverändert |
| Demomodus | Importiert vorhandene Daten, ohne den Fetcher zu starten (für Schulung und Tests ohne Zugang zur Einsatzquelle). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |

### Einsatzparameter

**Zweck:** Legt Betriebswerte für Umkreissuche, Standard-Aufgabenfristen und den automatischen Fetcher-Stopp fest.

**Funktionsweise:** Die Werte werden in der Config-Datenbank gespeichert und vom Server bei jeder Umkreissuche, jeder neuen Aufgabe und beim nächsten Auto-Stopp-Intervall gelesen.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Radien in der Reihenfolge klein ≤ Standard ≤ groß eintragen, Aufgabenfrist und Fetcher-Stopp wählen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Neue Suchen und neue Aufgaben verwenden die Werte. Bestehende Fälligkeiten bleiben unverändert.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Standardradius passend zur Bezirksgröße (z. B. 10–20 km). Fetcher-Stopp nur aktivieren, wenn der Import nicht dauerhaft laufen muss.

**Fehlerbehebung:** Speichern abgelehnt: Radien-Reihenfolge und Wertebereiche prüfen. Erscheint beim Speichern ein Fehler, nennt die Fußzeile den Abschnitt und die Ursache (z. B. ungültiger Wert, fehlende Berechtigung, Master-Lock). Wert korrigieren und erneut speichern; bei Serverfehlern unter „Wartung“ die Logfiles herunterladen.

**Sicherheit:** Ein aktiver Fetcher-Stopp kann dazu führen, dass in ruhigen Zeiten keine Einsätze importiert werden.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Kleinster Umkreissuchradius | Untergrenze des Suchradius für Vorschläge in der Umgebung (z. B. nächstgelegene Feuerwehren/Fahrzeuge). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 0,1–500 km; Abhängig von: Muss ≤ Standard- und größter Radius sein |
| Standard-Umkreissuchradius | Radius, mit dem eine Umkreissuche startet. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 0,1–500 km; Abhängig von: Zwischen kleinstem und größtem Radius |
| Größter Umkreissuchradius | Obergrenze, bis zu der die Umkreissuche erweitert werden darf. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 0,1–500 km |
| Standard-Aufgabenfrist | Frist, die neue Aufgaben ohne eigene Fälligkeit erhalten. 0 = keine Standardfrist. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 0–10080 Minuten; Im Betrieb: Gilt nur für neu angelegte Aufgaben; bestehende Fälligkeiten bleiben unverändert |
| Fetcher bei Inaktivität stoppen | Stoppt den Fetcher automatisch, wenn längere Zeit niemand im System arbeitet. Ausgeschaltet läuft der Fetcher dauerhaft. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: 60 Minuten beim Einschalten |
| Inaktivität bis Fetcher-Stopp | Zeit ohne Benutzeraktivität, nach der der Fetcher angehalten wird. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–10080 Minuten; Abhängig von: „Fetcher bei Inaktivität automatisch stoppen“ eingeschaltet |

### Fahrzeugstammdaten

**Zweck:** Vorlagen aller Fahrzeuge mit ID, Bezeichnung, Feuerwehr und Mannschaftsstärke.

**Funktionsweise:** Aus den Vorlagen werden die Einheiten des Einsatzboards erzeugt. Die Feuerwehr gruppiert die Fahrzeuge; ganze Feuerwehren können einer Einsatzstelle zugeordnet werden. Mannschaftsstärken werden je Einsatzstelle, Abschnitt und Übersicht summiert.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Zeile hinzufügen, Felder ausfüllen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Neue Vorlagen erscheinen nach Board-Reset/Initialsetup als Einheiten.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Bezeichnung identisch zur GPS-Kennung, Mannschaft als Standardbesatzung.

**Fehlerbehebung:** Fahrzeug fehlt im Board: Board-Reset bzw. Initialsetup erzeugt die Einheiten neu.

**Sicherheit:** Doppelte oder nachträglich geänderte Fahrzeug-IDs vermeiden – Zuordnungen, GPS und Historie verweisen auf die ID.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Fahrzeug-ID | Eindeutige Kennung der Fahrzeugvorlage (z. B. KLFA-1). Wird intern für Zuordnungen verwendet. | **Achtung:** Eine geänderte ID ist eine neue Vorlage; bestehende Zuordnungen verweisen auf die alte ID |
| Fahrzeugbezeichnung | Bezeichnung des Fahrzeugs, wie sie im Einsatzboard und auf der Karte erscheint (an GPS-Bezeichnung angeglichen). | – |
| Feuerwehr | Feuerwehr, zu der das Fahrzeug gehört. Bestimmt die Gruppierung im Einsatzboard und die Zuordnung ganzer Feuerwehren. | – |
| Mannschaftsstärke | Standard-Besatzung des Fahrzeugs. Wird bei Zuordnung summiert (Einsatzstelle, Abschnitt, Übersicht). | Bereich: ganze Zahl ≥ 0 |
| Eintrag entfernen | Entfernt den Eintrag aus der Liste. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | **Achtung:** Bereits verwendete Werte bleiben in bestehenden Einsätzen erhalten, stehen aber nicht mehr zur Auswahl |
| Eintrag hinzufügen | Fügt eine leere Zeile hinzu. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Neu laden | Lädt die Stammdaten erneut vom Server (nach Rückfrage, falls ungespeicherte Änderungen vorhanden sind). | – |

### Einsatzarten

**Zweck:** Katalog für die Einsatzkarten im Einsatzboard; keine Auswahl für den Stabsbeginn.

**Funktionsweise:** Die Liste wird in den Einsatzdialogen des Einsatzboards angeboten. Regionale ETB-Regeln können die Einsatzkarten-Typen weiterhin mit Wetter- und Pegeldaten verknüpfen. Katastrophenkategorien und Checklisten sind ein eigener Katalog.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Entfernte Arten bleiben in bestehenden Einsätzen erhalten, sind aber nicht mehr wählbar.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Kurze, eindeutige Bezeichnungen (z. B. „Überflutung“, „Sturmschaden“).

**Fehlerbehebung:** Erscheint beim Speichern ein Fehler, nennt die Fußzeile den Abschnitt und die Ursache (z. B. ungültiger Wert, fehlende Berechtigung, Master-Lock). Wert korrigieren und erneut speichern; bei Serverfehlern unter „Wartung“ die Logfiles herunterladen.

**Sicherheit:** Keine personenbezogenen Angaben in Einsatzarten.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Bezeichnung | Name des Eintrags (Einsatzart, Standort bzw. Stichwort). | – |
| Eintrag entfernen | Entfernt den Eintrag aus der Liste. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | **Achtung:** Bereits verwendete Werte bleiben in bestehenden Einsätzen erhalten, stehen aber nicht mehr zur Auswahl |
| Eintrag hinzufügen | Fügt eine leere Zeile hinzu. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Neu laden | Lädt die Stammdaten erneut vom Server (nach Rückfrage, falls ungespeicherte Änderungen vorhanden sind). | – |

### Katastrophenkategorien

**Zweck:** Eigenständiger Katalog für Stabsbeginn, Lagebeurteilung und rollenbezogene Checklisten; unabhängig von den Einsatzkarten-Typen.

**Funktionsweise:** Beim Stabsbeginn und in der Szenario-Konfiguration wird aus diesem Katalog gewählt. Die Kategorie bestimmt die Checklisten-Ausgabe und wird der KI als Lagekontext übergeben.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Eintrag hinzufügen, eindeutige Kategorie eintragen und speichern. Die vordefinierten Kategorien sind änderbare Vorschläge für den Stab, keine verbindliche Klassifikation.

**Auswirkungen:** Entfernte Kategorien bleiben in historischen Szenarien und Vorlagen erhalten. Nicht mehr zugeordnete Vorlagen lösen keine Aufgaben aus und können in der Checklistenpflege neu zugeordnet werden.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Breite Lagekategorien wie Hochwasser, Blackout oder Wald- und Flächenbrand verwenden; keine einzelnen Alarmstichwörter des Einsatzboards.

**Fehlerbehebung:** Bei einem Versionskonflikt neu laden und erneut speichern. Ist der Katalog leer, kann der Stab ohne Kategorie beginnen; nur allgemeine Checklisten werden dann ausgegeben.

**Sicherheit:** Keine personenbezogenen Angaben oder Zugangsdaten erfassen. Änderungen wirken nicht auf vorhandene Einsatzkarten oder deren Typen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Bezeichnung | Name des Eintrags (Einsatzart, Standort bzw. Stichwort). | – |
| Eintrag entfernen | Entfernt den Eintrag aus der Liste. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | **Achtung:** Bereits verwendete Werte bleiben in bestehenden Einsätzen erhalten, stehen aber nicht mehr zur Auswahl |
| Eintrag hinzufügen | Fügt eine leere Zeile hinzu. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Neu laden | Lädt die Stammdaten erneut vom Server (nach Rückfrage, falls ungespeicherte Änderungen vorhanden sind). | – |

### Checklisten

**Zweck:** Pflegt die Aufgaben, die beim Stabsbeginn für ausgewählte Katastrophenkategorien je Stabsrolle ausgegeben werden.

**Funktionsweise:** Jeder aktive Eintrag ist eine eigene Aufgabe mit Typ, Frist und Status. Stabsbeginn gilt unabhängig von der Katastrophenkategorie; Wiederholungen entstehen beim Erledigen.

**Voraussetzungen:** Administratorrechte. Katastrophenkategorien müssen vorher im Katalog angelegt sein; keine Einträge für die Meldestelle.

**Einrichtung:** Rolle und Katastrophenkategorie wählen. Jeder Checklisteneintrag steht in einer Tabellenzeile; alle Felder sind direkt bearbeitbar. Bei schmaler Anzeige horizontal scrollen. Mehrzeilige Beschreibungen bleiben im kompakten Textfeld vollständig bearbeitbar. Eintrag hinzufügen, Titel und Frist erfassen und in der Bereichskopfleiste speichern. Leere Wiederholung bedeutet einmalig. CSV/JSON je Rolle exportieren oder importieren: Datei und Modus wählen, Probelauf prüfen, erst dann importieren; Ersetzen ausdrücklich bestätigen.

**Auswirkungen:** Änderungen gelten für die nächste Ausgabe; vorhandene Aufgaben bleiben erhalten. Entfernte Katastrophenkategorien sind gekennzeichnet und lösen keine neuen Aufgaben aus. Die Zuordnung kann je Eintrag geändert werden; bestehende Aufgaben bleiben erhalten.

**Betriebsabhängigkeiten:** Pflege ist auch ohne Stab möglich. Automatische Ausgabe und Wiederholung erfolgen ausschliesslich während eines aktiven Stabs.

**Empfehlungen:** Kurze eindeutige Titel und realistische Fristen wählen; Wiederholungen nur für regelmässig nötige Kontrollaufgaben verwenden.

**Fehlerbehebung:** Bei einem Konflikt neu laden und Änderungen erneut prüfen. Unbekannte Katastrophenkategorien, doppelte Titel und ungültige Minutenwerte werden abgelehnt.

**Sicherheit:** Keine personenbezogenen Daten oder Zugangsdaten in Vorlagen erfassen. Löschen und Speichern ändern die Konfiguration, nicht bestehende Aufgaben.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Rolle | Wählt das Aufgabenboard der Stabsrolle für diese Checkliste. | – |
| Katastrophenkategorie | Wählt die Katastrophenkategorie oder Stabsbeginn für jede Kategorie. | – |
| Katastrophenkategorie zuordnen | Ordnet einen vorhandenen Eintrag einer gültigen Katastrophenkategorie oder dem allgemeinen Stabsbeginn zu. Nach der Änderung erscheint er unter der neuen Kategorie. | **Achtung:** Bestehende Aufgaben werden nicht geändert |
| Titel | Titel der späteren Aufgabe, je Rolle und Katastrophenkategorie eindeutig. | Bereich: 1–200 Zeichen |
| Beschreibung | Anweisung für die Ausführung der späteren Aufgabe. | Bereich: Maximal 4000 Zeichen |
| Typ | Aufgabentyp für die Ausgabe auf dem Aufgabenboard. | Standard: Auftrag |
| Frist | Minuten ab Stabsbeginn bis zur Erledigung; leer bedeutet Standardfrist. | Bereich: 1–10080 Minuten |
| Wiederholung | Intervall für eine Folgeaufgabe nach Erledigung; leer bedeutet einmalig. | Bereich: 15–1440 Minuten |
| Reihenfolge | Kleinere Zahlen werden bei der Ausgabe zuerst berücksichtigt. | – |
| Aktiv | Nur aktive Einträge werden ausgegeben; Inaktivierung beendet die Wiederholungsserie. | – |
| Eintrag hinzufügen | Fügt einen neuen Eintrag zur gewählten Rolle und Katastrophenkategorie hinzu. | – |
| Entfernen | Entfernt die Vorlage nach Speichern; bereits ausgegebene Aufgaben bleiben. | – |
| Exportformat | CSV für Excel oder JSON für maschinenlesbare Sicherung wählen. | – |
| Exportieren | Exportiert alle gespeicherten Einträge der gewählten Rolle. | – |
| Datei | CSV- oder JSON-Datei der Checkliste wählen. | Bereich: Maximal 1 MB und 2000 Zeilen |
| Importmodus | Ergänzen aktualisiert übereinstimmende Titel; Ersetzen entfernt fehlende Einträge dieser Rolle. | Standard: Ergänzen; **Achtung:** Ersetzen erfordert Bestätigung |
| Probelauf | Prüft alle Zeilen und zeigt Änderungen und Fehler, ohne zu speichern. | – |
| Importieren | Übernimmt den fehlerfreien Probelauf in einer Transaktion für diese Rolle. | Deaktiviert, wenn kein gültiger Probelauf vorliegt oder ungespeicherte Änderungen vorhanden sind |
| Neu laden | Lädt den gespeicherten Stand erneut; ungespeicherte Änderungen vorher prüfen. | – |

### Feuerwehr- und Gruppenstandorte

**Zweck:** Koordinaten der Feuerwehrhäuser und Gruppen.

**Funktionsweise:** Aus den Standorten berechnet EINFO Kartenpositionen von Fahrzeugen ohne GPS und Entfernungen für Zuordnungsvorschläge.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Name, Breiten- und Längengrad (WGS84, Dezimalgrad) eintragen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Positionen und Umkreissuchen verwenden die neuen Koordinaten.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit. Das Initialsetup verändert diese Liste nicht.

**Empfehlungen:** Koordinaten z. B. aus der Lagekarte ablesen.

**Fehlerbehebung:** Fahrzeug an falscher Stelle: Koordinaten (Breite/Länge vertauscht?) prüfen.

**Sicherheit:** Falsche Koordinaten verfälschen Entfernungen und Zuordnungsvorschläge – nach Änderungen die Position in der Karte kontrollieren.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Bezeichnung | Name des Eintrags (Einsatzart, Standort bzw. Stichwort). | – |
| Breitengrad | Geografische Breite des Standorts in Dezimalgrad (WGS84). | Bereich: −90 bis 90 |
| Längengrad | Geografische Länge des Standorts in Dezimalgrad (WGS84). | Bereich: −180 bis 180 |
| Eintrag entfernen | Entfernt den Eintrag aus der Liste. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | **Achtung:** Bereits verwendete Werte bleiben in bestehenden Einsätzen erhalten, stehen aber nicht mehr zur Auswahl |
| Eintrag hinzufügen | Fügt eine leere Zeile hinzu. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Neu laden | Lädt die Stammdaten erneut vom Server (nach Rückfrage, falls ungespeicherte Änderungen vorhanden sind). | – |

### Wetter-Einsatzkategorien

**Zweck:** Stichwörter, an denen Einsätze als wetterbedingt erkannt werden.

**Funktionsweise:** Enthält Typ, Titel oder Beschreibung einer Einsatzkarte ein Stichwort und ist für heute eine Wetterwarnung aktiv (Datum aus einer relevanten Mail), wird der Einsatz in die Wetter-Einsatzliste übernommen.

**Voraussetzungen:** Automatische Mail-Auswertung liefert Wetterwarnungen. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Steuert die Wetter-Einsatzliste und die Übersichtskarte des Bezirks.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Allgemeine Wortstämme verwenden (z. B. „Sturm“, „Wasser“).

**Fehlerbehebung:** Einsatz fehlt in der Wetterliste: Stichwort und aktive Warnung prüfen.

**Sicherheit:** Zu allgemeine Stichwörter (z. B. „Einsatz“) markieren alle Einsätze als wetterbedingt – Stichwörter gezielt wählen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Bezeichnung | Name des Eintrags (Einsatzart, Standort bzw. Stichwort). | – |
| Eintrag entfernen | Entfernt den Eintrag aus der Liste. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | **Achtung:** Bereits verwendete Werte bleiben in bestehenden Einsätzen erhalten, stehen aber nicht mehr zur Auswahl |
| Eintrag hinzufügen | Fügt eine leere Zeile hinzu. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Neu laden | Lädt die Stammdaten erneut vom Server (nach Rückfrage, falls ungespeicherte Änderungen vorhanden sind). | – |

### Kontakte verwalten

**Zweck:** Pflegt Kontakte und Kommunikationskanäle für Kontaktliste und Empfängerauswahl beim Mailversand.

**Funktionsweise:** Jeder Kontakt hat „Sichtbar für“ (Standard: alle Rollen). Import und Export als CSV (Excel) oder JSON; der Import gleicht über Name + Organisation ab und überschreibt keine Konflikte.

**Voraussetzungen:** Recht „Kontakte“ edit. Import nur durch Administratoren.

**Einrichtung:** Kontakte einzeln über „+ Neu“ anlegen oder per Import übernehmen.

**Auswirkungen:** Kontakte stehen in der Kontaktliste und als Empfänger (An/Cc) im Postfach zur Verfügung.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Vor einem Import einen Export als Sicherung erstellen.

**Fehlerbehebung:** Importkonflikte unter „Konflikte“ prüfen und manuell bereinigen.

**Sicherheit:** Kontakte enthalten personenbezogene Daten – Exporte vertraulich behandeln.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Suche | Sucht in Name, Organisation, Funktion und Kommunikationskanälen. | – |
| Nur aktiv | Blendet deaktivierte Kontakte aus. | – |
| Aktualisieren | Lädt die Kontaktliste neu. | – |
| Export | Lädt alle sichtbaren Kontakte als CSV (Excel) bzw. JSON herunter. | – |
| Import | Importiert Kontakte aus CSV oder JSON. Abgleich über Name + Organisation; Konflikte werden angezeigt und nicht überschrieben. | – |
| Importdatei | CSV- oder JSON-Datei für den Import. | – |
| Neuer Kontakt | Öffnet die Erfassung eines neuen Kontakts. | – |
| Filter Funktion | Zeigt nur Kontakte mit dieser Funktion (nur tatsächlich verwendete Werte). | – |
| Filter Organisation | Zeigt nur Kontakte dieser Organisation. | – |
| Filter zurücksetzen | Hebt alle Filter auf. | – |
| Importkonflikte | Zeigt Kontakte, die beim Import nicht übernommen wurden. | – |
| Ansehen | Zeigt alle Daten des Kontakts. | – |
| Bearbeiten | Bearbeitet den Kontakt inkl. „Sichtbar für“. | – |
| Aktivieren/Deaktivieren | Deaktivierte Kontakte bleiben erhalten, erscheinen aber nicht mehr in Auswahllisten. | – |
| Kontakt löschen | Löscht den Kontakt nach Rückfrage. | **Achtung:** Nicht rückgängig zu machen |
| Zurück | Blättert zur vorherigen Seite der Kontaktliste. | – |
| Weiter | Blättert zur nächsten Seite der Kontaktliste. | – |

### Fetcher-Zugangsdaten (global)

**Zweck:** Hinterlegt die Anmeldung an der externen Einsatzquelle für den Fetcher.

**Funktionsweise:** Der Fetcher meldet sich mit diesen Daten an und lädt Einsatzdaten, die der Auto-Import verarbeitet. Das Passwort wird verschlüsselt gespeichert.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Benutzername und Passwort eintragen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Beim nächsten Fetcher-Lauf werden die neuen Daten verwendet.

**Betriebsabhängigkeiten:** Der Fetcher läuft unabhängig vom Stab (auch nach Stabsende).

**Empfehlungen:** Eigenes, nur lesendes Konto für EINFO verwenden.

**Fehlerbehebung:** Anmeldung schlägt fehl: Zugangsdaten am Portal prüfen; Logs (Wartung) einsehen.

**Sicherheit:** Zugangsdaten nicht in Tickets/Chats kopieren.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Fetcher-Benutzername | Anmeldename für die externe Einsatzquelle (Alarmierungs-/Einsatzportal), mit dem der Fetcher Einsatzdaten abholt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Fetcher-Passwort | Passwort für die externe Einsatzquelle. Wird verschlüsselt gespeichert und nicht wieder angezeigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | **Achtung:** Nur Zugangsdaten mit reinen Leserechten verwenden |

### Zeitgesteuerte API-Calls

**Zweck:** Ruft HTTP-Adressen nach Zeitplan auf, z. B. interne Exporte oder Berichte.

**Funktionsweise:** Der Server prüft regelmäßig, welche Zeitpläne fällig sind, und ruft die URL mit der gewählten Methode auf. Interne Loopback-Adressen (/api/internal/…) gehen immer an den eigenen Server, unabhängig vom eingetragenen Port. Fehlgeschlagene Aufrufe werden nicht im Minutentakt wiederholt; die Ursache wird angezeigt.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Formular ausfüllen (Titel, URL, Methode, Body, Aufrufart, Zeit/Intervall, Aktiv) und speichern. „Neuer Zeitplan“ leert das Formular.

**Auswirkungen:** Aktive Zeitpläne lösen Aktionen am Ziel aus.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Relative Pfade für interne Ziele verwenden; Intervalle nicht kürzer als nötig.

**Fehlerbehebung:** ECONNREFUSED/401: relative URL verwenden. Fehlerursache steht beim Zeitplan.

**Sicherheit:** Keine Zugangsdaten in URL oder Body im Klartext; nur vertrauenswürdige Ziele.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Zeitplan bearbeiten | Lädt den Zeitplan in das Formular darunter zum Ändern. | Deaktiviert, wenn gerade gespeichert wird |
| Letzten Lauf zurücksetzen | Setzt den Zeitpunkt des letzten Aufrufs zurück, sodass der Aufruf beim nächsten Prüflauf erneut fällig wird. Wirkt sofort beim Klick, ohne „Speichern“. | – |
| Zeitplan löschen | Entfernt den Zeitplan nach Rückfrage. Wirkt sofort beim Klick, ohne „Speichern“. | **Achtung:** Nicht rückgängig zu machen |
| Titel | Optionale Bezeichnung des Zeitplans für die Übersicht. | – |
| URL | Aufzurufende Adresse. Relative Pfade (z. B. /api/internal/…) zielen auf den eigenen EINFO-Server. | **Achtung:** Nur vertrauenswürdige Ziele eintragen; der Aufruf erfolgt vom Server aus |
| HTTP-Methode | GET, POST, PUT, PATCH oder DELETE. | – |
| Request-Body | Optionaler Inhalt der Anfrage (z. B. JSON). Wird unverändert gesendet. | – |
| Aufrufart | Intervall (alle n Minuten) oder einmal täglich zu einer festen Uhrzeit. | – |
| Uhrzeit | Tägliche Aufrufzeit im Format HH:MM (Serverzeit). | Abhängig von: Aufrufart „Uhrzeit (täglich)“ |
| Intervall | Abstand zwischen zwei Aufrufen. Fehlgeschlagene Aufrufe werden nicht im Minutentakt wiederholt. | Bereich: ≥ 1 Minute; Abhängig von: Aufrufart „Intervall“ |
| Aktiv | Nur aktive Zeitpläne werden ausgeführt. | – |
| Neuer Zeitplan | Leert das Formular, um einen neuen Zeitplan anzulegen. | – |

## Protokoll & Druck

Abschnitte: Druckanzahl, Auto-Druck, ETB-Regelwerk.

### Druckanzahl

**Zweck:** Bestimmt, wie viele Exemplare die Meldestelle je Protokollmeldung druckt.

**Funktionsweise:** Automatisch: je Empfänger („ergeht an“) ein Blatt plus Archiv. Fix: immer die eingestellte Anzahl. Der Blattaufbau bleibt unverändert.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Modus wählen, bei „Fix“ die Anzahl eintragen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Gilt ab dem nächsten Druck in der Meldestelle.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** „Automatisch“, solange Empfänger sorgfältig eingetragen werden.

**Fehlerbehebung:** Erscheint beim Speichern ein Fehler, nennt die Fußzeile den Abschnitt und die Ursache (z. B. ungültiger Wert, fehlende Berechtigung, Master-Lock). Wert korrigieren und erneut speichern; bei Serverfehlern unter „Wartung“ die Logfiles herunterladen.

**Sicherheit:** Jeder Ausdruck enthält vertrauliche Meldungsinhalte – nur so viele Exemplare wie nötig drucken und Fehldrucke vernichten.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Druckanzahl automatisch | Ermittelt die Anzahl der Ausdrucke je Meldung aus den Empfängern („ergeht an“) zuzüglich Archivexemplar. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Druckanzahl fix | Druckt immer genau die eingestellte Anzahl Blätter, unabhängig von den Empfängern. Der Blattaufbau bleibt gleich. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Anzahl Exemplare | Feste Anzahl der Ausdrucke je Meldung. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: laut Anzeige (Min–Max); Abhängig von: Modus „Fix definiert“ |

### Auto-Druck (Protokoll)

**Zweck:** Druckt Protokollmeldungen automatisch am Server, als PDF-Sammeldruck und/oder fortlaufend als Zeilendruck.

**Funktionsweise:** Der Server (CUPS) druckt in festen Intervallen die Meldungen seit dem letzten Lauf bzw. alle Meldungen. Der Zeilendruck prüft im eigenen Intervall auf neue Meldungen.

**Voraussetzungen:** CUPS und Drucker am Server eingerichtet (fullsetup installiert CUPS). Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Drucker wählen, Testdruck, Intervall und Umfang festlegen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Es entstehen Ausdrucke ohne Zutun der Meldestelle.

**Betriebsabhängigkeiten:** Läuft, solange aktiviert – sinnvoll vor allem bei aktivem Stab.

**Empfehlungen:** Umfang „Nur Meldungen im Intervall“.

**Fehlerbehebung:** Kein Druck: „Druckerliste aktualisieren“, Testdruck, CUPS-Status am Server prüfen.

**Sicherheit:** Ausdrucke enthalten vertrauliche Meldungen – Drucker im gesicherten Bereich aufstellen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Automatischer Druck | Druckt Protokollmeldungen in festen Abständen automatisch als PDF auf dem gewählten Drucker. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Im Betrieb: Druck erfolgt am Server (CUPS) |
| Drucker (PDF) | Serverdrucker für den automatischen Druck. „Systemstandard“ verwendet den Standarddrucker von CUPS. | – |
| Testdruck PDF | Druckt sofort eine Testseite auf dem gewählten Drucker. | Deaktiviert, wenn bereits ein Testdruck läuft oder der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Druckintervall | Abstand zwischen zwei automatischen Druckläufen. | Bereich: ≥ 1 Minute |
| Umfang | „Nur Meldungen im Intervall“ druckt nur seit dem letzten Lauf erfasste Meldungen; „Alle Meldungen“ druckt bei jedem Lauf alle vorhandenen Meldungen. | **Achtung:** „Alle Meldungen“ erzeugt bei vielen Meldungen sehr viele Ausdrucke |
| Zeilendruck | Druckt neue Meldungen fortlaufend zeilenweise (z. B. Endlos-/Nadeldrucker). | – |
| Drucker (Zeilendruck) | Drucker für den Zeilendruck. | – |
| Testdruck Zeile | Druckt sofort eine Testzeile auf dem Zeilendrucker. | – |
| Zeichen pro Zeile | Zeilenbreite des Zeilendrucks. | Bereich: 40–160 Zeichen |
| Prüfintervall Zeilendruck | Wie oft auf neue Meldungen für den Zeilendruck geprüft wird. | Bereich: ≥ 5 Sekunden |
| Druckerliste aktualisieren | Liest die am Server eingerichteten Drucker (CUPS) neu ein. | – |

### ETB-Regelwerk

**Zweck:** Legt fest, welche Ereignisse (Protokoll, Aufgaben, Board, Wetter, Pegel) nicht, als Vorschlag oder automatisch ins Einsatztagebuch (ETB) übernommen werden.

**Funktionsweise:** Vorschläge landen im gemeinsamen Vorschlagseingang des ETB und werden von S3 übernommen oder verworfen. Regionale Wetter- und Pegelregeln bewerten Messwerte und Warnungen anhand von Schwellwerten, Datenalter und Einsatzarten. Angezeigt werden die vorhandenen und zusätzlichen Schwellwerte je Parameter beziehungsweise Pegel, einschließlich Maßeinheit.

**Voraussetzungen:** Wetter/Pegel eingerichtet für die regionalen Regeln. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Je Ereignisart Modus wählen; Bewertungsregeln und Einsatztyp-Zuordnungen ergänzen; jeweils speichern. Absolute/relative Änderung 0 deaktiviert das Kriterium. Bei Wechsel der Messgröße werden Grenzwert, absolute Änderung und Hysterese für die neue Messgröße zurückgesetzt. Pegel-Geltungsbereich je Regel festlegen: Einsatzgebiet, Einsatzgebiet und relevante Zuflüsse (Standard), konfiguriertes Pegelgebiet oder Einzelner Pegel. Bei fehlender aktiver Einsatz-BBox gilt das Wettergebiet; Oberlieger werden aus verfügbaren gerichteten Hydro-Teileinzugsgebieten bestimmt. Ohne Nachweis werden nur lokale Pegel berücksichtigt. Standardeinstellungen wiederherstellen lädt die Standardregeln erst lokal, Speichern übernimmt sie. Einsatzstellen-Ereignisse (angelegt, Status, Einheiten) sind getrennt nach Kachelart einstellbar: Einsatz, Abschnitt und Freier Bereich.

**Auswirkungen:** Mehr Automatik = weniger Handarbeit für S3, aber mehr Einträge. Beispiel: Einsätze als Vorschlag, Abschnitte und freie Bereiche „Nicht übernehmen“ – dann erscheinen nur echte Einsätze im Vorschlagseingang.

**Betriebsabhängigkeiten:** Wirkt bei aktivem Stab oder stabsunabhängigem Demomodus. Ohne Demomodus kommen nach Stabsende keine Einträge mehr ins ETB; im Normalbetrieb vor Stabsbeginn entstehen keine Stabs-Einträge. Der Stabsbeginn wird unveränderlich automatisch eingetragen.

**Empfehlungen:** Wetter/Pegel als „Vorschlag“, damit S3 die Relevanz prüft. Bestehende Schwellwerte nutzen; Hysterese vermindert wiederholte Vorschläge. Die Standardwerte sind für ETB-Vorschläge gedacht und keine zusätzlichen amtlichen Warnschwellen.

**Fehlerbehebung:** Keine Vorschläge: Datenalter, Schwellwerte und Stabsstatus prüfen.

**Sicherheit:** Automatische Einträge sind Teil des amtlichen ETB – sparsam einsetzen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Übernahme ins ETB | Nicht übernehmen = kein Eintrag; Vorschlag = erscheint im gemeinsamen Vorschlagseingang zur Bestätigung durch S3; Automatisch = sofortiger ETB-Eintrag. | Im Betrieb: Gilt nur während eines aktiven Stabs; nach Stabsende kommt nichts mehr ins ETB |
| ETB-Regeln speichern | Speichert das Regelwerk. Wirkt sofort beim Klick, ohne „Speichern“. | – |
| Neu laden | Lädt das gespeicherte Regelwerk erneut und verwirft lokale Änderungen. | – |
| Offizielle Warnungen vorschlagen | Neue oder geänderte offizielle Wetterwarnungen erzeugen einen ETB-Vorschlag. | – |
| Maximales Datenalter | Ältere Wetter-/Pegeldaten lösen keine Vorschläge aus. | Bereich: ≥ 1 Minute |
| Quelle | Datenquelle der Bewertungsregel (Wetter oder Pegel). | – |
| Parameter | Messgröße der Quelle, z. B. Niederschlag, Böen, Abfluss. | – |
| Gefährdungsrichtung | Ob höhere oder niedrigere Werte gefährlich sind. | – |
| Schwellwert | Zusätzlicher individueller Grenzwert in der angezeigten Einheit. Leer = kein zusätzlicher Grenzwert; bestehende Schwellwerte wirken bei aktivem Häkchen weiterhin. | – |
| Absolute Änderung | Vorschlag, wenn sich der Wert gegenüber dem letzten bewertungsrelevanten Stand um mindestens diesen Betrag (Einheit des Parameters) ändert. 0 = deaktiviert. | Bereich: ≥ 0 |
| Relative Änderung | Vorschlag, wenn sich der Wert um mindestens diesen Prozentsatz ändert. 0 = deaktiviert. | Bereich: ≥ 0 % |
| Hysterese | Abstand unter (bzw. über) dem Schwellwert, der erst unterschritten werden muss, bevor erneut ein Vorschlag entsteht. Verhindert ständige Vorschläge bei schwankenden Werten. | Bereich: ≥ 0 |
| Bestehende Schwellwerte nutzen | Übernimmt die aktuell konfigurierten Wetter- beziehungsweise pegelbezogenen Schwellwerte zusätzlich zu einem optionalen individuellen Grenzwert. Fehlende Werte werden angezeigt. | – |
| Räumlicher Geltungsbereich | Beschränkt automatische Pegelvorschläge (Schwellwert, Änderung und Trend) auf das aktive Einsatzrechteck, dieses plus nachgewiesene Oberlieger, das konfigurierte Pegelgebiet oder einen ausgewählten Pegel. Ohne Einsatzrechteck gilt das Wettergebiet; ohne Geodaten keine zusätzlichen Oberlieger. | Standard: Einsatzgebiet und relevante Zuflüsse |
| Pegel | Bei „Einzelner Pegel“ verpflichtend aus den verfügbaren Messstationen wählen. Ein derzeit nicht verfügbarer gespeicherter Pegel bleibt ausgewählt. | Abhängig von: Nur bei Geltungsbereich Einzelner Pegel |
| Pegeltrend auswerten | Berücksichtigt steigenden/fallenden Trend des Pegels zusätzlich zum Wert, ausschließlich für den ausgewählten räumlichen Geltungsbereich. | – |
| Regel entfernen | Entfernt die Bewertungsregel. | – |
| Bewertungsregel hinzufügen | Fügt eine neue Wetter-/Pegelregel hinzu. | – |
| Einsatztyp | Einsatzart, deren Verknüpfung mit regionalen ETB-Vorschlägen eingeschränkt wird. Ohne Zuordnung bleiben alle räumlich passenden Einsatzstellen berücksichtigt. | – |
| Datenart für den Einsatztyp | Welche Daten (offizielle Warnungen, Wetter, Pegel) bei diesem Einsatztyp als räumlich passende Verknüpfung im ETB-Vorschlag erscheinen dürfen. Erzeugt oder unterdrückt keine regionalen Vorschläge. | – |
| Zuordnung entfernen | Entfernt die Einsatztyp-Zuordnung. | – |
| Einsatztyp hinzufügen | Fügt eine Zuordnung Einsatztyp → Datenarten hinzu. | – |
| Standardeinstellungen wiederherstellen | Lädt nach Bestätigung die Standardregeln einschließlich Hysterese und setzt Einsatztyp-Zuordnungen lokal zurück. Erst Speichern übernimmt sie. | Abhängig von: Deaktiviert, wenn keine Standardwerte verfügbar sind |
| Wetter- und Pegelregeln speichern | Speichert die regionalen Wetter- und Pegelregeln. Wirkt sofort beim Klick, ohne „Speichern“. | – |

## E-Mail

Abschnitte: Postfächer je Stabsstelle, Automatische Mail-Auswertung, Auswerteregeln, SMTP (Systemmails), Zeitgesteuerter Versand.

### E-Mail-Postfächer (je Stabsstelle)

**Zweck:** Richtet je Stabsstelle ein eigenes Postfach (Button „@“) mit eigenem Mailserver ein.

**Funktionsweise:** EINFO ruft die Postfächer per IMAP ab und versendet per SMTP. Jede Rolle sieht ihr eigenes Postfach, LtStb und LtStbStv sehen alle. Beim Senden/Empfangen wird per Schalter entschieden, ob die Mail ins Protokoll kommt; Antworten auf protokollierte Mails werden automatisch als eingehende Meldung mit Verweis angelegt. Die Mailvorlage (z. B. Signatur) wird automatisch eingesetzt.

**Voraussetzungen:** Postfächer beim Mailanbieter vorhanden. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** 1. Rolle wählen → „Postfach hinzufügen“. 2. Adresse, Anzeigename, IMAP-/SMTP-Daten eintragen. 3. Speichern. 4. „Empfang testen“. 5. Vorlage pflegen.

**Auswirkungen:** Die Stabsstelle kann Mails lesen, beantworten, Anhänge in die Dateiablage übernehmen und Mails protokollieren.

**Betriebsabhängigkeiten:** Abruf und Versand unabhängig vom Stab. Die Protokollübernahme und Dateiablage-Übernahme sind nach Stabsende gesperrt.

**Empfehlungen:** Bei der Meldestelle „Bestätigung durch den LtStb notwendig“ aktivieren.

**Fehlerbehebung:** Test schlägt fehl: Server, Port, TLS und Passwort prüfen.

**Sicherheit:** Passwörter werden verschlüsselt gespeichert. Nur TLS-Verbindungen verwenden.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Abrufintervall der Postfächer | Wie oft alle Stabsstellen-Postfächer auf neue Mails geprüft werden. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 20–3600 Sekunden; Standard: 60 Sekunden |
| Postfach aktiv | Nur aktive Postfächer werden abgerufen und stehen der Stabsstelle unter „@“ zur Verfügung. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Empfang testen | Meldet sich testweise am IMAP-Server dieses Postfachs an und zeigt das Ergebnis. | Abhängig von: Zuerst gespeicherte Serverdaten |
| Postfach entfernen | Entfernt die Postfach-Konfiguration der Rolle nach Rückfrage. Mails am Mailserver bleiben erhalten. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| E-Mail-Adresse | Absenderadresse der Stabsstelle, z. B. s2@stab.bfkdo-fe.at. | – |
| Anzeigename | Name, der Empfängern als Absender angezeigt wird, z. B. Bezirksstab S2. | – |
| Bestätigung durch LtStb | Mails dieses Postfachs werden erst versendet, wenn der LtStb sie bestätigt hat (vorgesehen für die Meldestelle). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Im Betrieb: Ohne Häkchen gilt: Direkt von einer Stabsstelle protokollierte Mails tragen „Durch <Stelle> direkt kommuniziert“ statt einer LtStb-Bestätigung |
| IMAP-Server | Posteingangsserver des Postfachs. | – |
| IMAP-Port | Üblich 993 (SSL/TLS) oder 143. | Bereich: 1–65535 |
| IMAP SSL/TLS | Verschlüsselte Verbindung zum Posteingangsserver (empfohlen). | – |
| IMAP-Benutzer | Anmeldename am Posteingangsserver. | – |
| IMAP-Passwort | Passwort am Posteingangsserver. Leer lassen, um das gespeicherte zu behalten. | – |
| Posteingangsordner | IMAP-Ordner für eingehende Mails, meist INBOX. | – |
| Gesendet-Ordner | IMAP-Ordner, in dem gesendete Mails abgelegt werden (z. B. Sent). | – |
| SMTP-Server | Postausgangsserver des Postfachs. | – |
| SMTP-Port | Üblich 465 (SSL) oder 587 (STARTTLS). | Bereich: 1–65535 |
| SMTP SSL (465) | Direkt verschlüsselte Verbindung (SMTPS). | – |
| SMTP STARTTLS | Verbindung nach dem Aufbau verschlüsseln (Port 587). | – |
| SMTP-Benutzer | Anmeldename am Postausgangsserver. | – |
| SMTP-Passwort | Leer lassen, um das gespeicherte zu behalten. | – |
| Rolle für neues Postfach | Stabsstelle, die ein eigenes Postfach erhalten soll. | – |
| Postfach hinzufügen | Legt für die gewählte Rolle ein leeres Postfach an. Danach Serverdaten eintragen. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Vorlage bearbeiten | Klappt die Mailvorlage der Stabsstelle auf (Empfänger, Betreff, Infotyp, Text/Signatur). | – |
| Vorlage entfernen | Entfernt die Mailvorlage nach Rückfrage. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Vorlage: An | Voreingestellte Empfänger neuer Mails (mehrere mit Komma). | – |
| Vorlage: Cc | Voreingestellte Kopie-Empfänger. | – |
| Vorlage: Betreff | Voreingestellter Betreff neuer Mails. | – |
| Vorlage: Infotyp | Voreingestellter Infotyp (Information/Auftrag/Lagemeldung) bei der Übernahme ins Protokoll. | – |

### Automatische Mail-Auswertung

**Zweck:** Ruft ein separates Eingangspostfach ab und übernimmt relevante Mails als eingehende Meldung ins Protokoll; Wetterwarnungs-Datumsangaben werden erkannt.

**Funktionsweise:** Eine Mail ist relevant, wenn ihr Absender erlaubt ist UND die Gewichte der zutreffenden Auswerteregeln zusammen die Mindestpunktzahl erreichen. Bei leerer Regelliste genügt ein erlaubter Absender. Quelle: lokaler Ordner mail/inbox, IMAP oder POP3.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** 1. Quelle und Serverdaten. 2. Erlaubte Absender. 3. Auswerteregeln. 4. Abruf aktivieren und speichern.

**Auswirkungen:** Relevante Mails erzeugen Protokolleinträge und ggf. Wetterwarnungen.

**Betriebsabhängigkeiten:** Abruf unabhängig vom Stab; Einträge ins Geschäftsbuch nur bei offenem Arbeitsbereich (nicht nach Stabsende).

**Empfehlungen:** Absenderliste nie leer lassen; Regeln mit der Testmail prüfen.

**Fehlerbehebung:** Keine Übernahme: Absender, Regeln/Mindestpunktzahl und Abruf-Log prüfen.

**Sicherheit:** Zertifikatsprüfung eingeschaltet lassen; nur vertrauenswürdige Absender erlauben.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Automatischen Abruf aktivieren | Ruft das separate Eingangspostfach regelmäßig ab und wertet die Mails aus. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Im Betrieb: Läuft unabhängig vom Stab; relevante Mails werden als eingehende Meldung ins Protokoll übernommen |
| Abrufquelle | Lokaler Ordner mail/inbox, IMAP oder POP3. | – |
| Abrufintervall | Abstand zwischen zwei Abrufen. | Bereich: 5–86400 Sekunden |
| Mails pro Abruf | Höchstzahl verarbeiteter Mails je Abruf. | Bereich: 1–500 |
| Ruhe-Log | Abrufe ohne neue Mail werden nur in diesem Abstand protokolliert (kompaktes Log). | Bereich: 0–1440 Minuten |
| Erlaubte Absender | Eine Adresse je Zeile. Nur Mails dieser Absender werden ausgewertet. Leer = alle Absender. | **Achtung:** Leer lassen ist nicht empfohlen – dann kann jede Mail Protokolleinträge auslösen |
| Nach Aufnahme entfernen | Löscht die Mail an der Quelle, sobald sie dauerhaft übernommen wurde. | **Achtung:** Gelöschte Mails sind am Mailserver nicht mehr vorhanden |
| Server / Port / Benutzer / Ordner | Verbindungsdaten des IMAP- bzw. POP3-Servers. | Abhängig von: Abrufquelle IMAP bzw. POP3 |
| Passwort | Passwort am Mailserver. Leer lassen = gespeichertes Passwort bleibt. | Deaktiviert, wenn „Gespeichertes Passwort löschen“ angehakt ist oder der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Gespeichertes Passwort löschen | Entfernt das gespeicherte Passwort beim nächsten Speichern. | – |
| TLS | Verschlüsselte Verbindung zum Mailserver (empfohlen). | – |
| Zertifikat verifizieren | Prüft das TLS-Zertifikat des Servers. | **Achtung:** Nur zu Testzwecken ausschalten – sonst sind Man-in-the-Middle-Angriffe möglich |

### Auswerteregeln

**Zweck:** Bewerten eingehende Mails der automatischen Auswertung nach Relevanz.

**Funktionsweise:** Jede Regel hat Suchmuster, geprüfte Felder und ein Gewicht. Treffer werden summiert; ab der Mindestpunktzahl (Standard 1) ist die Mail relevant.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Regeln anlegen, mit „Prüfen“ an einer Testmail kontrollieren, speichern.

**Auswirkungen:** Steuert, welche Mails Protokolleinträge erzeugen.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Negative Gewichte für Newsletter/Werbung.

**Fehlerbehebung:** Zu viele Übernahmen: Mindestpunktzahl erhöhen.

**Sicherheit:** Bei leerer Absenderliste werden alle Absender bewertet.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Mindestpunktzahl | Eine Mail ist relevant, wenn die Summe der Gewichte aller zutreffenden Regeln mindestens diesen Wert erreicht (und der Absender erlaubt ist). Bei leerer Regelliste genügt ein erlaubter Absender. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–100; Standard: 1 |
| Regelname | Bezeichnung der Auswerteregel. | – |
| Suchmuster | Ein Suchbegriff oder regulärer Ausdruck je Zeile. Trifft eines zu, zählt die Regel. | – |
| Geprüfte Felder | In welchen Teilen der Mail gesucht wird (Absender, Betreff, Text …). | – |
| Gewicht | Punkte, die die Regel bei einem Treffer beiträgt. Negative Werte schließen Mails aus. | Bereich: −10 bis 10 |
| Regel entfernen | Entfernt die Auswerteregel. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Regel hinzufügen | Fügt eine leere Auswerteregel hinzu. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Testmail | Beispielinhalt zum Prüfen der Regeln, ohne eine echte Mail abzurufen. | – |
| Prüfen | Wertet die Testmail mit den aktuellen (auch ungespeicherten) Regeln aus und zeigt Punktzahl und Treffer. | – |

### E-Mail / SMTP (Systemmails)

**Zweck:** Server, Anmeldung und Absender für Systemmails (Testmails, zeitgesteuerter Versand, Berichte).

**Funktionsweise:** EINFO verwendet diese Daten für alle Mails, die nicht aus einem Stabsstellen-Postfach kommen.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Host, Port, Verschlüsselung, Anmeldung, Absender eintragen; speichern; Testmail senden.

**Auswirkungen:** Ohne gültige SMTP-Daten scheitern zeitgesteuerte Mails.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Port 587 mit STARTTLS oder 465 mit TLS.

**Fehlerbehebung:** Authentifizierung scheitert: manche Relays unterstützen nur AUTH PLAIN.

**Sicherheit:** Passwort wird verschlüsselt gespeichert.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| SMTP-Host | Mailserver für Systemmails (Testmails, zeitgesteuerter Versand, Berichte). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| SMTP-Port | 587 für STARTTLS, 465 für SMTPS. | Bereich: 1–65535 |
| STARTTLS | Verschlüsselung nach Verbindungsaufbau (Port 587). | – |
| SMTPS / TLS | Direkt verschlüsselte Verbindung (Port 465). | – |
| Benutzername | Anmeldename am SMTP-Server (oft die E-Mail-Adresse). Unterstützt AUTH PLAIN und LOGIN je nach Server. | – |
| Passwort | Leer lassen, um das gespeicherte Passwort zu behalten. | – |
| Absenderadresse | From-Adresse der Systemmails, z. B. Feuerwehr Leitstelle <postfach@domain.at>. | – |
| Reply-To | Optionale Antwortadresse. | – |
| Test-Empfänger | Adresse, an die eine Testmail gesendet wird. | – |
| Test senden | Sendet sofort eine Testmail mit den gespeicherten Einstellungen. | Deaktiviert, wenn keine Adresse eingetragen ist, gerade gesendet wird oder der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |

### Zeitgesteuerter Mailversand

**Zweck:** Versendet wiederkehrende Mails (z. B. die automatisch erzeugte Lageübersicht) nach Zeitplan an feste Empfänger.

**Funktionsweise:** Der Server prüft regelmäßig alle aktiven Zeitpläne (Intervall in Minuten oder tägliche Uhrzeit) und versendet fällige Mails über die SMTP-Systemmail-Einstellungen, optional mit einem Anhang aus dem Datenverzeichnis. Letzter Versand und Fehler stehen beim Zeitplan.

**Voraussetzungen:** SMTP eingerichtet. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Formular ausfüllen, aktiv setzen, speichern.

**Auswirkungen:** Mails werden ohne weiteres Zutun versendet.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Empfängerlisten klein halten, aussagekräftige Titel vergeben und Intervalle nicht kürzer als nötig wählen.

**Fehlerbehebung:** Versand scheitert: SMTP-Test durchführen.

**Sicherheit:** Anhänge können vertrauliche Daten enthalten.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Zeitplan bearbeiten | Lädt den Mail-Zeitplan in das Formular. | – |
| Letzten Versand zurücksetzen | Setzt den Zeitpunkt des letzten Versands zurück; die Mail wird beim nächsten Prüflauf erneut fällig. Wirkt sofort beim Klick, ohne „Speichern“. | – |
| Zeitplan löschen | Entfernt den Mail-Zeitplan nach Rückfrage. Wirkt sofort beim Klick, ohne „Speichern“. | – |
| Titel | Optionale Bezeichnung. | – |
| Empfänger | Empfängeradresse(n), mehrere mit Komma. | – |
| Betreff | Betreff der Mail. | – |
| Mailtext | Inhalt der Mail (Text). | – |
| Versandart | Intervall (alle n Minuten) oder täglich zu einer Uhrzeit. | – |
| Uhrzeit | Tägliche Versandzeit (HH:MM, Serverzeit). | Abhängig von: Versandart „Uhrzeit (täglich)“ |
| Intervall | Abstand zwischen zwei Versänden. | Bereich: ≥ 1 Minute |
| Anhang (Serverpfad) | Optional: Datei relativ zum Datenverzeichnis, z. B. eine automatisch erzeugte Übersicht (prints/uebersicht/…). | – |
| Aktiv | Nur aktive Zeitpläne werden versendet. | Abhängig von: SMTP (Systemmails) muss eingerichtet sein |
| Neuer Zeitplan | Leert das Formular für einen neuen Mail-Zeitplan. | – |

## Eingabe & Sprache

Abschnitte: Spracheingabe, Texteingabe, Meldezettel-Scan.

### Spracheingabe (Browser lokal / Whisper)

**Zweck:** Ermöglicht das Diktat per Mikrofon direkt in das Feld „Information/Auftrag“ (Protokoll, ETB, Mail) und die Umwandlung von Funk-Mitschnitten oder Sprachmemos (Audiodateien) in Text.

**Funktionsweise:** Es gibt zwei Erkennungswege: die Spracherkennung des Browsers (Text erscheint live während des Sprechens, nur lokal) und Whisper (whisper.cpp auf der CPU des ESAS-Servers). Mit „Live-Diktat“ teilt Whisper die Aufnahme an Sprechpausen in kurze Blöcke und schreibt den Text satzweise schon während des Sprechens; der bisher erkannte Text wird als Kontext mitgegeben. Je Rolle wird festgelegt, welcher Weg und ob Audiodateien erlaubt sind; bei Rollen mit beiden Wegen entscheidet „Bevorzugter Weg“. Audiodateien (Button „Audiodatei“ oder Drag & Drop) werden in Text umgewandelt und nur zum Übernehmen angeboten – es entsteht kein automatischer Protokolleintrag. Laufende Aufträge bleiben auch nach Neuladen erhalten.

**Voraussetzungen:** ESAS muss über https:// aufgerufen werden (sonst sperrt der Browser das Mikrofon). Für Whisper und Audiodateien muss Whisper bei der Installation mitinstalliert sein (fullsetup lädt alle Modelle, ffmpeg wird mitinstalliert). Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** 1. „Whisper-Dienst aktiv“ setzen und ein installiertes Modell wählen. 2. Threads, Sprache, Aufnahmelimits, Live-Diktat (Pause bis Block, max. Blocklänge) und Fachbegriffe festlegen. 3. Browser-Einstellungen (nur lokal, Sprache) prüfen. 4. In der Rollentabelle Browser/Whisper/Dateien je Rolle freigeben. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Freigegebene Rollen sehen den Mikrofon-Button samt Pegelanzeige und Mikrofonauswahl (Zahnrad) sowie den Button „Audiodatei“. Ein abgeschalteter Whisper-Dienst gibt CPU-Leistung frei.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit. Bei aktivem Stab nutzen viele Stellen gleichzeitig Whisper – die CPU-Last steigt; im Echtbetrieb läuft keine Simulation, wohl aber ggf. KI-Analyse.

**Empfehlungen:** „Nur lokale Erkennung im Browser“ eingeschaltet lassen. Fachbegriffe-Prompt mit Ortsnamen des Bezirks füllen. Für ca. 10 gleichzeitig diktierende Stellen ein kleines bis mittleres Modell wählen. Live-Diktat eingeschaltet lassen: kurze Blöcke verteilen die CPU-Last gleichmäßiger als lange Aufnahmen; „Pause bis Block“ 600–900 ms.

**Fehlerbehebung:** „Kein Signal – Mikrofon prüfen“: Mikrofonauswahl und Browserfreigabe prüfen. Whisper-Status „gestoppt“: „Neu starten“ und Logs prüfen. Android/Chrome ohne lokales Deutsch-Modell: auf Whisper ausweichen. Phantomtexte (z. B. Untertitel-Floskeln) werden automatisch verworfen.

**Sicherheit:** Browser-Erkennung ohne „nur lokal“ kann Audio an Cloud-Dienste des Browserherstellers senden. Audiodateien werden am Server verarbeitet und nicht dauerhaft gespeichert.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Whisper-Dienst aktiv | Schaltet die Spracherkennung am ESAS-Server (whisper.cpp, CPU) ein oder aus. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Abhängig von: Whisper muss bei der Installation mitinstalliert worden sein; Im Betrieb: Ausgeschaltet ist nur noch die Browser-Erkennung möglich; Audiodateien können nicht umgewandelt werden |
| Neu starten | Startet den Whisper-Dienst neu (z. B. nach Modellwechsel). | Deaktiviert, wenn Whisper ausgeschaltet ist, ein Vorgang läuft oder der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Whisper-Modell | Eines der am Server installierten Modelle. Größere Modelle erkennen besser, brauchen aber mehr CPU-Zeit. | Im Betrieb: Auf dem Stabsserver läuft Whisper neben der KI – bei vielen gleichzeitigen Diktaten kleineres Modell wählen |
| Threads | Anzahl CPU-Threads für Whisper. | Bereich: 1–32 |
| Sprache (Whisper) | Sprachcode für Whisper, z. B. de. | – |
| Maximale Aufnahmedauer | Längste Diktatdauer je Aufnahme. | Bereich: 5–300 Sekunden |
| Live-Diktat | Teilt das Whisper-Diktat an Sprechpausen in kurze Blöcke. Jeder Block wird sofort erkannt, der Text erscheint satzweise schon während des Sprechens statt erst nach „Stopp“. Der bisher erkannte Text wird als Kontext mitgegeben, damit Schreibweisen einheitlich bleiben. | Standard: eingeschaltet; Abhängig von: Whisper-Dienst aktiv; betrifft nur Rollen mit Whisper; Im Betrieb: Ausgeschaltet wird wie bisher die ganze Aufnahme nach „Stopp“ auf einmal erkannt |
| Pause bis Block | So lange Sprechpause schließt einen Block ab und schickt ihn zur Erkennung. Kürzer = Text erscheint schneller, aber Sätze werden öfter mitten im Gedanken geteilt. | Bereich: 300–3000 ms; Standard: 700 ms; Abhängig von: Live-Diktat eingeschaltet; Deaktiviert, wenn Live-Diktat ausgeschaltet ist oder der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Maximale Blocklänge | Spätestens nach dieser Zeit wird ein Block auch ohne Pause abgeschickt (z. B. bei durchgehendem Sprechen). | Bereich: 5–30 Sekunden; Standard: 15 s; Abhängig von: Live-Diktat eingeschaltet; Deaktiviert, wenn Live-Diktat ausgeschaltet ist oder der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Fachbegriffe | Optionaler Anfangs-Prompt mit Ortsnamen und Fachbegriffen (z. B. Feldkirchen, Tiebel), damit diese richtig geschrieben werden. | – |
| Maximale Audiodateigröße | Größte hochladbare Audiodatei (Funk-Mitschnitt, Sprachmemo). | Bereich: 1–200 MB |
| Maximale Audiodauer | Längste umwandelbare Audiodatei. | Bereich: 1–120 Minuten |
| Nur lokale Browser-Erkennung | Erlaubt die Browser-Erkennung nur, wenn sie lokal im Browser läuft (keine Übertragung an Cloud-Dienste). Empfohlen. | – |
| Sprache (Browser) | Sprachcode der Browser-Erkennung, z. B. de-DE oder de-AT. | – |
| Bevorzugter Weg | Welche Erkennung bei Rollen verwendet wird, die beide Wege nutzen dürfen. | – |
| Rolle: Browser-Erkennung | Erlaubt der Rolle das Diktat über die Browser-Spracherkennung. | – |
| Rolle: Whisper | Erlaubt der Rolle das Diktat über den Whisper-Dienst am Server. | – |
| Rolle: Audiodateien | Erlaubt der Rolle, Audiodateien hochzuladen und in Text umzuwandeln. | Abhängig von: Whisper-Dienst aktiv |

### Texteingabe (Wortvorschläge / Rechtschreibung)

**Zweck:** Beschleunigt Freitexteingaben durch Wortvorschläge aus einer österreichischen Wortliste und die Rechtschreibprüfung des Browsers.

**Funktionsweise:** Ab 3 Buchstaben schlägt ESAS bis zu 6 passende Wörter vor (z. B. „Jänner“ statt „Januar“); bei großem Anfangsbuchstaben kommen Hauptwörter zuerst. Die Rechtschreibprüfung nutzt das Wörterbuch des Browsers in der eingestellten Sprache.

**Voraussetzungen:** Die Wortliste wird beim Setup geladen und am Server zwischengespeichert. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Wortvorschläge und/oder Rechtschreibprüfung einschalten, Sprache wählen (empfohlen „de“, siehe Hilfe zum Feld). Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Gilt für die Felder „Information/Auftrag“, Mailtexte und weitere Freitextfelder aller Rollen nach dem nächsten Laden der Seite.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Beides eingeschaltet lassen; Textbausteine ergänzend nutzen.

**Fehlerbehebung:** Keine Vorschläge: Wortliste beim Setup nicht geladen – fullsetup bzw. deploy.sh erneut ausführen. Keine roten Unterstreichungen: deutsches Wörterbuch im Browser installieren.

**Sicherheit:** Die Wortliste liegt lokal am Server; es werden keine Texte an externe Dienste gesendet.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Wortvorschläge | Schlägt ab 3 Buchstaben bis zu 6 Wörter aus einer österreichischen Wortliste vor. Die Wortliste korrigiert außerdem die Groß-/Kleinschreibung der Browser-Spracherkennung (Hauptwörter groß); ausgeschaltet werden dort nur noch Satzanfänge großgeschrieben. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Rechtschreibprüfung | Aktiviert die Rechtschreibprüfung des Browsers in Freitextfeldern. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Sprache der Rechtschreibprüfung | Sprachcode für das Wörterbuch des Browsers. Empfohlen „de“: Firefox wählt das Wörterbuch nach diesem Code und findet mit „de“ jedes installierte deutsche Wörterbuch; mit „de-AT“ markiert Firefox nur, wenn das österreichische Wörterbuch installiert ist. Chrome/Edge verwenden die in den Browsereinstellungen aktivierten Sprachen. | Standard: de; Abhängig von: Rechtschreibprüfung eingeschaltet |

### Textbausteine (Thesaurus)

**Zweck:** Kürzel für häufig verwendete Formulierungen, die beim Tippen als Langtext vorgeschlagen werden.

**Funktionsweise:** Tippt ein Benutzer ein Kürzel in ein unterstütztes Textfeld, schlägt ESAS den zugehörigen Langtext vor; mit Übernahme wird das Kürzel ersetzt. Textbausteine stehen auch beim Mailschreiben zur Verfügung.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Zeile hinzufügen, Kürzel und Langtext eintragen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Neue Bausteine stehen allen Rollen nach dem nächsten Laden zur Verfügung.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Kurze, eindeutige Kürzel, die nicht zufällig als Wortanfang vorkommen (z. B. „#lm“ für eine Lagemeldungsformel).

**Fehlerbehebung:** Baustein erscheint nicht: Kürzel auf Tippfehler und doppelte Einträge prüfen. Erscheint beim Speichern ein Fehler, nennt die Fußzeile den Abschnitt und die Ursache (z. B. ungültiger Wert, fehlende Berechtigung, Master-Lock). Wert korrigieren und erneut speichern; bei Serverfehlern unter „Wartung“ die Logfiles herunterladen.

**Sicherheit:** Keine personenbezogenen Daten in Textbausteinen ablegen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Kürzel | Kurzform, die beim Tippen den Textbaustein vorschlägt. | – |
| Langtext | Text, der für das Kürzel eingesetzt wird. | – |
| Textbaustein entfernen | Entfernt den Textbaustein. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Textbaustein hinzufügen | Fügt eine leere Zeile hinzu. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |

### Meldezettel-Scan

**Zweck:** Handschriftlich ausgefüllte Meldezettel einlesen: ein ausgefülltes Leerformular wird zu einem Entwurf für einen neuen Protokolleintrag (Fall A), handschriftliche Ergänzungen auf einer gedruckten Meldung werden dieser Meldung zugeordnet (Fall B).

**Funktionsweise:** Mit eingeschaltetem Druck erhalten Leerformular bzw. Meldungsausdrucke vier Passmarken (Winkel auf den Rahmenecken), gedruckte Meldungen zusätzlich einen QR-Code (Protokollnummer, Blatt) rechts unten; ESAS merkt sich die Lage aller Felder. Ein Blatt mit Passmarken ohne QR-Code ist ein Leerformular. Die Meldestelle startet im Scan-Eingang den Scan am Netzwerkscanner (eSCL/AirScan – ESAS holt die Seiten selbst ab) oder lädt ein Bild hoch. ESAS richtet jede Seite über die Passmarken aus (auch kopfüber, quer oder schief eingezogen und auf Handyfotos mit Tisch im Hintergrund), liest den QR-Code, wertet die Ankreuzfelder aus und schneidet die beschriebenen Textfelder als Bild aus. Beim Öffnen ist das Protokollformular vorbefüllt, die Handschrift steht als Ausschnitt darüber. Nach dem Speichern wird der Scan in der Dateiablage unter „Meldezettel-Scans“ abgelegt. Optional liest ein Vision-Modell (KI-Aufgabe „Scan“) die Handschrift und füllt leere Felder vor. Vollständig erkannte, vorbefüllte Werte und übernommene Vorschläge werden ausgeblendet; die Protokollnummer wird nie vorgeschlagen. Die Meldestelle prüft alle Formularwerte vor dem Speichern.

**Voraussetzungen:** Ausdrucke mit Passmarken (Druckeinstellung hier). Für den manuellen Upload (JPEG, PNG oder PDF) ist kein Scanner erforderlich. Optional: Netzwerkscanner mit eSCL/AirScan im selben Netz wie der ESAS-Server. Keine KI nötig; für „Handschrift mit KI“ ein Vision-Modell auf dem Ollama-Server der Aufgabe „Scan“. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** 1. Optional für Netzwerkscan: Scanner-Adresse eintragen, Quelle/Auflösung wählen, speichern und „Verbindung testen“. Für Datei-Upload Adresse leer lassen. 2. Druck mit Passmarken für Leerformular und/oder gedruckte Meldungen einschalten und das Leerformular neu drucken (Vorrat tauschen). 3. Scan-Eingang aktivieren. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Ausdrucke mit Passmarken haben auf den vier Ecken des Formularrahmens dicke schwarze Winkel, gedruckte Meldungen zusätzlich einen QR-Code rechts unten in der Bestätigungszeile; das Formular bleibt gleich groß. Die Meldestelle sieht in der Meldungsübersicht die Schaltfläche „Scan-Eingang“. Es wird nie automatisch ein Protokolleintrag angelegt oder geändert – übernommen wird erst mit „Speichern“ im Formular, mit allen üblichen Regeln (Pflichtfelder, Sperre nach Druck/Bestätigung).

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit. Eingelesene, noch nicht übernommene Seiten gehören zum aktuellen Arbeitsbereich und werden nach Initialsetup bzw. Stabsstart sowie nach 7 Tagen entfernt. Es kann immer nur ein Netzwerkscanner-Auftrag gleichzeitig laufen. Maximal acht Scan- oder Upload-Aufträge können in Bearbeitung oder in der Warteschlange sein. Die Bildauswertung läuft nacheinander im Hintergrund.

**Empfehlungen:** 300 dpi und Graustufen. Leerformular-Vorrat nach dem Einschalten neu drucken. Zettel nicht knicken und Passmarken/QR-Code nicht beschriften. Für Fall B möglichst kurze Meldungstexte – Blätter, die länger als eine Seite sind, können nicht eingelesen werden.

**Fehlerbehebung:** „Passmarken nicht gefunden“: Blatt ohne Passmarken gedruckt oder Ecken abgeschnitten/verdeckt. „QR-Code nicht lesbar“: Blatt gerade einlegen, höhere Auflösung. „Blatt unbekannt“: Ausdruck älter als 60 Tage oder von einem anderen Server – Meldung neu drucken. „Zertifikat wird nicht anerkannt“: „Zertifikat nicht prüfen“ einschalten oder http verwenden. „Scanner ist beschäftigt“: am Gerät laufende Aufträge beenden. „Scan-Auswertung ausgelastet – bitte erneut versuchen“: nach Abschluss eines Scan- oder Upload-Auftrags erneut starten. Der abgewiesene Auftrag wurde noch nicht eingelesen.

**Sicherheit:** Scans enthalten Einsatzdaten: sie liegen bis zur Übernahme im Scan-Eingang (nur Meldestelle) und danach in der Dateiablage mit deren Zugriffsrechten. Der Scanner wird nur unter der gespeicherten Adresse angesprochen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Scan-Eingang aktivieren | Zeigt der Meldestelle in der Meldungsübersicht die Schaltfläche „Scan-Eingang“. Dort werden Meldezettel am Netzwerkscanner eingelesen oder als Bild hochgeladen. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: aus; Im Betrieb: Nur die Meldestelle kann scannen und übernehmen. Es wird nie automatisch ein Protokolleintrag angelegt |
| Passmarken auf dem Leerformular | Druckt auf dem leeren Meldungsformular vier Passmarken (ohne QR-Code) – dicke schwarze Winkel auf den Ecken des Formularrahmens; das Formular behält seine Größe. Nur solche Blätter können eingelesen werden; beim Einlesen entsteht ein Entwurf für einen neuen Eintrag. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: aus; Im Betrieb: Wirkt ab dem nächsten Druck des Leerformulars. Leerformulare ohne Passmarken können nicht eingelesen werden; ältere Leerformulare mit QR-Code nur, solange ihre Feldpositionen gespeichert sind (60 Tage) |
| Passmarken auf gedruckten Meldungen | Druckt auf jedem Meldungsausdruck Passmarken (Winkel auf den Rahmenecken) und einen QR-Code mit Protokollnummer und Blatt (rechts unten in der Bestätigungszeile, ohne das Formular zu vergrößern). Handschriftliche Ergänzungen (Rückmeldung, Maßnahmen, Erledigt, ergeht an) werden beim Einlesen der Meldung zugeordnet. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: aus; Im Betrieb: Wirkt ab dem nächsten Druck. Meldungen, deren Blatt länger als eine Seite ist, können nicht eingelesen werden |
| Adresse des Scanners | Adresse des Netzwerkscanners mit eSCL/AirScan, z. B. http://192.168.1.30 oder https://192.168.1.30. Nur http(s), ohne Benutzername/Passwort. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: http(s)://host[:port]; **Achtung:** Der Scanner muss im selben Netz wie der ESAS-Server stehen, damit das Scannen auch ohne Internet funktioniert |
| Zertifikat nicht prüfen | Viele Scanner bieten HTTPS nur mit selbst signiertem Zertifikat an. Mit Häkchen wird das Zertifikat nicht geprüft. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: aus; **Achtung:** Nur im eigenen, geschützten Netz verwenden |
| Quelle | Vorgabe für den Scan: Einzug (mehrere Blätter in einem Durchgang) oder Glas (ein Blatt). Die Meldestelle kann die Quelle je Scan ändern. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: Einzug |
| Auflösung | Scanauflösung. 300 dpi liest kleine Ankreuzfelder, den QR-Code und Handschrift sicherer (empfohlen), 200 dpi ist schneller. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 200 oder 300 dpi; Standard: 300 dpi |
| Farbe | Graustufen genügen für die Auswertung und sind schneller; Farbe nur, wenn der Scanner keine Graustufen kann. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: Graustufen |
| Zeitlimit | Längste Dauer eines Scanauftrags (alle Blätter des Einzugs). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 30–600 s; Standard: 120 s |
| Handschrift mit KI | Liest die Handschrift-Ausschnitte eingelesener Meldezettel mit einem Vision-Modell und füllt leere Formularfelder vor. Vollständig erkannte, vorbefüllte Werte und übernommene Vorschläge werden ausgeblendet; die Protokollnummer wird nie vorgeschlagen. Die Meldestelle prüft alle Formularwerte vor dem Speichern. Modell, Parameter und Ollama-Server: KI-Modell-Verwaltung → Aufgabe „Scan“. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: aus; Abhängig von: Vision-Modell (im KI-Profil gpu qwen3-vl:8b, sonst Standard qwen2.5vl:7b) auf dem Ollama-Server der Aufgabe „Scan“ installiert; ohne KI werden die Ausschnitte nur zum Abtippen angezeigt; Im Betrieb: Läuft im Hintergrund, ein Zettel nach dem anderen. Der Scan hat auf seinem Ollama-Server Vorrang: vor dem Lesen werden Chat- und Analysemodelle entladen, Chat- und Lageanalyse-Anfragen warten, bis alle Scan-Aufträge abgearbeitet sind; danach wird das Vision-Modell entladen und das Chat-Modell bei der nächsten Anfrage neu geladen (einige Sekunden). Wer diese Wartezeit vermeiden will, legt die Aufgabe „Scan“ auf einen zweiten KI-Rechner |
| Verbindung testen | Fragt beim gespeicherten Scanner Modell, Einzug/Glas, Auflösungen und Status ab. Wirkt sofort beim Klick, ohne „Speichern“. | Im Betrieb: Ändert keine Daten, startet keinen Scan; Deaktiviert, wenn keine Adresse gespeichert ist, die Adresse geändert und noch nicht gespeichert wurde oder gerade getestet wird |

## KI & Chatbot

Abschnitte: KI-Modellbenchmark, Chatbot & Worker, Übung, Worker-Intervall, KI-Analyse, KI-Aktionen, KI-Gedächtnis, Geografisches KI-Gedächtnis, Lernen aus Rückmeldungen, Modellverwaltung, Szenariovorlagen, Wissensbasis (RAG), Hybrid-Filter, Websuche, Export und Import.

### KI-Modellbenchmark (optionales Zusatzmodul)

**Zweck:** Verwaltet die Referenzfälle, den Testkatalog und vorhandene Messergebnisse zur fachlichen und technischen Bewertung von KI-Modellen in ESAS.

**Funktionsweise:** Der Abschnitt erscheint nur bei einem serverseitig verfügbaren Zusatzmodul. Standardfälle bleiben unverändert. Administratoren erfassen eigene Fälle, erstellen neue Revisionen und exportieren Laufmesswerte. Frühere Läufe zu Simulationsstart, Simulationsschritten, Hochwasserübung und ScenarioPack bleiben lesbar, lassen sich aber nicht mehr starten: Die Übung rechnet seit 28.12.2026 nach dem Drehbuch und nicht mit dem Sprachmodell. Im PDF bezeichnet TTFT die Zeit bis zum ersten sichtbaren Antwortteil. Bei einer einzigen Gesamtantwort bleibt der Wert offen. Stimmen die gespeicherten Schritte und der Fortschritt nicht überein, bricht der Export ab. Die Laufliste nennt je Lauf Aufgabe, Modell, Zeitpunkt und Status. Jeder Lauf steht in genau einer Zeile. „Alle geplanten nacheinander starten“ führt mehrere Läufe ohne weiteres Zutun hintereinander aus, bei angekreuzten Läufen nur diese. „Starten“, „Ergebnisse“ und „Fachprüfung“ stehen direkt in der Zeile, der vollständige Fehlergrund, Exporte, Prüfpaket, Bewertungsimport, Fehlerwiederholung, Löschen und Kennung unter „Mehr“. Läufe aus einem älteren Katalog erscheinen erst mit „Ältere Läufe anzeigen“. Testkatalog, Meldezettel-Import und eigener Testfall stehen darunter in aufklappbaren Bereichen. „Messplan importieren“ plant mehrere Läufe aus einer JSON-Datei.

**Voraussetzungen:** Das optionale Modul muss eingerichtet sein. Unter KI-Modell-Verwaltung muss der Zugriff auf den Benchmark aktiviert sein. Es ist ausschließlich für Administratoren sichtbar; für Änderungen muss der Master-Key entsperrt sein. Modelle laufen nur nach der Ausführungsfreigabe. Ein Administrator setzt sie mit „Ausführung freigeben“ (Master-Key entsperrt, kein Stab aktiv, kein Demomodus) und nimmt sie nach dem Messfenster mit „Ausführung sperren“ zurück. Die Zeile „Ausführungsfreigabe“ zeigt den Status sowie Zeitpunkt und Urheber der letzten Änderung (ESAS-Benutzer im Adminpanel oder Systembenutzer und Rechner bei install.sh). Ohne Adminpanel-Freigabe (ältere Modulversion) ist das Modulupdate mit --mit-benchmark nötig; bis dahin gilt install.sh enable bzw. disable.

**Einrichtung:** Aufgabenart auswählen, Testauftrag, Prüfkriterium und Referenzdaten erfassen. Meldezettel als ganze Blätter unter „Meldezettel importieren“ einlesen: ZIP-Datei mit dem Ordner scans/ und der Datei solltext.csv (Spalten datei;feld;solltext). Nötig sind ausgefüllte Vordrucke mit Passmarken, am besten Leerformulare aus ESAS. Bei gedruckten Meldungen zählt nur Handschrift in Feldern, die beim Druck leer waren; der Ausdruck darf höchstens 60 Tage alt sein. Für den vollständigen Scan-Katalog sind 50 Feldreferenzen nötig. Einzelne Feld-Ausschnitte lassen sich auch als eigener Fall erfassen: PNG oder JPEG bis 7 MiB und das Feld auswählen, den Solltext manuell prüfen und alle drei Bestätigungen setzen. Bei tatsächlich leeren Feldern den Solltext leer lassen und ebenso bestätigen; damit lässt sich Falschbefüllung messen. Testfall direkt speichern.

**Auswirkungen:** Eigene Fälle werden separat in Modul-Tabellen gespeichert. Eine Bearbeitung legt eine neue Revision an, statt die gespeicherte Definition zu überschreiben. Eine Übernahme für Stabschat oder Zusammenfassung erfordert einen vollständig bewerteten Standardvergleich, Vorschau und ausdrückliche Bestätigung bei gestopptem Chatbot und Worker. Der vorherige Stand bleibt bis zum Rückfall oder zur Deinstallation gesichert. Änderungen an dieser Aufgabe können den Rückfall sperren. Übernommene Werte bleiben bei Deinstallation in ESAS.

**Betriebsabhängigkeiten:** Katalog und Exporte starten keine Modelle. Nur bei separater Ausführungsfreigabe erscheint die Laufsteuerung. Unter „Aufgabe und Umfang“ wählen Sie den Stabschat, die Zusammenfassung, die Lageanalyse, die Lagefragen, die Geo-Suche, den Meldezettel-Scan oder die aktiven eigenen Fälle einer Textaufgabe. Der Kurztest verwendet je zehn Standardfälle. Die Gruppen „Stabschat · mit Wissensbasis“ verwenden denselben Suchweg wie der Chat im Betrieb: aktueller Wissensindex, eingestelltes Embedding-Modell und gleiche Grenzen. Einsatzlage, Meldungen, Einsatz-Memory, Wetter, Pegel und echte Geodaten fließen nicht ein. „Stabschat“ und „Geo-Suche“ messen die Chatbot-Seite (Port 3100), nicht den Lage-Chat in ESAS. Dafür gibt es die Gruppen „Lagefragen · mit Einsatzdaten“ (40 Fragen zu einer erfundenen Übungslage mit 17 offenen Einsatzstellen und 60 Meldungen, aufbereitet wie im Betrieb) und „Lagefragen · mit Wissensbasis“ (die 40 Fragen des Stabschats über Vorlage und Suche des Lage-Chats). Fragen, die ESAS ohne Modell beantwortet, sind nicht enthalten. Beim Planen speichert ESAS einen Fingerabdruck (Embedding-Modell, Zahl der Dokumente und Abschnitte, Prüfsumme, Suchgrenzen) und prüft ihn vor jedem Fall und am Ende. Nach einer Indexierung muss der Lauf neu geplant werden. Das eingestellte Embedding-Modell darf neben dem geprüften Modell geladen sein, jedes andere Modell bricht den Lauf ab. Am Ende wird auch das Embedding-Modell entladen. Die „Geo-Suche“ (bisher „Wissenssuche“) stellt 50 Orts- und Einrichtungsfragen über den Suchweg des Chats an das Chat-Modell. Statt der Geodatenbank dient der fiktive Bestand des Falls, echte Adressen werden nicht gelesen. ESAS prüft die Treffermenge selbst; die Formulierung der Antwort beurteilt die Fachprüfung. „Meldezettel-Scan“ liest alle aktiven Feldreferenzen wie die Handschrifterkennung im Betrieb. Der Vergleich zeigt Zeichen- und Wortfehler, exakt gelesene, falsch befüllte und ausgelassene Felder. Scans und Solltexte bleiben in ESAS, ein Prüfpaket gibt es für diese Läufe nicht. Lageanalyse und Lagefragen erhalten nur den fiktiven Falltext, keine Wetter-, Pegel-, Wissens- oder Einsatzdaten. Auch eigene fiktive Textfälle können Sie über das Prüfpaket bewerten lassen. Geben Sie keine Echtdaten oder Zugangsdaten ein. Mit „Server abrufen“ prüfen Sie die Basis und das Zeitlimit. Wählen Sie unter „Modellserver“ die installierten Modelle für den Vergleich aus. Bei einem Aufgabenwechsel wird die Auswahl geleert. Vergleichen Sie zunächst die Modelle mit dem Basisprofil. Variieren Sie danach bei einem geeigneten Modell unter „Parametervergleich“ genau eine Einstellung. Die Anzeige nennt vor der Planung die maximale Schrittzahl je Wiederholung. Identische Varianten entfallen. Bei der GPU-Automatik bestimmt Ollama die Anzahl der GPU-Layer. Beachten Sie die tatsächlich gemessene Speicherbelegung. Der vollständige Textlauf verwendet alle Standardfälle der gewählten Aufgabe. Die Vorlage und die Modellparameter müssen bei Fortsetzung unverändert sein. Textläufe verwenden vorgegebene Falltexte ohne persönliche Chatverläufe oder operative Schreibzugriffe. Öffnen Sie bei entsperrtem Master-Key „Fachprüfung“ an einem abgeschlossenen Lauf. Vergleichen Sie pro Fall die vertrauliche Modellantwort mit dem Auftrag und den Referenzfakten. Beurteilen Sie Fakten und Kontext getrennt, begründen Sie die Entscheidungen und speichern Sie vor dem Wechsel. Eine neue Revision ersetzt die bisherige Bewertung im Vergleich. Technische Fehler bleiben bestehen. Die Prüfung gibt kein Modell frei. „Fehlerwiederholung planen“ übernimmt fehlgeschlagene Fälle aus einem abgeschlossenen oder fehlgeschlagenen Ursprungslauf. Der neue Lauf erhält eine eigene ID und gilt nicht als vollständiger Modellvergleich. Ändert sich die Auswahl durch eine Fachprüfung vor dem Start, den Plan neu erstellen. Bei älteren Installationen benötigen Sie für die Fachprüfung das Modulupdate mit --mit-benchmark. Vor dem Start darf kein Stab aktiv sein (Normalbetrieb oder beendeter Stab, kein Initialsetup nötig) und der Demomodus muss aus sein; Scan- und Sicherungsaufträge abschließen. Mit „Lauf planen“ die Auswahl prüfen. Mehrere Läufe plant „Messplan importieren“: Datei und Etappe wählen, dann „Etappe planen“. ESAS vergleicht zuerst die Einstellungen mit dem Messplan und sucht alle Modelle; weicht etwas ab, wird nichts geplant. Nennt die Etappe ein Embedding-Modell, stellt ESAS es nach der Rückfrage ein und baut den Wissensindex bei Bedarf neu auf. Erst „Starten“ fordert die exklusive Wartung an. Dabei stoppt ESAS laufende Fetcher-, Chatbot- und Workerprozesse und startet genau diese nach dem Lauf (auch nach Pause, Abbruch oder Fehler) wieder; ein laufender Einmal-Import wird abgewartet. Auf andere laufende Vorgänge, zum Beispiel einen E-Mail-Abruf oder eine Sicherung, wartet der Start ebenfalls und versucht es selbst erneut. Beendet sich ein hängender Vorgang nicht, startet ESAS sich je Lauf höchstens einmal neu und setzt die Läufe danach ohne weitere Eingabe fort. Während einer Sicherung oder eines Scans startet ESAS nie neu. Nach einem solchen Neustart ist der Master-Key wieder gesperrt und der Auto-Import ausgeschaltet. Vor dem ersten Modellaufruf werden alle auf dem Modellserver geladenen Modelle einmal entladen; lädt während des Laufs jemand anderer ein Modell, bricht der Lauf ab. Mit OK im Startdialog bestätigen Sie, dass außer ESAS kein Programm in die Datenbanken schreibt; fremde Datenbanksitzungen prüft ESAS zusätzlich selbst. Ist am Server EINFO_EXTERNAL_WRITERS=1 gesetzt, bleibt der Start gesperrt. Die Ansicht bis zum Abschluss geöffnet lassen. Der Status zeigt den Fortschritt und bei ausreichenden Messwerten die geschätzte Restzeit. „Pausieren“ hält an der nächsten Fallgrenze an. Mit „Fortsetzen“ dieselbe Lauf-ID wählen. „Abbrechen“ beendet den Lauf endgültig. In beiden Fällen die Freigabe abwarten. Während einer exklusiven Wartung werden diese Anfragen nicht zugelassen. Die Wartung wartet auf bereits gestartete Netzwerkscans, Uploads und die zugehörige Handschrifterkennung. Dauert die Verarbeitung zu lange, wird der Wartungsbeginn abgelehnt. Nach Abschluss der Aufträge erneut versuchen.

**Empfehlungen:** Fachlich eindeutige Testaufträge anlegen, Referenzfakten unabhängig prüfen und keinen synthetischen Scan als realen Scan freigeben. Messwerte nur bei vergleichbarer Testmatrix bewerten. CSV und JSON enthalten die Wiederholungsnummer, die Fallrevision und die gemeldete Ollama-Version je Ergebnis; fehlen historische Angaben, bleiben diese leer. Unterschiedliche Revisionen desselben Falls sind nicht vergleichbar. PDF fasst gespeicherte Messergebnisse je Vergleichsgruppe zusammen, ohne Rohantworten. Bei Retrieval ist Recall der Anteil gefundener Referenztreffer, die Präzision der Anteil eindeutiger korrekter Treffer an den tatsächlich gelieferten ersten K Treffern (bei leerer Liste unbekannt); MRR bewertet den Rang des ersten korrekten Treffers. Fehlende, zusätzliche und doppelte Treffer sowie die exakte Treffermenge betreffen hingegen die gesamte Ergebnisliste, auch jenseits von K. Beispiel: Ein richtiger und ein gebietsfremder Treffer können vollen Recall ergeben, die Treffermenge ist trotzdem fehlerhaft. Bei vorgeschriebener exakter Treffermenge zählt eine bestätigte Abweichung als Fehler; fehlende oder widersprüchliche Nachweise erlauben keinen Profilvergleich zur Empfehlung. Nicht gemessene Werte bleiben unbekannt; eine fachliche Prüfung bleibt erforderlich. Mit „Ergebnisse“ öffnen Sie die Tabelle für einen gespeicherten Lauf. Je Aufgabenart sehen Sie die Zahl gespeicherter und geplanter Fälle, Formatquoten für die erste und die letzte Antwort, fachlich bestandene Fälle, gescheiterte und offene Pflichtprüfungen, den Median (p50) und das 95. Perzentil (p95) der Laufzeit. Prozentwerte beziehen sich nur auf beurteilte Fälle. Ein negatives Zeitdelta zeigt einen kleineren Median als bei der Basis. Unter „Versionen“ finden Sie die genauen Modell- und Testrevisionen. Teilstände und abweichende Testmatrizen erlauben keine Empfehlung. Für Textprofile zählen ein höherer Mittelwert oder mehr Fälle mit 3 Punkten. Bei gleicher Qualität entscheidet der niedrigere Median. Jeder Fall muss im Zeitlimit bleiben. Eine 0 bei mindestens 2 Punkten der Basis sperrt die Übernahme. Kurztests und Wiederholungen von Fehlerfällen sind ausgeschlossen. Die Fachprüfung kann manuell oder über „Prüfpaket“ und „Bewertungen importieren“ mit Claude erfolgen. Die Tabelle nennt die Prüferart. Die Systemwerte in Tabelle und Bericht zeigen die höchsten beobachteten Werte des gesamten lokalen Rechners einschließlich anderer Prozesse. CPU und GPU werden in Prozent, belegter RAM und VRAM in Byte angegeben. Bei mehreren NVIDIA-Karten zählt die höchste Auslastung einer Karte und die Summe des gleichzeitig belegten Grafikspeichers. Die Zahl der Stichproben zeigt, wie oft gemessen wurde. Kurze Spitzen können zwischen Messungen liegen. Bei entfernten Modellservern, fehlenden Sensoren oder alten Ergebnissen bleiben unbekannte Werte leer. Eine gemessene Null bleibt sichtbar. Bei mehr als 250 Gruppen CSV/JSON verwenden; die PDF-Zusammenfassung ist keine Modellfreigabe.

**Fehlerbehebung:** Bei fehlender Modulerreichbarkeit ist der Navigationspunkt ausgeblendet. Erscheint eine Meldung zu Master-Lock, Versionskonflikt oder Scan-Freigabe, Voraussetzungen prüfen und Katalog neu laden. Nach einem Prozessabbruch bleiben die Dienste gestoppt und der Stab heruntergefahren. Die Systemadministration prüft den Vorgang im Installationsverzeichnis mit sudo bash modules/ki-benchmark/install.sh inspect. Die Anleitung in modules/ki-benchmark/RECOVERY.md beschreibt die Prüfung von Lauf-ID, Erwerbskennung, Datenstand und Modellbelegung sowie die Freigabe mit recover. Bei unklarem Prüfergebnis bleibt die Sperre bestehen. Keine Sperrzeile von Hand löschen. Bricht Ollama eine Antwort ab, weil das Modell endlos dasselbe Zeichen wiederholt, zählt sie als nicht abgeschlossen; der Lauf geht mit dem nächsten Fall weiter. Bei einem fehlgeschlagenen, abgebrochenen oder schon beim Start abgelehnten Lauf stehen Grund, Code und Handlungshinweis in der Laufsteuerung und in der Laufliste, auch nach einem Neustart. Häufige Codes: EXTERNAL_ACCESS (psql, pgAdmin oder andere Datenbankprogramme schließen), OPEN_REQUESTS (ESAS wartet und startet sich bei Bedarf selbst neu; nur bei Wiederholung den ESAS-Dienst neu starten), TASK_CONFIG_CHANGED und TEMPLATES_CHANGED (Lauf neu planen), MODEL_MISSING (Modell am Server laden), MODEL_LOAD_FAILED (ESAS hat das Modell schon entladen und den Fall einmal wiederholt; Ollama-Protokoll und Grafikspeicher prüfen), TIMEOUT (Timeout der Aufgabe erhöhen), OLLAMA_UNREACHABLE (Ollama-Dienst prüfen). Bei UNKNOWN nennt ESAS nur den Zeitpunkt; Einzelheiten enthält das technische Serverlog (server.log) im Protokolldownload des Adminpanels. Läufe von früher zeigen „Grund nicht erfasst“. „Lauf stammt aus einem älteren Katalog“ bedeutet: Lauf neu planen, den alten bei Bedarf löschen.

**Sicherheit:** Keine vertraulichen Einsatzdaten als Testreferenzen hochladen. Standard-Exporte enthalten keine Modell-Rohantworten. Prüfpakete von Läufen mit Wissensbasis enthalten Auszüge der Wissensbasis; sie sind vertraulich und dürfen nur für die Fachprüfung weitergegeben werden. Die Ausführungsfreigabe können nur Administratoren ändern, Freigeben nur mit entsperrtem Master-Key. ESAS selbst hat kein direktes Schreibrecht auf Freigabe und Protokoll, sondern nur auf eine protokollierende Datenbankfunktion. Jede Freigabe und Sperre wird mit Zeit, Werkzeug und Benutzer in der Config-Datenbank protokolliert. Die Freigabe nach dem Messfenster wieder sperren. Läufe löschen (einzeln oder über die Mehrfachauswahl) nur Administratoren bei entsperrtem Master-Key und nach Rückfrage. Jede Löschung steht mit Benutzer und Zeit im Systemprotokoll. Status, Pause und Abbruch verlängern während des Laufs die Sitzung nicht. Gestartete Läufe gehen nach einer automatischen Abmeldung weiter, solange der Administrator, der sie gestartet hat, seine Rechte behält und die Ausführungsfreigabe besteht.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Profil oder Rückfall prüfen | Zeigt die bisherigen und die vorgesehenen Werte nebeneinander. Ein höherer Mittelwert oder mehr vollständige Antworten zählen. Bei gleicher Qualität entscheidet der niedrigere Median. Alternativ lässt sich die zuvor gesicherte Konfiguration der Aufgabe prüfen. | Deaktiviert, wenn der Master-Key gesperrt ist oder ein anderer Vorgang läuft |
| Profilwechsel bestätigen | Prüfen Sie Modellversion, Zielhardware und Fachbewertung. Erst die zusätzliche Bestätigung speichert die Einstellungen mit Sicherung und Audit. Bei einem Rückfall wird die Sicherung nach erfolgreicher Wiederherstellung verbraucht. Bei zwischenzeitlichen Änderungen die Vorschau neu öffnen. | Deaktiviert, wenn der Master-Key gesperrt ist oder ein anderer Vorgang läuft |
| Fehlerwiederholung planen | Erstellt einen neuen Plan für technische und fachliche Fehler des Ursprungslaufs. Den neuen Plan vor dem getrennten Start prüfen. Die ursprünglichen Ergebnisse bleiben erhalten. | Deaktiviert, wenn der Master-Key gesperrt ist oder ein anderer Vorgang läuft |
| Fachprüfung öffnen oder schließen | Öffnet einen Fall des abgeschlossenen Laufs einschließlich vertraulicher Rohantwort. Nur in geschützter Umgebung öffnen. Vor dem Schließen speichern. | Deaktiviert, wenn eine andere Anfrage bearbeitet wird |
| Vorheriger Fall | Zeigt den vorherigen gespeicherten Testfall dieses Laufs. Ungespeicherte Änderungen nur nach Rückfrage verwerfen. | Deaktiviert, wenn der erste Fall angezeigt oder gerade gespeichert wird |
| Nächster Fall | Zeigt den nächsten Fall im gespeicherten Laufplan. Bei mehreren Modellen oder Wiederholungen kann dieselbe Frage erneut vorkommen. | Deaktiviert, wenn der letzte Fall angezeigt oder gerade gespeichert wird |
| Prüfpaket | Lädt die fiktiven Fälle und Rohantworten eines abgeschlossenen Laufs für Claude als JSON herunter. Verfügbar für Standardläufe und eigene fiktive Textfälle. Nur bei entsperrtem Master-Key verfügbar. Bei Läufen aus einem älteren Katalog und früheren Simulationsläufen wird der Download verweigert. Bei Läufen mit Wissensbasis enthält das Paket je Fall die gefundenen Abschnitte (Quelldatei, Kennung, Text, Bewertung) und den Fingerabdruck. Die Datei nennt im Namen Test und Zeitpunkt und enthält im Block „run“ alle Modelle und KI-Parameter sowie je Fall die gemessenen Zeiten. Für die Auswertung genügt diese eine Datei. | **Achtung:** Pakete mit dem Hinweis „enthält Auszüge der Wissensbasis“ vertraulich behandeln und nicht öffentlich ablegen |
| Bewertungen importieren | Speichert die vollständige JSON-Datei von Claude als neue KI-Fachrevisionen mit dem angemeldeten Administrator. Bei abweichenden Prüfsummen wird nichts gespeichert. Es wird kein Profil übernommen. | Deaktiviert, wenn die manuelle Fachprüfung geöffnet ist oder eine Anfrage läuft |
| Fachliche Qualität | 0 bedeutet falsch, auch bei erfundenen Fakten oder falscher SKKM-Zuständigkeit. 1 bedeutet teilweise richtig mit wesentlichen Lücken, 2 richtig mit kleinen Lücken und 3 richtig und vollständig. | Deaktiviert, wenn gespeichert wird |
| Fakten prüfen | Sind alle erforderlichen Fakten, Zahlen und Bezüge korrekt und vollständig? Unbelegte Ergänzungen und fehlende kritische Informationen mit Nein bewerten. | Deaktiviert, wenn gespeichert wird |
| Kontext beurteilen | Prüfen Sie Zuständigkeiten, zeitlichen Verlauf, örtlichen Bezug und das angezeigte Prüfkriterium. Eine positive Beurteilung ersetzt keine technische Prüfung. | Deaktiviert, wenn gespeichert wird |
| Bewertung begründen | Begründen Sie beide Entscheidungen nachvollziehbar. Keine vertraulichen operativen Inhalte kopieren. | Bereich: 1 bis 1.000 Zeichen; Deaktiviert, wenn gespeichert wird |
| Bewertung als Revision speichern | Speichert beide Bewertungen mit Begründung, Zeit und Prüferkennung. Frühere Revisionen bleiben erhalten. Bei einer zwischenzeitlichen Bewertung den Fall erneut öffnen und vergleichen. | Deaktiviert, wenn eine Entscheidung, eine Änderung oder die Begründung fehlt oder bereits gespeichert wird |
| Laufstatus abrufen | Zeigt den aktuellen und letzten Lauf dieses Serverprozesses. Während der eigenen Wartung verlängert die Abfrage die Sitzung nicht. | Deaktiviert, wenn ein Steuerbefehl noch aussteht |
| Übung pausieren | Fordert eine Pause nach dem gerade bearbeiteten Fall an. Warten Sie auf den Status Pausiert und die Freigabe der Wartung. | Deaktiviert, wenn eine Pause, ein Abbruch oder die Bereinigung bereits läuft |
| Übung abbrechen | Beendet den Lauf nach Bestätigung kontrolliert. Bereits gesicherte Messwerte bleiben erhalten. Abgebrochene Läufe können nicht fortgesetzt werden. | Deaktiviert, wenn der Abbruch oder ein anderer Steuerbefehl läuft |
| Aufgabe und Umfang | Wählen Sie einen Standardlauf für Stabschat, Zusammenfassung, Lageanalyse, Lagefragen, Geo-Suche oder Meldezettel-Scan. Ein Kurztest enthält die ersten zehn Fälle dieser Aufgabe. „Stabschat · mit Wissensbasis“ sucht wie der Chat im Betrieb im aktuellen Wissensindex und übergibt die Fundstellen an das Modell; „Stabschat“ ohne diesen Zusatz misst nur das Modellwissen. „Lagefragen · mit Einsatzdaten“ und „Lagefragen · mit Wissensbasis“ messen den Lage-Chat in ESAS. „Geo-Suche“ prüft Orts- und Einrichtungsfragen (z. B. Krankenhäuser im Einsatzbereich) mit einem fiktiven Bestand; sie durchsucht keine Dokumente der Wissensbasis. „Meldezettel-Scan“ liest alle aktiven Feldreferenzen mit den Bildmodellen und vergleicht sie mit dem Solltext. „Aktive eigene Fälle“ führt alle aktivierten eigenen Testfälle der gewählten Textaufgabe ohne Testkontext aus; Fälle mit Testkontext bleiben bei Textaufgaben unberücksichtigt. Nur fiktive Texte verwenden. Das Prüfpaket enthält die Eingaben und Antworten. Eine Profilübernahme ist für eigene Fälle ausgeschlossen. Bei einem Wechsel wird die Auswahl des Vergleichsmodells zurückgesetzt. | Deaktiviert, wenn die Laufplanung gesperrt ist |
| Server abrufen | Zeigt die konfigurierten Server sowie Modell und Zeitlimit der gewählten Aufgabe. Erst die Serverauswahl liest die installierten Modelle aus. | Deaktiviert, wenn die Laufplanung gesperrt ist |
| Modellserver auswählen | Prüft bis zu 20 installierte Modelle auf dem gewählten Server. Die bisherige Auswahl bleibt beim Serverwechsel erhalten. Keine Downloads oder Modellstarts. | Deaktiviert, wenn die Laufplanung gesperrt ist |
| Vergleichsmodell auswählen | Markieren Sie weitere geeignete Modelle. Angezeigt werden Quantisierung, Dateigröße, Denkmodus und der Anfang des Modell-Digests. Der Lauf prüft die vollständige Modellidentität erneut. | Deaktiviert, wenn das Basismodell vorgegeben, die Planung gesperrt oder die Grenze von 32 Vergleichsmodellen erreicht ist |
| Modelle aktualisieren | Prüft die erste Seite erneut. Bei einem geänderten Modell die bisherige Auswahl entfernen und die neue Version auswählen. | Deaktiviert, wenn die Laufplanung gesperrt ist |
| Weitere Modelle prüfen | Prüft die nächsten 20 Einträge. Ausgewählte Modelle bleiben für die Laufplanung vorgemerkt. | Deaktiviert, wenn die Laufplanung gesperrt ist |
| Vergleichsmodell entfernen | Entfernt nur die Vormerkung aus der Planung. Das Modell bleibt auf dem Server installiert. | Deaktiviert, wenn die Laufplanung gesperrt ist |
| Parametervergleich | Beginnen Sie mit dem Basisprofil. Für die Feinabstimmung genau einen Parameter wählen. Je Modell prüft ESAS die Basis und davon abweichende Werte separat. Auto überlässt Ollama die Zahl der GPU-Layer. Der Denkmodus setzt Modellunterstützung voraus. Die Auswahl ändert keine produktiven Einstellungen. | Deaktiviert, wenn die Laufplanung gesperrt oder Meldezettel-Scan gewählt ist |
| Wiederholungen | Jede Wiederholung umfasst den ausgewählten Fallumfang pro Modell. Die angezeigte Obergrenze berücksichtigt Modelle, Parameterwerte und das Limit von 10.000 Testschritten. Große Pläne können vorher das Speicherlimit erreichen. | Deaktiviert, wenn die Laufplanung gesperrt ist |
| Lauf planen | Prüft die Modellverfügbarkeit und speichert den Laufplan. Erst der getrennte Start fordert die exklusive Wartung an. | Deaktiviert, wenn die Eingaben unvollständig sind, der Master-Key gesperrt ist oder eine Prüfung läuft |
| Starten oder fortsetzen | Fordert nach Bestätigung die exklusive Wartung für den gewählten Laufplan an. Fetcher, Chatbot und Worker werden dafür gestoppt und nach dem Lauf wieder gestartet, geladene Modelle auf dem Modellserver entladen. Mit OK bestätigen Sie zugleich, dass außer ESAS kein Programm in die Datenbanken schreibt. Während der Wartung bleibt der Stabsbetrieb gesperrt. | Deaktiviert, wenn der Master-Key gesperrt ist oder die Statusprüfung noch läuft |
| Nacheinander starten | Startet alle geplanten und pausierten Läufe der Liste automatisch hintereinander, in der Reihenfolge ihrer Planung. Sind Läufe angekreuzt, laufen nur diese. Vor jedem Lauf prüft ESAS Administratorrechte, Freigabe, Master-Key und inaktiven Stab erneut. Eine automatische Abmeldung beendet die Läufe nicht. Wartet beim Start noch ein Vorgang, versucht ESAS es selbst erneut. Endet er nicht, startet ESAS sich einmal neu und setzt die Läufe fort. Fetcher, Chatbot und Worker bleiben bis zum Ende gestoppt. „Pausieren“ oder „Abbrechen“ beendet auch die Warteschlange, die übrigen Läufe bleiben geplant. | Abhängig von: Den automatischen Neustart gibt es nur bei einer Installation als Systemdienst. Danach den Master-Key neu entsperren und den Auto-Import bei Bedarf wieder einschalten. Alle Einstellungen vor dem Planen speichern und bis zum Ende nicht ändern. Läufe, zwischen denen der Index neu aufgebaut wird, einzeln starten; Deaktiviert, wenn der Master-Key gesperrt ist oder die Statusprüfung noch läuft |
| Warteschlange beenden | Erscheint nur zwischen zwei Läufen oder während ein Start wartet. Bei einem einzelnen Lauf heißt die Schaltfläche „Start abbrechen“. Der nächste Lauf startet nicht mehr, alle übrigen bleiben geplant. | Deaktiviert, wenn ein Steuerbefehl gesendet wird |
| Nach einem Fehler fortfahren | Eingeschaltet folgt nach einem fehlgeschlagenen Lauf der nächste. Ausgeschaltet endet die Warteschlange beim ersten Fehler. Bei gesperrtem Master-Key, entzogenen Administratorrechten, aktivem Stab oder offener Wiederherstellung endet sie immer. | Standard: Eingeschaltet; Deaktiviert, wenn der Master-Key gesperrt ist oder die Statusprüfung noch läuft |
| Ausführung freigeben oder sperren | Schaltet die Ausführung von Modellläufen frei bzw. sperrt sie wieder. Freigeben setzt einen entsperrten Master-Key und einen inaktiven Stab ohne Demomodus voraus; Sperren ist immer möglich. Jede Änderung wird mit ESAS-Benutzer und Zeit protokolliert. | Deaktiviert, wenn eine Aktion läuft, ein Lauf aktiv ist oder zum Freigeben der Master-Key gesperrt ist |
| Aktualisieren | Lädt Status, Testfallkatalog und die gespeicherten Benchmarkläufe neu vom Server. Startet keine Modelle. | – |
| Aufgabenart filtern | Filtert Standard- und eigene Fälle nach ausgewählter Aufgabenart, ohne Testdaten zu verändern. | – |
| Standardfälle anzeigen | Klappt den unveränderlichen Standardkatalog mit Testaufträgen und Prüfkriterien auf oder zu. | – |
| Bearbeiten | Übernimmt einen eigenen aktiven Fall in den Entwurf. Beim Speichern wird eine neue Revision angelegt, die bisherige bleibt nachvollziehbar. | Deaktiviert, wenn der Master-Lock aktiv, ein Vorgang aktiv oder der Fall deaktiviert ist |
| Fall aktivieren/deaktivieren | Schaltet die Auswahl des eigenen Testfalls für künftige Läufe um. Vorhandene Revisionen und Ergebnisse werden nicht gelöscht. | Im Betrieb: Wirkt sofort beim Klick, ohne „Speichern“; Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Aufgabenart | Wählt den fachlichen Testbereich und bei Meldezettel-Scan die zusätzliche Bild- und Solltextfreigabe. | – |
| Testgruppe | Ordnet den Fall einer frei wählbaren fachlichen Gruppe für spätere Auswahl und Auswertung zu. | Bereich: maximal 200 Zeichen |
| Testauftrag | Beschreibt die konkrete Aufgabe, die das Modell unter den vorgegebenen Testbedingungen lösen soll. | Bereich: maximal 120.000 Zeichen |
| Prüfkriterium | Beschreibt die fachlich erwartete Antwort und die Bedingungen für die Qualitätsbewertung. | Bereich: maximal 12.000 Zeichen |
| Referenzfakten | Erfasst überprüfbare Soll-Fakten, jeweils eine Zeile pro Fakt. Eine leere Liste ersetzt keine fachliche Bewertung. | – |
| Testkontext | Erfasst optional zusätzliche strukturierte Eingabedaten als JSON-Objekt, beispielsweise verfügbare Rollen und Referenzen. Keine echten personenbezogenen Daten eingeben. | – |
| Pflichtfall | Kennzeichnet einen eigenen Fall als Pflichtfall im Testkatalog und nicht als unverbindliches Beispiel. | – |
| Echter Feld-Ausschnitt | Wählt den datenschutzgeprüften Ausschnitt eines einzelnen Felds aus einem echten Scan. Ganze Blätter über „Meldezettel importieren“ einlesen. Bei einer neuen Revision muss das Bild erneut ausgewählt und bestätigt werden. | Bereich: PNG oder JPEG, maximal 7 MiB |
| Manuell geprüfter Solltext | Erfasst den exakten, unabhängig vom Modell geprüften Inhalt des Scanbilds als Referenz für die OCR-Qualität. Bei einem tatsächlich leeren Feld bleibt der Solltext leer; alle drei Bestätigungen sind weiterhin erforderlich. | – |
| Vorlage solltext.csv | Lädt eine Beispieldatei mit der Kopfzeile datei;feld;solltext. Trennzeichen ist der Strichpunkt. Texte mit Strichpunkt oder Zeilenumbruch in Anführungszeichen setzen. Bei leeren Feldern bleibt der Solltext leer. | – |
| ZIP-Datei mit Meldezetteln | Wählt die ZIP-Datei mit dem Ordner scans/ und der Datei solltext.csv. Je Zeile ein Feld eines Blatts, bei mehrseitigen PDF mit Seitenangabe (stapel.pdf#2). Eine neue Auswahl setzt die Bestätigungen zurück. | Bereich: maximal 200 MB, 60 Dateien und 500 Feldreferenzen; Deaktiviert, wenn der Master-Key gesperrt ist oder ein Vorgang läuft |
| Meldezettel importieren | Wertet die Blätter wie beim Meldezettel-Scan aus und speichert je Zeile den Feld-Ausschnitt mit Solltext als Referenz. Bei einem Fehler wird nichts gespeichert, die Liste nennt die betroffenen Zeilen. Zur Korrektur eines Solltexts dieselben Scans erneut importieren. | Im Betrieb: Wirkt sofort beim Klick, ohne „Speichern“; Deaktiviert, wenn die ZIP-Datei oder eine Bestätigung fehlt, der Master-Key gesperrt ist oder ein Vorgang läuft |
| Feld des Ausschnitts | Legt fest, welches Feld des Meldezettels das Bild zeigt. ESAS verwendet für dieses Feld denselben Leseauftrag wie im Betrieb. | – |
| Echtheit des Scans bestätigt | Bestätigt, dass das Bild aus einem tatsächlichen Scan stammt und kein synthetisch erzeugtes Testbild ist. | – |
| Datenschutz geprüft | Bestätigt, dass der Scan zur Nutzung freigegeben und nötigenfalls anonymisiert wurde. | **Achtung:** Keine unzulässigen personenbezogenen oder vertraulichen Einsatzdaten hochladen |
| Solltext mit Original verglichen | Bestätigt die manuelle Kontrolle des Solltexts (auch eines leeren Solltexts bei tatsächlich leerem Feld) gegen das Originalbild, unabhängig von einer Modellausgabe. | – |
| Testfall oder Revision speichern | Speichert die Eingabe direkt als neuen eigenen Fall oder neue unveränderliche Revision. Die übrige KI-Konfiguration bleibt unverändert. | Im Betrieb: Wirkt sofort beim Klick, ohne „Speichern“; Deaktiviert, wenn der Master-Lock aktiv ist, gespeichert wird oder Pflichtfelder bzw. Scan-Freigaben fehlen |
| Entwurf verwerfen | Leert die lokale Testfalleingabe. Bereits gespeicherte Fälle und frühere Revisionen bleiben unverändert. | – |
| Ältere Läufe anzeigen | Blendet Läufe ein, deren Testfälle nicht mehr dem aktuellen Katalog entsprechen. Ihre Ergebnisse bleiben lesbar. Geplante ältere Läufe lassen sich nicht starten und müssen neu geplant werden. Laufende Läufe sind immer sichtbar. | – |
| Mehr / Weniger | Klappt die weiteren Aktionen des Laufs auf oder zu: Exporte, Prüfpaket, Bewertungen importieren, Fehlerwiederholung, Löschen und die vollständige Kennung. | – |
| Lauf auswählen | Merkt den Lauf für „Auswahl löschen“ und „Auswahl nacheinander starten“ vor. Laufende und wiederherzustellende Läufe lassen sich nicht auswählen. | – |
| Alle auswählen | Wählt alle sichtbaren löschbaren Läufe dieser Liste aus oder ab. Ausgeblendete ältere Läufe sind nicht enthalten. | – |
| Auswahl löschen | Löscht nach Rückfrage die ausgewählten sichtbaren Läufe samt Messwerten, Modellantworten und Fachbewertungen. Jede Löschung wird einzeln geprüft und protokolliert. Nicht löschbare Läufe bleiben mit Begründung erhalten. | Im Betrieb: Wirkt sofort beim Klick, ohne „Speichern“; Deaktiviert, wenn nichts ausgewählt, der Master-Key gesperrt ist oder ein Vorgang läuft; **Achtung:** Gelöschte Läufe lassen sich nur mit einer Datensicherung wiederherstellen |
| Lauf löschen | Löscht nach Rückfrage genau diesen Lauf mit Messwerten, Modellantworten und Fachbewertungen. Bei Bedarf vorher CSV, JSON oder PDF herunterladen. Nicht möglich, solange der Lauf läuft, wiederhergestellt werden muss oder eine geplante Fehlerwiederholung ihn benötigt. Die Löschung wird mit Benutzer und Zeit protokolliert. | Im Betrieb: Wirkt sofort beim Klick, ohne „Speichern“; Deaktiviert, wenn der Master-Key gesperrt ist oder ein Vorgang läuft; **Achtung:** Gelöschte Läufe lassen sich nur mit einer Datensicherung wiederherstellen |
| Ergebnisse | Öffnet oder schließt die Vergleichstabelle eines gespeicherten Laufs. Zum Vergleich dienen je Aufgabe die produktive Basis und die getesteten Kombinationen aus Modell, Server und Profil. Teilstände zeigen offene Fälle ohne Empfehlung. Hat sich die Wissensbasis geändert, erscheint „nicht vergleichbar – Wissensbasis geändert“. Die Modellwahl bleibt unverändert. | Bereich: Abgeschlossene, pausierte, abgebrochene und fehlgeschlagene Läufe mit höchstens 10.000 Schritten und 128 Gruppen; Deaktiviert, wenn Während des Ladens gesperrt. Während eines laufenden Benchmarks oder einer Wiederherstellung nicht verfügbar |
| Voraussetzungen für den Start | Klappt die Bedingungen für einen Modelllauf auf oder zu. Einen kurz blockierten Start versucht ESAS selbst erneut. Lehnt es ihn endgültig ab, steht der Grund mit Handlungshinweis beim geplanten Lauf. | – |
| Testkatalog und eigene Fälle | Klappt Umfang des Standardkatalogs, Standardfälle und gespeicherte eigene Fälle auf oder zu. | – |
| Bereich Meldezettel importieren | Klappt den Import ganzer Meldezettel als Scan-Referenzen auf oder zu. | – |
| Bereich Messplan importieren | Klappt den Import einer Messplan-Datei auf oder zu. Erscheint nur bei freigegebener Ausführung. | – |
| Messplan-Datei | Liest eine JSON-Datei mit Etappen und Läufen. Die Auswahl allein ändert und plant nichts. Nach dem Neuladen der Seite die Datei erneut auswählen. | Bereich: JSON-Datei bis 1 MB; Deaktiviert, wenn die Seite gesperrt ist oder ein Lauf bzw. eine andere Aktion läuft |
| Etappe | Wählt, welche Läufe der Datei geplant werden. Etappen mit verschiedenen Embedding-Modellen nacheinander planen und ausführen. | Deaktiviert, wenn die Seite gesperrt ist oder ein Lauf bzw. eine andere Aktion läuft |
| Etappe planen | Vergleicht die Einstellungen mit dem Messplan und sucht alle Modelle. Weicht etwas ab, wird nichts geplant. Nach der Rückfrage stellt ESAS bei Bedarf das Embedding-Modell um, baut den Wissensindex neu auf und plant die Läufe in der Reihenfolge der Datei. Ein schon geplanter Lauf mit gleichem Test und gleicher Schrittzahl wird übersprungen. Gestartet wird nichts. | Deaktiviert, wenn die Seite gesperrt ist oder ein Lauf bzw. eine andere Aktion läuft; **Achtung:** Ein umgestelltes Embedding-Modell gilt auch für die Wissenssuche im Betrieb. Nach den Messungen das gewünschte Modell wieder einstellen |
| Bereich eigener Testfall | Klappt das Formular für einen eigenen Testfall auf oder zu. „Bearbeiten“ bei einem gespeicherten Fall öffnet es automatisch. | – |
| Versionen | Zeigt den Modell-Digest sowie die gespeicherten Ollama-, Profil-, Fall- und Promptrevisionen der Zeile, bei Läufen mit Wissensbasis auch Umfang und Fingerabdruck des Wissensindex. Fehlende Versionsangaben erschweren den Vergleich. Die Angaben sind schreibgeschützt. | – |
| CSV exportieren | Lädt die vorhandenen skalaren Messwerte und Qualitätskennzeichen für die Tabellenanalyse herunter. Rohantworten und Prompts sind nicht enthalten. | – |
| JSON exportieren | Lädt die vorhandenen skalaren Messwerte, Lauf-ID und Katalogversion im maschinenlesbaren Format herunter; Rohantworten bleiben ausgeschlossen. Der Block „run“ nennt Test, Modelle und alle KI-Parameter, bei fehlgeschlagenen Läufen auch den Grund. | – |
| PDF-Ergebnisbericht | Lädt einen lesbaren Bericht des gespeicherten Laufs mit Vergleichsgruppen, Stichprobenumfängen, Zeit-/Token-Quantilen und vorhandenen Qualitätswerten. Keine Rohantworten, keine Modellfreigabe. Nicht gemessene Werte bleiben unbekannt; Residenzwerte sind keine Hardware-Spitzen. | Bereich: Maximal 250 Vergleichsgruppen; für größere Läufe oder vollständige Einzelwerte CSV/JSON verwenden; Deaktiviert, wenn Bei einem laufenden Benchmark nicht verfügbar |

### Chatbot & Worker

**Zweck:** Zeigt den Zustand von Chatbot und Worker und startet bzw. stoppt beide Dienste.

**Funktionsweise:** Der Chatbot beantwortet Fragen auf Basis der Wissensbasis (RAG) und startet Übungen. Der Worker gibt den Takt der Übung vor: In jedem Takt rechnet ESAS die Lage nach dem Drehbuch des Szenarios weiter und handelt für alle nicht angemeldeten Stabsstellen. Das Sprachmodell beurteilt nur Meldungen, deren Text zu keinem Stichwort des Drehbuchs passt. Fällt es aus, läuft die Übung weiter.

**Voraussetzungen:** KI-Komponenten (Ollama, Modelle) sind bei der Installation optional; ohne sie bleiben die Schaltflächen wirkungslos. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** „Status aktualisieren“, dann Chatbot und bei Bedarf Worker starten. Ein Speichern ist nicht nötig.

**Auswirkungen:** Gestoppte Dienste entlasten GPU/CPU. EINFO ist ohne KI voll funktionsfähig.

**Betriebsabhängigkeiten:** Im Echtbetrieb läuft keine Simulation, höchstens KI-Analysen. Der Worker startet mit der Übung und beendet sich mit ihr. Eine Übung läuft nur, wenn mindestens eine Stabsstelle (LtStb, LtStbStv, S1–S6) angemeldet ist. Meldestelle und Admin allein genügen nicht. Zwei Minuten nach dem Schließen des letzten Browsers steht die Übungszeit und läuft nach der nächsten Anmeldung weiter.

**Empfehlungen:** Chatbot nur starten, wenn Chat oder Analyse gebraucht wird; vor Updates stoppen.

**Fehlerbehebung:** Status „nicht erreichbar“: Dienste per systemd prüfen, Logs herunterladen. Chatbot-Endpunkte werden nur aufgerufen, wenn der Chatbot läuft.

**Sicherheit:** Der Chatbot hat keinen Internetzugang außer der optionalen Websuche im Chat.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Status aktualisieren | Fragt den aktuellen Zustand von Chatbot und Worker ab. | – |
| Chatbot starten | Startet den Chatbot-Dienst (KI-Chat und Simulation). Wirkt sofort beim Klick, ohne „Speichern“. | Abhängig von: KI-Komponenten installiert (optional bei der Installation) |
| Chatbot stoppen | Beendet den Chatbot-Dienst. Wirkt sofort beim Klick, ohne „Speichern“. | Im Betrieb: KI-Chat und Simulation stehen danach nicht mehr zur Verfügung; EINFO selbst läuft ohne KI weiter |
| Worker starten | Startet den Worker, der den Takt der Übung vorgibt. Beim Start einer Übung geschieht das von selbst. Ohne laufende Übung beendet er sich wieder. Wirkt sofort beim Klick, ohne „Speichern“. | – |
| Worker stoppen | Hält den Worker an. Die Übungszeit steht, bis er wieder läuft. Wirkt sofort beim Klick, ohne „Speichern“. | – |

### Übung

**Zweck:** Startet Übungen mit Simulation, hält sie an, setzt sie fort und beendet sie. Die Chatbot-Seite am Server ist dafür nicht mehr nötig.

**Funktionsweise:** Die Anzeige nennt Zustand, Szenario und Übungszeit, darunter stehen die Gefahren des Drehbuchs und die letzten Ereignisse. Zustände: „Läuft“, „Pausiert – keine Stabsstelle angemeldet“, „Angehalten“ und „Beendet“. In jedem Takt rechnet ESAS die Lage nach dem Drehbuch weiter und handelt für alle nicht angemeldeten Stabsstellen.

**Voraussetzungen:** Der Chatbot läuft (Abschnitt „Chatbot & Worker“) und mindestens eine Szenariovorlage enthält ein Drehbuch. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Szenario wählen, „Übung starten“ und die Rückfrage bestätigen. Danach meldet sich mindestens eine Stabsstelle in ESAS an. Ein Speichern ist nicht nötig.

**Auswirkungen:** Die Übung legt Einsatzstellen, Meldungen und Aufgaben im aktuellen Arbeitsbereich an und teilt für unbesetzte Stellen Einheiten zu. „Anhalten“ stoppt die Übungszeit samt allen Fristen. Nach „Beenden“ bleiben alle Einträge der Übung erhalten.

**Betriebsabhängigkeiten:** Im Echtbetrieb läuft keine Simulation, dort keine Übung starten. Eine Übung läuft nur, wenn LtStb, LtStbStv oder S1 bis S6 angemeldet ist. Meldestelle und Admin allein genügen nicht. Zwei Minuten nach dem Schließen des letzten Browsers steht die Übungszeit und läuft nach der nächsten Anmeldung weiter. Angehaltene Übungen überstehen einen Neustart.

**Empfehlungen:** Vor der Übung die Stabsstellen anmelden und die Lage zurücksetzen, damit keine Einträge früherer Übungen stören. Nach der Übung „Beenden“ wählen.

**Fehlerbehebung:** „Chatbot gestoppt“: im Abschnitt „Chatbot & Worker“ starten. „In diesem Arbeitsbereich läuft bereits eine Übung“: diese zuerst beenden. „Szenario ungültig“: Drehbuch unter „Szenariovorlagen“ berichtigen. Bleibt die Übungszeit trotz Anmeldung stehen, den Worker prüfen.

**Sicherheit:** Starten, Anhalten und Beenden verlangt der Server von einem Administrator. Port 3100 muss dafür nicht im Netz freigegeben werden: Die Chatbot-Seite dort hat keine eigene Anmeldung.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Aktualisieren | Lädt den Stand der Übung und die Szenarien neu. Der Stand aktualisiert sich zusätzlich alle 10 Sekunden. | Deaktiviert, wenn gerade ein Befehl läuft |
| Szenario wählen | Szenario für die nächste Übung. Startbar sind nur Szenariovorlagen mit Drehbuch. | Deaktiviert, wenn der Master-Lock aktiv ist oder gerade ein Befehl läuft |
| Übung starten | Startet nach einer Rückfrage eine neue Übung mit dem gewählten Szenario. Den Worker startet ESAS dabei selbst. Wirkt sofort beim Klick, ohne „Speichern“. | Abhängig von: Chatbot läuft, Szenario gewählt; Im Betrieb: Der erste Schritt folgt, sobald eine Stabsstelle angemeldet ist; Deaktiviert, wenn der Master-Lock aktiv ist, kein Szenario gewählt ist oder der Chatbot nicht läuft; **Achtung:** Die Übung schreibt in den aktuellen Arbeitsbereich. Nicht während eines echten Einsatzes starten |
| Übung anhalten | Hält die Übungszeit samt allen Fristen an. Der Stand bleibt auch bei einem Neustart erhalten. Wirkt sofort beim Klick, ohne „Speichern“. | Deaktiviert, wenn der Master-Lock aktiv ist oder gerade ein Befehl läuft |
| Übung fortsetzen | Setzt die angehaltene Übung an derselben Stelle fort. Wirkt sofort beim Klick, ohne „Speichern“. | Deaktiviert, wenn der Master-Lock aktiv ist oder gerade ein Befehl läuft |
| Übung beenden | Beendet die Übung nach einer Rückfrage endgültig. Einsatzstellen, Meldungen und Aufgaben der Übung bleiben erhalten. Wirkt sofort beim Klick, ohne „Speichern“. | Deaktiviert, wenn der Master-Lock aktiv ist oder gerade ein Befehl läuft; **Achtung:** Eine beendete Übung lässt sich nicht fortsetzen |

### Worker-Intervall

**Zweck:** Legt den Takt der Übung fest, wenn das Szenario keinen eigenen vorgibt.

**Funktionsweise:** In jedem Takt rückt die Übung um die Schrittweite des Szenarios vor. Gibt die Szenariovorlage unter „simulation.llm_interval_minutes“ einen Takt vor, gilt dieser. Wartet die Übung auf eine Anmeldung, sieht der Worker alle 15 Sekunden nach.

**Voraussetzungen:** Worker installiert. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Ein kürzerer Takt lässt die Übungszeit schneller vergehen als die Uhr. Die Fristen des Drehbuchs zählen in Übungsminuten.

**Betriebsabhängigkeiten:** Nur bei Übungen wirksam. Im Normalbetrieb, bei aktivem Stab ohne Übung und nach Stabsende hat der Wert keine Wirkung.

**Empfehlungen:** Takt und Schrittweite gleich lang wählen, dann entspricht die Übungszeit der Uhrzeit. Die mitgelieferten Szenarien sind so eingestellt.

**Fehlerbehebung:** Erscheint beim Speichern ein Fehler, nennt die Fußzeile den Abschnitt und die Ursache (z. B. ungültiger Wert, fehlende Berechtigung, Master-Lock). Wert korrigieren und erneut speichern; bei Serverfehlern unter „Wartung“ die Logfiles herunterladen.

**Sicherheit:** Bei sehr kurzen Takten bleibt dem Stab weniger Zeit, als das Szenario vorsieht.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Worker-Intervall | Takt der Übung für Szenarien ohne eigenen Takt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: ≥ 5 Sekunden |

### KI-Analyse

**Zweck:** Steuert die automatische KI-Lageanalyse aus Meldungen, Board und Wetter.

**Funktionsweise:** Im Intervall erstellt die KI eine Situationsanalyse; optional mit Wissensbasis (SOPs, Richtlinien). Ohne Intervall nur auf Anforderung.

**Voraussetzungen:** Chatbot läuft. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Analysen erscheinen in der Situationsanalyse der berechtigten Rollen; GPU-Last steigt.

**Betriebsabhängigkeiten:** Die Analyse läuft auch ohne aktive Übung, sobald sie aktiviert ist; nach Initialsetup werden Simulationsreste entfernt, damit reale Einsätze nicht als altes Szenario gedeutet werden.

**Empfehlungen:** Intervall 10–30 Minuten; RAG einschalten, wenn Richtlinien hinterlegt sind.

**Fehlerbehebung:** Keine Analyse: Chatbot-Status, Modellverwaltung und Logs prüfen.

**Sicherheit:** Analyseergebnisse sind Entscheidungshilfen, keine Entscheidungen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| KI-Analyse aktivieren | Lässt die KI Meldungen und Lage regelmäßig auswerten (Situationsanalyse). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Im Betrieb: Belastet GPU/CPU des Stabsservers |
| RAG einbeziehen | Bezieht die Wissensbasis (SOPs, Richtlinien) in die Analyse ein. | – |
| Analyse-Intervall | Abstand zwischen zwei automatischen Analysen. 0 = nur manuell. | Bereich: ≥ 0 Minuten |

### KI-Aktionen

**Zweck:** Freigabe bestätigungspflichtiger Änderungen aus dem KI-Chat.

**Funktionsweise:** Ein globaler Schalter und eine Matrix pro Rolle erlauben ausgewählte Aktionen. Ohne Freigabe und bestehende Bearbeitungsrechte bleiben Datenänderungen gesperrt.

**Voraussetzungen:** Entsperrter Master und Administratorrechte. Der Chatbot muss für die Planung erreichbar sein.

**Einrichtung:** Globale Freigabe und gewünschte Aktionen je Rolle auswählen und speichern. Der Benutzer sieht vor jeder Änderung eine Vorschau und muss diese ausdrücklich bestätigen.

**Auswirkungen:** Bestätigte Änderungen verwenden dieselben operativen Services und Historien wie manuelle Änderungen. Eine erneute Bestätigung führt nicht zu einer zweiten Änderung.

**Betriebsabhängigkeiten:** Vorschläge sind zehn Minuten gültig. Entzogene Rechte, ein gewechselter Arbeitsbereich oder geänderte Zieldaten verhindern die Ausführung.

**Empfehlungen:** Nur die tatsächlich benötigten Aktionen freigeben. Änderungen aufmerksam prüfen.

**Fehlerbehebung:** Bei abgelaufenem oder veraltetem Vorschlag eine neue Planung anfordern; bei fehlender Freigabe die Rolle und den Master-Lock kontrollieren.

**Sicherheit:** Keine freie SQL-Ausführung, keine Erhöhung bestehender Rechte. Auch doppelte Bestätigung führt nur zu einer Änderung.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| KI-Aktionen aktivieren | Erlaubt der KI, bestätigungspflichtige Vorschläge vorzubereiten. Deaktiviert sind keine Ausführungen möglich. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Aktionshistorie laden | Lädt bis zu 100 bestätigte oder verworfene KI-Aktionen mit Benutzer, Rolle, Zeitpunkt und Aktionsart. Inhalte privater Wissenseinträge werden hier nicht angezeigt. | – |
| Aktion für Stabsrolle freigeben | Zusätzliche Freigabe für genau diese Rolle und Aktion; bestehende Anwendungsrechte, Master-Lock, Arbeitsbereich und Revision werden bei Bestätigung erneut geprüft. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |

### KI-Gedächtnis

**Zweck:** Dauerhaftes, menschlich bestätigtes Wissen verwalten, ohne das Sprachmodell neu zu trainieren.

**Funktionsweise:** Einträge je Benutzer, Rolle, Einsatz oder systemweit suchen, anlegen, korrigieren, verifizieren und vergessen. Der Gültigkeitsbereich bestimmt die Sichtbarkeit in den KI-Kontexten.

**Voraussetzungen:** Administratorrechte und entsperrter Master; für einsatzbezogene Änderungen ein gültiger Arbeitsbereich.

**Einrichtung:** Thema, Information und Bereich wählen; optional ein Ablaufdatum setzen. Fachlich bereits geprüfte Informationen bei Bedarf nachträglich verifizieren.

**Auswirkungen:** Änderungen werden sofort in der Core-Datenbank gespeichert. Abgelaufenes oder vergessenes Wissen wird nicht mehr verwendet; die Änderungshistorie bleibt erhalten.

**Betriebsabhängigkeiten:** Dauerhafte Einträge überstehen Initialsetup und Datenbanksicherung. Einsatzwissen wird mit dem operativen Audit archiviert.

**Empfehlungen:** Konkrete, überprüfbare Aussagen und eindeutige Themen verwenden. Unsichere Angaben nicht verifizieren.

**Fehlerbehebung:** Bei widersprüchlichem Inhalt zu einem bestehenden Thema den vorhandenen Eintrag gezielt korrigieren.

**Sicherheit:** Nur berechtigte Nutzer und Rollen erhalten passende Informationen; private Einträge gelangen nicht in die rollenübergreifende Lageanalyse.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Suchtext | Durchsucht Thema und Inhalt vorhandener Wissenseinträge. | – |
| Gültigkeitsbereich filtern | Beschränkt die Anzeige auf Benutzer-, Rollen-, Einsatz- oder systemweites Wissen. | – |
| Suchen | Lädt die Einträge für den gewählten Filter erneut. | – |
| Neuer Eintrag | Leert das Formular für einen neuen Wissenseintrag; bestehende Informationen bleiben erhalten. | – |
| Wissenseintrag auswählen | Öffnet Inhalt, Quelle, Gültigkeit und Verifizierungsstatus zur Bearbeitung. | – |
| Gültigkeitsbereich | Bestimmt, in welchen Gesprächen oder Analysen der Inhalt berücksichtigt werden darf. Nach Speicherung unveränderlich. | – |
| Benutzer oder Rolle | Ordnet den Eintrag einem bestehenden Benutzerkonto oder einer Stabsrolle zu. | – |
| Thema | Eindeutige Bezeichnung innerhalb des Gültigkeitsbereichs, maximal 300 Zeichen. | – |
| Information | Ausdrücklich bestätigter Inhalt; KI-Vermutungen nicht als Tatsachen eintragen. | – |
| Gültig bis | Optionales Ablaufdatum, danach wird der Eintrag nicht mehr in KI-Kontexte übernommen. | – |
| Fachlich verifiziert | Kennzeichnung, dass die Information fachlich geprüft wurde; keine automatische Verifizierung. | – |
| Wissen speichern | Speichert die Änderung direkt, mit neuer Revision und Historie. Keine operative Aktion. | – |
| Wissen vergessen | Entfernt den Eintrag nach Bestätigung aus zukünftigen KI-Kontexten; die Änderungshistorie bleibt erhalten. | – |
| Änderungshistorie | Zeigt die gespeicherten Inhalte und den Akteur je Revision. Nur für Administratoren. | – |

### Geografisches KI-Gedächtnis

**Zweck:** Bestätigte lokale Ortsinformationen verwalten.

**Funktionsweise:** Informationen, Adressen und WGS84-Koordinaten in lokalen Geo-Tabellen speichern, korrigieren, verifizieren und vergessen; amtliche Daten bleiben unverändert.

**Voraussetzungen:** Administratorrechte, entsperrter Master, erreichbare Geo-Datenbank und gültige Koordinaten.

**Einrichtung:** Thema, bestätigte Information, Adresse und Koordinaten eingeben; bei Bedarf Gültigkeit und fachliche Verifizierung setzen.

**Auswirkungen:** Passende Informationen werden räumlich eingeschränkt für KI-Lageanalysen verwendet; die Änderungshistorie bleibt erhalten.

**Betriebsabhängigkeiten:** Die dauerhaften Daten bleiben bei Initialsetup erhalten und sind Teil der manuellen vollständigen Geo-Sicherung.

**Empfehlungen:** Koordinaten vor dem Speichern prüfen und keine unbestätigten Vermutungen als Fakten eintragen.

**Fehlerbehebung:** Bei widersprüchlichem Thema oder ungültiger Position den vorhandenen Eintrag auswählen und korrigieren.

**Sicherheit:** Nur freigegebene, kontrollierte Datenbankfunktionen verändern lokale Geo-Einträge; amtliche Tabellen werden nicht verändert.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Suchtext | Durchsucht Thema, Information und Adresse geografischer Wissenseinträge. | – |
| Geo-Wissen suchen | Lädt die geografischen Wissenseinträge passend zum Suchtext. | – |
| Neuer Geo-Eintrag | Leert das Formular für einen neuen Eintrag, ohne bestehende Daten zu verändern. | – |
| Geo-Eintrag auswählen | Öffnet den gewählten Eintrag mit Adresse, Koordinaten, Gültigkeit und Verifizierungsstatus. | – |
| Thema | Bezeichnet den Ort oder die Information eindeutig, maximal 300 Zeichen. | – |
| Information | Bestätigte Information zum Ort, maximal 4000 Zeichen; keine KI-Vermutungen übernehmen. | – |
| Adresse | Optionale lokale Anschrift oder Ortsbezeichnung; amtliche Daten bleiben unverändert. | – |
| Breitengrad | WGS84-Breitengrad zwischen -90 und 90 Grad, zusammen mit dem Längengrad. | – |
| Längengrad | WGS84-Längengrad zwischen -180 und 180 Grad, zusammen mit dem Breitengrad. | – |
| Gültig bis | Optionales Ablaufdatum; danach nicht mehr in KI-Analysen verwenden. | – |
| Fachlich verifiziert | Nur nach fachlicher Prüfung aktivieren; keine automatische Verifizierung. | – |
| Geo-Wissen speichern | Speichert die Änderung in der lokalen Geo-Datenbank mit unveränderlicher Revision. | – |
| Geo-Wissen vergessen | Entfernt den Eintrag nach Bestätigung aus künftigen Kontexten; Historie bleibt erhalten. | – |
| Geo-Historie laden | Zeigt die gespeicherten Änderungen mit Zeitpunkt, Akteur und Inhalt. | – |

### Lernen aus Rückmeldungen

**Zweck:** Fachliche Rückmeldungen zu KI-Handlungsvorschlägen speichern und bei ähnlichen Einsätzen berücksichtigen.

**Funktionsweise:** Positive und negative Bewertungen sowie Korrekturen werden dauerhaft gespeichert. Optionales Lernen berücksichtigt nur passende Einsatztypen, Rollen und Erfahrungen der letzten 180 Tage.

**Voraussetzungen:** Administratorrechte, entsperrter Master und eine funktionierende KI-Lageanalyse. Für Lernen aus früheren Einsätzen muss der Einsatztyp gefüllt sein.

**Einrichtung:** Automatisches Lernen nach Bedarf aktivieren und in der Kopfleiste speichern. Bewertungen nach Titel oder Stabsrolle filtern und ungeeignete Einträge entfernen.

**Auswirkungen:** Die KI erhält Erfahrungsbeispiele, keine bestätigten Tatsachen. Wiederholt ungeeignete Vorschläge werden nur bei vergleichbaren Einsatztypen als negative Erfahrung berücksichtigt.

**Betriebsabhängigkeiten:** Aktuelle Bewertungen bleiben unabhängig vom Lernschalter gespeichert. Initialsetup erhält Erfahrungen für zukünftige Einsätze; veraltete Einträge werden nicht mehr als Lernbeispiele genutzt.

**Empfehlungen:** Negative Bewertungen möglichst begründen, hilfreiche Vorschläge bei Bedarf fachlich korrigieren.

**Fehlerbehebung:** Wenn kein Lernkontext vorhanden ist, Einsatztyp, Lernschalter und vorhandene Bewertungen prüfen.

**Sicherheit:** Fachliche Sicherheitsregeln und SOPs haben immer Vorrang. Positive Bewertungen machen KI-generierte Inhalte nicht zu verifizierten Fakten.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Automatisches Lernen | Erlaubt die Berücksichtigung vergangener Bewertungen desselben Einsatztyps bis zu 180 Tage. Aktuelle Bewertungen werden auch bei deaktiviertem Lernen gespeichert. | – |
| Bewertungen suchen | Filtert die gespeicherten Bewertungen nach Titel oder Begründung. | – |
| Stabsrolle filtern | Zeigt Bewertungen für die gewählte Rolle oder alle Stabsrollen. | – |
| Bewertungen laden | Lädt die gespeicherten Bewertungen und Lernstatistiken. | – |
| Bewertung entfernen | Schließt diese Bewertung nach Bestätigung von zukünftigen Vorschlägen aus; der Zeitpunkt und der entfernde Administrator bleiben gespeichert. | – |

### KI-Modell-Verwaltung

**Zweck:** Ordnet jeder KI-Aufgabe (Chat, Analyse, Simulation, Scan …) den Ollama-Server, das Modell sowie Generierungs- und RAG-Parameter zu und erlaubt Tests. Die Aufgabe „Scan“ liest Handschrift auf eingescannten Meldezetteln und braucht ein Vision-Modell (z. B. qwen3-vl:8b oder qwen2.5vl:7b). Vor der Bildübertragung prüft ESAS Modellverfügbarkeit und gemeldete Vision-Fähigkeit. Bei fehlendem oder ungeeignetem Modell auf dem gewählten Server ein installiertes Vision-Modell auswählen, speichern und die KI im Scan-Eingang erneut starten. Denkende Vision-Modelle (z. B. qwen3-vl) werden ohne Denkphase aufgerufen, solange der Denkmodus der Aufgabe „Scan“ aus ist; große Ausschnitte (Informationsfeld) für die KI auf höchstens 1024 Pixel verkleinert – das verhindert Zeitüberschreitungen.

**Funktionsweise:** Zeigt GPU-/Systemstatus, die Ollama-Server (lokal und weitere Rechner), installierte Modelle je Server, je Aufgabe Server, Modell, Temperature, Tokens, Kontextgröße, GPU-Schichten, Denkmodus und RAG-Grenzen sowie Prompt-Templates. Bei „Situation-Question“ und „Analysis“ begrenzt „Einsatzdaten: maximale Zeichen“, wie viele Einsatzdaten das Modell bekommt. Reicht die Context Size nicht, kürzt ESAS zuerst die Wissensbasis, dann den ältesten Gesprächsverlauf und zuletzt die Einsatzdaten. Mit „Denkmodus“ überlegt ein dafür geeignetes Modell vor der Antwort; er ist bei allen Aufgaben standardmäßig aus. Die Embeddings (RAG) haben eine eigene Serverauswahl. Ein Testdialog sendet Probeanfragen an den Server der gewählten Aufgabe.

**Voraussetzungen:** Ollama mit Modellen installiert, Chatbot läuft. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Weitere Ollama-Rechner unter „Ollama-Server“ anlegen, speichern und mit „Verbindung testen“ prüfen. Dann Aufgabe aufklappen, Server und Modell wählen, Werte ändern, testen, speichern.

**Auswirkungen:** Modelländerungen wirken auf künftige KI-Anfragen der Aufgabe. Beim installierten Zusatzmodul sperrt „Benchmark deaktivieren“ den Zugriff auf Katalog und Ergebnisse für alle Administratoren. Gespeicherte Daten bleiben erhalten. „Benchmark aktivieren“ gibt den Zugriff wieder frei. Beide Aktionen erfordern einen entsperrten Master-Key und starten keinen Modelllauf. Für die vollständige Entfernung ist die separate Deinstallation gemäß Installationshandbuch nötig.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Auf dem Stabsserver (RTX 4070, 8 GB VRAM) für alle Textaufgaben dasselbe Modell und dieselbe Kontextgröße verwenden und „Num GPU“ leer lassen: Bei abweichenden Werten lädt Ollama das Modell bei jedem Aufgabenwechsel neu. Diese Einstellung setzt der Installer mit dem KI-Profil gpu. „Analysis“ braucht eine Context Size von 16 384, sonst bleiben neben der Vorlage nur die wichtigsten Einsatzdaten. Simulation mit niedriger Temperature. Den Denkmodus höchstens für Chat oder Situation-Question einschalten und vorher testen. Konkurrieren Aufgaben um die Grafikkarte (z. B. Chat und Lageanalyse im Einsatz), eine davon auf einen zweiten KI-Rechner im selben Netz legen.

**Fehlerbehebung:** Zeitüberschreitung: Timeout erhöhen oder kleineres Modell; VRAM-Mangel: „Num GPU“ leeren oder Kontextgröße verringern; „im Denkmodus keine Antwort geliefert“: Max Tokens erhöhen oder Denkmodus ausschalten; „Modell ungültig“ beim Test oder fehlende Antworten: prüfen, ob das Modell auf dem Server der Aufgabe installiert ist; Server nicht erreichbar: „Verbindung testen“, Firewall und OLLAMA_HOST am KI-Rechner prüfen.

**Sicherheit:** Prompt-Templates steuern das Verhalten der KI – Änderungen dokumentieren. Ollama hat keine Anmeldung und Anfragen enthalten Einsatzdaten: externe Ollama-Server nur im eigenen Netz betreiben und den Port per Firewall nur für den Stabsserver freigeben.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Benchmark aktivieren oder deaktivieren | Sperrt oder öffnet den Katalog und die Ergebnisse für alle Administratoren. Gespeicherte Fälle und Ergebnisse bleiben erhalten. Nicht gespeicherte Entwürfe vor dem Deaktivieren sichern. Dieser Schalter startet keinen Modelllauf und ändert die produktiven Modelle nicht. | Deaktiviert, wenn der Master-Key gesperrt, die Prüfung noch offen oder eine Änderung in Arbeit ist |
| System-Status aktualisieren | Liest GPU-/CPU-Auslastung und geladene Modelle neu ein. | – |
| Aktualisierungsintervall | Wie oft die Auslastungsgrafik aktualisiert wird. | – |
| Zeitraum | Angezeigter Zeitraum der Auslastungsgrafik. | – |
| Verlauf löschen | Leert die Auslastungsgrafik (nur Anzeige). | – |
| Globales Modell | Optional: ein Modell für alle Aufgaben erzwingen. Leer = je Aufgabe eingestelltes Modell. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Aufgabe aufklappen | Zeigt die Modelleinstellungen der KI-Aufgabe (Chat, Analyse, Simulation …). | – |
| Modell | Ollama-Modell dieser Aufgabe, z. B. einfo-balanced. Das Modell muss auf dem gewählten Ollama-Server installiert sein. | – |
| Ollama-Server der Aufgabe | Rechner, auf dem Ollama diese Aufgabe ausführt. „Lokal“ = Ollama dieses Servers; weitere Server werden unter „Ollama-Server“ angelegt. So lassen sich z. B. Chat und Lageanalyse auf getrennte Grafikkarten verteilen. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: Lokal; Abhängig von: Das Modell der Aufgabe muss auf dem gewählten Server installiert sein (Liste „Verfügbare Ollama-Modelle“, Server umschalten); Im Betrieb: Wirkt ab der nächsten KI-Anfrage der Aufgabe, auch während laufender Stabsarbeit oder Simulation. Ist der Server nicht erreichbar, schlägt die Aufgabe mit einer Fehlermeldung fehl – es wird nicht automatisch auf „Lokal“ umgeschaltet |
| Bezeichnung des Servers | Name, unter dem der Server in den Auswahllisten erscheint, z. B. „KI-Rechner 2“. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–80 Zeichen |
| Adresse des Servers | Adresse der Ollama-Schnittstelle, z. B. http://192.168.1.20:11434. Nur http(s), ohne Benutzername/Passwort. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: http(s)://host:port; **Achtung:** Ollama hat keine Anmeldung: Den Port am KI-Rechner per Firewall nur für diesen Server freigeben. Der Rechner sollte im selben Netz wie dieser Server stehen, damit die KI auch ohne Internet funktioniert |
| Verbindung testen | Fragt die installierten Modelle des Servers ab und zeigt Erreichbarkeit, Anzahl der Modelle und Antwortzeit. Wirkt sofort beim Klick, ohne „Speichern“. | Im Betrieb: Ändert keine Daten; Deaktiviert, wenn der Chatbot gestoppt ist, der Server noch nicht gespeichert bzw. seine Adresse geändert wurde oder gerade getestet wird |
| Server entfernen | Entfernt den Server aus der Liste. Aufgaben und Embeddings, die ihn verwenden, werden im Entwurf auf „Lokal“ zurückgestellt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Im Betrieb: Nach dem Speichern laufen die betroffenen Aufgaben auf dem lokalen Ollama |
| Server hinzufügen | Legt einen weiteren Ollama-Server an (Bezeichnung und Adresse eintragen). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: höchstens 20 Server; Deaktiviert, wenn bereits 20 Server angelegt sind |
| Embeddings (RAG) auf | Server, der die Embeddings für Knowledge-Basis, Gedächtnis und Websuche berechnet. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: Lokal; Abhängig von: Das unter „Knowledge-Basis (RAG)“ gewählte Embedding-Modell muss auf dem gewählten Server installiert sein; Im Betrieb: Wirkt nach spätestens 10 Sekunden auf alle neuen Embeddings |
| Server der Modellliste | Zeigt die installierten Modelle des gewählten Servers. Nur gespeicherte Server sind wählbar. | Im Betrieb: Ändert keine Daten; Deaktiviert, wenn der Chatbot gestoppt ist |
| Temperature | Zufälligkeit der Antworten. Niedrig = reproduzierbar (für JSON/Simulation ca. 0,05). | Bereich: 0–2 |
| Max Tokens | Längste Antwort in Tokens. | Bereich: 100–8000 |
| Timeout | Maximale Antwortzeit. | Bereich: 10 000–600 000 ms |
| Num GPU (Layers) | Anzahl Modellschichten auf der GPU. Leer = automatisch (empfohlen): Ollama verteilt das Modell selbst auf GPU und RAM. Zu hoch → Speicherüberlauf auf 8 GB VRAM. | Bereich: 0–99 |
| Context Size | Kontextfenster in Tokens. Größer = mehr Kontext, aber mehr VRAM. Nutzen mehrere Aufgaben dasselbe Modell, überall denselben Wert eintragen – sonst lädt Ollama das Modell bei jedem Aufgabenwechsel neu. | Bereich: 512–32768 |
| Top P | Nucleus-Sampling-Grenze. | Bereich: 0–1 |
| Top K | Anzahl der berücksichtigten wahrscheinlichsten Tokens. | Bereich: 1–100 |
| Repeat Penalty | Bestraft Wiederholungen. | Bereich: 1–2 |
| Denkmodus | Das Modell überlegt zuerst und antwortet danach. Das kann bei schwierigen Fragen helfen, dauert aber deutlich länger. Im Chat erscheint nur die Antwort, nicht der Denktext. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: aus; Abhängig von: Das Modell muss den Denkmodus beherrschen (z. B. gemma4, qwen3, qwen3-vl). Andere Modelle arbeiten unverändert ohne ihn; Im Betrieb: Wirkt ab der nächsten KI-Anfrage der Aufgabe. Hilfsanfragen (Entscheidung über die Websuche, Namen zu Web-Adressen, JSON-Reparatur, Änderungsvorschläge) laufen immer ohne Denkmodus; **Achtung:** Der Denktext zählt zu Max Tokens. Reichen sie nicht, kommt statt der Antwort eine Fehlermeldung – dann Max Tokens und Timeout erhöhen. Für Start, Operations, Analysis und Scan nicht empfohlen |
| BBOX-Filter | Beschränkt Adress-/Geotreffer auf das Einsatzgebiet (Bounding Box). | – |
| BBOX-Filter-Modus | Nur wenn eine BBOX in der Anfrage gesetzt ist oder automatisch aus dem Szenario. | – |
| BBOX-Dokumenttypen | Für welche Dokumenttypen der BBOX-Filter gilt. | – |
| RAG auf Standard | Setzt die RAG-Grenzen dieser Aufgabe auf die Standardwerte. | – |
| RAG aktiviert | Bezieht die Wissensbasis in diese Aufgabe ein. | – |
| Knowledge TopK | Anzahl Treffer aus der Wissensbasis. | Bereich: 0–100 |
| Knowledge MaxChars | Zeichenlimit für Wissensbasis-Kontext. | Bereich: 0–50 000 |
| Knowledge Score Threshold | Mindestähnlichkeit für Treffer. | Bereich: 0–1 |
| Session TopK | Anzahl Treffer aus dem Sitzungsgedächtnis. | Bereich: 0–100 |
| Session MaxChars | Zeichenlimit für Sitzungskontext. | Bereich: 0–50 000 |
| Einsatzdaten: maximale Zeichen | So viele Zeichen Einsatzdaten bekommt das Modell höchstens. Passt nicht alles hinein, stehen passende Einträge ausführlich und der Rest kurz im Prompt. Reicht die Context Size nicht, kürzt ESAS zuerst die Wissensbasis und den ältesten Verlauf. | Bereich: 2 500–30 000, Standard 12 000 (Lage-Chat) und 10 000 (Lageanalyse) |
| Disaster Summary MaxLength | Höchstlänge der Lagezusammenfassung im Prompt. | Bereich: 0–50 000 |
| Total MaxChars | Sicherheitsdeckel für den gesamten Kontext. | Bereich: 0–50 000 |
| Modell testen | Öffnet den Testdialog mit dem eingetragenen Modell. | Deaktiviert, wenn der Chatbot nicht läuft |
| Installiertes Modell testen | Öffnet den Testdialog für dieses Modell. | – |
| Test schließen | Schließt den Testdialog. | – |
| Task-Typ | Welche Aufgabe simuliert wird (Chat, Situationsfrage …). | – |
| Testfrage | Frage, die an das Modell gesendet wird. | – |
| Test starten | Sendet die Testfrage und zeigt Antwort, Zeit und Debug-Informationen. | – |
| Prompts bearbeiten | Zeigt System- und User-Prompt zum Anpassen vor dem Senden (nur für diesen Test). | – |
| Prompts zurücksetzen | Verwirft die angepassten Test-Prompts. | – |
| System-Prompt | System-Prompt für diesen Test. | – |
| User-Prompt | User-Prompt für diesen Test. | – |
| Debug-Info | Technische Details der Testanfrage. | – |
| RAW Request | Unveränderte Anfrage an die Ollama-API. | – |
| RAW Response | Unveränderte Antwort der Ollama-API. | – |
| Templates laden | Lädt die Prompt-Templates des Chatbots. Fehlt einer angepassten Chat-Vorlage die Regel, Quellen nur bei Fundstellen zu nennen, oder lässt sie das Modell selbst „keine Fundstelle“ schreiben, erscheint darüber ein Hinweis mit der aktuellen Regel. Dasselbe gilt für eine angepasste Vorlage des Lage-Chats, der Regeln fehlen oder die noch Beispielnummern wie „Meldung 11, 10:20“ enthält: Das Modell kann sie als Fundstelle ausgeben. Auch eine angepasste Vorlage der Lageanalyse mit den früheren Beispielen (z. B. „Siedlung Glanhofen“) oder mit Vorschlägen „für JEDE Stabsrolle“ löst den Hinweis aus. | – |
| Template auswählen | Template zum Ansehen und Bearbeiten. | – |
| Template-Inhalt | Inhalt des Prompt-Templates. | **Achtung:** Änderungen wirken auf alle künftigen KI-Anfragen dieser Aufgabe |
| Neu laden | Lädt Modelle und Aufgabenkonfiguration neu. | – |
| RAG: maximale Trefferzahl | RAG: maximale Trefferzahl. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–100; Standard: 5; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| RAG: maximale Kontextzeichen | RAG: maximale Kontextzeichen. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 100–100000; Standard: 2500; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| RAG: Mindestähnlichkeit | RAG: Mindestähnlichkeit. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 0–1; Standard: 0.35; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Gedächtnissuche: Mindestobjekte für langen Einsatz | Gedächtnissuche: Mindestobjekte für langen Einsatz. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–100000; Standard: 100; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Gedächtnissuche: maximales Alter (Minuten) | Gedächtnissuche: maximales Alter (Minuten). Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–10080; Standard: 720; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Gedächtnissuche: Halbwertszeit (Minuten) | Gedächtnissuche: Halbwertszeit (Minuten). Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–10080; Standard: 120; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Gedächtnissuche: Trefferzahl bei langem Einsatz | Gedächtnissuche: Trefferzahl bei langem Einsatz. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–100; Standard: 12; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Kontext: maximale Einsatzstellen | Kontext: maximale Einsatzstellen. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–5000; Standard: 25; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Kontext: maximale Aufgaben | Kontext: maximale Aufgaben. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–5000; Standard: 50; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Kontext: maximale Meldungen | Kontext: maximale Meldungen. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–5000; Standard: 30; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| LLM: Zufallsstartwert | LLM: Zufallsstartwert. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 0–2147483647; Standard: 42; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Eigener Bezirk | Gilt im Lage-Chat, wenn eine Frage „im Bezirk“ ohne Namen enthält, z. B. „Liste die Krankenhäuser im Bezirk auf“. Name ohne das Wort „Bezirk“ eintragen. Leer: ESAS fragt nach dem Bezirk. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: leer; Im Betrieb: Gilt ab der nächsten Frage |

### KI-Kontextparameter

**Zweck:** Begrenzt, wie viel Kontext (Wissensbasis, Gedächtnis, Board, Aufgaben, Meldungen) der Chatbot bei Chat und Lageanalyse berücksichtigt, und legt den eigenen Bezirk für Ortsfragen fest.

**Funktionsweise:** Die Werte werden in der Config-Datenbank gespeichert und beim nächsten KI-Aufruf gelesen. Aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang; technische Index- und Hardwareparameter bleiben in der Installation. „Eigener Bezirk“ gilt im Lage-Chat für Fragen mit „im Bezirk“ ohne Namen. Die Antwort nennt den verwendeten Bezirk. Ist das Feld leer, fragt ESAS nach dem Bezirk.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Mehr Kontext = vollständigere, aber langsamere Antworten und mehr VRAM-Bedarf.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Standardwerte beibehalten; bei langen Einsätzen die Gedächtnis-Trefferzahl moderat erhöhen.

**Fehlerbehebung:** Speichern abgelehnt: Wert außerhalb des angezeigten Bereichs. Erscheint beim Speichern ein Fehler, nennt die Fußzeile den Abschnitt und die Ursache (z. B. ungültiger Wert, fehlende Berechtigung, Master-Lock). Wert korrigieren und erneut speichern; bei Serverfehlern unter „Wartung“ die Logfiles herunterladen.

**Sicherheit:** Sehr große Kontextwerte können den Grafikspeicher (8 GB VRAM) überlasten und den Chatbot verlangsamen oder abbrechen lassen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| RAG: maximale Trefferzahl | RAG: maximale Trefferzahl. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–100; Standard: 5; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| RAG: maximale Kontextzeichen | RAG: maximale Kontextzeichen. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 100–100000; Standard: 2500; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| RAG: Mindestähnlichkeit | RAG: Mindestähnlichkeit. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 0–1; Standard: 0.35; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Gedächtnissuche: Mindestobjekte für langen Einsatz | Gedächtnissuche: Mindestobjekte für langen Einsatz. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–100000; Standard: 100; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Gedächtnissuche: maximales Alter (Minuten) | Gedächtnissuche: maximales Alter (Minuten). Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–10080; Standard: 720; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Gedächtnissuche: Halbwertszeit (Minuten) | Gedächtnissuche: Halbwertszeit (Minuten). Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–10080; Standard: 120; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Gedächtnissuche: Trefferzahl bei langem Einsatz | Gedächtnissuche: Trefferzahl bei langem Einsatz. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–100; Standard: 12; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Kontext: maximale Einsatzstellen | Kontext: maximale Einsatzstellen. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–5000; Standard: 25; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Kontext: maximale Aufgaben | Kontext: maximale Aufgaben. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–5000; Standard: 50; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Kontext: maximale Meldungen | Kontext: maximale Meldungen. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 1–5000; Standard: 30; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| LLM: Zufallsstartwert | LLM: Zufallsstartwert. Begrenzt den Kontext, den der Chatbot bei Chat und Lageanalyse berücksichtigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Bereich: 0–2147483647; Standard: 42; Im Betrieb: Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus; aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang |
| Eigener Bezirk | Gilt im Lage-Chat, wenn eine Frage „im Bezirk“ ohne Namen enthält, z. B. „Liste die Krankenhäuser im Bezirk auf“. Name ohne das Wort „Bezirk“ eintragen. Leer: ESAS fragt nach dem Bezirk. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: leer; Im Betrieb: Gilt ab der nächsten Frage |

### Szenariovorlagen

**Zweck:** Verwaltet Szenariovorlagen für Übungen mit Simulation.

**Funktionsweise:** Eine Vorlage beschreibt die Ausgangslage und enthält im Abschnitt „drehbuch“ den ganzen Übungsablauf: Einsatzstellen, Ereignisse, Gefahren mit Maßnahmen und Fristen, Vorräte und Auskünfte. Handelt die zuständige Stabsstelle rechtzeitig, entspannt sich die Lage. Versäumt sie die Frist, folgen die Eskalationsstufen mit weiteren Einsatzstellen. Für unbesetzte Stellen handelt ESAS selbst. Anforderungen und Fragen beantwortet ESAS mit den Angaben des Drehbuchs.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Vorlage wählen oder „Neue Vorlage“, JSON bearbeiten, speichern. Alle Felder beschreibt chatbot/server/scenarios/README.md. Vorlagen mit dem Zusatz „ohne Drehbuch, nicht startbar“ stammen aus einer früheren Version und brauchen ein Drehbuch.

**Auswirkungen:** Geänderte Vorlagen wirken erst beim nächsten Übungsstart; laufende Übungen bleiben unverändert.

**Betriebsabhängigkeiten:** Nur für Übungen mit Simulation relevant. Im Echtbetrieb läuft keine Simulation; Vorlagen haben dann keine Wirkung.

**Empfehlungen:** Vor Änderungen den bisherigen Inhalt kopieren; Einsatzstellen mit Koordinaten anlegen, sonst teilt ESAS bei unbesetztem S3 keine Einheit zu.

**Fehlerbehebung:** Ungültiges JSON und ein fehlerhaftes Drehbuch werden beim Speichern abgelehnt. Die Meldung nennt die Stelle, zum Beispiel „gefahren[0].massnahmen[0].frist_min“.

**Sicherheit:** Nur Administratoren können Vorlagen ändern. Vorlagen dürfen keine Echtdaten enthalten.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Vorlage wählen | Szenariovorlage zum Bearbeiten oder „Neue Vorlage“. | – |
| Aktualisieren | Lädt die Vorlagen neu. | – |
| Vorlage löschen | Löscht die Vorlage beim nächsten Speichern. | **Achtung:** Nicht rückgängig zu machen |
| Vorlage (JSON) | Inhalt der Szenariovorlage. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |

### Wissensbasis (RAG)

**Zweck:** Verwaltet Dokumente, die der Chatbot für Antworten heranzieht.

**Funktionsweise:** Hochgeladene Dateien werden nach „Indexierung starten“ in Abschnitte zerlegt und als Vektoren gespeichert. Darüber stehen der Zeitpunkt des letzten Ingests, das dabei verwendete Embedding-Modell und die Zahl der Dateien und Abschnitte im Index. Adressen kommen ausschließlich aus der lokalen Geodatenbank, nicht aus der Wissensbasis. „Nächste/r/s“ gilt im Chat nur mit Ortsbezug (Einrichtung, Gemeinde, Adresse oder Wörter wie „wo ist“, „in der Nähe“, „Entfernung“) als Ortssuche, sonst durchsucht der Chat die Wissensbasis. Dabei berücksichtigt er feste Fachbegriffe der Stabsarbeit: „Meldung“ und „Meldezettel“ finden auch das Meldeaufnahmeformular, „LtStb“ und „Leiter des Stabes“ den Leiter der Stabsarbeit, und Fragen nach der zuständigen Stelle oder Rolle die Aufgaben der Sachgebiete. Ein genanntes Sachgebiet („S4“, „Sachgebiet 4“) führt nur zu dessen Aufgaben; „Verpflegung“, „Treibstoff“ und „Nachschub“ gelten dabei als Versorgung. Diese Begriffe werden mit ESAS ausgeliefert und sind hier nicht einstellbar. Findet er dort nichts, ergänzt ESAS unter der Antwort „Hinweis: Keine Fundstelle in der Wissensbasis.“ Das Modell entscheidet das nicht.

**Voraussetzungen:** Chatbot installiert. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** 1. Dateien hochladen (optional Unterordner). 2. Indexierung starten.

**Auswirkungen:** Neue Inhalte sind nach der Indexierung im Chat auffindbar. Auch nach einem ESAS-Update mit geänderten Wissensdateien die Indexierung einmal starten.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit. Indexierung nicht während laufender Stabsarbeit starten (GPU-Last).

**Empfehlungen:** Nur geprüfte Dokumente (SOPs, Richtlinien, Einsatzpläne).

**Fehlerbehebung:** Datei nicht gefunden: Indexierung erneut starten. Hinweis „Der Index wurde mit … aufgebaut“: Das Embedding-Modell wurde gewechselt; bis zum Neuaufbau mit „Ingest starten“ findet der Chatbot Wissen nur über Stichworte. „Embedding-Modell wurde neu geladen, bitte Ingest starten“: Unter gleichem Namen ist jetzt ein anderes Modell installiert, zum Beispiel nach „ollama pull“. Der Index bleibt verwendbar, die Treffer sind bis zum nächsten Ingest aber ungenauer. Indizes aus älteren ESAS-Versionen lösen diesen Hinweis nicht aus. „Embedding-Modell … antwortet nicht“: Modell am Embedding-Server installieren (ollama pull).

**Sicherheit:** Keine vertraulichen personenbezogenen Daten hochladen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Dateien hochladen | Lädt Dokumente (PDF, DOCX, TXT, MD …) in die Wissensbasis des Chatbots. | – |
| Unterordner | Optionaler Zielordner innerhalb der Wissensbasis, z. B. s2/hochwasser. | – |
| Embedding-Modell für den Ingest | Modell, das Wissensbasis und Fragen für die Suche in Vektoren umrechnet. Zur Auswahl stehen die Suchmodelle des Servers aus „Embeddings (RAG) auf“ (KI-Modell-Verwaltung). „Ingest starten“ speichert eine geänderte Auswahl mit und baut den Index damit auf. „Speichern“ in der Kopfleiste merkt sie nur vor. | Standard: Vorgabe: LLM_EMBED_MODEL aus server/.env, sonst mxbai-embed-large; Abhängig von: Das Modell muss auf dem gewählten Server installiert sein (ollama pull); Im Betrieb: Der laufende Chatbot sucht bis zum fertigen Index mit dem bisherigen Modell weiter und wird danach automatisch neu gestartet. Während einer Simulation unterbleibt der Neustart, dann den Chatbot anschließend selbst neu starten. Der Index entsteht immer auf diesem ESAS-Server; ein anderes ESAS-System behält seinen eigenen; Deaktiviert, wenn der Master-Key gesperrt ist oder eine Indexierung läuft; **Achtung:** Wird der Chatbot nach dem Speichern, aber vor dem Neuaufbau neu gestartet, findet er Wissen nur über Stichworte |
| Indexierung starten | Erstellt den Suchindex (Embeddings) neu. Erst danach sind neue Dokumente im Chat auffindbar. Im Index gespeicherte bestätigte Antworten bleiben erhalten. | Im Betrieb: Dauert einige Minuten. Das Embedding-Modell nutzt dabei die Grafikkarte; Chat und Lageanalyse können so lange warten. Schlägt der Aufbau fehl, bleibt der bisherige Index in Verwendung |
| Liste aktualisieren | Lädt die Dateiliste und die Angaben zum Index (letzter Ingest, Embedding-Modell, Umfang) neu. | – |
| Datei löschen | Entfernt die Datei aus der Wissensbasis nach Rückfrage. Danach neu indexieren. | **Achtung:** Nicht rückgängig zu machen |

### Hybrid-Filter

**Zweck:** Reiht Meldungen und Einsatzstellen für die Lageanalyse. Der Lage-Chat liest die Einsatzdaten bei jeder Frage direkt aus der Datenbank.

**Funktionsweise:** Die Lageanalyse bekommt gezählte Zahlen zur ganzen Lage und so viele Einsatzstellen und Meldungen, wie Platz haben. R5 bestimmt, welche Einsatzstellen zuerst kommen, R2 die Reihung der Meldungen. Weggelassen wird nur, was keinen Platz hat. R3 liefert die Zahl neuer Einsatzstellen in zwei Zeiträumen, R4 die Auslastung der Einheiten. „Einsatzdaten der letzten Lageanalyse“ zeigt, wie viele Einträge enthalten waren. Für Simulation und Chatbot-Seite (Port 3100) wählen R1–R5, Kontext-Fingerprint und gelernte Gewichte weiterhin eine gekürzte Zusammenfassung aus. Die LLM-Zusammenfassung ist nicht empfohlen: Sie verliert Angaben und braucht einen zweiten Modellaufruf.

**Voraussetzungen:** Chatbot läuft. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** „Bearbeiten“, Regeln/Faktoren ändern, speichern.

**Auswirkungen:** Beeinflusst Qualität und Dauer der KI-Analysen. Auf Zählungen und direkte Antworten im Lage-Chat haben die Regeln keine Wirkung.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Mit Standardregeln beginnen; Hilfe zur Regel-Erstellung lesen.

**Fehlerbehebung:** „Erneut laden“ bei Ladefehler.

**Sicherheit:** Zurücksetzen gelernter Gewichte ist endgültig.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Gewicht | Einfluss des Faktors auf die Relevanzbewertung. | Bereich: −1 bis 2 |
| Faktor entfernen | Entfernt den eigenen Faktor. | – |
| Faktorname | Bezeichnung des neuen Faktors, z. B. Evakuierung. | – |
| Schlüsselwörter | Kommagetrennte Begriffe, die den Faktor auslösen. | – |
| Faktor hinzufügen | Übernimmt den neuen Faktor. | – |
| Abbrechen | Verwirft den neuen Faktor. | – |
| Eigenen Faktor hinzufügen | Öffnet das Formular für einen eigenen Faktor. | – |
| Erneut laden | Lädt die KI-Konfiguration erneut. | – |
| Regelbasiert | Gezählte Zahlen und nach R5 und R2 gereihte Einträge aus der Datenbank, ohne zusätzlichen Modellaufruf. Empfohlen. | – |
| LLM-Zusammenfassung | Nicht empfohlen: Ein zweiter Modellaufruf fasst die Lage zusammen. Dabei gehen Angaben verloren, und die Analyse dauert länger. | – |
| Modell | Modell für die LLM-Zusammenfassung. | – |
| Temperatur | Zufälligkeit der Zusammenfassung. | Bereich: 0–1 |
| Max Tokens | Länge der Zusammenfassung. | Bereich: 500–4000 |
| Timeout | Maximale Antwortzeit. | Bereich: 10 000–120 000 ms |
| Bearbeiten | Schaltet die Regeln in den Bearbeitungsmodus. | – |
| Regel aktiv | Schaltet die Filterregel R1–R5 ein oder aus. | – |
| Max Abschnitte | Höchstzahl priorisierter Abschnitte (R1) in der gekürzten Zusammenfassung für Simulation und Chatbot-Seite. | Bereich: 1–20 |
| Max Einträge | Höchstzahl relevanter Protokolleinträge (R2) für Simulation und Chatbot-Seite. Die Lageanalyse verwendet nur die Reihung. | Bereich: 1–50 |
| Min Score | Mindestrelevanz eines Protokolleintrags (R2) für Simulation und Chatbot-Seite. Die Lageanalyse verwendet nur die Reihung. | Bereich: 0–1 |
| Prognose-Horizont | Zeitraum der Trendprognose (R3). | Bereich: 30–480 Minuten |
| Max Einzeleinsätze | Höchstzahl kritischer Einzeleinsätze (R5) für Simulation und Chatbot-Seite. Die Lageanalyse verwendet nur die Reihung. | Bereich: 0–50 |
| Fallback Top-N | Anzahl Einsätze, wenn keiner kritisch ist (R5). | Bereich: 0–50 |
| Min Score | Mindestbewertung für den Stabsfokus (R5). | Bereich: 0–1 |
| Szenario bearbeiten | Bearbeitet Ereignisart, Gebiet und Wetter des Kontext-Fingerprints. | – |
| Katastrophenkategorie | Eigenständige Katastrophenkategorie für die KI-Gewichtung; bei einer Änderung im aktiven Stab werden fehlende Aufgaben der neuen Kategorie ergänzt. Bisherige Aufgaben bleiben erhalten. | **Achtung:** Historische Werte ohne Katalogzuordnung nur bewusst ändern |
| Geografischer Bereich | Einsatzgebiet, z. B. Bezirk Feldkirchen. | – |
| Wetter | Optionale Wetterlage, z. B. Dauerregen. | – |
| Gelernte Gewichte zurücksetzen | Verwirft alle aus Rückmeldungen gelernten Gewichte. | **Achtung:** Nicht rückgängig zu machen |
| Aktualisieren | Lädt Status, gelernte Gewichte und Regeln neu. | – |
| Hilfe zur Regel-Erstellung | Öffnet die Anleitung zu den Filterregeln. | – |
| Schließen | Schließt die Anleitung. | – |

### Websuche

**Zweck:** Konfiguriert die optionale Websuche des KI-Chats mit vorrangigen Quellen.

**Funktionsweise:** Bei Fragen ohne ausreichende lokale Antwort sucht der Chat im Web; hilfreiche, nicht zeitgebundene Inhalte können ins RAG übernommen werden.

**Voraussetzungen:** Internetzugang des Servers. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** JSON bearbeiten, speichern.

**Auswirkungen:** Nur im Chat, nicht in der Simulation.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit. Ohne Internet bleibt der Chat lokal funktionsfähig.

**Empfehlungen:** Vorrangige Quellen (Landesdienste) eintragen.

**Fehlerbehebung:** Ungültiges JSON wird abgelehnt.

**Sicherheit:** Keine Zugangsdaten in die Konfiguration schreiben.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Websuche-Konfiguration (JSON) | Anbieter, vorrangige Quellen und Grenzen der Websuche im KI-Chat. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Im Betrieb: Gilt nur für den Chat, nicht für die Simulation; **Achtung:** Ungültiges JSON wird beim Speichern abgelehnt |

### KI-Einstellungen exportieren und importieren

**Zweck:** Sichert alle Einstellungen des Bereichs „KI & Chatbot“ in einer Datei und überträgt sie bei Bedarf auf eine andere ESAS-Anlage, zum Beispiel vom Testsystem auf den Stabsserver.

**Funktionsweise:** Die Datei enthält Ollama-Server und Zuordnung, KI-Modelle und Parameter, KI-Kontextparameter, Prompt-Vorlagen, Worker-Intervall, KI-Analyse, KI-Aktionen, den Schalter für das Lernen aus Rückmeldungen, Hybrid-Filter, Websuche, Geo-Schlüsselwörter und Kategorien kritischer Infrastruktur sowie Szenariovorlagen. Nicht enthalten sind API-Schlüssel, Wissensbasis und Index, KI-Gedächtnis, Rückmeldungen, gelernte Filtergewichte und Benchmarkdaten.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt. Für den Import muss der Master-Key entsperrt sein. Chatbot und Worker müssen nicht laufen.

**Einrichtung:** Export: „Alle Einstellungen exportieren“. Import: zuerst den aktuellen Stand exportieren, dann die Datei wählen, Unterschiede prüfen, Abschnitte auswählen und „Ausgewählte Einstellungen übernehmen“.

**Auswirkungen:** Die gewählten Abschnitte werden gemeinsam überschrieben oder bei einem Fehler gar nicht. Szenariovorlagen werden ergänzt; gleichnamige werden ersetzt, keine wird gelöscht. Prompt-Vorlagen, Aufgaben, Rollen und KI-Aktionen, die es auf dieser Anlage nicht gibt, werden ausgelassen und gemeldet.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit. Die Werte gelten ab der nächsten KI-Anfrage. Bei laufender Stabsarbeit oder Übung nicht importieren, weil sich das Verhalten der KI sofort ändert.

**Empfehlungen:** Vor größeren Änderungen und vor jedem Import exportieren. „Ollama-Server und Zuordnung je Aufgabe“ nur übernehmen, wenn die Adressen auch von dieser Anlage aus erreichbar sind. „KI-Aktionen“ nur bei gleicher Rechtevergabe übernehmen. Beide sind deshalb nicht vorausgewählt.

**Fehlerbehebung:** „Seit der Prüfung geändert“: Ein anderer Administrator hat inzwischen gespeichert, Datei neu wählen. „Nicht übernehmbar“: Der genannte Wert ist ungültig, die übrigen Abschnitte bleiben auswählbar. „Neuere ESAS-Version“: zuerst dieses System aktualisieren. Antwortet die KI nach dem Import nicht, prüfen, ob die Modelle auf dem zugeordneten Ollama-Server installiert sind. Nach einem Wechsel des Embedding-Modells die Indexierung starten.

**Sicherheit:** Die Datei enthält keine Zugangsdaten, aber interne Serveradressen, Prompts und Rollenfreigaben. Nur geschützt ablegen und nur Dateien aus vertrauenswürdiger Quelle importieren. Jeder Import wird mit Benutzer und Zeit protokolliert.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Alle Einstellungen exportieren | Lädt die gespeicherten Einstellungen des Bereichs „KI & Chatbot“ als JSON-Datei herunter. Ändert nichts. | Deaktiviert, wenn Änderungen noch nicht gespeichert sind oder ein Vorgang läuft |
| Datei importieren | Liest eine exportierte Datei ein und zeigt je Abschnitt die Unterschiede zum aktuellen Stand. Dabei wird noch nichts gespeichert. | Bereich: JSON, maximal 8 MB; Deaktiviert, wenn der Master-Lock aktiv ist, Änderungen noch nicht gespeichert sind oder ein Vorgang läuft |
| Abschnitt übernehmen | Wählt, welche Abschnitte der Datei übernommen werden. Ollama-Server und KI-Aktionen sind nicht vorausgewählt, weil sie von der Anlage und den Rollen abhängen. | Deaktiviert, wenn der Abschnitt unverändert oder fehlerhaft ist oder ein Vorgang läuft |
| Unterschiede anzeigen | Zeigt je Einstellung den bisherigen und den neuen Wert. Lange Texte sind gekürzt. | – |
| Ausgewählte Einstellungen übernehmen | Speichert nach Rückfrage alle ausgewählten Abschnitte in einem Schritt und lädt die Seite neu. Tritt ein Fehler auf, bleibt alles unverändert. | Im Betrieb: Gilt ab der nächsten KI-Anfrage; Deaktiviert, wenn nichts ausgewählt ist, der Master-Lock aktiv ist, Änderungen noch nicht gespeichert sind oder ein Vorgang läuft; **Achtung:** Überschreibt die bisherigen Werte. Vorher den aktuellen Stand exportieren |

## Karte & Geodaten

Abschnitte: Asset-Proxy & Lagekarte, PostGIS, Lagekarte-Startansicht, Wetter-Gebiet, Wetter-Einstellungen, Pegel-Quelle, Pegel-Einstellungen, DJI Live.

### Asset-Proxy & Lagekarte

**Zweck:** Legt fest, wie EINFO externe Kartenressourcen (u. a. die Lagekarte von lagekarte.info) über den eigenen Server bereitstellt, und welche Adresse der Button „Lagekarte“ öffnet.

**Funktionsweise:** Der Asset-Proxy lädt Dateien externer Dienste und hält sie im Cache. „Nur Cache“ liefert ausschließlich gespeicherte Dateien (offline-fähig), „Online-First“ lädt zuerst online und aktualisiert den Cache. Je Host kann ein abweichender Modus gelten. In die Lagekarte wird ein ESAS-Skript eingespielt, das Einsätze und Fahrzeuge als Ebenen einblendet und die Karte alle 5 Minuten automatisch sichert.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Globalen Modus wählen, Host-Ausnahmen ergänzen, Lagekarte-URL prüfen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Bestimmt, ob die Lagekarte ohne Internet funktioniert und ob angepasste Kartendateien erhalten bleiben.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit. Lagekarte und ihre Ebenen laufen auch nach Stabsende weiter.

**Empfehlungen:** Für www.lagekarte.info immer „Nur Cache“ (offline-only).

**Fehlerbehebung:** Lagekarte ohne ESAS-Ebenen oder verändert: Host-Modus prüfen; angepasste Datei am Server mit git checkout wiederherstellen (siehe Installationshandbuch).

**Sicherheit:** „Online-First“ für lagekarte.info überschreibt die angepasste Lagekarte im Cache.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Asset-Proxy-Modus | Wie externe Kartenressourcen geladen werden: nur aus dem Cache (offline) oder zuerst online. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | **Achtung:** Für lagekarte.info muss „Nur Cache“ bleiben – „Online-First“ überschreibt die angepasste Lagekarte |
| Host | Hostname, für den ein abweichender Modus gelten soll, z. B. www.lagekarte.info. | – |
| Modus für den Host | Nur Cache oder Online-First für den neuen Host. | – |
| Host hinzufügen | Übernimmt die Ausnahme in die Liste. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Modus für Host | Modus dieser Host-Ausnahme. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Ausnahme entfernen | Entfernt die Host-Ausnahme. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| URL für Button „Lagekarte“ | Adresse, die der Button „Lagekarte“ öffnet. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |

### PostGIS (Geo-Datenbank)

**Zweck:** Konfiguriert und prüft den Zugriff auf die Geo-Datenbank (einfo_geo) für Adressen, Gemeinden, Einzugsgebiete und Kartenfunktionen; enthält eine SQL-Testkonsole und einen Tabelleneditor.

**Funktionsweise:** Adressen und Geodaten stammen ausschließlich aus der lokalen Geo-Datenbank (nicht aus dem RAG). Verfügbarkeitstests werden zwischengespeichert (OK-/Fail-TTL). Logs können flüchtig oder dauerhaft geführt werden; sensible Werte werden maskiert.

**Voraussetzungen:** Geo-Datenbank bei der Installation eingerichtet (OSM-Daten Österreich, auf das Bundesland zugeschnitten). Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Zeitlimits und Logging festlegen, speichern, „Verbindung testen“.

**Auswirkungen:** Zu kurze Zeitlimits führen zu Fehlschlägen bei Adresssuche und Karte.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Maskierung eingeschaltet lassen; Tabelleneditor nur für Korrekturen verwenden.

**Fehlerbehebung:** Test schlägt fehl: Dienst PostgreSQL, Zugangsdaten in /etc/einfo/database und Logs prüfen.

**Sicherheit:** Tabelleneditor schreibt direkt in die Datenbank – nur mit Fachkenntnis, vorher Geo sichern.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Geo-Schema | Schema der Geo-Datenbank für die SQL-Konsole. | – |
| Statement Timeout | Höchstlaufzeit einer Abfrage. | Bereich: ≥ 1 ms |
| Max Rows | Höchstzahl gelieferter Zeilen. | Bereich: 1–10 000 |
| SQL loggen | Protokolliert ausgeführte SQL-Befehle. | – |
| Response loggen | Protokolliert Antworten (gekürzt). | – |
| Fehler loggen | Protokolliert auch Fehler. | – |
| Persistente Logs | Speichert Geo-Logs dauerhaft. | – |
| Maskierung | Maskiert sensible Werte in Logs (empfohlen). | – |
| OK TTL | Wie lange ein erfolgreicher Verfügbarkeitstest gilt. | Bereich: 1 000–3 600 000 ms |
| Fail TTL | Wie lange ein Fehlschlag gilt, bevor erneut geprüft wird. | Bereich: 1 000–300 000 ms |
| Query Timeout | Zeitlimit des Verfügbarkeitstests. | Bereich: 500–30 000 ms |
| Verbindung testen | Prüft die Verbindung zur Geo-Datenbank. | – |
| Healthcheck jetzt | Führt sofort einen Verfügbarkeitstest aus. | – |
| Availability Cache reset | Verwirft das zwischengespeicherte Testergebnis. | – |
| Test-SQL | Nur lesende Abfragen (SELECT). | – |
| Abfrage ausführen | Führt die SELECT-Abfrage aus und zeigt das Ergebnis. | – |
| Logs laden | Zeigt die letzten Geo-Logs. | – |
| Live-Refresh | Aktualisiert die Logs alle 3 Sekunden. | – |
| Alle kopieren | Kopiert alle Logeinträge in die Zwischenablage. | – |
| Eintrag kopieren | Kopiert diesen Logeintrag. | – |
| Parameter | Zeigt die Parameter der Abfrage. | – |
| Antwort | Zeigt die (ggf. gekürzte) Antwort. | – |
| Tabelle wählen | Tabelle der Geo-Datenbank zum Ansehen und Bearbeiten. | – |
| Tabellen laden | Liest die verfügbaren Tabellen. | – |
| Neu laden | Liest die Tabellendaten erneut. | – |
| Zellenwert | Wert der Zelle; Änderung wird direkt in die Tabelle geschrieben. | **Achtung:** Direkte Datenbankänderung – nur mit Fachkenntnis |
| Zeile löschen | Löscht die Zeile aus der Tabelle. | **Achtung:** Nicht rückgängig zu machen |
| Neuer Eintrag | Wert der neuen Zeile. | – |
| Neuen Eintrag verwerfen | Verwirft die neue Zeile. | – |
| Neuen Eintrag anlegen | Fügt eine neue Zeile hinzu. | – |

### Lagekarte – Startansicht

**Zweck:** Bestimmt den Kartenausschnitt, den die Lagekarte beim Öffnen zeigt, wenn noch keine Ansicht gewählt ist, und ob Lagekarte-Dateien die Verknüpfung mit dem Einsatzboard mitspeichern.

**Funktionsweise:** Die Lagekarte springt beim Öffnen automatisch auf das Einsatzgebiet bzw. auf das eingestellte Rechteck; die Zoomstufe wird begrenzt. Mit „Verknüpfung … mitspeichern“ erhält jede verknüpfte Zeichnung beim Export eine zufällige Kennung, an der ESAS sie beim Wiedereinlesen erkennt.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Modus wählen, ggf. Rechteck und maximale Zoomstufe eintragen; Verknüpfung mitspeichern ein- oder ausschalten. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Gilt beim nächsten Öffnen der Lagekarte. Ausgeschaltete Verknüpfung: exportierte Dateien enthalten nur gewöhnliche Zeichnungen; die automatische Sicherung behält die Verknüpfung immer.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Bezirksgrenze als Rechteck, Zoom 13–15.

**Fehlerbehebung:** Karte springt falsch: Reihenfolge West/Süd/Ost/Nord prüfen.

**Sicherheit:** Die Verknüpfungskennung enthält keine Kachel-ID, keine Benutzer- und keine Kontaktdaten. Keine besonderen Risiken. Änderungen sind über den Speichern-Verlauf des Bereichs nachvollziehbar und mit „Abbrechen“ vor dem Speichern verwerfbar.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Startansicht | Wie die Lagekarte beim Öffnen positioniert wird (z. B. automatisch auf das Einsatzgebiet). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Rechteck-Koordinate | Grenze des Startausschnitts (West/Süd/Ost/Nord, Dezimalgrad). | – |
| Maximale Zoomstufe | Wie weit beim Einpassen höchstens herangezoomt wird. | Bereich: 5–19 |
| Verknüpfung in Lagekarte-Dateien mitspeichern | Speichert beim Export aus der Lagekarte je verknüpfter Zeichnung eine zufällige Kennung (keine Kachel-ID, keine Benutzerdaten). Damit erkennt ESAS die Fläche beim Wiedereinlesen derselben Datei wieder. Aus: exportierte Dateien enthalten keine Verknüpfung; nach dem Wiedereinlesen sind die Flächen gewöhnliche Zeichnungen. Die Darstellung in einer fremden Lagekarte ohne ESAS hängt nie davon ab. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: Ein; Im Betrieb: Gilt beim nächsten Öffnen der Lagekarte. Die automatische Sicherung (5 min) behält die Verknüpfung immer |

### Wetter-Gebiet

**Zweck:** Legt das Gebiet fest, für das Wetterdaten (Warnungen, Messwerte, Nowcast, Prognose, Gebietsniederschlag) abgerufen werden.

**Funktionsweise:** Das Gebiet wird aus Gemeinden (mit Rand) oder als Rechteck gebildet und in ein Raster von Abfragepunkten zerlegt. Über Gemeinden werden nur Rasterzellen abgerufen und angezeigt, die über den gewählten Gemeinden (plus Rand) liegen – nicht das ganze umgebende Rechteck. Gemeindenamen werden unabhängig von der Schreibweise („Sankt Urban“/„St. Urban“) zugeordnet. Die Vorschau zeigt die Anzahl der Punkte.

**Voraussetzungen:** Für die Gemeindeauswahl muss die Geo-Datenbank verfügbar sein. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Bezeichnung, Modus, Gemeinden/Rechteck, Rand und Rasterweite festlegen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Mehr Rasterpunkte = genauere Daten, aber mehr Anfragen an den Wetterdienst.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Bezirksgemeinden mit 2–5 km Rand, Rasterweite 2–5 km.

**Fehlerbehebung:** Keine Gemeinden: Geo-Datenbank prüfen; Abruffehler im Abschnitt Wetter-Einstellungen ansehen.

**Sicherheit:** Sehr kleine Rasterweiten erzeugen viele Anfragen und können zu Sperren durch den Wetterdienst führen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Bezeichnung | Name des Wettergebiets, z. B. Bezirk Feldkirchen. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Gebiet über Gemeinden | Gebiet aus gewählten Gemeinden bilden. | Abhängig von: Geo-Datenbank (PostGIS) verfügbar |
| Gebiet als Rechteck | Gebiet über Koordinaten festlegen. | – |
| Gemeinde suchen | Filtert die Gemeindeliste. | – |
| Auswahl leeren | Hebt die Auswahl aller Gemeinden auf. | – |
| Gemeinde | Gemeinde zum Wettergebiet hinzufügen/entfernen. | – |
| Rand um die Gemeinden | So weit reicht das Wetter-Raster über die Grenzen der gewählten Gemeinden hinaus (0 = genau die Gemeinden). Gilt auch für die Einzugsgebiete. | Bereich: laut Anzeige, km |
| Koordinate | Grenze des Rechtecks in Dezimalgrad. | – |
| Rasterweite | Abstand der Wetter-Rasterpunkte. Kleinere Werte = mehr Punkte und mehr Abrufe. | Bereich: laut Anzeige, km |
| Auf Standard zurücksetzen | Setzt das Gebiet auf den Standard zurück. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |

### Wetter-Einstellungen

**Zweck:** Stellt Anbieter, Abrufe, Stationsquellen, Gewässer, Schwellwerte, KI-Freigaben, Wetter an den Einsatzstellen und den Hinweis im Stab ein.

**Funktionsweise:** Die Werte stammen aus der Config-Datenbank (Modul weather). Je Aufgabe ist der Anbieter umschaltbar (z. B. GeoSphere Austria, Open-Meteo, eigene GeoJSON-Stationsquellen), damit ein anderes Bundesland oder ein anderer Dienst verwendet werden kann. Felder mit eigenem Wert sind markiert und können auf den Standard zurückgesetzt werden. Der Status zeigt letzte Abrufe und Fehler.

**Voraussetzungen:** Internetzugang zum Wetterdienst; Wetter-Gebiet festgelegt. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Anbieter wählen, Abrufintervalle und Schwellwerte prüfen, speichern, „Jetzt abrufen“.

**Auswirkungen:** Steuert Wetterebenen der Lagekarte, Wetter an der Einsatzstelle, Hinweise in der Kopfzeile, ETB-Vorschläge und KI-Daten.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit. Ohne Internet bleiben die zuletzt abgerufenen Daten sichtbar; Nowcast-Ausfälle werden für 3 h aus der Prognose ersetzt.

**Empfehlungen:** Standardwerte für Kärnten beibehalten; Schwellwerte mit S2 abstimmen.

**Fehlerbehebung:** Status zeigt Fehler: Adresse/Zeitlimit prüfen; Zeitüberschreitungen durch kleinere „Punkte je Anfrage“ reduzieren.

**Sicherheit:** API-Schlüssel kommerzieller Anbieter werden verschlüsselt gespeichert.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Wetter eingeschaltet | Schaltet das gesamte Wettermodul ein oder aus. | – |
| HTTP-Zeitlimit | Allgemeines Zeitlimit je Anfrage an Wetterdienste (ms). | – |
| Anbieter je Aufgabe | Welcher Dienst Warnungen, Messwerte, Nowcast, Prognose und Stationen liefert (z. B. GeoSphere Austria, Open-Meteo). Umschaltbar für anderes Bundesland/anderen Dienst. | – |
| Open-Meteo | Adresse, Modelle, Punkte je Anfrage und Zeitlimit des Anbieters Open-Meteo. | **Achtung:** API-Schlüssel nur bei kommerzieller Nutzung; wird verschlüsselt gespeichert |
| Stationsquelle | Eigene GeoJSON-Stationsquelle: Adresse, Koordinatensystem, Messintervall und Feldzuordnung. | – |
| Warnungen | Abruf der offiziellen Warnungen (GeoSphere): Prüfintervall, voller Abruf, Pfade, Sprache. | – |
| Datensätze | Abruf von gemessenen Daten (INCA), Nowcast und Prognose: Datensatz, Intervall, Zeitraum, Parameter. | – |
| Messstationen | Abruf der Messstationen (TAWES): Intervall, Verlauf, Parameter, Stations-IDs. | – |
| Gewässer | Gebietsniederschlag je Gewässer über die Einzugsgebiete (Grenzen in km², Anzahl Gewässer). | – |
| Schwellwerte | Ab welchen Werten (mm, km/h) Hinweise hervorgehoben werden. | – |
| KI | Ob Wetterdaten an die KI (Lageanalyse, Simulation) gehen, und Hinweistext zu Hochwasserprognosen. | – |
| Einsatzstellen | Wetter an den Einsatzstellen: Spalten des Boards, Höchstzahl Einsätze. | – |
| Hinweis im Stab | Hinweis in der Kopfzeile, Ton, Mindeststufe, kommende Warnungen, Abfrageintervall im Browser. | – |
| Standard / eigener Wert | Setzt das Feld auf den Standardwert zurück oder nimmt die Rücksetzung zurück. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Status aktualisieren | Lädt den Abrufstatus der Wetterquellen neu. | – |
| Jetzt abrufen | Startet sofort einen Abruf aller Wetterquellen. | – |
| Name der Stationsquelle | Kennung einer eigenen GeoJSON-Stationsquelle, z. B. land-stationen. | – |
| Beispiel einsetzen | Setzt eine Beispieldefinition ein. | – |
| Vorhandene Quelle laden | Lädt die Definition einer vorhandenen Quelle zum Bearbeiten. | – |
| Quelldefinition (JSON) | Definition der Stationsquelle mit ID, Adresse und Feldzuordnung. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Quelle entfernen | Entfernt die gewählte eigene Quelle beim Speichern. | – |

### Pegel – Datenquelle

**Zweck:** Wählt die Datenquellen für Fluss- und Seepegel (Abfluss in m³/s, Wasserstand).

**Funktionsweise:** Aktive Quellen werden regelmäßig abgerufen; Abfluss und Trend erscheinen in Karte, KI und ETB-Regeln. Die Quelle ist austauschbar (anderes Bundesland/Dienst).

**Voraussetzungen:** Internetzugang. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Quellen anhaken. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Abgewählte Quellen liefern keine Pegel mehr.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Standardauswahl Land Kärnten; bei Einsatz in einem anderen Bundesland die passende Landesquelle aktivieren.

**Fehlerbehebung:** Quelle mit Fehlermeldung: Adresse im Abschnitt Pegel-Einstellungen prüfen.

**Sicherheit:** Keine besonderen Risiken. Änderungen sind über den Speichern-Verlauf des Bereichs nachvollziehbar und mit „Abbrechen“ vor dem Speichern verwerfbar.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Pegelquelle aktiv | Schaltet die Datenquelle für Fluss- und Seepegel ein oder aus. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Auf Standard zurücksetzen | Stellt die Standardauswahl (Land Kärnten) wieder her. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |

### Pegel – Einstellungen

**Zweck:** Detailkonfiguration der Pegel: Abrufintervall, Quellen/Feldzuordnung, Gebiet, Schwellwerte (Wasserführung), Trend, Darstellung, Einzugsgebiete, KI-Freigaben.

**Funktionsweise:** Jeder Abschnitt wird als Wert bzw. JSON bearbeitet und in PostgreSQL gespeichert; „Standardwert übernehmen“ setzt einen Abschnitt zurück.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Abschnitt bearbeiten, speichern.

**Auswirkungen:** Schwellwerte steuern Farben, Hinweise und ETB-Vorschläge.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Schwellwerte an die HQ-Werte des Landes anlehnen.

**Fehlerbehebung:** „Ungültiges JSON“: Klammern und Anführungszeichen prüfen.

**Sicherheit:** Fehlerhafte Schwellwerte führen zu falschen Farben, Hinweisen und ETB-Vorschlägen – Änderungen mit S2 abstimmen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Standardwert übernehmen | Setzt diesen Abschnitt auf den Standardwert. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |

### DJI Live (extern)

**Zweck:** Bindet den externen DJI-Live-Viewer (Drohnen-Livebild) in EINFO ein.

**Funktionsweise:** Der Viewer läuft auf einem eigenen System und wird eingebettet oder in einem neuen Tab geöffnet.

**Voraussetzungen:** DJI-Live-Stack erreichbar. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Viewer einblenden oder im neuen Tab öffnen.

**Auswirkungen:** Nur Anzeige im Browser; es werden keine Daten in EINFO gespeichert oder verändert.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** Im eigenen Tab auf einem zweiten Bildschirm verwenden.

**Fehlerbehebung:** Leere Fläche: DJI-Stack nicht erreichbar oder Anmeldung erforderlich.

**Sicherheit:** Livebilder können Personen zeigen – Weitergabe beachten.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| DJI Viewer ein-/ausblenden | Zeigt den DJI-Live-Viewer eingebettet an. | – |
| Im neuen Tab öffnen | Öffnet den DJI-Live-Viewer in einem eigenen Browsertab. | – |
| DJI Viewer öffnen | Öffnet den DJI-Live-Viewer. | – |

## Darstellung

Abschnitte: Farben & Wasserzeichen, Arbeitsansichten.

### UI Theme (Farben & Wasserzeichen)

**Zweck:** Legt Farben und Wasserzeichen der Oberfläche fest.

**Funktionsweise:** Die Werte gelten für alle Benutzer; „Vorschau“ wendet einen Entwurf nur im eigenen Browser an.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Farben und Wasserzeichen anpassen, Vorschau prüfen, speichern.

**Auswirkungen:** Alle Seiten aller Benutzer zeigen nach dem nächsten Laden die neuen Farben und das Wasserzeichen.

**Betriebsabhängigkeiten:** Gilt unverändert im Normalbetrieb, bei aktivem Stab und nach Stabsende. Änderungen wirken sofort nach dem Speichern auch während laufender Stabsarbeit.

**Empfehlungen:** ESAS-Farben (#1D3D6F, #E67E22) und gut lesbare Kontraste beibehalten.

**Fehlerbehebung:** Oberfläche schwer lesbar: „Auf Standard setzen“ und speichern; Vorschau vor dem Speichern nutzen.

**Sicherheit:** Zu geringe Kontraste erschweren das Lesen im Stab – auf ausreichenden Kontrast achten.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Farbe wählen | Farbe des Oberflächenelements per Farbwähler. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Farbwert | Farbwert als Hex (z. B. #1D3D6F) oder CSS-Farbe. | – |
| Wasserzeichen-Bild | Pfad des Wasserzeichenbilds. | – |
| Deckkraft | Transparenz des Wasserzeichens. | Bereich: 0–1; Standard: 0,18 |
| Größe | Größe relativ zur Fensterbreite. | Bereich: 10–200 vw; Standard: 90 |
| Maximale Größe | Obergrenze in Pixel. | Bereich: 100–2000 px; Standard: 900 |
| Position X | Waagrechte Position. | Bereich: 0–100 %; Standard: 50 |
| Position Y | Senkrechte Position. | Bereich: 0–100 %; Standard: 50 |
| Graustufen | Zeigt das Wasserzeichen in Graustufen. | – |
| Auf Standard setzen | Setzt Farben und Wasserzeichen auf die Standardwerte (Entwurf). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Vorschau | Wendet den Entwurf nur in diesem Browser an, ohne zu speichern. | – |

### Stabsstellenspezifische Arbeitsansichten

**Zweck:** Konfiguriert unter Darstellung → Arbeitsansichten die Anordnung vorhandener Module je vorhandener Stabsrolle.

**Funktionsweise:** Die Konfiguration wird in der Config-Datenbank gespeichert. Vorhandene nicht-passive Stabsrollen können Module aus dem Katalog auswählen.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs. Arbeitsansicht aktivieren, Alle Module einzeln auswählen oder abwählen, auch die Standard-Hauptmodule, und in die gewünschte Reihenfolge bringen. Ohne berechtigtes Modul bleibt die Gesamtansicht aktiv. Einsatzzeit-Grenzwerte in Minuten festlegen (Gelb und Rot); Rot muss höher als Gelb sein. Die Farben sind reine Anzeige und keine verbindlichen Ablösezeiten.

**Auswirkungen:** Die Gesamtansicht und alle Daten bleiben erhalten; die Arbeitsansicht ist rein eine andere Darstellung. Keine Rechteänderung.

**Betriebsabhängigkeiten:** Unabhängig vom Stabsstatus; nach erneutem Laden des Arbeitsplatzes wirksam. Die vorhandenen Betriebssperren bleiben aktiv.

**Empfehlungen:** Nur für die tatsächlich genutzten Stabsrollen aktivieren.

**Fehlerbehebung:** Wenn eine Rolle fehlt, Rollenbestand und Berechtigungen prüfen. Erscheint beim Speichern ein Fehler, nennt die Fußzeile den Abschnitt und die Ursache (z. B. ungültiger Wert, fehlende Berechtigung, Master-Lock). Wert korrigieren und erneut speichern; bei Serverfehlern unter „Wartung“ die Logfiles herunterladen.

**Sicherheit:** Keine zusätzlichen Schreibrechte; die bestehende Rollenprüfung bleibt verbindlich.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Stabsrolle auf- oder zuklappen | Öffnet oder schließt die Konfiguration dieser Stabsrolle. Die Auswahl der Module bleibt erhalten. | – |
| Auf SKKM-Standard zurücksetzen | Stellt die Standard-Modulauswahl und Reihenfolge der Rolle wieder her. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Arbeitsansicht aktivieren | Erlaubt der zugewiesenen, berechtigten Rolle die Auswahl der Arbeitsansicht. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: Deaktiviert; Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Modul nach oben verschieben | Ändert die Reihenfolge der sichtbaren Arbeitsmodule. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Deaktiviert, wenn Das Modul steht bereits an erster Stelle oder der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Modul ausblenden | Entfernt jedes Modul aus der Arbeitsansicht, auch das bisherige Hauptmodul; keine Daten. Ohne berechtigtes Modul wird die Gesamtansicht angezeigt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Gelb ab – Einsatzzeit | Ab dieser ununterbrochenen Einsatzdauer in Minuten wird die Zeit in der Kräfteverwaltung gelb dargestellt. Nur Anzeige, keine automatische Ablöse. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: 240 Minuten; Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Rot ab – Einsatzzeit | Ab dieser ununterbrochenen Einsatzdauer wird die Zeit rot dargestellt. Muss größer als die gelbe Grenze sein; maximal 10.080 Minuten. Nur Anzeige. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: 480 Minuten; Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |
| Modul hinzufügen | Zeigt das vorhandene Modul wieder an. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Deaktiviert, wenn der Master-Lock aktiv ist (zuerst „Master entsperren“) oder gerade gespeichert wird |

## Sicherung & Wartung

Abschnitte: Sicherung, Wartung / Initialsetup, Board-Reset.

### Sicherung

**Zweck:** Zentrale Verwaltung aller Sicherungen: automatische Pläne, Notfallvorsorge, externe Sicherung, vorhandene Sicherungen, manuelle Sicherung und Rücksicherung.

**Funktionsweise:** Gesichert werden die drei PostgreSQL-Datenbanken (Core = operative Daten, Config = Einstellungen, Geo = Geodaten) und die Dateien (Dateiablage, Uploads, Konfigurationsdateien). Core-Sicherungen enthalten zusätzlich Einsatztagebuch und Geschäftsbuch als CSV und Excel. Externe Kopien werden per SSH/SFTP übertragen, optional GPG-verschlüsselt.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** 1. Automatische Pläne prüfen. 2. Externe Sicherung einrichten. 3. Notfallvorsorge (Recovery-Bootstrap, Vollpaket) abschließen. 4. Testwiederherstellung durchführen.

**Auswirkungen:** Ohne Sicherung gehen Daten bei Hardwareausfall verloren.

**Betriebsabhängigkeiten:** Core- und Dateisicherungen laufen auch bei aktivem Stab (Intervall „Stab“) und werden nie verschoben. Config-, Geo- und Systempakete werden bei aktivem Stab zurückgestellt; manuelle Pakete brauchen einen inaktiven Stab und ein Wartungsfenster.

**Empfehlungen:** Interne und externe Pläne aktiv, GPG ein, Vollpaket nach jeder Konfigurationsänderung, jährliche Testwiederherstellung.

**Fehlerbehebung:** Status „fehlgeschlagen“: Grund in der Tabelle, BACKUP.log über „Logfiles herunterladen“.

**Sicherheit:** Sicherungen enthalten alle Einsatzdaten. Externe Ziele nur über geprüfte SSH-Schlüssel, Dateien bevorzugt GPG-verschlüsselt.

### Automatische Sicherungspläne

**Zweck:** Schaltet die automatischen Sicherungen je Datenbereich (Core, Dateien, Config, System) für intern und extern ein oder aus.

**Funktionsweise:** Zwei Hauptschalter (interne/externe Automatik) und eine Tabelle Datenbereich × Ziel. Die Intervalle stehen unter „Intervalle und Aufbewahrung“. Ist die Automatik per Umgebungsvariable BACKUP_AUTO=off gesperrt, wird das angezeigt.

**Voraussetzungen:** Für externe Pläne eine eingerichtete externe Sicherung. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Hauptschalter und gewünschte Pläne setzen. Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Aktive Pläne erzeugen Sicherungen im Hintergrund.

**Betriebsabhängigkeiten:** Core/Dateien: auch bei aktivem Stab, mit eigenem Intervall. Config/Geo/System: bei aktivem Stab zurückgestellt und nach Stabsende nachgeholt.

**Empfehlungen:** Mindestens Core und Dateien intern und extern aktiv.

**Fehlerbehebung:** Kein Lauf: Hauptschalter, BACKUP_AUTO und „Nächster Lauf“ prüfen.

**Sicherheit:** Abgeschaltete Pläne bedeuten Datenverlustrisiko.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Interne Automatik | Hauptschalter für alle internen automatischen Sicherungen. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Deaktiviert, wenn der Master-Lock aktiv ist, eine andere Sicherungs- oder Rücksicherungsaktion läuft oder gespeichert wird |
| Externe Automatik | Hauptschalter für die automatische Übertragung zum externen Sicherungsziel. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Abhängig von: Externe Sicherung eingerichtet und Verbindung getestet |
| Zeitplan aktiv | Schaltet den Zeitplan dieses Datenbereichs (Core, Dateien, Config, System) für intern bzw. extern ein. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |

### Intervalle und Aufbewahrung

**Zweck:** Legt je Datenbereich und Ziel Intervalle, Startzeit, Aufbewahrung und Zusatzsicherungen bei Stabsbeginn/-ende fest.

**Funktionsweise:** Im Normalbetrieb gilt „Intervall normal“ ab der Startzeit, bei aktivem Stab „Intervall Stab“. Ältere Sicherungen über der Aufbewahrungsanzahl werden gelöscht. Je Plan werden letzter Erfolg, nächster Lauf und ggf. Grund für Verschiebung/Fehler angezeigt.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Werte ändern und mit „Speichern“ in der Kopfleiste des Bereichs übernehmen. „Abbrechen“ verwirft alle ungespeicherten Änderungen des Bereichs.

**Auswirkungen:** Kürzere Intervalle = geringerer möglicher Datenverlust, mehr Speicherbedarf.

**Betriebsabhängigkeiten:** „Intervall Stab“ gilt nur bei aktivem Stab; „bei Stabsbeginn/-ende“ erzeugt zusätzliche Sicherungen an diesen Zeitpunkten.

**Empfehlungen:** Core intern: Stab 15 Minuten, normal 60 Minuten; Aufbewahrung ≥ 5.

**Fehlerbehebung:** Speicherplatz knapp: Aufbewahrung reduzieren.

**Sicherheit:** Zu kleine Aufbewahrung löscht schnell ältere Stände.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Intervall normal | Sicherungsabstand im Normalbetrieb (kein aktiver Stab). | Bereich: Minuten, Grenzen je Datenbereich |
| Intervall Stab | Sicherungsabstand während eines aktiven Stabs (meist kürzer, z. B. 15 Minuten). | Bereich: ≥ 1 Minute; Im Betrieb: Core- und Dateisicherungen laufen im Stabsbetrieb weiter und werden nicht verschoben |
| Startzeit normal | Uhrzeit, an der sich die Intervalle im Normalbetrieb ausrichten (HH:MM). | – |
| Aufbewahren | Anzahl der aufbewahrten Sicherungen; ältere werden gelöscht. | Bereich: 1 bis max. 30/100/365 je Art |
| Bei Stabsbeginn | Erstellt zusätzlich eine Sicherung beim Hochfahren des Stabs. | – |
| Bei Stabsende | Erstellt zusätzlich eine Sicherung beim Beenden des Stabs. | – |
| Externe Zwischenarchive lokal behalten | Anzahl der für den externen Upload erzeugten Archive, die zusätzlich lokal bleiben. | Bereich: 1–100 |

### Notfallwiederherstellung

**Zweck:** Zeigt den Stand der Notfallvorsorge für den Totalausfall des Stabsservers und bietet die Notfallanleitung zum Download.

**Funktionsweise:** Angezeigt werden Recovery-Bootstrap, letztes Vollpaket (inkl. Geo) und dessen externe Kopie. Die Wiederherstellung erfolgt mit fullsetup im Recovery-Modus auf einem neuen Ubuntu-Server.

**Voraussetzungen:** Recovery-Bootstrap eingerichtet, Vollpaket erstellt und extern kopiert. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Bootstrap gemäß Installationsanleitung verschlüsseln, Vollpaket erstellen, extern übertragen, Schlüsselverwahrung und Testdatum bestätigen.

**Auswirkungen:** Nur mit vollständiger Vorsorge ist eine Wiederherstellung ohne den alten Server möglich.

**Betriebsabhängigkeiten:** Vollpakete nur bei inaktivem Stab im Wartungsfenster.

**Empfehlungen:** Testwiederherstellung mindestens jährlich.

**Fehlerbehebung:** „Recovery eingeschränkt“: Paket ohne Bootstrap – Bootstrap separat sichern.

**Sicherheit:** Private GPG-Schlüssel getrennt vom Server verwahren.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Private Schlüssel gesichert | Bestätigt, dass die privaten Recovery-Schlüssel (GPG) getrennt vom Stabsserver sicher verwahrt sind. | – |
| Letzte Testwiederherstellung | Datum der letzten erfolgreich geprüften Wiederherstellung auf einem Testsystem. | – |
| Bestätigung speichern | Speichert die Angaben zur Notfallvorsorge. Wirkt sofort beim Klick, ohne „Speichern“. | – |
| Notfallanleitung herunterladen | Lädt die Schritt-für-Schritt-Anleitung zur Wiederherstellung auf einem neuen Ubuntu-Server. | – |

### Recovery-Bootstrap

**Zweck:** Geschützte, GPG-verschlüsselte Hülle mit den Datenbank-Zugangsdaten und Schlüsseln, die zur Wiederherstellung auf einem neuen Server benötigt werden.

**Funktionsweise:** Der Bootstrap wird beim Setup (Option --backup-recovery-key) bzw. über den lokalen Root-Wartungszugang mit dem öffentlichen GPG-Schlüssel eines separaten Recovery-Rechners verschlüsselt und in jedes Vollpaket aufgenommen. Bei der Wiederherstellung entschlüsselt der Recovery-Rechner die Hülle; fullsetup prüft die Übereinstimmung der Originalzugänge vor der Provisionierung.

**Voraussetzungen:** GPG-Schlüsselpaar auf einem separaten Recovery-Rechner; lokaler Root-Zugang zum Stabsserver.

**Einrichtung:** 1. Auf dem Recovery-Rechner GPG-Schlüssel erzeugen und den privaten Schlüssel sichern. 2. Öffentlichen Schlüssel zum Stabsserver übertragen und den Bootstrap gemäß Installationsanleitung verschlüsseln. 3. Vollpaket erstellen und extern ablegen.

**Auswirkungen:** Status „Eingerichtet“: Vollpakete gelten als „Recovery vorbereitet“. Fehlt der Bootstrap, sind Vollpakete nur mit zusätzlich separat gesichertem, passendem Bootstrap wiederherstellbar.

**Betriebsabhängigkeiten:** Unabhängig vom Stab; Vollpakete selbst nur bei inaktivem Stab im Wartungsfenster.

**Empfehlungen:** Privaten Recovery-Schlüssel offline (z. B. verschlüsselter USB-Stick im Tresor) und in zweifacher Ausfertigung verwahren.

**Fehlerbehebung:** „Fehlt“: Einrichtung nachholen. „Status ausständig“: Statusabfrage fehlgeschlagen – Seite neu laden, Logs prüfen.

**Sicherheit:** Der Bootstrap enthält hochsensible Zugangsdaten und verlässt den Server nur verschlüsselt. Ohne privaten Schlüssel ist er nicht nutzbar.

### Externe Sicherung einrichten

**Zweck:** Sechsstufiger, anbieterunabhängiger Assistent für ein externes Sicherungsziel per SSH/SFTP, damit Sicherungen auch bei Verlust des Stabsservers erhalten bleiben.

**Funktionsweise:** Schritte: 1. Sicherungsziel (Host, Port, Benutzer, Zielverzeichnis), 2. Zugangsschlüssel, 3. Server-Fingerabdruck prüfen, 4. optionale GPG-Dateiverschlüsselung, 5. Verbindungstest (SSH-Anmeldung, Schreibrecht, Testdatei mit SHA-256), 6. externe Automatik. Erledigte Schritte sind grün, der nächste offene Schritt ist markiert. Der Erfolg des Tests bleibt für das geprüfte Ziel und die geprüften Schlüssel gespeichert.

**Voraussetzungen:** Ein SSH/SFTP-Zugang beim Zielanbieter mit Schreibrecht im Zielverzeichnis. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Die Schritte der Reihe nach abarbeiten; Eingaben in Schritt 1 und die GPG-Wahl mit „Speichern“ übernehmen, danach Verbindung testen und die externe Automatik samt mindestens einem externen Zeitplan aktivieren.

**Auswirkungen:** Nach Abschluss überträgt EINFO Sicherungen automatisch bzw. auf Anforderung zum Ziel; „Vorhandene Sicherungen“ zeigt den externen Status.

**Betriebsabhängigkeiten:** Übertragungen laufen auch bei aktivem Stab. Nach einer Notfallwiederherstellung wartet die externe Automatik auf einen erneuten erfolgreichen Verbindungstest und verfügbare Schlüssel.

**Empfehlungen:** GPG einschalten, den Fingerabdruck über einen zweiten Kanal prüfen und beim Anbieter einen eigenen, eingeschränkten Benutzer verwenden.

**Fehlerbehebung:** Verbindungstest schlägt fehl: Host/Port, hinterlegten öffentlichen Schlüssel, Fingerabdruck und Schreibrecht prüfen; Details im BACKUP.log (Wartung → Logfiles herunterladen).

**Sicherheit:** Ohne GPG liegen die Dateien am Ziel unverschlüsselt (nur die Übertragung ist verschlüsselt). Der private SSH-Schlüssel verlässt den Server nicht.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Host | Hostname oder IP des externen Sicherungsziels (SSH/SFTP). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | – |
| Port | SSH-Port des Ziels. | Bereich: 1–65535; Standard: 22 |
| Benutzer | SSH-Benutzer am Ziel. | – |
| Zielverzeichnis | Verzeichnis am Ziel, z. B. /srv/backup/einfo. Der Benutzer braucht Schreibrecht. | – |
| Öffentlichen Schlüssel kopieren | Kopiert den öffentlichen SSH-Zugangsschlüssel in die Zwischenablage, um ihn beim Zielanbieter zu hinterlegen. | – |
| Öffentlichen Schlüssel herunterladen | Lädt den öffentlichen SSH-Schlüssel als Datei. | – |
| Zugangsschlüssel erstellen | Erzeugt einen SSH-Schlüssel (oder verwendet den vorhandenen). Der private Schlüssel bleibt am Server. | Abhängig von: Schritt 1 gespeichert |
| Details anzeigen | Zeigt Pfad, öffentlichen Schlüssel und Fingerabdruck. | – |
| Pfad zum privaten SSH-Schlüssel | Nur ändern, wenn ein vorhandener Schlüssel verwendet werden soll. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | **Achtung:** Der private Schlüssel darf den Server nicht verlassen |
| Öffentlicher SSH-Schlüssel | Nur lesbar – zum Hinterlegen beim Ziel. | – |
| Server-Fingerabdruck abrufen | Liest den Host-Schlüssel des Ziels. Danach mit einer vertrauenswürdigen Angabe des Anbieters vergleichen. | – |
| Details anzeigen | Zeigt Typ, Fingerabdruck und Host-Schlüssel. | – |
| Fingerabdruck bestätigen | Speichert den Host-Schlüssel als vertrauenswürdig. | **Achtung:** Nur nach Vergleich bestätigen – sonst ist ein Angriff auf die Übertragung möglich |
| GPG-Dateiverschlüsselung | Verschlüsselt externe Sicherungsdateien zusätzlich mit GPG. Ohne GPG liegen die Dateien am Ziel unverschlüsselt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: Optional (empfohlen) |
| Details anzeigen | Zeigt den hinterlegten GPG-Empfänger. | – |
| Öffentlicher GPG-Schlüssel | Datei .asc/.pgp mit dem öffentlichen Schlüssel des Recovery-Rechners. | – |
| GPG-Empfänger importieren | Importiert den öffentlichen Schlüssel und speichert ihn als Empfänger. | **Achtung:** Ohne den privaten Schlüssel am Recovery-Rechner sind die Sicherungen nicht entschlüsselbar |
| Verbindung testen | Prüft SSH-Anmeldung, Schreibrecht und die Übertragung einer Testdatei mit SHA-256. | – |
| Externe Automatik | Aktiviert die externe Automatik (wie unter „Automatische Sicherungspläne“). Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Deaktiviert, wenn die Verbindung noch nicht erfolgreich getestet wurde |
| Zu den Sicherungsplänen | Springt zu den automatischen Sicherungsplänen. | – |

### SSH-Schlüsselverwaltung (Schritt 2)

**Zweck:** Erzeugt und verwaltet den SSH-Zugangsschlüssel, mit dem EINFO sich am externen Sicherungsziel anmeldet.

**Funktionsweise:** EINFO erzeugt (oder verwendet einen vorhandenen) Schlüssel; der private Teil bleibt am Server, der öffentliche Teil wird kopiert oder heruntergeladen und beim Zielanbieter für den eingetragenen Benutzer hinterlegt. Die Details zeigen Pfad, öffentlichen Schlüssel und Fingerabdruck.

**Voraussetzungen:** Schritt 1 (Ziel) gespeichert und vom Server bestätigt.

**Einrichtung:** „Zugangsschlüssel erstellen oder wiederverwenden“ → „kopieren“ oder „herunterladen“ → beim Anbieter in authorized_keys eintragen.

**Auswirkungen:** Ermöglicht passwortlose, automatisierte Übertragungen (BatchMode).

**Betriebsabhängigkeiten:** Unabhängig vom Stab; der Schlüssel wird nur bei der Einrichtung oder bei einem Wechsel des Ziels geändert.

**Empfehlungen:** Beim Anbieter einen eigenen, auf das Sicherungsverzeichnis beschränkten Benutzer verwenden.

**Fehlerbehebung:** „Permission denied (publickey)“ beim Verbindungstest: öffentlichen Schlüssel und Benutzer beim Anbieter prüfen.

**Sicherheit:** Den privaten Schlüssel nie exportieren. Ein geänderter Schlüsselpfad muss auf einen Schlüssel mit restriktiven Dateirechten zeigen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Öffentlichen Schlüssel kopieren | Kopiert den öffentlichen SSH-Zugangsschlüssel in die Zwischenablage, um ihn beim Zielanbieter zu hinterlegen. | – |
| Öffentlichen Schlüssel herunterladen | Lädt den öffentlichen SSH-Schlüssel als Datei. | – |
| Zugangsschlüssel erstellen | Erzeugt einen SSH-Schlüssel (oder verwendet den vorhandenen). Der private Schlüssel bleibt am Server. | Abhängig von: Schritt 1 gespeichert |
| Details anzeigen | Zeigt Pfad, öffentlichen Schlüssel und Fingerabdruck. | – |
| Pfad zum privaten SSH-Schlüssel | Nur ändern, wenn ein vorhandener Schlüssel verwendet werden soll. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | **Achtung:** Der private Schlüssel darf den Server nicht verlassen |
| Öffentlicher SSH-Schlüssel | Nur lesbar – zum Hinterlegen beim Ziel. | – |

### Identität des Zielservers (Schritt 3)

**Zweck:** Stellt sicher, dass Sicherungen nur an den echten Zielserver übertragen werden.

**Funktionsweise:** EINFO ruft den Host-Schlüssel des Ziels ab. Nach dem Vergleich mit einer vertrauenswürdigen Angabe des Anbieters wird er bestätigt und fest hinterlegt (Host-Key-Pinning). Alle Übertragungen und Löschungen prüfen ihn.

**Voraussetzungen:** Schritte 1 und 2 erledigt.

**Einrichtung:** „Server-Fingerabdruck abrufen“ → Details öffnen → mit Anbieterangabe vergleichen → „Geprüften Fingerabdruck bestätigen“.

**Auswirkungen:** Verbindungen zu einem Server mit abweichendem Schlüssel werden abgelehnt.

**Betriebsabhängigkeiten:** Unabhängig vom Stab; eine erneute Bestätigung ist nur nach Server- oder Hostwechsel nötig.

**Empfehlungen:** Fingerabdruck über einen zweiten Kanal (Kundenportal, Telefon) verifizieren.

**Fehlerbehebung:** Nach Server- oder Hostwechsel schlägt die Verbindung fehl: Fingerabdruck erneut abrufen, prüfen und bestätigen.

**Sicherheit:** Ungeprüftes Bestätigen ermöglicht Man-in-the-Middle-Angriffe auf die Sicherungen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Server-Fingerabdruck abrufen | Liest den Host-Schlüssel des Ziels. Danach mit einer vertrauenswürdigen Angabe des Anbieters vergleichen. | – |
| Details anzeigen | Zeigt Typ, Fingerabdruck und Host-Schlüssel. | – |
| Fingerabdruck bestätigen | Speichert den Host-Schlüssel als vertrauenswürdig. | **Achtung:** Nur nach Vergleich bestätigen – sonst ist ein Angriff auf die Übertragung möglich |

### GPG-Verschlüsselung (Schritt 4, optional)

**Zweck:** Verschlüsselt externe Sicherungsdateien zusätzlich zur SSH-Transportverschlüsselung.

**Funktionsweise:** Mit GPG werden Dateien vor der Übertragung für den hinterlegten Empfängerschlüssel (Recovery-Rechner) verschlüsselt. Ohne GPG werden sie über SSH/SFTP übertragen und am Ziel im Klartext gespeichert – der Assistent weist darauf hin. Bestand, Rotation und Löschung unterstützen beide Varianten.

**Voraussetzungen:** Öffentlicher GPG-Schlüssel (.asc) des Recovery-Rechners.

**Einrichtung:** Häkchen setzen → Schlüsseldatei wählen → „GPG-Empfänger importieren und speichern“ → Modus mit „Speichern“ übernehmen.

**Auswirkungen:** Externe Sicherungen sind nur mit dem privaten Schlüssel lesbar; vor einer Wiederherstellung auf dem Recovery-Rechner entschlüsseln.

**Betriebsabhängigkeiten:** Unabhängig vom Stab; gilt für alle folgenden externen Übertragungen.

**Empfehlungen:** Einschalten, sobald das Ziel nicht vollständig unter eigener Kontrolle steht.

**Fehlerbehebung:** Import schlägt fehl: Datei muss einen öffentlichen OpenPGP-Schlüssel enthalten.

**Sicherheit:** Geht der private Schlüssel verloren, sind die externen Sicherungen unbrauchbar.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| GPG-Dateiverschlüsselung | Verschlüsselt externe Sicherungsdateien zusätzlich mit GPG. Ohne GPG liegen die Dateien am Ziel unverschlüsselt. Wirkt erst nach „Speichern“ in der Kopfleiste des Bereichs; „Abbrechen“ verwirft die Änderung. | Standard: Optional (empfohlen) |
| Details anzeigen | Zeigt den hinterlegten GPG-Empfänger. | – |
| Öffentlicher GPG-Schlüssel | Datei .asc/.pgp mit dem öffentlichen Schlüssel des Recovery-Rechners. | – |
| GPG-Empfänger importieren | Importiert den öffentlichen Schlüssel und speichert ihn als Empfänger. | **Achtung:** Ohne den privaten Schlüssel am Recovery-Rechner sind die Sicherungen nicht entschlüsselbar |

### Vorhandene Sicherungen

**Zweck:** Zeigt alle internen und externen Sicherungen in einer Tabelle (eine Zeile je Sicherung) mit allen Aktionen.

**Funktionsweise:** Spalten: Sicherungsart, Erstellt, Datenstand, Größe, Auslöser, Status intern/extern, Aktionen. Je nach Art: Download, Journale (ETB/GB als CSV/Excel), Rücksichern, Extern übertragen, Intern/Extern löschen. Der externe Bestand wird auf Anforderung abgerufen.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Filter setzen, ggf. „Externen Bestand abrufen“.

**Auswirkungen:** Löschaktionen wirken sofort und endgültig; gelöscht wird nicht, solange eine Sicherung erstellt oder übertragen wird.

**Betriebsabhängigkeiten:** Lokales Löschen von Dateisicherungen ist auch bei aktivem Stab erlaubt.

**Empfehlungen:** Vor dem Löschen prüfen, ob eine externe Kopie existiert.

**Fehlerbehebung:** „Abschluss-Audit fehlt“ oder „fehlgeschlagen“: Grund in der Zeile, BACKUP.log prüfen.

**Sicherheit:** Jedes Löschen wird im Audit protokolliert; extern wird nur über die geprüfte SSH-Verbindung gelöscht.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Filter Sicherungsart | Zeigt nur Sicherungen einer Art. | – |
| Filter Speicherort | Intern, extern oder alle. | – |
| Sortierung | Neueste oder älteste zuerst. | – |
| Externen Bestand abrufen | Liest die Sicherungen am externen Ziel ein. | – |
| Download | Lädt die Sicherung herunter. | – |
| Journal herunterladen | Lädt Einsatztagebuch (ETB) bzw. Geschäftsbuch (GB) dieser Sicherung als CSV oder Excel. | – |
| Rücksichern | Übernimmt diese Sicherung als Quelle in „Rücksicherung“. | – |
| Extern übertragen | Überträgt die Sicherung zum externen Ziel. | Abhängig von: Externe Sicherung eingerichtet |
| Intern löschen | Löscht die lokale Sicherung nach Rückfrage. | **Achtung:** Nicht rückgängig zu machen |
| Extern löschen | Löscht die Kopie am externen Ziel nach Rückfrage. | **Achtung:** Nicht rückgängig zu machen |
| Extern herunterladen | Lädt eine Sicherung vom externen Ziel herunter (ggf. GPG-verschlüsselt). | – |
| Wiederherstellen | Spielt die Dateisicherung zurück. Es wird KEINE automatische Sicherung davor erstellt. | **Achtung:** Enthaltene Dateien werden überschrieben – bei Bedarf vorher manuell sichern |

### Manuelle Sicherung

**Zweck:** Erstellt auf Anforderung ein operatives Paket (Core + Dateien), eine Config-Sicherung oder ein Vollpaket (inkl. Geo).

**Funktionsweise:** Zeigt den Status der drei Datenbanken. Pakete werden im Wartungsfenster erstellt (EINFO kurz nicht verfügbar); Config-Sicherungen laufen ohne Wartungsfenster.

**Voraussetzungen:** Verifiziert inaktiver Stab; für Pakete verfügbares Wartungsfenster; für Vollpakete idealerweise Recovery-Bootstrap. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Art wählen → „Sicherung starten“ → Rückfragen bestätigen.

**Auswirkungen:** Neue Sicherung erscheint in „Vorhandene Sicherungen“.

**Betriebsabhängigkeiten:** Bei aktivem Stab gesperrt; automatische Core- und Dateisicherungen laufen dort weiter.

**Empfehlungen:** Vor Updates, Rücksicherungen und Initialsetup eine manuelle Sicherung erstellen.

**Fehlerbehebung:** Schaltfläche gesperrt: laufende Sicherung, aktiver Stab oder kein Wartungsfenster.

**Sicherheit:** Pakete enthalten alle Daten – Downloads sicher verwahren.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Art der manuellen Sicherung | Operatives Paket (Core + Dateien), Config oder Vollpaket (inkl. Geo). | – |
| Sicherung starten | Startet die manuelle Sicherung. | Deaktiviert, wenn eine Sicherung läuft, der Stab aktiv ist oder kein Wartungsfenster verfügbar ist; **Achtung:** Pakete laufen im Wartungsfenster – EINFO ist währenddessen kurz nicht verfügbar |

### Rücksicherung

**Zweck:** Ersetzt den Inhalt einer Datenbank (Core, Config, Geo) oder des Systems (Systempaket/Vollpaket) durch eine Sicherung; außerdem Dateirücksicherung vom PC.

**Funktionsweise:** Quelle ist eine in der Tabelle gewählte Sicherung oder eine hochgeladene Datei. Der Restore-Dienst muss das Ziel freigeben; während der Rücksicherung ist der Wartungsmodus aktiv. Es wird KEINE automatische Sicherheitssicherung vor der Rücksicherung erstellt – die Rollback-Arbeitskopien sind keine Sicherung.

**Voraussetzungen:** Vertrauenswürdige Sicherung derselben Installation; bei Systempaketen SHA-256 aus der unabhängigen Sicherungsinformation. Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** 1. Ziel wählen. 2. Sicherung wählen oder Datei hochladen. 3. Herkunft bestätigen, ggf. SHA-256 eingeben. 4. Datenbanknamen eintippen. 5. Rücksichern und Rückfrage bestätigen.

**Auswirkungen:** Alle bisherigen Inhalte des Ziels werden ersetzt; nach Rücksicherung des Benutzerbestands ist eine erneute Anmeldung nötig.

**Betriebsabhängigkeiten:** Nur außerhalb aktiver Stabsarbeit; laufende Simulation/Chatbot-Worker vorher anhalten. Warten Sie auch das Ende aller Scan-Aufträge einschließlich der KI-Auswertung ab. Eine Zeitüberschreitung beim Warten bricht den Wartungsbeginn ab.

**Empfehlungen:** Unmittelbar davor manuell sichern; danach Funktionen stichprobenartig prüfen.

**Fehlerbehebung:** „SQL-Rücksicherung gesperrt“: Hinweis lesen (HTTP-Fehler, Zeitüberschreitung, fehlende Freigabe) und „Restore-Status erneut prüfen“. Siehe Installationshandbuch „PostgreSQL-Rücksicherung“.

**Sicherheit:** Unwiderruflich. Nur Sicherungen aus vertrauenswürdiger Quelle verwenden.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Rücksicherungsziel | Core, Config, Geo oder System-/Vollpaket. | – |
| Andere Datei verwenden | Hebt die Auswahl der lokalen Sicherung auf, um eine Datei hochzuladen. | – |
| Status aktualisieren | Prüft erneut, ob die Rücksicherung beginnen kann. | – |
| Sicherungsdatei | Dump (.dump) bzw. Systempaket (.tar). | – |
| Vertrauenswürdige Herkunft | Bestätigt, dass die Sicherung aus einer vertrauenswürdigen Quelle stammt. | – |
| SHA-256 | Prüfsumme aus der unabhängigen Sicherungsinformation (64 Hex-Zeichen). | Abhängig von: Ziel System-/Vollpaket |
| Datenbankname bestätigen | Name der Zieldatenbank eintippen, um den vollständigen Ersatz zu bestätigen. | – |
| Rücksichern | Ersetzt alle Inhalte des Ziels durch die Sicherung. Vorher erfolgt KEINE automatische Sicherheitssicherung. | **Achtung:** Unwiderruflich. Vorher eine aktuelle Sicherung erstellen |
| Restore-Status erneut prüfen | Fragt die Freigabe der Rücksicherung erneut ab. | – |
| ESAS-Sicherung vom PC | Heruntergeladene Dateisicherung (.tar.gz). | – |
| Hochladen und wiederherstellen | Lädt die Datei hoch und stellt die Dateien wieder her. Keine automatische Sicherung davor. | **Achtung:** Enthaltene Dateien werden überschrieben |

### Wartung

**Zweck:** Bündelt Initialsetup, Archivierung und den Download der Logfiles.

**Funktionsweise:** Initialsetup bereitet einen neuen Normalbetrieb vor, Archive erzeugt das rücksicherbare Einsatzarchiv, Logfiles liefert alle technischen Logs als ZIP.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** Aktion wählen und Rückfragen bestätigen.

**Auswirkungen:** Initialsetup löscht operative Daten (nach Archiv); Archiv und Logs ändern nichts.

**Betriebsabhängigkeiten:** Archive nur nach Stabsende; Initialsetup nach Stabsende oder vor einer Übung.

**Empfehlungen:** Reihenfolge nach einem Einsatz: Stab beenden → Archive → Initialsetup.

**Fehlerbehebung:** Fehlermeldung unter den Schaltflächen; Logfiles herunterladen.

**Sicherheit:** Initialsetup ist endgültig.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Initialsetup | Archiviert den Arbeitsbereich und erstellt einen leeren Normalbetrieb: operative Daten (Board, Protokoll, Aufgaben, Simulationsreste, manuelle Fahrzeugpositionen) werden zurückgesetzt, Konfigurationen bleiben. | **Achtung:** Nach Rückfrage endgültig. Vorher archivieren/sichern |
| Archive | Erstellt ein ZIP „Einsatztitel_Datum“ mit einfo_core.dump, einfo_config.dump, files.tar.gz und ETB/Geschäftsbuch als CSV und Excel und lädt es herunter. Bei Rücksicherung zuerst files.tar.gz über „Rücksicherung von diesem PC“ einspielen, danach die DB-Dumps. | Abhängig von: Nur nach Stabsende |
| Logfiles herunterladen | Lädt alle technischen Logs als ZIP – für die Fehlerdiagnose. | – |

### Archivierung

**Zweck:** Erstellt das Einsatzarchiv als ZIP „<Einsatztitel>_<Datum>.zip“ und lädt es herunter.

**Funktionsweise:** Enthält einfo_core.dump, einfo_config.dump und files.tar.gz mit Dateiinhalten einschließlich referenzierter Anhänge, Dateiobjekte und Core-Archive. Einsatztagebuch, Geschäftsbuch-Übersicht und Meldungshistorie liegen je als CSV und Excel bei, archiv-info.json enthält die Prüfsummen.

**Voraussetzungen:** Stab beendet (Config-Sicherungen sind bei aktivem Stab gesperrt). Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** „Archive“ klicken und warten, bis der Download startet. Rücksicherung auf einem eingerichteten, kompatiblen System bei inaktivem Stab: ZIP entpacken und Prüfsummen aus archiv-info.json kontrollieren. Unter „Sicherung & Wartung“ → „Rücksicherung von diesem PC“ zuerst files.tar.gz auswählen und „Datei hochladen und wiederherstellen“ ausführen. Nach erfolgreicher Dateirücksicherung unter „Gesamte DB rücksichern“ einfo_core.dump für Core und einfo_config.dump für Config einzeln zurücksichern (jeweils passendes Ziel wählen, Herkunft bestätigen, Datenbanknamen eintippen). Bei Bedarf neu anmelden.

**Auswirkungen:** Es werden keine Einsatzdaten geändert oder gelöscht; es entsteht nur das ZIP-Archiv.

**Betriebsabhängigkeiten:** Nur nach Stabsende möglich, weil Config-Sicherungen während der Stabsarbeit gesperrt sind.

**Empfehlungen:** Archiv-ZIP an zwei Orten ablegen. Vor Rücksicherung eine aktuelle Sicherung erstellen. Für die vollständige Notfallwiederherstellung eines leeren Ersatzservers samt Geo und Recovery-Bootstrap ein separates Vollpaket aufbewahren.

**Fehlerbehebung:** „Nur nach Stabsende möglich“: Stab beenden. Werden fehlende oder beschädigte Dateireferenzen gemeldet, zuerst die passende files.tar.gz erfolgreich rücksichern und dann den Dump erneut versuchen.

**Sicherheit:** Das Archiv enthält vertrauliche Einsatzdaten.

### Initialsetup

**Zweck:** Setzt den operativen Arbeitsbereich zurück und erstellt einen leeren Normalbetrieb.

**Funktionsweise:** Nach einem geprüften ZIP-Archiv werden alle operativen Core-Daten (Einsatzboard, Geschäftsbuch, ETB, Aufgaben, Simulationsreste, manuelle Fahrzeugpositionen) entfernt; Nummernkreise beginnen bei 1. Konfiguration, Benutzer, Dateiablage, Postfächer und Gruppenstandorte bleiben. Auch „Stab hochfahren“ verwendet das Initialsetup.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** „Initialsetup“ → Rückfrage bestätigen.

**Auswirkungen:** Leerer Normalbetrieb; vorheriger Stand nur noch im Archiv.

**Betriebsabhängigkeiten:** Nach Stabsende entsperrt das Initialsetup Geschäftsbuch, ETB, Aufgaben und Dateiablage wieder (Normalbetrieb).

**Empfehlungen:** Vorher „Archive“ ausführen und herunterladen.

**Fehlerbehebung:** Abbruch: Meldung lesen, Logs prüfen; erneut ausführen setzt fort.

**Sicherheit:** Endgültig für operative Daten.

### Einsatzboard zurücksetzen

**Zweck:** Löscht alle Einsatzdaten des Boards endgültig – Zustand wie nach einer Neuinstallation.

**Funktionsweise:** Gelöscht werden Einsatzstellen samt Historie, Abschnitte, Zuordnungen, GPS, Einheiten- und Gruppenstatus und das Board-Audit; der Einsatznummernkreis beginnt bei 1; Einheiten werden aus den Fahrzeugstammdaten neu angelegt. ETB und Geschäftsbuch bleiben, Verweise auf gelöschte Einsatzstellen werden gelöst.

**Voraussetzungen:** Nur Benutzer mit der Rolle Admin. Nach einem Server-Neustart muss zuerst der Master-Key entsperrt werden, sonst sind Eingaben gesperrt.

**Einrichtung:** „Board zurücksetzen“ → Rückfrage bestätigen.

**Auswirkungen:** Einsatzboard und Lagekarte sind leer.

**Betriebsabhängigkeiten:** In jedem Zustand möglich – während aktiver Stabsarbeit nur mit Absprache mit LtStb/S2.

**Empfehlungen:** Vorher eine Core-Sicherung bzw. ein Archiv erstellen und den Zeitpunkt mit LtStb abstimmen.

**Fehlerbehebung:** Fehlermeldung neben der Schaltfläche; Logs prüfen.

**Sicherheit:** Nicht rückgängig zu machen.

Bedienelemente:

| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |
|---|---|---|
| Board zurücksetzen | Löscht alle Einsatzdaten des Einsatzboards endgültig aus der Datenbank (Zustand wie nach einer Neuinstallation). | **Achtung:** Nicht rückgängig zu machen. ETB und Geschäftsbuch bleiben unverändert |

<!-- END: ADMIN-PANELHILFE -->

## Besondere Situationen

### Erststart

Beim allerersten Start legen Sie unter `/user-firststart` den Master-Key und den ersten Admin-Benutzer an. Ein neuer
Erststart ist keine Wiederherstellung bestehender Konten.

### Admin-Zugang verloren

Keine einzelnen Benutzerdateien löschen. Falls ein anderer Administrator und der Master-Key verfügbar sind, das
Passwort über die Benutzerverwaltung ändern. Andernfalls einen berechtigten Systemadministrator hinzuziehen: im
Wartungsfenster den öffentlichen Zugriff sperren, EINFO stoppen und den Benutzerbestand aus einer passenden,
vollständigen Sicherung wiederherstellen (keine Stände verschiedener Sicherungen mischen). Eine Sicherung mit
unbekanntem Master-Key kann diesen nicht ersetzen. Einzelheiten stehen im Installationshandbuch.

### Fehlerdiagnose

* **Wartung → Logfiles herunterladen** liefert alle technischen Logs als ZIP (u. a. EINFO, WMS, BACKUP.log mit
  Phase, Dauer und festen Fehlerursachen, PostgreSQL-Restore, MAIL.log sowie eine nginx-Diagnose). Die Logs enthalten
  keine Passwörter, SQL-Texte oder Anfrageinhalte. Der Export funktioniert auch im Wartungsmodus.
* Status und Fehler einzelner Funktionen stehen direkt im jeweiligen Abschnitt (z. B. Sicherungstabelle, Wetterstatus,
  Postfach-Test, Restore-Freigabe).

## Wichtige Adressen

| Adresse | Inhalt |
|---|---|
| `/` | Einsatzboard |
| `/aufgaben` | Aufgabenboard |
| `/#/protokoll` | Meldestelle |
| `/#/protokolle` | Protokolle (Geschäftsbuch, Einsatztagebuch, Journale) |
| `/#/kontakte`, `/#/postfach`, `/#/dateien` | Kontakte, Postfach, Dateiablage |
| `/status` | Statusseite (Zusätze siehe Hilfe Einsatzboard) |
| `/user-login`, `/user-admin`, `/user-firststart` | Anmeldung, Adminpanel, Erststart |
| `/Hilfe.pdf`, `/Hilfe_Meldestelle.pdf`, `/Hilfe_Protokolle.pdf`, `/Hilfe_Aufgabenboard.pdf`, `/Hilfe_Kontakte.pdf`, `/Hilfe_Postfach.pdf`, `/Hilfe_Dateiablage.pdf`, `/Hilfe_Admin.pdf` | Hilfen (i-Button) |
| `/ESAS_Was_ist_neu_seit_Version_1_4.pdf` | Versionsübersicht seit ESAS 1.4 |

## Navigation

Rechts unten öffnet **i** diese Hilfe; der rote Button meldet ab. Mit den Buttons **E**, **A**, **M**, **K**, **@**,
**D** und **P** wechseln Sie zu Einsatzboard, Aufgabenboard, Meldestelle, Kontakte, Postfach, Dateiablage und
Protokolle; **⚙** führt zurück ins Adminpanel.

## Arbeitsplatz S6 – Kommunikation

Unter Darstellung → Arbeitsansichten S6 aktivieren und Meldungen, Aufgaben, Einsatzboard bzw. weitere berechtigte Module wählen. Unter Zugang & Benutzer → Rollen kann **Kachel-Kontakt** unabhängig vom Einsatzboard auf Kein Zugriff oder Bearbeiten gestellt werden. Der SKKM-Standard S6 gewährt Kontakt-, Aufgaben- und Meldestellen-Bearbeitung, Einsatzboard nur Lesen, Personal und Protokolle keinen Zugriff. Gespeicherte Rechte werden nicht automatisch verändert. Anzeige-Rollen haben kein Schreibrecht. Die Kontaktsichtbarkeit bleibt unverändert.

Die S6-Kontaktübersicht kann unter Darstellung → Arbeitsansichten als eigenes Panel hinzugefügt werden. Sie setzt Einsatzboard-Leserecht voraus; die Bearbeitung bleibt vom Kachel-Kontaktrecht abhängig.
