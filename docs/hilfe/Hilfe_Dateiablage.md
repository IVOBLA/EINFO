# ESAS/EINFO – Dateiablage

Benutzerhandbuch für das Stabspersonal. Version 2.1, Stand 12/2026.

## Übersicht

Die Dateiablage ist der gemeinsame Dokumentenspeicher des Stabs. Lagekarten, Berichte, Fotos, Listen oder
Anhänge aus E-Mails werden hier abgelegt und stehen allen berechtigten Stabsstellen sofort zur Verfügung.

Die Dateiablage öffnen Sie über den Button **D** rechts unten oder direkt über die Adresse `/#/dateien`.
Die Bedienung ist an den Windows-Explorer angelehnt.

Die Dateien liegen am ESAS-Server und sind Teil der automatischen Sicherung. Änderungen anderer Benutzer
(neue Dateien, Ordner, Umbenennungen) erscheinen ohne Neuladen der Seite.

## Rechte

Die Schaltflächen für Hochladen und Neu fehlen bei reinem Leserecht. Umbenennen, Freigabe und Löschen werden nur eingeblendet, wenn das jeweilige Recht für den ausgewählten Eintrag besteht; lesbare Dateien können weiterhin geöffnet und heruntergeladen werden.

### Rechtestufen

Für jeden Ordner gilt je Rolle eine von drei Stufen:

| Stufe | Symbol | Was ist erlaubt |
|---|---|---|
| kein Zugriff | – | Der Ordner wird nicht angezeigt. |
| Lesen | 👁 | Ordner sehen, Dateien ansehen und herunterladen. |
| Schreiben | ✎ | Zusätzlich hochladen, Unterordner anlegen, eigene Dateien und Ordner umbenennen und löschen. |

### Grundregeln

* Ganz oben in der Dateiablage dürfen alle Stabsstellen lesen und schreiben.
* Ein Ordner ohne eigene Freigabe übernimmt die Freigabe des Ordners darüber (Vererbung). Ändert sich die
  Freigabe oben, gilt sie automatisch auch für die Unterordner.
* Die Stabsstelle, die einen Ordner angelegt hat, hat darin und in allen Unterordnern **immer** Lesen und
  Schreiben. Das kann keine Freigabe einschränken.
* LtStb, LtStbStv und Admin dürfen immer alles.

### Wer darf was

| Aktion | Erlaubt für |
|---|---|
| Ordner öffnen, Dateien herunterladen | Rollen mit Lesen oder Schreiben. |
| Hochladen, Ordner anlegen | Rollen mit Schreiben im aktuellen Ordner. |
| Umbenennen, Löschen | Benutzer, der die Datei bzw. den Ordner angelegt hat, sowie LtStb, LtStbStv und Admin – jeweils nur mit Schreibrecht im Ordner. |
| Freigabe eines Ordners ändern | Benutzer, der den Ordner angelegt hat, sowie LtStb, LtStbStv und Admin. |

Ihr eigenes Recht im aktuellen Ordner zeigt das Symbol **ⓘ** rechts in der Adressleiste, wenn Sie mit der
Maus darauf zeigen. Haben Sie nur Leserecht, steht dort „👁 ⓘ“ und die Schaltflächen zum Hochladen und für
„Neu“ werden ausgeblendet.

## Aufbau der Seite

### Kopfbereich

| Element | Bedeutung |
|---|---|
| Suche | Filtert den aktuellen Ordner nach Name, Benutzer („Von“) und anlegender Stabsstelle. |
| + Hochladen | Dateien vom eigenen Rechner hochladen. |
| Aktualisieren | Ordner neu laden. |

### Adressleiste

| Element | Bedeutung |
|---|---|
| ← / → | Zurück und Vor (wie im Browser bzw. Explorer). |
| ↑ | Eine Ebene höher. |
| ↻ | Aktualisieren. |
| Pfad | 🗂 Dateiablage › Ordner › Unterordner – ein Klick auf einen Teil springt dorthin. |
| ⓘ | Eigenes Recht, Freigabe des Ordners und Kurzhilfe (Maus darauf). |

### Befehlsleiste

| Button | Funktion |
|---|---|
| ⊕ Neu ▾ | Ordner anlegen oder Dateien hochladen. |
| 📂 | Ausgewählten Ordner bzw. ausgewählte Datei öffnen. |
| ⤓ | Ausgewählte Datei herunterladen. |
| ✎ | Ausgewählten Eintrag umbenennen. |
| 🔒 | Freigabe des ausgewählten Ordners bearbeiten. |
| 🗑 | Ausgewählten Eintrag löschen. |
| ⇅ Sortieren ▾ | Sortierung nach Name, Änderungsdatum, Typ, Größe oder Von, auf- oder absteigend. |

Ausgegraute Buttons sind für den gewählten Eintrag bzw. mit Ihrem Recht nicht möglich. Rückmeldungen
(z. B. „3 Datei(en) hochgeladen.“ oder Fehler) erscheinen rechts in der Befehlsleiste.

