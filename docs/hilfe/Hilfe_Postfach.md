# ESAS/EINFO – Postfach (E-Mail)

Benutzerhandbuch für das Stabspersonal. Version 2.1, Stand 12/2026.

## Übersicht

Das Postfach ist das E-Mail-Programm von ESAS. Jede Stabsstelle, für die der Administrator ein Postfach
eingerichtet hat, kann hier E-Mails empfangen, lesen, beantworten, neu schreiben und löschen. E-Mails
können mit einem Klick als Eingang oder Ausgang ins Protokoll übernommen werden.

Das Postfach öffnen Sie über den Button **@** rechts unten oder direkt über die Adresse `/#/postfach`.

In der aktivierten S5-Arbeitsansicht kann das Modul **Postfach (E-Mail)** direkt verwendet werden. Es zeigt ausschließlich das eingerichtete S5-Postfach; die Rollenauswahl entfällt. Die vorhandenen E-Mail-Funktionen und Berechtigungen bleiben gleich. Die Modulauswahl erfolgt unter **Darstellung → Arbeitsansichten**.

Die E-Mails bleiben am Mailserver der Stabsstelle gespeichert. ESAS holt sie von dort ab, markiert sie am
Mailserver aber **nicht** als gelesen – andere E-Mail-Programme, die dasselbe Konto verwenden, sehen die
Nachrichten weiterhin als neu.

## Wer sieht welches Postfach

| Rolle | Sichtbare Postfächer |
|---|---|
| Eigene Stabsstelle | Nur das Postfach der eigenen Rolle. |
| LtStb, LtStbStv | Alle eingerichteten Postfächer. |
| Rolle ohne Postfach | Hinweis „Für Ihre Rolle ist kein E-Mail-Postfach eingerichtet“. |

Welche Rollen ein Postfach haben, legt der Administrator im Adminpanel unter **E-Mail-Postfächer** fest.
Dort werden auch Mailserver, Zugangsdaten, Abrufintervall und die Vorlage der Stabsstelle eingestellt.

## Aufbau der Seite

### Kopfbereich

| Element | Bedeutung |
|---|---|
| Rolle | Auswahl des Postfachs. Sehen Sie mehrere Postfächer (LtStb), wählen Sie hier, welches angezeigt wird. Die Auswahl bleibt im Browser gespeichert. |
| Eingang / Gesendet | Umschalten zwischen empfangenen und gesendeten E-Mails. Die Zahl in Klammern zeigt die ungelesenen E-Mails. |
| Suche | Sucht in Betreff, Absender, Empfänger, Cc und Textauszug – über alle aufbewahrten Nachrichten des Ordners. Mehrere Wörter müssen alle vorkommen. |
| + Neue E-Mail | Öffnet das Fenster zum Schreiben. Ausgegraut, wenn das Postfach nicht senden kann. |
| Abrufen | Holt neue E-Mails sofort vom Mailserver (sonst automatisch im eingestellten Intervall). |

### Nachrichtenliste (links)

Jede Zeile zeigt Absender (im Ordner „Gesendet“: Empfänger), Datum bzw. Uhrzeit, Betreff, den Anfang des
Textes sowie Kennzeichen:

| Kennzeichen | Bedeutung |
|---|---|
| **fett** | Ungelesene E-Mail. |
| 📎 | Die E-Mail hat Anhänge. |
| Prot. 12 (grün) | Die E-Mail ist als Protokoll Nr. 12 erfasst. Ein Klick öffnet den Protokolleintrag. |
| Prot. 12 (auto) | Antwort auf eine protokollierte gesendete E-Mail – automatisch ins Protokoll übernommen. |
| ⏳ wartet auf Bestätigung LtStb | Die E-Mail ist eingetragen, wird aber erst nach Bestätigung durch den LtStb versendet. |
| Protokoll: Fehler (rot) | Der Protokolleintrag konnte nicht angelegt werden (Maus darauf zeigt den Grund). |

### Lesebereich (rechts)

Ein Klick auf eine Nachricht zeigt sie rechts an: Betreff, Von, An, Cc, Datum und – bei gesendeten
E-Mails – „gesendet von“ (angemeldeter Benutzer). Darunter folgen die Schaltflächen, die Anhänge und der
Text.

Aus Sicherheitsgründen zeigt ESAS E-Mails bereinigt an: Skripte, Formulare und externe Bilder werden nicht
geladen. Links öffnen sich in einem neuen Fenster. In die E-Mail eingebettete Bilder werden separat vom
Nachrichtentext gespeichert. Nach einer Rücksicherung ohne Mail-Anhänge kann der Text weiterhin vorliegen,
während die eingebetteten Bilder nicht verfügbar sind.

