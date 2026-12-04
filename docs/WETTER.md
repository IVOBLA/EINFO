# Wetter (GeoSphere Austria)

ESAS lädt offene Wetterdaten von GeoSphere Austria (CC BY 4.0) für den Bezirk und zeigt sie als
**einblendbare Layer in der Lagekarte**. Dieselben Daten stehen der **KI** zur Verfügung (Chat,
Lagefragen, Lageanalyse, auf Wunsch auch in der Simulation).

Der Wetterdienst läuft im Hauptserver (`kanban-server`), auch ohne KI. Er braucht **ausgehenden
Internetzugang (HTTPS)** zu den konfigurierten Adressen. Fällt das Internet aus, bleiben die zuletzt
geladenen Werte erhalten und werden mit Zeitstempel bzw. Alter angezeigt.

> Gebietsniederschlag ist **keine** Pegel- oder Abflussprognose. Offizielle Hochwasserprognosen kommen vom
> Hydrographischen Dienst Kärnten.

## Daten

| Quelle | Datensatz (Standard) | Inhalt | Abruf |
|---|---|---|---|
| Warnungen | Warn-API | Wetterwarnungen je Gemeinde (Sturm, Regen, Schnee, Glatteis, Gewitter, Hitze, Kälte; gelb/orange/rot), automatische Gewitterwarnung | Prüfung alle 5 min, voller Abruf nur bei Änderung bzw. stündlich |
| gemessen | `inca-v1-1h-1km` | Niederschlag letzte Stunde und letzte 24 h, Temperatur, Wind | alle 30 min |
| Nowcast | `nowcast-v1-15min-1km` | Niederschlag und Böen nächste 3 h | alle 15 min |
| Prognose | `nwp-v2-1h-1km` | Niederschlag, Schneefall, Böen, Temperatur, Schneefallgrenze nächste 48 h | alle 3 h |

Raster: 2 km über den Bereich `area.bbox` (Standard: Bezirk Feldkirchen mit Rand), ca. 340 Punkte.
Sind die Einzugsgebiete in PostGIS geladen, wird zusätzlich der **Gebietsniederschlag je Gewässer**
berechnet (Mittel der Rasterpunkte im Einzugsgebiet an der Mündung, z. B. Tiebel).

## Anbieter (umschaltbar)

Jede Aufgabe hat einen eigenen Anbieter. Umschalten geht im Admin-Panel unter *Wetter-Einstellungen → Anbieter* oder in
`Config-Modul weather` unter `providers`. Die Änderung wirkt beim nächsten Abruf, ohne Neustart. Alte Werte eines umgeschalteten
Anbieters werden verworfen.

| Aufgabe | Schlüssel | Möglich | Standard |
|---|---|---|---|
| Warnungen je Gemeinde | `providers.warnings` | `geosphere`, `none` | `geosphere` |
| letzte Stunden im Raster | `providers.measured` | `geosphere` (INCA, gemessen), `openmeteo` (Modellwert, **nicht gemessen**), `none` | `geosphere` |
| nächste 3 h | `providers.nowcast` | `geosphere`, `openmeteo` (15 min), `none` | `geosphere` |
| Prognose 48 h | `providers.forecast` | `geosphere` (NWP), `openmeteo`, `none` | `geosphere` |
| Messstationen | `providers.stations` (Liste) | `geosphere` (TAWES) und jede Quelle aus `stationSources` | `geosphere`, `ktn-niederschlag` |

- **Open-Meteo** (`openmeteo.*`): weltweit, ohne Schlüssel.
  - Kostenlos nur für nicht-kommerzielle Nutzung; das Kontingent zählt je Rasterpunkt.
  - Für kommerzielle Nutzung `apiKey` und `baseUrl` des Kundenservers eintragen.
  - Keine Schneefallgrenze und keine Niederschlagsart.
  - Schneefall wird in Wasserwert umgerechnet (cm × 10/7).
  - Ausgehend HTTPS zu `api.open-meteo.com` nötig.
