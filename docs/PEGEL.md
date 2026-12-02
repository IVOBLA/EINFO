# Pegel (aktuelle Pegelstände, BMLUK / eHYD)

Gemessene Pegelstände der Hydrographie Österreichs im Gebiet, als Layer in der Lagekarte und als Daten für die KI.
**Keine Abflussprognose** – Werte werden unverändert und mit Quelle angezeigt. Offizielle Hochwasserprognosen und
-warnungen kommen vom Hydrographischen Dienst Kärnten.

Lizenz: CC BY 4.0, Urheber BMLUK und die Bundesländer. Quellenangabe: „Datenquelle: ehyd.gv.at“ (mit Link auf https://ehyd.gv.at).

## Datenquelle

WFS „Downloaddienst aktuelle Pegelstände, Niederschläge und Grundwasser Österreich“, Layer `inspire:pegelaktuell`
(Adresse und Schlüssel aus den INSPIRE-Metadaten „Aktuelle Pegelstände Österreich“). Die Daten werden laut BMLUK
halbstündlich aktualisiert; ESAS fragt standardmäßig alle 15 min ab. Ausgehend HTTPS zu `gis.lfrz.gv.at` nötig.

## Was ESAS daraus macht

| Teil | Beschreibung |
|---|---|
| Gebiet | Pegel im Wetter-Gebiet (`area.bbox` aus `weather.json`) + `area.marginKm` (15 km), oder eigenes `area.bbox` |
| Trend | aus den eigenen Abrufen (Verlauf `trend.historyHours`, Vergleich über `trend.windowMinutes`; unter `trend.steadyCm` = gleichbleibend) |
| Wasserführung | aus dem Klassen-Attribut: Regeln (`classes.rules`), sonst erste HQ-Zahl im Text als Untergrenze (HQ1 → 1 … HQ100 → 4) |
| Einzugsgebiet | Teilgebiet am Pegel und Fläche oberhalb (PostGIS `einfo.hydro_basin_at`, `hydro_catchment_stats`) |
| Niederschlag oberhalb | Mittel der Wetter-Rasterpunkte im Einzugsgebiet oberhalb (24 h gemessen, 3 h Nowcast, 48 h Prognose; Abdeckung angegeben) |

Ohne PostGIS/Hydro-Tabellen fehlen nur Einzugsgebiet und Niederschlag oberhalb.

## Anzeige und KI

- **Lagekarte:** Schalter „Pegel (aktuell)“ im ESAS-Bedienfeld (`server/public/esas/pegel-layer.js`). Marker mit Wasserstand
  und Trendpfeil, Farbe nach Wasserführung; Popup mit Abfluss, Messzeit, Einzugsgebiet, Niederschlag oberhalb und Verlauf.
  Ältere Messungen (> 3 h) werden blass dargestellt.
- **KI** (`chatbot/server/pegel/pegel_context.js`, liest nur `server/data/pegel/pegel_ai.json`):
  - Chat: bei Pegel-/Hochwasserfragen (Pegel, Wasserstand, Hochwasser, Abfluss, HQ, Überflutung, Fluss, Bach, Gewässer …);
    gefragte Pegel/Gewässer werden hervorgehoben.
  - Lageanalyse: Hinweise (erhöhte Wasserführung, Anstieg ≥ 10 cm im Fenster).
  - Simulation: nur mit `ai.includeInSimulation: true`.

## Konfiguration

Standard: `server/services/pegel/pegel.defaults.json` (nicht ändern). Eigene Werte: `server/data/conf/pegel.json`
(oder `PEGEL_CONFIG_FILE`), nur abweichende Schlüssel; Änderungen gelten ohne Neustart.

| Schlüssel | Bedeutung |
|---|---|
| `enabled` | alles an/aus |
| `wfs.url`, `wfs.params` | Adresse und Parameter des WFS (`key`, `TYPENAMES`, `OUTPUTFORMAT`, `SRSNAME` …; leerer Wert = weglassen) |
| `wfs.sourceCrs` | `auto` (Grad oder Meter EPSG:31287 erkennen) oder fest, z. B. `EPSG:31287` |
| `wfs.refreshMinutes` | Abruf (Standard 15) |
| `fields.<id\|name\|water\|time\|level\|flow\|class>` | Attributnamen im WFS; leer = automatisch aus `fields.candidates` |
| `classes.rules`, `classes.colors` | Einstufung und Farben je Stufe 0–4 |
| `area.*`, `trend.*`, `catchment.enabled`, `ai.*` | siehe oben |

## Prüfen nach dem Deploy

```bash
# Status (Stand, Fehler, erkannte Attribute, Anzahl im Gebiet / gesamt) – angemeldet:
https://<server>/api/pegel/status
# Rohdaten (erste 2 Features) zur Kontrolle der Attributnamen – Admin:
https://<server>/api/pegel/raw
# Sofort neu laden (Admin):
curl -X POST -b 'User_sid=…' https://<server>/api/pegel/refresh
journalctl -u kanban-server | grep '\[pegel\]'
```

**Abfragevarianten:** Liefert der Dienst mit den konfigurierten Parametern kein Ergebnis (z. B. `ServiceExceptionReport`
„Unsupported outputFormat“), probiert ESAS automatisch übliche Alternativen (`wfs.autoFallback`, Standard an): andere
JSON-Formatnamen, WFS 1.1.0, Layername ohne Präfix und zuletzt **GML** (Standardformat jedes WFS, wird selbst gelesen).
Die funktionierende Variante steht im Status unter `wfsVariant` und wird beim nächsten Abruf zuerst verwendet. Scheitern alle,
nennt der Status den Fehlertext des Dienstes (nicht mehr den XML-Anfang).

**Wichtig:** Die Attributnamen des WFS sind in den Metadaten nicht beschrieben. Werden `id` oder `level` nicht erkannt,
steht im Status „Attribut(e) … nicht erkannt (vorhanden: …)“. Dann die Namen aus `/api/pegel/raw` in `pegel.json` unter
`fields` eintragen, z. B. `{ "fields": { "level": "WERT", "time": "ZEIT" } }`. Liefert der WFS kein JSON, steht das
ebenfalls im Status (dann `wfs.params.OUTPUTFORMAT` anpassen, z. B. `json` oder `geojson`).

Schnittstellen (angemeldet): `/api/pegel/status`, `/gauges` (GeoJSON), `/summary`; Admin: `/raw`, `POST /refresh`.