## E-Mails empfangen

* Neue E-Mails werden im Hintergrund automatisch abgerufen und erscheinen ohne Neuladen der Seite.
* **Abrufen** holt sofort ab und meldet „x neue Nachricht(en)“ oder „Keine neuen Nachrichten“.
* Schlägt der Abruf fehl, erscheint der rote Hinweis „Letzter Abruf fehlgeschlagen: …“. Bitte dann den
  Administrator (S6) verständigen – meist sind Zugangsdaten oder Netzverbindung die Ursache.

### Anhänge

* Klick auf den Dateinamen lädt den Anhang herunter.
* **in Ablage** speichert den Anhang in der zentralen Dateiablage (oberste Ebene). Gibt es dort schon eine
  Datei gleichen Namens, wird eine Nummer angehängt, z. B. „Lagebericht (2).pdf“.

## Neue E-Mail schreiben

1. **+ Neue E-Mail** anklicken.
2. **An** und bei Bedarf **Cc** ausfüllen. Mehrere Empfänger mit Komma oder Strichpunkt trennen.
3. **Betreff** eingeben.
4. Text im Editor schreiben (Fett, Kursiv, Listen, Farben usw.).
5. Bei Bedarf **Ins Protokoll (Ausgang)** anhaken und den Infotyp (Info, Auftrag, Lage) wählen.
6. **Senden** anklicken.

Der Absender ist immer das Postfach der gewählten Rolle (oben im Fenster angezeigt).

### Anhänge mitsenden

Unter **📎 Anhänge** fügen Sie Dateien vom PC hinzu oder wählen mit **Aus Dateiablage** Dateien aus der zentralen
Dateiablage (nur Dateien, die Sie lesen dürfen). Höchstens **10 Dateien, insgesamt 15 MB**. In der Dateiablage
öffnet das Briefsymbol **✉** („Als E-Mail-Anhang versenden“) direkt einen neuen Entwurf mit der gewählten Datei.

Bei Postfächern mit Versand nach Bestätigung (Meldestelle) bleiben die Anhänge bis zur Bestätigung als Kopie
gespeichert und werden mit der Mail versendet.

### Empfänger aus „Kontakte“

* Beim Tippen in **An** oder **Cc** (ab 2 Zeichen) schlägt ESAS passende Kontakte mit E-Mail-Adresse vor –
  gesucht wird in Name, Funktion, Organisation und Adresse.
* Mit den Pfeiltasten auswählen und mit **Enter** übernehmen, oder mit der Maus anklicken. **Esc** schließt
  die Liste.
* Der Button **Kontakte** neben dem Feld zeigt alle verfügbaren Kontakte.
* Übernommen wird „Name <adresse>“; bereits eingetragene Adressen werden nicht noch einmal vorgeschlagen.
* Es erscheinen nur aktive Kontakte, die für die eigene Rolle sichtbar sind. Adressen können weiterhin frei
  eingetippt werden.

### Vorlage der Stabsstelle

Ist im Adminpanel für das Postfach eine Vorlage hinterlegt (z. B. Anrede und Signatur), setzt ESAS sie
beim Öffnen automatisch ein. Der Hinweis „Vorlage der Stabsstelle eingesetzt“ erscheint oben im Fenster.
Platzhalter in der Vorlage werden ersetzt:

| Platzhalter | Wird ersetzt durch |
|---|---|
| `{{datum}}` | Aktuelles Datum |
| `{{zeit}}` | Aktuelle Uhrzeit |
| `{{stabsstelle}}` | Name der Stabsstelle (Postfach) |
| `{{absender}}` | E-Mail-Adresse des Postfachs |

Solange die Vorlage lädt, zeigt der Button „Lade Vorlage …“ und ist gesperrt.

## Antworten

**Antworten** im Lesebereich öffnet das Schreibfenster mit:

* dem Absender der E-Mail als Empfänger (bei gesendeten E-Mails: den ursprünglichen Empfängern),
* dem Betreff mit vorangestelltem „AW:“,
* der ursprünglichen E-Mail als Zitat unter dem eigenen Text.

War die ursprüngliche E-Mail im Protokoll erfasst, ist **Ins Protokoll** bereits angehakt, der Infotyp
übernommen und der neue Eintrag wird mit dem alten verknüpft (ZU = Nummer des ersten Eintrags).

## E-Mails ins Protokoll übernehmen

Jeder aus einer E-Mail erzeugte Protokolleintrag erhält automatisch den Kanal **E-Mail** und unter **ergeht an**
den **Leiter des Stabes** (bei empfangenen E-Mails zusätzlich die Stabsstelle des Postfachs). Die Meldestelle
bearbeitet den Eintrag fertig, druckt und verteilt ihn.