### Navigationsbereich (links)

| Eintrag | Zeigt |
|---|---|
| 🏠 Meine | Nur Ordner und Dateien der eigenen Stabsstelle. **Standard beim Öffnen der Seite.** |
| 🗂 Alle Ordner & Dateien | Alles, was Sie sehen dürfen. |
| Angelegt von Stabsstelle | Nur Einträge, die die gewählte Stabsstelle angelegt hat. |

Ein Klick im Navigationsbereich springt an den Anfang der Dateiablage (oberste Ebene).

**Tipp:** Finden Sie einen Ordner einer anderen Stabsstelle nicht, ist meist noch „Meine“ gewählt. Wählen
Sie **Alle Ordner & Dateien** oder die betreffende Stabsstelle.

### Detailliste

Spalten: **Name**, **Änderungsdatum**, **Typ**, **Größe**, **Von** (Benutzer und anlegende Stabsstelle).
Ein Klick auf eine Spaltenüberschrift sortiert danach, ein zweiter Klick kehrt die Reihenfolge um. Ordner
stehen immer vor den Dateien.

## Symbole

| Symbol | Bedeutung |
|---|---|
| Ordner blau | Ordner der eigenen Stabsstelle (dort immer Lesen und Schreiben). Name fett. |
| Ordner orange | Ordner einer anderen Stabsstelle. |
| Abzeichen ✎ (grün) | Ihr Recht: Lesen und Schreiben. |
| Abzeichen 👁 (grau) | Ihr Recht: nur Lesen. |
| Schloss im Ordner | Der Ordner hat eine eingeschränkte Freigabe. Maus auf das Symbol zeigt, wer welches Recht hat. |

Die Kurzschreibweise einer Freigabe lautet z. B. „S2 ✎ · S3 👁 · übrige –“: S2 darf schreiben, S3 lesen,
alle anderen Stabsstellen haben keinen Zugriff.

## Ordner und Dateien öffnen

| Aktion | Ordner | Datei |
|---|---|---|
| Klick | Öffnet den Ordner. | Wählt die Datei aus. |
| Doppelklick | – | Öffnet die Datei. |
| Kästchen vor dem Namen | Wählt den Ordner aus (für Umbenennen, Freigabe, Löschen). | – |
| Tastatur Enter | Öffnet den Ordner. | Öffnet die Datei. |
| Tastatur Leertaste | Wählt den Ordner aus bzw. ab. | – |

PDF-Dateien und Bilder (PNG, JPG, GIF, WebP) öffnen sich in einem neuen Browser-Tab. Alle anderen Dateien
(z. B. Word, Excel) werden heruntergeladen und mit dem passenden Programm am eigenen Rechner geöffnet.

Ein Klick auf eine freie Fläche in der Liste hebt die Auswahl auf.

## Dateien hochladen

Hochladen ist nur mit Schreibrecht im aktuellen Ordner möglich. Drei Wege:

1. **+ Hochladen** im Kopfbereich anklicken und Dateien auswählen.
2. **⊕ Neu ▾ → Dateien hochladen …** in der Befehlsleiste.
3. Dateien aus dem Windows-Explorer mit der Maus auf die Liste ziehen. Ein blauer Rahmen zeigt, in welchen
   Ordner hochgeladen wird.

Grenzen und Regeln:

* Bis zu 20 Dateien je Vorgang, höchstens 200 MB je Datei.
* Gibt es schon eine Datei gleichen Namens, wird eine Nummer angehängt, z. B. „Lagebericht (2).pdf“ –
  vorhandene Dateien werden nie überschrieben.
* Sonderzeichen im Dateinamen, die als Pfad wirken könnten, werden entfernt.

Anhänge aus dem Postfach übernehmen Sie dort mit **in Ablage** – sie landen in der obersten Ebene der
Dateiablage.

## Dateien in einen Unterordner verschieben

Ziehen Sie eine Datei mit der Maus auf einen Unterordner, in dem Sie Schreibrecht haben. Nach der Rückfrage
„Datei verschieben? Sie übernimmt die Zugriffsrechte des Zielordners.“ wird sie verschoben. Gleichnamige Dateien
werden nicht überschrieben; Ersteller und Metadaten bleiben erhalten.

## Datei als E-Mail-Anhang versenden

Datei auswählen und in der Befehlsleiste **✉** („Als E-Mail-Anhang versenden“) anklicken – das Postfach öffnet
einen neuen Entwurf mit der Datei als Anhang (siehe Hilfe Postfach).

## Ordner „ETB“

Den Ordner **ETB** legt ESAS automatisch für die Anhänge des Einsatztagebuchs an. Eigentümerrolle ist **S3**; S3 hat
Schreibrecht, die übrigen Rollen haben standardmäßig keinen Zugriff (Administrator/LtStb sehen alles). Dateinamen
lauten `ETB-<Nr> - <Originalname>`. Anhänge erfassen Sie im Einsatztagebuch (siehe Hilfe Protokolle).

