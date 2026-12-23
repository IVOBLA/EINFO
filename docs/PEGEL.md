# Pegel (aktuelle Pegelstände, umschaltbare Datenquelle)

Gemessene Pegelstände im Gebiet, als Layer in der Lagekarte und als Daten für die KI.
**Keine Abflussprognose** – Werte werden unverändert und mit Quelle angezeigt (ungeprüfte Rohdaten). Offizielle
Hochwasserprognosen und -warnungen kommen vom zuständigen Hydrographischen Dienst (Kärnten: hydrographie.ktn.gv.at).

## Datenquellen

Die Quelle ist **umschaltbar**: im Admin-Panel unter *Karte & Geodaten → Pegel-Quelle* (wirkt sofort, ohne Neustart)
oder über die Admin-API `PUT /api/pegel/admin/settings` mit `settings.source`. Mehrere Quellen gleichzeitig sind möglich.

| Name | Inhalt | Adresse | Lizenz / Quellenangabe |
|---|---|---|---|
| `ktn-abfluss` (Standard) | Land Kärnten, 85 Fluss-Pegel: Wasserstand, Abfluss, Wassertemperatur, Kennwerte MQ/HQ1–HQ100, Verlauf 24 h | `https://info.ktn.gv.at/asp/hydro/daten/json/hdkaernten_abfluss.json` | CC BY 4.0, „CC-BY-4.0: Land Kärnten - data.gv.at“ |
| `ktn-see` (Standard) | Land Kärnten, See-Pegel: Wasserstand, Wassertemperatur, Kennwerte MW/HW1–HW100, Verlauf 24 h | `…/hdkaernten_see.json` | wie oben |
| `ehyd-wfs` | BMLUK/eHYD WFS „Aktuelle Pegelstände Österreich“ (`inspire:pegelaktuell`) | `https://gis.lfrz.gv.at/wmsgw/?key=…` | CC BY 4.0, „Datenquelle: ehyd.gv.at“ |

Hinweis: Der eHYD-WFS meldete im Dezember 2026 auf jede Anfrage nur „General error“ (auch `GetCapabilities`); deshalb
ist Kärnten Standard. Der WFS bleibt als Quelle verfügbar und kann jederzeit wieder gewählt werden.

Die Kärntner Daten werden laut Land laufend aktualisiert (15-min-Werte); ESAS fragt standardmäßig alle 15 min ab
(`refreshMinutes`). Ausgehend HTTPS zu `info.ktn.gv.at` nötig (bzw. `gis.lfrz.gv.at` für den WFS).

### Quellen-Arten (Adapter)

Jede Quelle hat einen `type`; der Programmcode dazu steht in `server/services/pegel/sources/`:

| Typ | Datei | Wofür |
|---|---|---|
| `geojson` | `sources/geojson.js` | **beliebiges GeoJSON oder JSON** eines Landesdienstes; alle Felder werden per Pfad zugeordnet (auch `kennwerte.hq30`). Kärnten ist nur eine Konfiguration dieses Typs. |
| `wfs` | `sources/wfs.js` | OGC-WFS (GeoJSON oder GML), Attributnamen automatisch erkannt, Ausweichvarianten |

Ein neues Format (z. B. CSV oder XML eines Landes) braucht nur eine neue Datei in `sources/` und einen Eintrag in
`sources/index.js`; Karte, Trend, Einzugsgebiet und KI bleiben unverändert.

### Andere Bundesländer: eigene Quelle ergänzen

Über `PUT /api/pegel/admin/settings` den folgenden JSON-Abschnitt als `settings` senden (Admin-Login erforderlich):

```json
{
  "source": "stmk",
  "sources": {
    "stmk": {
      "type": "geojson",
      "label": "Land Steiermark – Pegel",
      "url": "https://…/pegel.geojson",
      "attribution": "CC-BY-4.0: Land Steiermark",
      "attributionUrl": "https://…",
      "kind": "Fluss",
      "sourceCrs": "auto",
      "fields": { "id": "hzbnr", "name": "messstelle", "water": "gewaesser", "time": "zeit", "level": "w_cm", "flow": "q" },
      "levelFactor": 1,
      "thresholds": { "basis": "flow", "prefix": "HQ", "values": { "1": "hq1", "5": "hq5", "30": "hq30", "100": "hq100" } }
    }
  }
}
```

Danach erscheint die Quelle im Admin-Panel. Die Rohdaten zur Kontrolle der Feldnamen liefert
`/api/pegel/raw?source=stmk` (Admin).