- **Stationsquellen** (`stationSources.<name>`, Typ `geojson`): Feldnamen werden als Pfade zugeordnet.
  - Standard `ktn-niederschlag`: Niederschlagsstationen des Hydrographischen Dienstes Kärnten
    (`https://info.ktn.gv.at/asp/hydro/daten/json/hdkaernten_niederschlag.json`, CC BY 4.0).
  - Werte: Niederschlag 15 min, 1 h und 24 h aus dem Verlauf, 3 Tage, Lufttemperatur.
  - Der Verlauf ist komprimiert (nur Änderungen) und wird vor dem Summieren als Treppe auf 15 min aufgefüllt (`series.compressed`).
- **Neues Land oder neuer Dienst:** Eine weitere Stationsquelle braucht nur Konfiguration. Ein neuer Rasteranbieter oder
  Warndienst (z. B. DWD) ist eine neue Datei in `server/services/weather/providers/` mit denselben Funktionen
  (`fetchDataset` bzw. `warnings.lastModified/forPoint`) und ein Eintrag in `providers/index.js`. Karte, Einsatzstellen,
  Hinweise und KI bleiben unverändert.
- Die Quellenangabe (`attribution`) wird aus den aktiven Anbietern zusammengesetzt. Die KI erhält zusätzlich die Zeile
  „Anbieter: …“. Bei Open-Meteo als „gemessen“ steht ausdrücklich „Modellwert, NICHT gemessen“.
- `ai.floodHint`: Hinweis, wer Hochwasserprognosen herausgibt (Text für die KI).

## Lagekarte

Im ESAS-Bedienfeld, Abschnitt **Wetter**:

* **Wetterwarnungen**: Gemeinden eingefärbt nach höchster aktiver oder kommender Warnstufe. Klick zeigt
  Art, Zeitraum, Text, Auswirkungen und Empfehlungen. Mit Gemeindegrenzen aus PostGIS als Fläche, sonst als Punkt.
* **Wetter-Raster**: Kennwert wählbar (Niederschlag 24 h / 1 h / nächste 3 h / nächste 48 h, Schneefall,
  Böen, Wind, Temperaturen, Schneefallgrenze), mit Legende und Stand. Klick auf eine Zelle zeigt den Wert.

Die Wetter-Layer liegen unter den Einzugsgebieten, Einsätzen und Fahrzeugen. Der Zustand (ein/aus, Kennwert)
bleibt je Browser erhalten.

## KI

Der Server schreibt nach jedem Abruf `server/data/weather/weather_ai.json` (Zusammenfassung mit Text).
Der Chatbot liest nur diese Datei.

* **Chat und Lagefragen**: Bei Wetterfragen (Regen, Niederschlag, Sturm, Böen, Schnee, Warnung, Temperatur …)
  bekommt das Modell die Wetterlage mit. Genannte Gewässer und Gemeinden werden hervorgehoben,
  z. B. „Wie viel hat es im Einzugsgebiet der Tiebel geregnet?“.
* **Lageanalyse**: Warnungen und überschrittene Schwellwerte (`thresholds`) werden an die Lagezusammenfassung angehängt.
* **Simulation**: standardmäßig **aus** (`ai.includeInSimulation`), weil Übungsszenarien meist ein eigenes Wetter haben.
* Sind die Daten älter als 6 h, wird das dem Modell ausdrücklich gesagt. Ohne Daten bekommt es die Anweisung,
  keine Werte zu erfinden.

## Konfiguration

Standardwerte: `server/db/seeds/weather.defaults.json` (wird mit Updates ausgeliefert, **nicht ändern**).
Eigene Werte: **Config-Datenbank, Modul weather**. Änderungen ausschließlich im Admin-Panel; gespeichert werden abweichende Schlüssel. Der Open-Meteo-Schlüssel liegt separat verschlüsselt und wird nicht an den Browser zurückgegeben. Änderungen gelten ohne Neustart beim nächsten Abruf. Keine Altdatenübernahme.

Beispiel – neuer Prognose-Datensatz und eigener Bereich:

