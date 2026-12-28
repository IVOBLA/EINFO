# Szenariovorlagen mit Drehbuch

Szenariovorlagen werden im Adminpanel unter KI & Chatbot → Szenariovorlagen verwaltet und in PostgreSQL Config gespeichert. Die Dateien unter `server/db/seeds/scenarios/` dienen nur der Installation.

Die Übung rechnet der Hauptserver nach dem Drehbuch (`server/utils/scenarioEngine.mjs`). Das Sprachmodell erfindet weder Einsatzstellen noch Meldungen. Es beurteilt nur Meldungen, deren Text zu keinem Stichwort passt.

## Aufbau einer Vorlage

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `id`, `title`, `description` | ja | Kennung, Titel und Kurzbeschreibung für die Auswahl |
| `difficulty` | nein | `easy`, `medium` oder `hard`, nur Anzeige |
| `duration_minutes` | ja | Dauer in Übungsminuten, danach endet die Übung |
| `mode` | ja | `free` oder `guided`, nur Anzeige |
| `simulation.minutes_per_step` | nein | Übungsminuten je Schritt, ganze Zahl von 1 bis 60, Standard 5 |
| `simulation.llm_interval_minutes` | nein | Takt in echten Minuten, 0,1 bis 60. Ohne Angabe gilt das Worker-Intervall aus dem Adminpanel |
| `scenario_context` | nein | Ausgangslage für Kopfzeile, Lage-Chat und Lageanalyse |
| `hints` | nein | Hinweise für die Übungsleitung |
| `drehbuch` | zum Starten | Ablauf der Übung, siehe unten |

Sind Takt und Schrittweite gleich lang, vergeht die Übungszeit so schnell wie die Uhr. Eine Vorlage ohne `drehbuch` lässt sich speichern, aber nicht starten.

## Drehbuch

Alle Zeiten sind Übungsminuten. ESAS prüft das Drehbuch beim Speichern und beim Import und nennt jede fehlerhafte Stelle mit ihrem Pfad. Unbekannte Felder werden abgelehnt.

| Abschnitt | Inhalt |
|---|---|
| `version` | immer `1` |
| `orte` | `id`, `name` und weitere Schreibweisen in `auch`. Daran erkennt ESAS, wohin geliefert werden soll |
| `einsatzstellen` | `id`, `titel`, `typ`, `ort`, `beschreibung`, wahlweise `latitude`/`longitude` (nur gemeinsam) und `erledigt_nach_min` |
| `start` | Kennungen der Einsatzstellen zu Beginn und die ersten Meldungen |
| `ereignisse` | Meldung oder Einsatzstellen zu einem festen Zeitpunkt (`nach_min`), unabhängig vom Handeln des Stabes |
| `gefahren` | drohende Lagen mit Maßnahmen, Eskalation und Entspannung |
| `ressourcen` | Vorräte mit Menge, Lieferzeit und Antworttexten |
| `auskuenfte` | Antworten auf Fragen, je nach Zeit oder Stand einer Gefahr |
| `rueckfragen` | Texte, wenn in einer Anforderung Ort oder Menge fehlt |
| `unbekannt` | Antwort auf Fragen, zu denen das Drehbuch nichts enthält |

Eine **Meldung** hat immer die Felder `von` (Kürzel einer externen Stelle, z. B. `LST`, `GEM`, `RK`), `an` (Stabsstellen), `typ` (`Lagemeldung`, `Info` oder `Auftrag`) und `text`.

### Gefahren

```json
{"id":"bachviertel","titel":"Bachviertel bedroht","start_min":6,
 "meldung":{"von":"GEM","an":["S2","S4"],"typ":"Lagemeldung","text":"Die Muster tritt bald über das Ufer. Nötig sind 100 Sandsäcke."},
 "massnahmen":[{"id":"bach-sichern","beschreibung":"Bachstraße mit Sandsäcken sichern","zustaendig":"S4","frist_min":18,"wirkt_nach_min":0,
   "ressource":"sandsaecke","menge_min":100,"ort":"bachstrasse","auftrag":"Bitte 100 Sandsäcke in die Bachstraße liefern."}],
 "eskalation":[{"nach_min":24,"meldung":{"von":"LST","an":["S2","S3"],"typ":"Lagemeldung","text":"Bachstraße 12: Keller vollgelaufen."},"einsatzstellen":["keller-person"]}],
 "entspannung":{"von":"GEM","an":["S2","S3"],"typ":"Lagemeldung","text":"Die Bachstraße ist gesichert."}}
```