| Schlüssel (Quelle) | Bedeutung |
|---|---|
| `type`, `label`, `url` | Art, Anzeigename, Adresse |
| `attribution`, `attributionUrl`, `hint` | Quellenangabe (Karte, KI) und Zusatzhinweis für die KI (z. B. wer Prognosen herausgibt) |
| `kind` | `Fluss` oder `See` (Text in Karte und KI) |
| `sourceCrs` | `auto` (Grad bzw. Meter EPSG:31287 erkennen) oder fest, z. B. `EPSG:31258` (GK M31) |
| `filter` | nur Features mit diesen Werten, z. B. `{ "typ": "Abflussstation" }` |
| `fields.*` | Pfade für `id`, `name`, `water`, `basin`, `time`, `level`, `flow`, `flowTime`, `temp`, `class`, `note`; bei JSON-Listen ohne Geometrie zusätzlich `lon`, `lat` |
| `levelFactor` | Faktor auf den Wasserstand nach cm (Quelle in m: `100`) |
| `thresholds` | Hochwasser-Kennwerte der Station: `basis` `flow` (Abfluss, HQ) oder `level` (Wasserstand, HW), `values` = Jährlichkeit → Pfad |
| `mean` | Mittelwert zum Vergleich, z. B. `{ "path": "kennwerte.mq", "label": "MQ" }` |
| `series` | mitgelieferter Verlauf: Pfade der Listen (`level`, `flow`) und der Felder darin (`time`, `value`) |
| nur `wfs`: `params`, `autoFallback`, `fields.candidates` | WFS-Parameter, Ausweichvarianten, Kandidaten zur Feldnamenerkennung |

Alte Laufzeitdateien werden nicht migriert oder gelesen.

## Was ESAS daraus macht

| Teil | Beschreibung |
|---|---|
| Gebiet | Pegel im Wetter-Gebiet (`area.bbox` aus `Config-Modul weather`) + `area.marginKm` (15 km), oder eigenes `area.bbox` |
| Wasserführung | mit Kennwerten der Station **aus dem Messwert gerechnet** (Abfluss gegen HQ1/5/10/30/100, bei Seen Wasserstand gegen HW1–HW100), z. B. „HQ5–HQ10“, dazu der nächste Kennwert („HQ1 bei 6,2 m³/s“); ohne Kennwerte aus einem Text-Attribut (`classes.rules`, sonst erste HQ-Zahl). Stufe 0–4 → Farbe `classes.colors` |
| Trend Abfluss | wie unten, aber für den Abfluss: Änderung in m³/s und %; unter `trend.steadyFlowPct` (5 %) = gleichbleibend; Anstieg ab `trend.risingFlowPct` (30 %) im Fenster = Hinweis an Stab und KI |
| Trend | aus dem Verlauf: von der Quelle mitgeliefert (Kärnten: sofort nach dem Start) plus eigene Abrufe, bis `trend.historyHours`. Vergleich mit dem Wert vor `trend.windowMinutes`; der Verlauf wird als Treppe gelesen, weil Kärnten nur Änderungen speichert (Anfang/Ende gleichbleibender Strecken) |
| Einzugsgebiet | Teilgebiet am Pegel und Fläche oberhalb (PostGIS `einfo.hydro_basin_at`, `hydro_catchment_stats`) |
| Niederschlag oberhalb | Mittel der Wetter-Rasterpunkte im Einzugsgebiet oberhalb (24 h gemessen, 3 h Nowcast, 48 h Prognose; Abdeckung angegeben) |
| Ausfall | fällt eine Quelle aus, bleibt ihr letzter Stand sichtbar; der Status nennt die Quelle und den Fehler |

Ohne PostGIS/Hydro-Tabellen fehlen nur Einzugsgebiet und Niederschlag oberhalb.

## Anzeige und KI

- **Lagekarte:** Schalter „Pegel (aktuell)“ im ESAS-Bedienfeld (`server/public/esas/pegel-layer.js`). Marker mit **Abfluss in m³/s**
  und dessen Trendpfeil (Seen ohne Abfluss: Wasserstand in cm; mit `display.value: "level"` überall Wasserstand), Farbe nach Wasserführung; Popup mit Abfluss und Mittelwert, Wasserführung und nächstem Kennwert,
  Wassertemperatur, Messzeit, Einzugsgebiet, Niederschlag oberhalb und Verlauf. Ältere Messungen (> 3 h) werden blass dargestellt.