```json
{
  "area": { "bbox": [13.80, 46.60, 14.30, 46.92], "gridSpacingKm": 2 },
  "datasets": {
    "forecast": { "resource": "nwp-v3-1h-1km", "params": { "precip": "tp", "gust": "10fg" } }
  }
}
```

Alle Adressen sind konfigurierbar:

| Schlüssel | Standard |
|---|---|
| `warnings.baseUrl` | `https://warnungen.zamg.at/wsapp/api` |
| `warnings.statusPath` / `coordsPath` / `thunderstormPath` | `/getWarnstatus` / `/getWarningsForCoords` / `/getGewitterAuto` (leer = aus) |
| `datasets.baseUrl` | `https://dataset.api.hub.geosphere.at/v1` |
| `datasets.<measured\|nowcast\|forecast>.type` / `mode` / `resource` | URL = `{baseUrl}/{type}/{mode}/{resource}` |
| `datasets.<…>.params` | Parameternamen im Datensatz (z. B. `precip: "RR"`) |

Weitere Schlüssel: `enabled` (alles aus), `area.warningPoints` (`"auto"` oder eigene Punkte), `area.gemeindenFilter`,
`datasets.<…>.enabled` / `refreshMinutes` / `hours`, `datasets.maxPointsPerRequest`, `waters.*`, `thresholds.*`,
`ai.enabled` / `includeInSituation` / `includeInSimulation`, `http.timeoutMs`. Die Bedeutung steht in
`weather.defaults.json` bei den `_info`-Einträgen.

**Metadaten:** werden je Datensatz 6 h zwischengespeichert (gemessen: 30 min, wegen des Datenendes) und mit dem Zeitlimit
des Datensatzes abgerufen. Sind sie nicht erreichbar, wird mit dem letzten Stand bzw. ohne Parameterprüfung weitergemacht.

**Ausfall beim Anbieter (Nowcast):** Ist der letzte Modelllauf laut Metadaten älter als `datasets.<…>.maxRunAgeMinutes`
(Nowcast 90 min, Prognose 720 min; 0 = keine Prüfung), wird nicht abgefragt, sondern gemeldet: „GeoSphere liefert seit …
keinen neuen Modelllauf (Ausfall beim Anbieter)“. Die Metadaten des Nowcasts werden dafür im Abruftakt (15 min) erneuert,
eine Wiederkehr wird also erkannt. Solange der Nowcast ausfällt oder älter als 60 min ist (bzw. sein Lauf älter als 90 min),
kommen **„nächste 3 h“ (Niederschlag, Böen) ersatzweise aus der Prognose (NWP)** – berechnet zur Anzeigezeit aus den ersten
12 Prognosestunden. Karte (Bezeichnung „Ersatz: Prognose“, Hinweis in der Legende) und KI-Text („ERSATZ aus Prognose NWP“,
`nowcastFallback: true`) weisen darauf hin.

**Zeitlimit und Paketgröße je Datensatz:** `datasets.<…>.timeoutMs` und `datasets.<…>.maxPointsPerRequest`
(0 oder fehlend = allgemeiner Wert `http.timeoutMs` bzw. `datasets.maxPointsPerRequest`). Der Nowcast-Dienst antwortet
bei vielen Punkten langsam; Standard dort 45 s und 25 Punkte. Läuft eine Anfrage trotzdem in die Zeitüberschreitung,
wird das Paket halbiert und erneut abgefragt (bis 5 Punkte). Im Status steht dann `splits` > 0 und im Log
`[weather] …: n× Zeitüberschreitung, Paket geteilt` – dann `maxPointsPerRequest` für diesen Datensatz verkleinern.

## Wetter an der Einsatzstelle

Aktive Einsätze aus dem autoritativen Core-SQL-Snapshot (Spalten `incidents.columns`, Standard „neu“ und „in-bearbeitung“, nur mit Koordinaten,
höchstens `incidents.maxIncidents`) bekommen die Werte des nächsten Rasterpunkts und die Warnungen ihrer Gemeinde
(Zuordnung über die Gemeindefläche, ohne Grenzen über den nächsten Abfragepunkt).