`frist_min` und `nach_min` zählen ab der Gefahrenmeldung. Sind alle Maßnahmen rechtzeitig wirksam, folgt die `entspannung`. Sonst folgt bei `nach_min` die nächste Stufe der `eskalation` mit ihren Einsatzstellen. Spätes Handeln verhindert nur die Stufen, die noch ausstehen.

Eine Maßnahme gilt auf genau eine von drei Arten als erfüllt:

| Art | Felder | Erfüllt, wenn |
|---|---|---|
| Lieferung | `ressource`, `menge_min`, `ort` | die Menge am Ort eingetroffen ist. Teillieferungen zählen zusammen |
| Auftrag | `stichwoerter`, `stelle`, `bestaetigung` | eine Meldung mit passenden Stichwörtern hinausgegangen ist |
| Einheiten | `einheiten: {einsatzstelle, anzahl}` | der Einsatzstelle so viele Einheiten zugeteilt sind |

`stichwoerter` ist eine Liste von Gruppen. Aus jeder Gruppe muss mindestens ein Wort vorkommen.

`auftrag` ist der Text, den ESAS als Meldung schreibt, wenn die zuständige Stelle nicht angemeldet ist. In diesem Fall erteilt ESAS den Auftrag zur halben Frist und führt dazu eine Aufgabe auf dem Board der Stelle. Der Auftrag wirkt wie jeder andere erst nach Bestätigung durch den LtStb und bei angemeldeter Meldestelle nach „Erledigt“. Ist kein LtStb angemeldet, bestätigt ESAS selbst. Versäumen können also nur besetzte Stellen etwas, auch der LtStb die Bestätigung.

### Vorräte und Auskünfte

Erlaubte Platzhalter in `ressourcen[].antworten`:

| Antwort | Platzhalter |
|---|---|
| `voll` | `{{menge}}`, `{{einheit}}`, `{{ort}}`, `{{minuten}}` |
| `teil` | zusätzlich `{{verfuegbar}}` |
| `leer`, `eingetroffen` | `{{menge}}`, `{{einheit}}`, `{{ort}}` |

In `rueckfragen` ist nur `{{bezeichnung}}` erlaubt. Der Vorrat muss für alle Gefahren zusammen reichen, sonst wäre die Übung nicht lösbar.

Fragt der Stab nur nach einem Vorrat oder dem Stand einer Maßnahme, nennt ESAS Bestand und Lieferzeit bzw. „erledigt“, „läuft“ oder „bisher nicht beauftragt“. Dafür ist im Drehbuch nichts einzutragen. Eine Frage bestellt nichts.

Bei `auskuenfte` gilt die erste Antwort, deren Bedingung `wenn` zutrifft (`ab_min`, `gefahr` mit `stufe_ab` oder `entspannt`). Die letzte Antwort hat keine Bedingung.

## Was ESAS bei unbesetzten Stellen übernimmt

| Unbesetzt | ESAS übernimmt |
|---|---|
| zuständige Stelle einer Maßnahme | Auftrag zur halben Frist, dazu eine Aufgabe mit den Status Neu, In Bearbeitung und Erledigt |
| LtStb und LtStbStv | Bestätigung ausgehender Meldungen |
| S2 | Statuswechsel der Einsatzstellen. `erledigt_nach_min` legt fest, wann eine Stelle erledigt ist. Eine bleibt bis zum Schluss „In Bearbeitung“ |
| S3 | nächstgelegene freie Einheit je Einsatzstelle. Dafür braucht die Einsatzstelle Koordinaten |

## Neue Vorlage anlegen

1. `hochwasser_basic` kopieren, `id` und `title` ändern.
2. Zuerst Orte und Einsatzstellen festlegen, dann Gefahren mit Fristen.
3. Fristen mindestens zwei Schritte lang wählen, damit der Stab reagieren kann.
4. Stichwörter so wählen, wie der Stab tatsächlich schreibt, mit Mehrzahl und üblichen Abkürzungen.
5. Speichern. Jede Einsatzstelle muss genau einmal vorkommen, sonst lehnt ESAS die Vorlage ab.
6. Einmal ohne Handeln und einmal mit rechtzeitigem Handeln durchspielen.