## Ordner „Meldezettel-Scans“

Nach dem Speichern einer aus dem Scan-Eingang übernommenen Meldung wird der Meldezettel automatisch im Ordner **Meldezettel-Scans** abgelegt. Der Dateiname enthält die Meldungsnummer sowie Datum und Uhrzeit. Der Zugriff richtet sich nach den Ordnerberechtigungen. Kann die Datei nicht abgelegt werden (z. B. fehlende Schreibrechte), bleibt die Seite mit dem Hinweis „Gespeichert als Meldung NR …“ im Scan-Eingang. Dort **Erneut ablegen** wählen, sobald die Ursache behoben ist. Dabei wird kein zweiter Protokolleintrag angelegt.

## Nach „Einsatz beenden“

Nach dem Stabsende ist die Dateiablage ohne stabsunabhängigen Demomodus gesperrt: Hochladen, Anlegen, Umbenennen, Verschieben und Löschen werden
abgelehnt, bis ein Initialsetup oder ein neues **Stab hochfahren** erfolgt. Das Initialsetup selbst löscht die
Dateiablage nicht.

## Ordner anlegen

1. In den Ordner wechseln, in dem der neue Ordner entstehen soll.
2. **⊕ Neu ▾ → Ordner** anklicken.
3. Namen eingeben.
4. Freigabe wählen:
   * **Wie übergeordneter Ordner** – der neue Ordner übernimmt die Freigabe von oben. In der obersten
     Ebene heißt diese Option „Für alle Stabsstellen: Lesen & Schreiben“.
   * **Eigene Freigabe je Rolle** – für jede Stabsstelle „kein Zugriff“, „Lesen“ oder „Schreiben“ wählen,
     dazu ein Recht für **alle übrigen Stabsstellen**. Die eigene Stabsstelle ist fix auf „Schreiben“.
5. **Anlegen** anklicken.

Der neue Ordner erscheint blau (eigene Stabsstelle).

## Freigabe ändern

1. Kästchen vor dem Ordner anhaken.
2. **🔒** in der Befehlsleiste anklicken.
3. **Wie übergeordneter Ordner** oder **Eigene Freigabe je Rolle** wählen und die Rechte einstellen.
4. **Speichern** anklicken.

Die geänderte Freigabe gilt sofort für alle Unterordner, die keine eigene Freigabe haben.

**Beispiel:** Ein Ordner „S2 Lagekarten“ soll für S2 beschreibbar, für alle anderen nur lesbar sein:
Eigene Freigabe je Rolle, S2 = Schreiben, alle übrigen = Lesen.

## Umbenennen und Löschen

* Eintrag auswählen (Datei: Klick, Ordner: Kästchen) und **✎** bzw. **🗑** anklicken.
* Umbenennen ist nicht möglich, wenn es den neuen Namen im Ordner schon gibt („Name bereits vorhanden“).
* Ordner können nur gelöscht werden, wenn sie leer sind („Ordner ist nicht leer“). Zuerst den Inhalt löschen.
* Gelöschte Dateien sind in ESAS nicht wiederherstellbar. Nur der Administrator kann sie aus einer
  automatischen Sicherung zurückholen.

## Hinweise und Fehlermeldungen

| Meldung | Bedeutung / Abhilfe |
|---|---|
| Nur Leserecht in diesem Ordner | Sie dürfen hier nicht hochladen oder anlegen. Ordner wechseln oder Freigabe beim Ersteller bzw. LtStb anfragen. |
| Kein Zugriff auf diesen Ordner | Der Ordner ist für Ihre Rolle nicht freigegeben. ESAS springt zur obersten Ebene zurück. |
| Datei zu groß (max. 200 MB) | Datei verkleinern (z. B. PDF komprimieren) oder aufteilen. |
| Nur wer die Datei angelegt hat, LtStb oder Admin darf … | Umbenennen/Löschen fremder Einträge ist nicht erlaubt. |
| Ordner ist nicht leer | Erst den Inhalt entfernen. |
| Leere Liste | Filter links prüfen („Meine“?) und Suchfeld leeren. |

## Navigation

Rechts unten befinden sich auf jeder Seite dieselben runden Buttons:

| Button | Ziel |
|---|---|
| E | Einsatzstellen-Übersicht |
| A | Aufgabenboard |
| M | Meldestelle / Protokoll |
| K | Kontakte |
| @ | Postfach (E-Mail) |
| D | Dateiablage |
| P | Protokolle – Geschäftsbuch, Einsatztagebuch, Journale (nur mit Recht „protokolle“) |
| ⚙ | Adminpanel (nur Admin) |
| i | Hilfe zur aktuellen Seite (diese Anleitung) |
| roter Button | Abmelden (Maus darauf zeigt den angemeldeten Benutzer) |

Der Button der gerade geöffneten Seite wird ausgeblendet.