### Beim Senden

Mit **Ins Protokoll (Ausgang)** entsteht beim Senden ein Protokolleintrag „aus“ mit dem gewählten Infotyp.
Im Protokoll und am Ausdruck steht „Durch <Stabsstelle> direkt kommuniziert“ – eine Bestätigung durch den
LtStb ist nicht nötig, die Meldestelle kann den Eintrag drucken und abschließen.

Antwortet der Empfänger auf eine so protokollierte E-Mail, legt ESAS die Antwort **automatisch** als
Eintrag „ein“ an – mit demselben Infotyp und verknüpft mit dem Sende-Eintrag (Kennzeichen „(auto)“).

Wurde die E-Mail gesendet, aber der Protokolleintrag ist fehlgeschlagen, meldet ESAS das. Den Eintrag dann im
Ordner **Gesendet** mit **Ins Protokoll** nachholen.

### Nachträglich (empfangene oder gesendete E-Mails)

1. E-Mail öffnen.
2. **Ins Protokoll** anklicken.
3. Infotyp wählen und **Eintragen** anklicken.

Empfangene E-Mails werden als Eingang, gesendete als Ausgang erfasst. Gibt es bereits eine gleichlautende
Meldung im Protokoll, fragt ESAS nach, ob trotzdem ein neuer Eintrag angelegt werden soll – so werden
Doppelerfassungen vermieden.

## Postfach mit Versand nach Bestätigung

Bei Postfächern mit der Einstellung „Bestätigung durch den LtStb notwendig“ (üblich für die Meldestelle)
gilt beim Schreiben:

* **Ins Protokoll** ist immer angehakt und kann nicht abgewählt werden.
* Der Button heißt **Zur Bestätigung eintragen**. Die E-Mail wird als Protokolleintrag angelegt, aber noch
  **nicht** versendet.
* In der Liste steht „⏳ wartet auf Bestätigung LtStb“.
* Sobald der LtStb den Protokolleintrag bestätigt hat, versendet ESAS die E-Mail automatisch (innerhalb
  weniger Sekunden) und zeigt „bestätigt von …“ an.
* Hat der LtStb den Protokolleintrag verworfen, wird die E-Mail nicht versendet. Bei der Nachricht steht der Grund
  „Vom Leiter des Stabes verworfen – nicht versendet“.
* Mit **Zurückziehen** wird eine noch wartende E-Mail verworfen. Der Protokolleintrag bleibt bestehen.

## E-Mails löschen

**Löschen** im Lesebereich entfernt die E-Mail nach einer Rückfrage. Mehrere Nachrichten lassen sich direkt in der Nachrichtenliste auswählen:

* Mit dem Kontrollkästchen neben einer Nachricht wird diese ausgewählt; mit Umschalt (Shift) kann ein zusammenhängender Bereich der sichtbaren Liste ausgewählt werden.
* **Alle auswählen** markiert alle Nachrichten des gewählten Ordners, auch wenn eine Suche die Anzeige einschränkt. Die Anzeige nennt die Anzahl ausgewählter Nachrichten und die Gesamtzahl.
* **Auswahl aufheben** entfernt die Auswahl.
* **Ausgewählte löschen** löscht die markierten Nachrichten nach einer Sicherheitsabfrage.
* **Alle löschen** löscht nach einer Sicherheitsabfrage sämtliche Nachrichten im gewählten Ordner (Eingang oder Gesendet) des ausgewählten Postfachs, nicht nur die Suchtreffer. Prüfen Sie Rolle, Ordner und Anzahl vor der Bestätigung.

* Empfangene E-Mails werden zusätzlich am Mailserver in den Papierkorb verschoben.
* Gesendete E-Mails werden nur in ESAS gelöscht.
* Kann die E-Mail am Mailserver nicht verschoben werden, meldet ESAS „In EINFO gelöscht, am Mailserver aber
  nicht möglich …“ – die E-Mail liegt dann am Mailserver noch.

Protokolleinträge, die aus einer E-Mail entstanden sind, bleiben beim Löschen erhalten.

## Hinweise und Fehlermeldungen

| Meldung | Bedeutung / Abhilfe |
|---|---|
| Senden nicht möglich: … | Für das Postfach fehlen Einstellungen für den Versand. Administrator (Adminpanel → E-Mail-Postfächer). |
| Letzter Abruf fehlgeschlagen: … | Der Mailserver war nicht erreichbar oder hat die Anmeldung abgelehnt. Administrator verständigen. |
| Abrufen ausgegraut | Für das Postfach ist kein Empfang eingerichtet. |
| Keine Treffer für die Suche | Kein geladener Eintrag passt – Suchbegriff kürzen oder anderen Ordner wählen. |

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