- **Einsatz-Dialog** (Board → Einsatz-Info): aufklappbarer Abschnitt „Wetter an der Einsatzstelle“ mit Warnungen,
  aktuellen Werten, nächsten 3 h und 48 h (`GET /api/weather/at?lat=&lon=`, liefert jetzt auch Bezeichnungen, Stand und Quelle).
- **KI:** Abschnitt „Wetter an den Einsatzstellen“ in `weather_ai.json` (steht oben, bleibt beim Kürzen erhalten);
  Einsätze mit Warnung oder überschrittenem Schwellwert erscheinen zusätzlich bei den Hinweisen (auch in der Lageanalyse).
  Fragt man nach einer Einsatznummer (z. B. „Wetter bei E12?“), wird dieser Einsatz hervorgehoben.
- Board-Änderungen werden im Minutentakt übernommen (kein zusätzlicher Abruf bei GeoSphere).

## Wetterwarnungen als Hinweis im Stab

In der Kopfzeile von Einsatzboard und Aufgabenboard erscheint bei Warnungen ein Symbol „⚠ Wetter n“ (Farbe nach
höchster Stufe). Bei einer neuen oder höher gestuften Warnung blinkt es und es kommt **einmal** ein eigener Warnton
(vom Protokoll-Gong unterscheidbar). Klick öffnet die Liste (Zeitraum, Gemeinden, Text, Empfehlung) und gilt als gesehen
(je Browser gemerkt). Daten: `GET /api/weather/alerts`.

| Schlüssel | Standard | Bedeutung |
|---|---|---|
| `notify.enabled` | `true` | Hinweis anzeigen |
| `notify.sound` | `true` | Ton bei neuer/höherer Warnung |
| `notify.minLevel` | `1` | ab Stufe 1 gelb, 2 orange, 3 rot |
| `notify.includeUpcoming` | `true` | auch noch nicht begonnene Warnungen |
| `notify.pollSeconds` | `60` | Abfrage im Browser (15–600 s; nur der Server fragt bei GeoSphere) |

Hinweis: Browser spielen Töne erst nach einer ersten Bedienung der Seite (Klick/Taste) ab.

## Einstellungen im Admin-Panel

**Admin-Panel → Karte & Geodaten → Wetter-Einstellungen** (`GET`/`PUT /api/weather/admin/settings`, nur Admin):
Status aller Quellen mit „Jetzt abrufen“, darunter alle übrigen Werte aus `Config-Modul weather` – Warnungen (Abrufe, Adressen),
Datensätze (Adresse, Datensatz, Parameter, Zeitlimit, Paketgröße), Messstationen, Gewässer, Schwellwerte, KI, Einsatzstellen und Hinweis
im Stab. Gespeichert werden nur abweichende Werte; „Standard“ entfernt den eigenen Wert wieder. Typ und Adressen werden
geprüft, Grenzen setzt die normale Prüfung der Konfiguration (angezeigt wird danach der gültige Wert). Das Gebiet hat
ein eigenes Panel (unten); `attribution` und `http.userAgent` bleiben fest.

## Messstationen (TAWES)

Aktuelle 10-Minuten-Messwerte der GeoSphere-Stationen im Gebiet (z. B. Feldkirchen, Villach, Kanzelhöhe, Weitensfeld,
Pörtschach): Temperatur, Wind und Windspitze (km/h), Niederschlag 10 min / letzte Stunde / letzte `stations.historyHours` h,
Schneehöhe, Feuchte, Luftdruck.

- **Lagekarte:** Schalter „Messstationen (TAWES)“ im ESAS-Bedienfeld (eigene Datei `server/public/esas/weather-stations-layer.js`),
  Marker mit Temperatur, Popup mit allen Werten.