- **KI** (`chatbot/server/pegel/pegel_context.js`, liest Messdaten aus `server/data/pegel/pegel_ai.json`; die aktuelle Freigabe aus der eingeschränkten Config-View):
  - Chat: bei Pegel-/Hochwasserfragen; gefragte Pegel/Gewässer/Seen werden mit Kennwerten hervorgehoben.
  - Lageanalyse: Hinweise (erhöhte Wasserführung, starker Anstieg des Abflusses, sonst Anstieg ≥ 10 cm im Fenster).
    Ab HQ1 steht der starke Abflussanstieg im selben Hinweis wie die Wasserführung.
  - Simulation: nur mit `ai.includeInSimulation: true`.

## Konfiguration (allgemein)

Installationsseed: `server/db/seeds/pegel.defaults.json`. Laufzeit: Config-Modul `pegel` (PostgreSQL).
`GET /api/pegel/admin/settings` liest die aktuelle Konfiguration, PUT aktualisiert Teilwerte revisionspflichtig mit Audit.
Bei DB-Ausfall werden keine Ersatzkonfiguration und keine KI-Freigaben verwendet.

| Schlüssel | Bedeutung |
|---|---|
| `enabled` | alles an/aus |
| `source` | aktive Quelle(n): Name oder Liste, z. B. `"ktn-abfluss"` oder `["ktn-abfluss", "ktn-see"]` |
| `sources.<name>` | verfügbare Quellen (siehe oben) |
| `refreshMinutes` | Abruf (Standard 15) |
| `display.value` | Beschriftung in der Lagekarte: `flow` (Abfluss m³/s, Standard) oder `level` (Wasserstand cm) |
| `disclaimer` | Hinweistext für die KI (Rohdaten, keine Prognose) |
| `classes.rules`, `classes.colors` | Einstufung aus Text und Farben je Stufe 0–4 |
| `area.*`, `trend.*`, `catchment.enabled`, `ai.*` | siehe oben |

## Prüfen nach dem Deploy

```bash
# Status (aktive Quellen, Stand und Fehler je Quelle, Anzahl im Gebiet) – angemeldet:
https://<server>/api/pegel/status
# Rohdaten einer Quelle zur Kontrolle der Feldzuordnung – Admin:
https://<server>/api/pegel/raw?source=ktn-abfluss
# Sofort neu laden (Admin):
curl -X POST -b 'User_sid=…' https://<server>/api/pegel/refresh
# Erreichbarkeit vom Server aus:
curl -sI https://info.ktn.gv.at/asp/hydro/daten/json/hdkaernten_abfluss_lite.json | head -1
journalctl -u kanban-server | grep '\[pegel\]'
```

**WFS-Abfragevarianten** (nur Typ `wfs`): Liefert der Dienst mit den konfigurierten Parametern kein Ergebnis, probiert ESAS
übliche Alternativen (`autoFallback`): andere JSON-Formatnamen, WFS 1.1.0, Layername ohne Präfix und zuletzt GML. Die
funktionierende Variante steht im Status je Quelle unter `variant`.

Schnittstellen (angemeldet): `/api/pegel/status`, `/gauges` (GeoJSON), `/summary`; Admin: `/raw[?source=]`,
`POST /refresh`, `GET/PUT /admin/source` (Body `{ "source": "name" | ["name", …] }` oder `{ "reset": true }`).


## Räumliche Begrenzung der automatischen ETB-Pegelvorschläge

Im ETB-Regelwerk kann je Regel (Wasserstand/Abfluss) das Einsatzgebiet, das Einsatzgebiet
mit nachgewiesenen Oberliegern (Standard), das gesamte konfigurierte Pegelgebiet oder
ein einzelner Pegel gewählt werden. Die Auswahl verändert weder den Pegelabruf noch Lagekarte
oder KI-Daten. Geografische Grundlage ist das aktive Einsatzrechteck aus der Meldestelle,
ersatzweise das Wetterrechteck. PostGIS ordnet außerhalb liegende geladene Pegel gerichteten
Teileinzugsgebieten oberhalb von Zielgebieten zu; innerhalb desselben Teileinzugsgebiets
ist die Fließreihenfolge nicht nachweisbar. Fehlende Geodaten führen zu einer lokalen Auswertung,
nicht zur Erweiterung auf alle Pegel. Siehe [ETB-WETTER-PEGEL.md](ETB-WETTER-PEGEL.md).