- **KI:** Abschnitt „Messstationen“ in `weather_ai.json`; eine namentlich gefragte Station wird hervorgehoben.
- **Schnittstelle:** `GET /api/weather/stations` (GeoJSON); Status unter `/api/weather/status` → `sources.stations`.
- **Konfiguration** `stations.*`: `enabled`, `mode` (`current`), `historyMode` (`historical`), `resource` (`tawes-v1-10min`),
  `refreshMinutes` (10), `historyHours` (24, 0 = kein Verlauf), `timeoutMs` (0 = allgemein), `stationIds` (leer = alle aktiven
  im Gebiet), `params` (Rolle → Parametername, z. B. `temp: "TL"`). URL = `{datasets.baseUrl}/station/{mode}/{resource}`.
- Gleicher Host wie die übrigen Datensätze (`dataset.api.hub.geosphere.at`), keine zusätzliche Netzfreigabe nötig.

## Gebiet im Admin-Panel

**Admin-Panel → Karte & Geodaten → Wetter-Gebiet** (Schnittstelle `GET`/`PUT /api/weather/admin/area`, nur Admin):

| Feld | Bedeutung |
|---|---|
| Bezeichnung | `area.name`, z. B. „Bezirk Feldkirchen“ (steht im Text für die KI) |
| Über Gemeinden | Gemeinden aus PostGIS (`einfo.municipalities`) wählen. Rechteck = Gemeinden + Rand (`area.marginKm`), Warnungen nur für diese Gemeinden (`area.gemeindenFilter`) |
| Rechteck | `area.bbox` = [West, Süd, Ost, Nord] direkt (auch ohne PostGIS); Warnungen für alle Gemeinden, die überwiegend im Rechteck liegen |
| Rasterweite | `area.gridSpacingKm` (1–20 km, höchstens 3000 Rasterpunkte) |

Gespeichert wird nur der Abschnitt `area` in `Config-Datenbank (Modul weather)`, andere eigene Werte bleiben erhalten.
Eigene Warn-Abfragepunkte (`area.warningPoints` als Liste) werden dabei entfernt (wieder `"auto"`), sonst hätten sie
Vorrang vor dem neuen Gebiet.
Danach ruft der Dienst sofort für das neue Gebiet ab (Gemeinden und Einzugsgebiete werden neu zugeordnet).
„Auf Standard zurücksetzen“ entfernt die Gebietsschlüssel wieder aus `Config-Modul weather`.

**Wenn GeoSphere einen Datensatz ersetzt:** Beim Abruf werden die Metadaten des Datensatzes geprüft. Fehlt ein
Parameter, steht im Status z. B. „Parameter tp gibt es im Datensatz … nicht (vorhanden: …)“. Dann `resource` und
`params` in `Config-Modul weather` anpassen.

## Prüfen

```bash
# Status (Stand, Fehler, Endpunkte, Konfigurationsdatei) – im Browser angemeldet:
https://<server>/api/weather/status
# Sofort neu laden (Admin):
curl -X POST -b 'User_sid=…' https://<server>/api/weather/refresh
# Log
journalctl -u kanban-server | grep '\[weather\]'
```

Schnittstellen (angemeldet): `/api/weather/status`, `/warnings` (GeoJSON), `/grid`, `/at?lat=&lon=`, `/summary`,
`POST /refresh` (Admin).

## Dateien

| Datei | Zweck |
|---|---|
| `server/services/weather/` | Konfiguration, GeoSphere-Zugriff, Raster, Zuordnung (PostGIS), Dienst, Zusammenfassung |
| `server/routes/weatherRoutes.js` | `/api/weather/*` |
| `server/public/esas/weather-layer.js` | Layer und Panel-Abschnitt in der Lagekarte |
| `chatbot/server/weather/weather_context.js` | Wetter-Kontext für die KI |
| `server/data/weather/` | `weather_cache.json` (letzter Stand), `weather_ai.json` (für die KI) – Laufzeitdaten |

Einhängepunkte in bestehenden Dateien (je wenige, mit „Wetter“ kommentierte Zeilen): `server/server.js`,
`server/assetProxy.mjs`, `server/public/esas/lagekarte-integration.js`, `chatbot/server/rag/query_router.js`,
`chatbot/server/situation_analyzer.js`, `chatbot/server/llm_client.js`.
