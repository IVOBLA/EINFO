# EINFO - API & Konfigurations-Dokumentation

**Historische Referenz vor der SQL-Umstellung:** Beschreibungen früherer JSON-/CSV-Quellen sind keine Anweisungen für den heutigen Betrieb. Maßgeblich sind die aktuelle SQL-Architektur und das Installationshandbuch unter `docs/`.


## Inhaltsverzeichnis

1. [Systemübersicht](#systemübersicht)
2. [Haupt-Server API (Port 4040)](#haupt-server-api-port-4040)
   - [Authentifizierung & Benutzerverwaltung](#authentifizierung--benutzerverwaltung)
   - [Einsatz-Board (Incident Management)](#einsatz-board-incident-management)
   - [Lagekarte-Verknüpfung und Verantwortliche](#lagekarte-verknüpfung-und-verantwortliche)
   - [Fahrzeugverwaltung](#fahrzeugverwaltung)
   - [Gruppen & Geografische Daten](#gruppen--geografische-daten)
   - [Protokoll/Lageberichte](#protokolllageberichte)
   - [Aufgaben/Zuweisungen](#aufgabenzuweisungen)
   - [Mail & Benachrichtigungen](#mail--benachrichtigungen)
   - [Drucken & PDF-Export](#drucken--pdf-export)
   - [Import & Auto-Funktionen](#import--auto-funktionen)
   - [Feuerwehr-Feed (Fetcher)](#feuerwehr-feed-fetcher)
   - [Aktivität & Status](#aktivität--status)
3. [Chatbot-Server API (Port 3001)](#chatbot-server-api-port-3001)
   - [Szenarien](#szenarien)
   - [Simulations-Steuerung](#simulations-steuerung)
   - [Chat & LLM-Interaktion](#chat--llm-interaktion)
   - [Audit Trail (Übungsprotokollierung)](#audit-trail-übungsprotokollierung)
   - [Templates (Übungsvorlagen)](#templates-übungsvorlagen)
   - [Katastrophen-Kontext](#katastrophen-kontext)
   - [Feedback & Lernen](#feedback--lernen)
   - [Administration](#administration)
4. [Konfigurationsvariablen](#konfigurationsvariablen)
   - [Server-Konfiguration](#server-konfiguration)
   - [UI-Polling](#ui-polling)
   - [Feuerwehr-Feed](#feuerwehr-feed)
   - [Auto-Import & Auto-Print](#auto-import--auto-print)
   - [WMS/Kartendienst](#wmskartendienst)
   - [Druckverzeichnisse](#druckverzeichnisse)
   - [Benutzersitzungen](#benutzersitzungen)
   - [Aufgaben](#aufgaben)
   - [Mail/SMTP](#mailsmtp)
   - [Chatbot LLM](#chatbot-llm)
   - [RAG & Embeddings](#rag--embeddings)
   - [Simulation](#simulation)
   - [GPU/Ollama](#gpuollama)
5. [Dateibasierte Konfigurationen](#dateibasierte-konfigurationen)
6. [Fehlerbehandlung & Statuscodes](#fehlerbehandlung--statuscodes)
7. [Authentifizierung](#authentifizierung)
8. [Beispiele](#beispiele)

---

## Systemübersicht

EINFO ist ein deutschsprachiges Einsatzleitsystem mit Katastrophensimulation, bestehend aus zwei Hauptkomponenten:

- **Haupt-Server** (Port 4040): Express.js-Backend für Einsatzverwaltung, Fahrzeuge, Protokolle und Aufgaben
- **Chatbot-Server** (Port 3001): Separate Express.js-Instanz für KI-gestützte Katastrophensimulationen

### Technologie-Stack
- **Framework**: Express.js (beide Server)
- **Datenaustausch**: JSON-basierte REST-APIs (max. 10MB)
- **Authentifizierung**: Session-basiert mit Cookies
- **LLM**: Ollama-Integration für KI-Funktionen
- **Architektur**: Monorepo-Struktur mit modularen Route-Handlern

---

## Haupt-Server API (Port 4040)

### Authentifizierung & Benutzerverwaltung

Basis-URL: `/api/user`

#### POST `/api/user/master/setup`
Initialisiert Master-Passwort und Admin-Benutzer beim ersten Start.

**Request Body:**
```json
{
  "masterPassword": "string",
  "adminUsername": "string",
  "adminPassword": "string"
}
```

**Response:**
```json
{
  "ok": true,
  "user": {
    "id": "string",
    "username": "string",
    "role": "string"
  }
}
```

#### POST `/api/user/master/unlock`
Entsperrt das System mit dem Master-Passwort.

**Request Body:**
```json
{
  "masterPassword": "string"
}
```

#### POST `/api/user/master/lock`
Sperrt das System (alle Benutzer werden ausgeloggt).

**Response:**
```json
{
  "ok": true
}
```

#### POST `/api/user/login`
Benutzer-Login mit Zugangsdaten.

**Request Body:**
```json
{
  "username": "string",
  "password": "string"
}
```

**Response:**
```json
{
  "ok": true,
  "user": {
    "id": "string",
    "username": "string",
    "role": "string",
    "roleAlias": "string"
  }
}
```

#### GET `/api/user/me`
Gibt den aktuell eingeloggten Benutzer und Sitzungsinformationen zurück.

**Response:**
```json
{
  "ok": true,
  "user": {
    "id": "string",
    "username": "string",
    "role": "string",
    "roleAlias": "string"
  },
  "session": {
    "id": "string",
    "lastActivity": "ISO-8601 timestamp"
  }
}
```

#### POST `/api/user/logout`
Logout und Zerstörung der Sitzung.

**Response:**
```json
{
  "ok": true
}
```

#### GET `/api/user/online-roles`
Liste aller aktuell aktiven Rollen.

**Response:**
```json
{
  "ok": true,
  "roles": [
    {
      "role": "string",
      "username": "string",
      "lastActivity": "ISO-8601 timestamp",
      "isActive": true
    }
  ]
}
```

#### GET `/api/user/roles`
Gibt alle definierten Rollen zurück.

**Response:**
```json
{
  "ok": true,
  "roles": [
    {
      "id": "string",
      "name": "string",
      "permissions": ["string"]
    }
  ]
}
```

#### PUT `/api/user/roles`
Aktualisiert Rollendefinitionen.

**Request Body:**
```json
{
  "roles": [
    {
      "id": "string",
      "name": "string",
      "permissions": ["string"]
    }
  ]
}
```

#### GET `/api/user/users`
Liste aller Benutzer (nur für Admins).

**Response:**
```json
{
  "ok": true,
  "users": [
    {
      "id": "string",
      "username": "string",
      "role": "string",
      "created": "ISO-8601 timestamp"
    }
  ]
}
```

#### POST `/api/user/users`
Erstellt einen neuen Benutzer.

**Request Body:**
```json
{
  "username": "string",
  "password": "string",
  "role": "string"
}
```

#### PATCH `/api/user/users/:id`
Ändert Benutzerdaten.

**Request Body:**
```json
{
  "username": "string",
  "password": "string",
  "role": "string"
}
```

#### DELETE `/api/user/users/:id`
Löscht einen Benutzer.

**Response:**
```json
{
  "ok": true
}
```

#### GET `/api/user/fetcher`
Gibt globale Fetcher-Zugangsdaten zurück.

**Response:**
```json
{
  "ok": true,
  "username": "string",
  "password": "string"
}
```

#### PUT `/api/user/fetcher`
Aktualisiert Fetcher-Zugangsdaten.

**Request Body:**
```json
{
  "username": "string",
  "password": "string"
}
```

---

### Einsatz-Board (Incident Management)

#### GET `/api/board`
Gibt das komplette Einsatz-Board mit allen Karten und Spalten zurück.

**Response:**
```json
{
  "ok": true,
  "board": {
    "columns": [
      {
        "id": "string",
        "name": "string",
        "cards": [
          {
            "id": "string",
            "title": "string",
            "description": "string",
            "priority": "number",
            "assignedVehicles": ["string"],
            "personnel": {
              "count": "number",
              "details": "string"
            },
            "created": "ISO-8601 timestamp",
            "updated": "ISO-8601 timestamp"
          }
        ]
      }
    ]
  }
}
```

#### POST `/api/cards`
Erstellt eine neue Einsatzkarte.

**Request Body:**
```json
{
  "title": "string",
  "description": "string",
  "priority": 1,
  "columnId": "string"
}
```

**Response:**
```json
{
  "ok": true,
  "card": {
    "id": "string",
    "title": "string",
    "description": "string",
    "priority": 1,
    "created": "ISO-8601 timestamp"
  }
}
```

#### POST `/api/cards/:id/move`
Verschiebt eine Karte zwischen Spalten.

**Request Body:**
```json
{
  "targetColumnId": "string",
  "position": 0
}
```

#### POST `/api/cards/:id/assign`
Weist Fahrzeuge einer Karte zu.

**Request Body:**
```json
{
  "vehicleIds": ["string"]
}
```

#### POST `/api/cards/:id/unassign`
Entfernt Fahrzeugzuweisungen von einer Karte.

**Request Body:**
```json
{
  "vehicleIds": ["string"]
}
```

#### PATCH `/api/cards/:id`
Aktualisiert Karteneigenschaften.

**Request Body:**
```json
{
  "title": "string",
  "description": "string",
  "priority": 1
}
```

#### PATCH `/api/cards/:id/personnel`
Aktualisiert Personalinformationen auf einer Karte.

**Request Body:**
```json
{
  "count": 5,
  "details": "3 Atemschutzträger, 2 Maschinisten"
}
```

#### POST `/api/reset`
Setzt das gesamte Board auf den Anfangszustand zurück.

**Response:**
```json
{
  "ok": true,
  "message": "Board reset successfully"
}
```

### Lagekarte-Verknüpfung und Verantwortliche

Gilt für alle drei Kachelarten (`cardKind`: `incident` = Einsatzstelle, `section` = Einsatzabschnitt,
`area` = freier Bereich). Alle Routen verlangen eine angemeldete Sitzung; ändernde Routen zusätzlich
das Recht „Einsatzboard bearbeiten“ (gleiche Prüfung wie `POST /api/cards`, inkl. Rollen, Master-Lock,
Demomodus) und den Kopf `X-EINFO-Operational-Scope` (Arbeitsbereich aus einer vorherigen Leseantwort;
fehlt er: `428`). Fachliche Felder (Bezeichnung, Status, Kräfte) bleiben in ESAS führend.

**Kachelfelder in allen Kachelantworten** (`GET /api/board`, Antworten von `POST /api/cards`,
`PATCH /api/cards/:id`, `/move`, `/assign`, `/unassign`, `/personnel` usw.):

```json
{
  "mapLink": { "lid": "uuid", "mapRevision": 3, "geometryType": "Polygon" },
  "responsible": {
    "source": "contact",
    "contactId": 7,
    "name": "Eva Leitner",
    "function": "Leiter Bereitstellungsraum",
    "channel": { "type": "radio", "value": "Florian Feldkirchen 1", "label": "" }
  }
}
```

- `mapLink` ist `null`, wenn keine Zeichnung verknüpft ist. Die Geometrie selbst steht nur im
  Lesemodell der Lagekarte (schlanke Board-Antwort).
- `responsible` ist `null` oder enthält `source` `contact` (aus der Kontaktdatenbank) bzw. `manual`.
  Kanaltypen: `phone`, `mobile`, `email`, `radio`, `fax`, `other`. Die Anzeige wird je Leser maskiert:
  Ist der Stammkontakt für die Rollen des Lesers nicht sichtbar oder die Kontaktdatenbank nicht
  erreichbar, fehlen `contactId` und `channel`, stattdessen `"channelHidden": true`. Ist der
  Stammkontakt gelöscht, bleibt die einsatzbezogene Angabe mit `"contactMissing": true`.

#### POST `/api/cards` – Zusatzfelder

```json
{
  "title": "EA Nord",
  "cardKind": "section",
  "areaColor": "#c62828",
  "responsible": { "contactId": 7, "channel": { "value": "Florian Feldkirchen 1" } },
  "mapLink": {
    "lid": "0b6c3d0e-1111-4222-8333-944455556666",
    "geometry": { "type": "Polygon", "coordinates": [[[14.08,46.72],[14.10,46.72],[14.10,46.73],[14.08,46.72]]] },
    "style": { "color": "#c62828", "weight": 4, "fillOpacity": 0.2, "dashArray": "8,6" }
  }
}
```

- `responsible`: `null`/leer = keine Angabe. Mit `contactId` muss der Kontakt für den Bearbeiter
  sichtbar sein (`404` sonst) und ein angegebener Kanal zum Kontakt gehören (`400`); Name/Funktion
  werden aus dem Stammsatz ergänzt. Manuell: `{ "name", "function", "channel": { "type", "value" } }`.
  Kontaktdatenbank nicht erreichbar: `503`.
- `mapLink.lid`: zufällige UUID v4 der Zeichnung (nie die Kachel-ID). Die Kachel-ID wird daraus
  abgeleitet – eine Wiederholung derselben Anfrage liefert dieselbe Kachel (`replay`), eine andere
  Kachel mit derselben `lid` ergibt `409`.
- `mapLink.geometry`: GeoJSON in EPSG:4326 (`[Länge, Breite]`), `Point`, `Polygon` oder
  `MultiPolygon`; Abschnitte brauchen eine Fläche. Geprüft werden Koordinatenbereich, geschlossene
  Ringe (offene werden geschlossen), mindestens drei verschiedene Eckpunkte, Fläche > 0, kein
  Selbstschnitt, höchstens 5 000 Eckpunkte gesamt. Fehler: `400` mit deutschem Text, keine Anlage.
- `mapLink.style`: nur `color`, `fillColor`, `weight`, `opacity`, `fillOpacity`, `dashArray`.
- Ohne `latitude`/`longitude`/`location` wird die Kachelposition aus einem Punkt innerhalb der
  Fläche abgeleitet; vorhandene Koordinaten oder Adressen werden nie überschrieben.

#### PATCH `/api/cards/:id` – Zusatzfeld `responsible`

`{ "revision": 4, "responsible": { … } }` setzt, wechselt oder (mit `null`) entfernt den
Verantwortlichen. Revision und Historie wie bei allen Kachelfeldern (Historienaktion `responsible`).
Ein ausdrücklich gesetztes `latitude`/`longitude`/`location` beendet die Ableitung der Position aus
der verknüpften Fläche.

#### GET `/api/lagekarte/links`
Lesemodell der Lagekarte: alle aktiven verknüpften Kacheln des Arbeitsbereichs (archivierte nicht).
Das Feld `canEdit` gibt das bestehende Einsatzboard-Bearbeitungsrecht der Anmeldung an (bei nicht verfügbarer
Rollenrichtlinie vorsichtshalber `false`). Die schreibenden Routen prüfen dieses Recht weiterhin serverseitig.

```json
{
  "canEdit": true,
  "links": [{
    "lid": "uuid", "incidentId": "uuid", "humanId": "B-3", "cardKind": "section",
    "title": "EA Nord", "column": "in-bearbeitung", "color": "#c62828",
    "mapRevision": 3, "revision": 12, "hash": "sha256",
    "geometry": { "type": "Polygon", "coordinates": [] },
    "style": { "color": "#c62828" },
    "responsible": { "source": "manual", "name": "Max Muster", "function": "AL", "channel": null }
  }]
}
```

#### POST `/api/lagekarte/links`
Bestehende Kachel mit einer bereits gezeichneten Geometrie verknüpfen (keine Neuanlage).
Body: `{ "incidentId", "revision", "lid", "geometry", "style" }` – `revision` ist Pflicht (`428`),
veraltet: `409`. Kachel bereits mit anderer Zeichnung verknüpft oder `lid` bereits vergeben: `409`.
Gleiche Anfrage erneut: `replayed: true`. Status, Kräfte und Bezeichnung bleiben unverändert; eine
Position wird nur ergänzt, wenn die Kachel weder Koordinaten noch Adresse hat.

#### PATCH `/api/lagekarte/links/:lid`
Grenze einer verknüpften Zeichnung aktualisieren. Body: `{ "mapRevision", "geometry", "style"? }`.
`mapRevision` (eigene Geometrierevision, unabhängig von der Kachelrevision) ist Pflicht (`428`);
weicht sie ab: `409` (keine stille Überschreibung). Unveränderte Geometrie: `unchanged: true`,
keine neue Revision. Kachel archiviert oder nicht verknüpft: `404`. Antwort:
`{ ok, card, link: { lid, incidentId, mapRevision, hash } }`. Historienaktion `map-geometry`;
Einsatzstatus und ETB werden durch Zeichenvorgänge nicht verändert.

#### DELETE `/api/lagekarte/links/:lid`
Verknüpfung aufheben. Kachel, Kräfte und Zeichnung bleiben bestehen. Ohne Verknüpfung:
`{ ok: true, unlinked: false }` (wiederholbar). Mit Body `{ "removeDrawing": true }` („Fläche entfernen“ in der
ESAS-Karte) steht die `lid` danach im Feld `removed` von `GET /api/lagekarte/links`; geöffnete und später geöffnete
Lagekarten nehmen die Zeichnung dann heraus (je Kachel die letzten 20).

#### GET `/api/lagekarte/start` – Zusatzfeld `linkMetadata`
`true` (Standard): Verknüpfungs-IDs (`options.esasLink`) werden in Lagekarte-Dateien mitgespeichert.
`false`: beim Export aus der Lagekarte weggelassen. Einstellung über
`PUT /api/lagekarte/start/admin` mit `{ "start": { …, "linkMetadata": false } }` (nur Admin).

#### POST `/api/lagekarte/export` – Prüfung
Format „Lagekarte“ (`ext=json`): angenommen wird nur eine FeatureCollection `name: "map"`, deren
`features` Ebenen-FeatureCollections mit gültigen Objekten sind; sonst `422`, die vorhandene
Sicherung bleibt. Gespeichert wird atomar (`lagekarte_aktuell.<ext>`), die bisherige Datei bleibt als
`lagekarte_vorher.<ext>`.

---

### Fahrzeugverwaltung

#### GET `/api/vehicles`
Gibt alle Fahrzeuge mit aktuellen Überschreibungen zurück.

**Response:**
```json
{
  "ok": true,
  "vehicles": [
    {
      "id": "string",
      "name": "string",
      "type": "string",
      "group": "string",
      "available": true,
      "position": {
        "lat": 46.1234,
        "lng": 14.5678,
        "timestamp": "ISO-8601 timestamp"
      },
      "availability": {
        "status": "verfügbar|abwesend|im_einsatz",
        "until": "ISO-8601 timestamp",
        "reason": "string"
      }
    }
  ]
}
```

#### POST `/api/vehicles`
Fügt ein neues Fahrzeug hinzu (unterstützt Klonen).

**Request Body:**
```json
{
  "name": "string",
  "type": "string",
  "group": "string",
  "cloneFrom": "optional vehicle id"
}
```

#### PATCH `/api/vehicles/:id/availability`
Setzt die Fahrzeugverfügbarkeit. Bei `available: false` ist `reason` (1–500 Zeichen nach Trimmen) Pflicht, `until` optional. Bei `available: true` wird der aktuelle Grund gelöscht. Fehlender Grund: HTTP 400.

**Request Body:**
```json
{
  "available": false,
  "until": "ISO-8601 timestamp",
  "reason": "Wartung"
}
```

#### PATCH `/api/vehicles/:id/position`
Aktualisiert die Fahrzeug-GPS-Position.

**Request Body:**
```json
{
  "lat": 46.1234,
  "lng": 14.5678
}
```

#### DELETE `/api/vehicles/:id/position`
Löscht die gespeicherte Position eines Fahrzeugs.

**Response:**
```json
{
  "ok": true
}
```

#### GET `/api/nearby`
Sucht Fahrzeuge in der Nähe.

**Query-Parameter:**
- `lat`: Breitengrad (erforderlich)
- `lng`: Längengrad (erforderlich)
- `radiusKm`: Suchradius in Kilometern (Standard: Adminpanel → Einsatzparameter)

**Beispiel:**
```
GET /api/nearby?lat=46.7167&lng=14.1833&radiusKm=5
```

**Response:**
```json
{
  "ok": true,
  "vehicles": [
    {
      "id": "string",
      "name": "string",
      "distance": 2.5,
      "position": {
        "lat": 46.1234,
        "lng": 14.5678
      }
    }
  ],
  "searchCenter": {
    "lat": 46.7167,
    "lng": 14.1833
  },
  "radiusKm": 5
}
```

---

### Gruppen & Geografische Daten

#### GET `/api/groups/availability`
Gibt den Verfügbarkeitsstatus aller Gruppen zurück.

**Response:**
```json
{
  "ok": true,
  "groups": [
    {
      "name": "string",
      "availableCount": 5,
      "totalCount": 8,
      "percentage": 62.5
    }
  ]
}
```

#### GET `/api/groups/alerted`
Gibt den Alarmierungsstatus der Gruppen zurück.

**Response:**
```json
{
  "ok": true,
  "groups": [
    {
      "name": "string",
      "alerted": true,
      "timestamp": "ISO-8601 timestamp"
    }
  ]
}
```

#### PATCH `/api/groups/:name/availability`
Setzt die gruppenweite Verfügbarkeit einschließlich der zugehörigen Einheiten; dieselben Pflichtfeldregeln wie bei der Einheitenverfügbarkeit gelten.

**Request Body:**
```json
{
  "available": false,
  "until": "ISO-8601 timestamp",
  "reason": "Übung"
}
```

#### GET `/api/gps`
Gibt rohe GPS-Daten aller Fahrzeuge zurück.

**Response:**
```json
{
  "ok": true,
  "vehicles": [
    {
      "id": "string",
      "lat": 46.1234,
      "lng": 14.5678,
      "timestamp": "ISO-8601 timestamp"
    }
  ]
}
```

#### GET `/api/types`
Gibt alle Fahrzeugtyp-Definitionen zurück.

**Response:**
```json
{
  "ok": true,
  "types": [
    {
      "id": "string",
      "name": "string",
      "category": "string",
      "icon": "string"
    }
  ]
}
```

#### GET `/api/internal/feldkirchen-map`
Generiert eine SVG-Karte.

**Query-Parameter:**
- `show`: `weather|all` (Standard: `all`)
- `hours`: Zeitraum in Stunden (Standard: 24)

**Beispiel:**
```
GET /api/internal/feldkirchen-map?show=weather&hours=12
```

**Response:**
```xml
<svg>...</svg>
```

#### DELETE `/api/internal/feldkirchen-map`
Löscht den gecachten SVG-Karten-Cache.

#### GET `/api/internal/scan-ai-status` (Hauptserver)
Nur über die Loopback-Schnittstelle mit Header `X-EINFO-Service-Token` (sonst `401`). Der Chatbot fragt vor jeder
KI-Anfrage, ob Meldezettel-Scans mit KI laufen oder warten (GPU-Vorrang des Scans).

**Response:**
```json
{ "ok": true, "busy": false, "model": "qwen3-vl:8b", "baseUrl": "http://127.0.0.1:11434" }
```
`busy` = Scan-Aufträge laufen oder warten; `model`/`baseUrl` = Modell und Ollama-Server der KI-Aufgabe „Scan“.

---

### Protokoll/Lageberichte

Basis-URL: `/api/protocol`

Quelle: `server/routes/protocol.js`

#### GET `/api/protocol/csv/file`
Lädt das Protokoll als CSV-Datei herunter.

**Response:**
```
Content-Type: text/csv
Content-Disposition: attachment; filename="protokoll.csv"

Nr;Datum;Zeit;Benutzer;Inhalt
1;2026-01-05;14:30;S1;Einsatzbeginn...
```

#### GET `/api/protocol`
Listet alle Protokolleinträge auf.

**Response:**
```json
{
  "ok": true,
  "entries": [
    {
      "nr": 1,
      "timestamp": "ISO-8601 timestamp",
      "user": "string",
      "role": "string",
      "content": "string",
      "locked": false,
      "lockedBy": null
    }
  ]
}
```

#### GET `/api/protocol/:nr`
Gibt einen einzelnen Protokolleintrag zurück.

**Response:**
```json
{
  "ok": true,
  "entry": {
    "nr": 1,
    "timestamp": "ISO-8601 timestamp",
    "user": "string",
    "role": "string",
    "content": "string",
    "history": [
      {
        "timestamp": "ISO-8601 timestamp",
        "user": "string",
        "content": "string"
      }
    ]
  }
}
```

#### POST `/api/protocol`
Erstellt einen neuen Protokolleintrag.

**Request Body:**
```json
{
  "content": "string"
}
```

**Response:**
```json
{
  "ok": true,
  "entry": {
    "nr": 1,
    "timestamp": "ISO-8601 timestamp",
    "user": "string",
    "role": "string",
    "content": "string"
  }
}
```

#### PUT `/api/protocol/:nr`
Aktualisiert einen Protokolleintrag (mit Versionierung).

**Request Body:**
```json
{
  "content": "string"
}
```

**Response:**
```json
{
  "ok": true,
  "entry": {
    "nr": 1,
    "timestamp": "ISO-8601 timestamp",
    "user": "string",
    "content": "string",
    "history": [...]
  }
}
```

#### POST `/api/protocol/:nr/discard`
Meldung verwerfen (nicht löschen). Body: `{ "revision", "reason"?, "paperDecision"? }`; `revision` ist Pflicht (`428`),
`reason` höchstens 500 Zeichen. Erlaubt für LtStb/LtStbStv, für S3 nur ohne angemeldeten LtStb/LtStbStv, für die
Meldestelle nur mit `paperDecision: true` (Entscheidung am Ausdruck), jeweils mit Protokoll-Bearbeitungsrecht.
Antwort: `{ ok, nr, item }` mit `item.discarded = { by, byRole, at, paper, reason, text }`; Historienaktion `discard`.
Fehler: `403 DISCARD_NOT_ALLOWED`, `403 CONFIRM_LOCKED` (Papierentscheidung trotz Bestätigung in ESAS),
`409 PAPER_DECISION_REQUIRED`, `409 FINALIZED`, `409 DISCARDED`, `409 MAIL_SENDING` (wartende E-Mail geht gerade
hinaus), `423 LOCKED`. Danach lehnen Bearbeiten, Abschließen
und Mehrkopien-Druck mit `409 DISCARDED` ab; `print-single` bleibt möglich.

#### POST `/api/protocol/:nr/lock`
Sperrt einen Protokolleintrag für die Bearbeitung.

**Response:**
```json
{
  "ok": true,
  "lockedBy": "string",
  "lockedAt": "ISO-8601 timestamp"
}
```

#### DELETE `/api/protocol/:nr/lock`
Entsperrt einen Protokolleintrag.

**Response:**
```json
{
  "ok": true
}
```

---

### Aufgaben/Zuweisungen

Basis-URL: `/api/aufgaben`

Quelle: `server/routes/aufgabenRoutes.js` (alle Routen erfordern Authentifizierung)

#### GET `/api/aufgaben/config`
Gibt den Standard-Fälligkeitsversatz für die aktuelle Rolle zurück.

**Response:**
```json
{
  "ok": true,
  "defaultDueOffsetMinutes": 10
}
```

#### GET `/api/aufgaben/protocols`
Gibt Protokoll-Auszüge für die aktuelle Rolle zurück.

**Response:**
```json
{
  "ok": true,
  "protocols": [
    {
      "nr": 1,
      "timestamp": "ISO-8601 timestamp",
      "content": "string",
      "excerpt": "string"
    }
  ]
}
```

#### GET `/api/aufgaben`
Listet Aufgaben für den aktuellen Benutzer/Rolle auf.

**Response:**
```json
{
  "ok": true,
  "aufgaben": [
    {
      "id": "string",
      "title": "string",
      "description": "string",
      "status": "offen|in_bearbeitung|erledigt",
      "priority": 1,
      "assignedTo": "string",
      "assignedRole": "string",
      "dueDate": "ISO-8601 timestamp",
      "linkedProtocols": [1, 2, 3],
      "created": "ISO-8601 timestamp",
      "updated": "ISO-8601 timestamp"
    }
  ]
}
```

#### POST `/api/aufgaben`
Erstellt eine neue Aufgabe.

**Request Body:**
```json
{
  "title": "string",
  "description": "string",
  "priority": 1,
  "assignedRole": "string",
  "dueOffsetMinutes": 10,
  "linkedProtocols": [1, 2]
}
```

#### POST `/api/aufgaben/:id/edit`
Bearbeitet eine Aufgabe und verknüpft sie mit Protokollen.

**Request Body:**
```json
{
  "title": "string",
  "description": "string",
  "priority": 1,
  "dueOffsetMinutes": 15,
  "linkedProtocols": [1, 2, 3]
}
```

#### POST `/api/aufgaben/:id/status`
Ändert den Status einer Aufgabe.

**Request Body:**
```json
{
  "status": "offen|in_bearbeitung|erledigt"
}
```

#### POST `/api/aufgaben/reorder`
Aktualisiert die Reihenfolge der Aufgaben.

**Request Body:**
```json
{
  "aufgabenIds": ["id1", "id2", "id3"]
}
```

---

### Mail & Benachrichtigungen

Basis-URL: `/api/mail`

Quellen: `server/routes/mail.js` und `server/routes/mailInbox.js`

#### GET `/api/mail/status`
Prüft die SMTP-Konfiguration.

**Response:**
```json
{
  "ok": true,
  "configured": true,
  "host": "smtp.example.com",
  "port": 587,
  "secure": false,
  "user": "user@example.com"
}
```

#### POST `/api/mail/send`
Sendet eine E-Mail über das technische System-SMTP-Konto. **Nur Admin** (sonst 403). Stabsstellen versenden über ihr Postfach (`/api/mailbox`).
Absender ist immer die konfigurierte Systemadresse; `from` und `headers` im Request werden ignoriert. Bei Fehlern wird nur `{"ok":false,"error":"mail_send_failed"}` ohne SMTP-Details geliefert.

**Request Body:**
```json
{
  "to": "recipient@example.com",
  "cc": "cc@example.com",
  "bcc": "bcc@example.com",
  "subject": "string",
  "text": "Plaintext content",
  "html": "<p>HTML content</p>",
  "replyTo": "reply@example.com"
}
```

**Response:**
```json
{
  "ok": true,
  "messageId": "string",
  "accepted": ["recipient@example.com"],
  "rejected": []
}
```

#### GET `/api/mail/inbox/status`
Gibt den Status der Posteingang-Überwachung zurück.

**Response:**
```json
{
  "ok": true,
  "polling": true,
  "lastCheck": "ISO-8601 timestamp",
  "messageCount": 5
}
```

#### GET `/api/mail/inbox`
Gibt verarbeitete Posteingang-Nachrichten zurück.

**Response:**
```json
{
  "ok": true,
  "messages": [
    {
      "id": "string",
      "from": "sender@example.com",
      "subject": "string",
      "date": "ISO-8601 timestamp",
      "body": "string",
      "processed": true
    }
  ]
}
```

#### Mail-Scheduling (Geplante E-Mails)

Basis-URL: `/api/mail/schedule`

#### GET `/api/mail/schedule`
Listet geplante Mail-Tasks auf.

**Response:**
```json
{
  "ok": true,
  "schedules": [
    {
      "id": "string",
      "name": "string",
      "enabled": true,
      "intervalMinutes": 60,
      "to": "recipient@example.com",
      "subject": "string",
      "template": "string",
      "lastRun": "ISO-8601 timestamp",
      "nextRun": "ISO-8601 timestamp"
    }
  ]
}
```

#### POST `/api/mail/schedule`
Erstellt eine geplante E-Mail.

**Request Body:**
```json
{
  "name": "string",
  "enabled": true,
  "intervalMinutes": 60,
  "to": "recipient@example.com",
  "subject": "string",
  "template": "string"
}
```

#### PUT `/api/mail/schedule/:id`
Aktualisiert eine geplante E-Mail.

**Request Body:**
```json
{
  "name": "string",
  "enabled": false,
  "intervalMinutes": 30
}
```

#### DELETE `/api/mail/schedule/:id`
Löscht eine geplante E-Mail.

---

### HTTP-Webhook-Scheduling

Basis-URL: `/api/http/schedule`

#### GET `/api/http/schedule`
Listet geplante HTTP-Aufrufe auf.

**Response:**
```json
{
  "ok": true,
  "schedules": [
    {
      "id": "string",
      "name": "string",
      "enabled": true,
      "intervalMinutes": 60,
      "url": "https://example.com/webhook",
      "method": "POST",
      "headers": {
        "Content-Type": "application/json"
      },
      "body": "string",
      "lastRun": "ISO-8601 timestamp",
      "nextRun": "ISO-8601 timestamp"
    }
  ]
}
```

#### POST `/api/http/schedule`
Erstellt einen geplanten HTTP-Webhook.

**Request Body:**
```json
{
  "name": "string",
  "enabled": true,
  "intervalMinutes": 60,
  "url": "https://example.com/webhook",
  "method": "POST|GET|PUT|DELETE",
  "headers": {
    "Authorization": "Bearer token"
  },
  "body": "{\"key\": \"value\"}"
}
```

#### PUT `/api/http/schedule/:id`
Aktualisiert einen Webhook-Schedule.

#### DELETE `/api/http/schedule/:id`
Löscht einen Webhook-Schedule.

---

### Drucken & PDF-Export

Quellen: `server/routes/incidentPrintRoutes.js` und `server/routes/serverPrintRoutes.js`

#### POST `/api/incidents/:incidentId/print`
Rendert ein Einsatz-PDF.

**Request Body:**
```json
{
  "template": "default|detailed",
  "options": {
    "includeMap": true,
    "includeVehicles": true
  }
}
```

**Response:**
```json
{
  "ok": true,
  "pdfPath": "/path/to/pdf",
  "pdfUrl": "/downloads/incident_123.pdf"
}
```

#### POST `/api/print/server`
Stellt einen serverseitigen Druckauftrag in die Warteschlange.

**Request Body:**
```json
{
  "type": "protokoll|einsatz|meldung",
  "data": {
    "content": "string"
  }
}
```

#### GET `/api/print/server/info`
Gibt den Status der Druckwarteschlange zurück.

**Response:**
```json
{
  "ok": true,
  "queue": [
    {
      "id": "string",
      "type": "protokoll",
      "status": "pending|printing|completed|failed",
      "created": "ISO-8601 timestamp"
    }
  ]
}
```

#### GET `/api/export/pdf`
Exportiert das gesamte Board als PDF.

**Response:**
```
Content-Type: application/pdf
Content-Disposition: attachment; filename="board.pdf"

[PDF Binary Data]
```

---

### Import & Auto-Funktionen

#### GET `/api/import/auto-config`
Gibt die Auto-Import-Einstellungen zurück.

**Response:**
```json
{
  "ok": true,
  "config": {
    "enabled": true,
    "intervalSeconds": 30,
    "source": "string",
    "lastRun": "ISO-8601 timestamp"
  }
}
```

#### POST `/api/import/auto-config`
Aktualisiert die Auto-Import-Konfiguration.

**Request Body:**
```json
{
  "enabled": true,
  "intervalSeconds": 30,
  "source": "string"
}
```

#### POST `/api/import/trigger`
Löst einen einzelnen Import manuell aus.

**Response:**
```json
{
  "ok": true,
  "imported": 5,
  "skipped": 2,
  "errors": []
}
```

#### GET `/api/import/trigger`
Alternative GET-Route für manuellen Import-Trigger.

#### GET `/api/protocol/auto-print-config`
Gibt die Auto-Druck-Einstellungen zurück.

**Response:**
```json
{
  "ok": true,
  "config": {
    "enabled": true,
    "intervalMinutes": 10,
    "lastRun": "ISO-8601 timestamp"
  }
}
```

#### POST `/api/protocol/auto-print-config`
Aktualisiert die Auto-Druck-Konfiguration.

**Request Body:**
```json
{
  "enabled": true,
  "intervalMinutes": 10
}
```

---

### Feuerwehr-Feed (Fetcher)

Basis-URL: `/api/ff` (Feuerwehr-Feed)

#### GET `/api/ff/status`
Status des Fetchers mit Auto-Import-Flag.

**Response:**
```json
{
  "ok": true,
  "running": true,
  "autoImport": true,
  "lastUpdate": "ISO-8601 timestamp",
  "itemCount": 15
}
```

#### GET `/api/ff/creds`
Gibt die Fetcher-Zugangsdaten zurück.

**Response:**
```json
{
  "ok": true,
  "username": "string",
  "password": "***"
}
```

#### POST `/api/ff/creds`
Aktualisiert Fetcher-Zugangsdaten.

**Request Body:**
```json
{
  "username": "string",
  "password": "string"
}
```

#### GET `/api/ff/status/details`
Detaillierter Fetcher-Status.

**Response:**
```json
{
  "ok": true,
  "running": true,
  "autoImport": true,
  "lastUpdate": "ISO-8601 timestamp",
  "nextUpdate": "ISO-8601 timestamp",
  "itemCount": 15,
  "errors": [],
  "config": {
    "pollIntervalMs": 60000,
    "timeout": 2880
  }
}
```

#### POST `/api/ff/start`
Startet den Fetcher.

**Request Body (optional):**
```json
{
  "auto": true
}
```

**Response:**
```json
{
  "ok": true,
  "running": true,
  "autoImport": true
}
```

#### POST `/api/ff/stop`
Stoppt den Fetcher.

**Response:**
```json
{
  "ok": true,
  "running": false
}
```

---

### Aktivität & Status

#### GET `/api/activity/status`
Öffentlicher Status (keine Authentifizierung erforderlich).

**Response:**
```json
{
  "ok": true,
  "activeIncidents": 3,
  "availableVehicles": 12,
  "totalVehicles": 15,
  "onlineUsers": 4,
  "lastUpdate": "ISO-8601 timestamp"
}
```

#### GET `/api/log.csv`
Log-Datei als CSV.

**Response:**
```
Content-Type: text/csv

timestamp,level,message
2026-01-05T14:30:00Z,info,Server started
```

---

### Statische Dateien

#### GET `/Hilfe.pdf`
Hilfedokumentation als PDF.

#### GET `/status`
SPA-Landing-Page (dient `dist/index.html`).

---

## Chatbot-Server API (Port 3001)

Quelle: `/home/user/EINFO/chatbot/server/index.js` (1.158 Zeilen)

Standard-Port: **3001**

### Szenarien

#### GET `/api/scenarios`
Listet alle verfügbaren Szenarien auf.

**Response:**
```json
{
  "ok": true,
  "scenarios": [
    {
      "id": "hochwasser_feldkirchen",
      "name": "Hochwasser Feldkirchen",
      "description": "string",
      "difficulty": "medium",
      "duration": "2-3 hours"
    }
  ]
}
```

#### GET `/api/scenarios/:scenarioId`
Lädt ein spezifisches Szenario.

**Response:**
```json
{
  "ok": true,
  "scenario": {
    "id": "string",
    "name": "string",
    "description": "string",
    "initialState": {},
    "events": [],
    "objectives": []
  }
}
```

---

### Simulations-Steuerung

Der Stand der Übung liegt in PostgreSQL Core und übersteht Neustarts. Aufbau der Szenarien: `chatbot/server/scenarios/README.md`.

#### POST `/api/sim/start`
Startet eine Übung nach dem Drehbuch oder setzt eine angehaltene fort. Den ersten Schritt macht der Worker, sobald eine Stabsstelle angemeldet ist.

**Request Body:** `{"scenarioId":"hochwasser_feldkirchen"}` oder `{"resume":true}`

**Response:** `{"ok":true,"scenario":{"id","title","description"},"simulation":{…},"startTime":1798465712344,"workerStarted":true,"workerError":null}`

Fehler: 400 ohne Drehbuch oder bei ungültigem Drehbuch, 404 unbekanntes Szenario, 409 bei bereits laufender Übung.

#### GET `/api/sim/status`
Stand der Übung unter `simulation`: `running`, `paused`, `waitingForRoles`, `elapsedMinutes`, `stepCount`, `durationMinutes`, `timeRemaining`, `intervalMinutes`, `activeRoles`, `missingRoles`, `gefahren` (`titel`, `status`: `offen` oder `entspannt`, `stufe` = erreichte Eskalationsstufe) und `verlauf`.

#### GET `/api/sim/scenario`
Szenario der laufenden Übung, sonst `null`.

#### POST `/api/sim/pause`
Hält die Übung an und stoppt den Worker. Mit `{"end":true}` endet sie endgültig, das Übungsprotokoll wird dabei gespeichert (wie auch nach Ablauf der Dauer). Fehler: 404 ohne laufende Übung.

#### POST `/api/sim/step`
Rückt die Übung um einen Schritt vor.

**Response:** `{"ok":true,"finished":false,"step":5,"elapsedMinutes":20,"actions":[…],"rejected":[…]}`

Kein Schritt: `{"ok":false,"reason":"waiting_for_roles"}`, `paused`, `finished`, `not_running` oder `step_in_progress`. Das sind normale Zustände mit HTTP 200.

#### Interne Routen des Hauptservers
Nur vom eigenen Rechner und mit `X-EINFO-Service-Token`: `GET /api/internal/simulation-status`, `GET /api/internal/simulation-unclear`, `POST /api/internal/simulation-start`, `-halt`, `-step` und `-worker` (`{"aktiv":true|false}` startet oder stoppt den Worker). `POST /api/internal/chatbot-step` gibt es nicht mehr.

---

### Chat & LLM-Interaktion

#### POST `/api/chat`
Sendet eine Chat-Nachricht bei pausierter Simulation; Antwort als UTF-8-Textstream.

**Rate Limit**: GENEROUS

**Request Body:**
```json
{
  "question": "Und wie viele davon?",
  "history": [
    { "question": "Welche Fahrzeuge sind verfügbar?", "answer": "..." }
  ]
}
```

`history` ist optional. Auch `POST /api/situation/question`, `POST /api/situation/question/stream`
und `POST /api/situation/question/detect-mode` akzeptieren dieses Feld (die übrigen Parameter und
Antwortformate bleiben gleich). Nur gültige vollständige Frage-/Antwortpaare werden übernommen,
höchstens acht bzw. 6000 Zeichen; für den Modellaufruf zusätzlich begrenzt durch `numCtx`.
Der Server führt keinen globalen Gesprächsspeicher. Frühere KI-Antworten sind keine aktuellen Quellen.

**Lage-Chat (`/api/situation/question`, `…/stream`):** `mode` ist `lage`, `geo`, `allgemein` oder fehlt (automatisch).
Der Hauptserver ergänzt die Einsatzdaten mit den Leserechten der Rolle (`operational`) und verwirft ein gleichnamiges Feld des
Clients. Antworten, die ESAS ohne Modell gibt, tragen `direct: true` und kommen auch während der KI-Analyse; Fragen an das
Modell enden dann mit HTTP 503 und `analysisInProgress: true`. `sources` enthält bei Einsatzdaten einen Eintrag mit
`type: "operational"`.

`GET /api/internal/chatbot-operational` (nur lokal mit Dienst-Token) liefert dem Chatbot die aufbereiteten Einsatzdaten für die Lageanalyse.

#### Meldezettel-Scan `/api/scan` (Meldestelle)
Nur Benutzer mit der Rolle Meldestelle (außer `GET /config`). Es wird nie ein Protokolleintrag angelegt oder geändert.

| Methode und Pfad | Zweck |
|---|---|
| `GET /api/scan/config` | `{enabled, scanner, source, aiEnabled, canScan}` |
| `GET /api/scan/inbox` | Scan-Eingang (`items` ohne Felddetails, `job` laufender Scan, `lastJob`) |
| `POST /api/scan/scan` | Scan am eSCL-Scanner starten, Body `{source: "Feeder"\|"Platen"}`; läuft im Hintergrund, 409 wenn belegt |
| `POST /api/scan/upload` | Datei als JPEG, PNG oder PDF (Rohdaten, max. 30 MB) einlesen; PDF: je Seite ein Eintrag. Antwort `{ ok, item, items }` (`item` = erste Seite) |
| `GET /api/scan/inbox/:id` | Eintrag mit `prefill`, `handwritten`, `warnings`, `fields` |
| `GET /api/scan/inbox/:id/image?name=page.png` | entzerrte Seite bzw. Ausschnitt `crops/<feld>.png` |
| `DELETE /api/scan/inbox/:id` | verwerfen |
| `POST /api/scan/inbox/:id/ai` | KI-Auswertung der Handschrift (erneut) starten; Ergebnis in `item.ai` (`status`, `suggestions{feld:{text}}`) |
| `POST /api/scan/inbox/:id/complete` | nach dem Speichern: Body `{nr}`, legt den Scan in der Dateiablage („Meldezettel-Scans“) ab |

Bei gedruckten Meldungen kann `handwritten` den separaten Feldschlüssel `informationAddition` enthalten: Handschrift unter dem Drucktext. Der Schlüssel ist ein Vorschlag für eine Ergänzung des Felds `information`. Beim Speichern über `PUT /api/protocol/:nr` kann die Meldestelle die zugehörige `scanId` übergeben. Die vorhandenen Kernfeldsperren erlauben dann ausschließlich das Anhängen neuer Zeilen an den bisherigen Meldungstext bzw. das Befüllen eines beim Druck und aktuell leeren Von-/Kanal-Felds, sofern der Scan dieses Feld erkannt hat. Scope, Blatt-/Meldungs-ID, Scan-Status, Berechtigung und Revision werden geprüft; andere Kernfeldänderungen bleiben gesperrt.

Socket-Ereignis `scan:inbox` (nur Meldestelle) bei Änderungen.

`/api/admin/scanner` (Admin): `GET` Einstellungen, `PUT` speichern (Config-Modul `scanner`), `POST /test` prüft den
gespeicherten Scanner (Modell, Einzug/Glas, Auflösungen, Status).

#### POST `/api/llm/servers` (Admin)
Ersetzt die Liste der zusätzlichen Ollama-Server und ordnet Embeddings und Aufgaben in **einem** Schritt Servern zu
(gespeichert im Config-Modul `llmTasks`). `local` ist fest eingebaut (= `LLM_BASE_URL` des Chatbots) und steht nicht in
der Liste. Ein Server, der nach der Änderung noch von einer Aufgabe oder den Embeddings verwendet wird, kann nicht
entfernt werden (400).

**Request:**
```json
{
  "servers": [{ "id": "srv-ki2", "label": "KI-Rechner 2", "baseUrl": "http://192.168.1.20:11434" }],
  "embeddingServer": "local",
  "taskServers": { "analysis": "srv-ki2", "chat": "local" }
}
```
`id`: `[a-z0-9][a-z0-9-]{0,39}`, nicht `local`; `label`: 1–80 Zeichen; `baseUrl`: `http(s)://host[:port][/pfad]`
ohne Zugangsdaten, Query oder Anker; höchstens 20 Server. `embeddingServer` und `taskServers` sind optional.

**Response:** `{ "ok": true, "servers": [...], "embedding": { "server": "local", "model": "qwen3-embedding:4b" }, "taskServers": { "chat": "local", ... } }`

`GET /api/admin/llm-tasks` liefert zusätzlich `servers`, `embedding.server`, `embedding.model`, `defaults.embeddingModel` und je Aufgabe `server` und `think`.

#### POST `/api/llm/embedding-model` (Admin)
Embedding-Modell der Wissensbasis: `{ "model": "qwen3-embedding:4b" }`, `null` oder leer = Vorgabe aus `server/.env`
(`LLM_EMBED_MODEL`). Antwort `{ "ok": true, "embedding": { "server": "local", "model": "qwen3-embedding:4b" } }`. Danach den Index
neu aufbauen (`POST /api/user/admin/knowledge/ingest`). Ein laufender Chatbot wird dann mit dem neuen Modell neu gestartet,
außer der Simulations-Worker läuft; `message` nennt das Ergebnis.

#### POST `/api/llm/task-config` (Admin)
Ändert Modell und Einstellungen einer KI-Aufgabe (Config-Modul `llmTasks`). Nur angegebene Felder werden geändert;
unbekannte Felder oder ungültige Werte → 400.

**Request:**
```json
{
  "taskType": "situation-question",
  "updates": { "model": "gemma4:26b", "maxTokens": 4096, "think": true }
}
```
Felder: `model`, `server`, `temperature`, `maxTokens`, `timeout` (ms), `numGpu` (`null` = Ollama entscheidet), `numCtx`,
`topP`, `topK`, `repeatPenalty`, `think`, `geo`, `rag`. `think` (Boolean, Standard `false`) ist der Denkmodus: Der Chatbot
schickt ihn bei jeder Anfrage ausdrücklich an Ollama; `true` nur, wenn das Modell laut Ollama (`/api/show`) die Fähigkeit
`thinking` hat.

**Response:** `{ "ok": true, "taskConfig": { ... } }`

#### GET `/api/llm/models`
Listet verfügbare LLM-Modelle auf. Optional `?server=<id>`: Modelle eines im Adminpanel gespeicherten Ollama-Servers
(ohne Angabe: lokaler Ollama). Unbekannte Kennung → 404; nicht erreichbarer Server → 500. Die Antwort enthält zusätzlich
`server` und `durationMs` (Antwortzeit des Servers).

**Response:**
```json
{
  "ok": true,
  "models": [
    {
      "key": "llama3.1:8b",
      "name": "Llama 3.1 8B",
      "size": "8B",
      "available": true
    }
  ]
}
```

#### GET `/api/llm/gpu`
GPU-Status und Speicherinformationen.

**Response:**
```json
{
  "ok": true,
  "gpu": {
    "available": true,
    "count": 1,
    "devices": [
      {
        "id": 0,
        "name": "NVIDIA GeForce RTX 3090",
        "memoryTotal": 24576,
        "memoryUsed": 8192,
        "memoryFree": 16384
      }
    ]
  }
}
```

#### POST `/api/llm/test`
Testet die LLM-Konnektivität.

**Rate Limit**: STRICT

**Request Body:**
```json
{
  "prompt": "Test prompt"
}
```

**Response:**
```json
{
  "ok": true,
  "response": "string",
  "duration": 1234,
  "model": "llama3.1:8b"
}
```

#### GET `/api/llm/config`
Aktuelle LLM-Konfiguration.

**Response:**
```json
{
  "ok": true,
  "config": {
    "baseUrl": "http://127.0.0.1:11434",
    "chatModel": "llama3.1:8b",
    "embedModel": "mxbai-embed-large",
    "temperature": 0.05,
    "seed": 42,
    "numCtx": 8192
  }
}
```

#### POST `/api/llm/model`
Setzt das aktive Modell global.

**Request Body:**
```json
{
  "modelKey": "llama3.1:8b"
}
```

#### POST `/api/llm/task-model`
Konfiguriert ein Modell für einen spezifischen Task-Typ.

**Request Body:**
```json
{
  "taskType": "chat|sim|ops|start",
  "modelKey": "llama3.1:8b"
}
```

#### GET `/api/llm/model/:taskType`
Gibt die Modell-Konfiguration für einen Task zurück.

**Response:**
```json
{
  "ok": true,
  "taskType": "chat",
  "model": "llama3.1:8b",
  "timeout": 60000
}
```

#### POST `/api/llm/test-model`
Testet ein spezifisches Modell.

**Rate Limit**: STRICT

**Request Body:**
```json
{
  "modelKey": "llama3.1:8b",
  "prompt": "Test prompt"
}
```

#### GET `/api/llm/profiles`
Listet verfügbare Modellprofile auf.

**Response:**
```json
{
  "ok": true,
  "profiles": [
    {
      "id": "default",
      "name": "Standard",
      "models": {
        "chat": "llama3.1:8b",
        "sim": "llama3.1:8b"
      }
    }
  ]
}
```

---

### Audit Trail (Übungsprotokollierung)

#### GET `/api/audit/status`
Aktueller Audit-Status.

**Response:**
```json
{
  "ok": true,
  "recording": true,
  "exerciseId": "string",
  "startTime": "ISO-8601 timestamp",
  "eventCount": 142
}
```

#### POST `/api/audit/start`
Beginnt die Audit-Trail-Aufzeichnung.

**Request Body:**
```json
{
  "name": "Übung: Hochwasser 2026",
  "description": "string",
  "participants": ["S1", "S2", "S3"]
}
```

**Response:**
```json
{
  "ok": true,
  "exerciseId": "string",
  "startTime": "ISO-8601 timestamp"
}
```

#### POST `/api/audit/end`
Beendet die Audit-Trail-Aufzeichnung.

**Response:**
```json
{
  "ok": true,
  "exerciseId": "string",
  "endTime": "ISO-8601 timestamp",
  "eventCount": 142,
  "duration": 7200
}
```

#### GET `/api/audit/list`
Listet alle aufgezeichneten Übungen auf.

**Response:**
```json
{
  "ok": true,
  "exercises": [
    {
      "id": "string",
      "name": "string",
      "startTime": "ISO-8601 timestamp",
      "endTime": "ISO-8601 timestamp",
      "eventCount": 142,
      "participants": ["S1", "S2"]
    }
  ]
}
```

#### GET `/api/audit/:exerciseId`
Lädt eine spezifische Übung.

**Response:**
```json
{
  "ok": true,
  "exercise": {
    "id": "string",
    "name": "string",
    "events": [
      {
        "timestamp": "ISO-8601 timestamp",
        "type": "string",
        "actor": "S1",
        "action": "string",
        "data": {}
      }
    ]
  }
}
```

#### DELETE `/api/audit/:exerciseId`
Löscht eine Übung.

**Response:**
```json
{
  "ok": true
}
```

#### POST `/api/audit/pause`
Pausiert eine Übung.

**Response:**
```json
{
  "ok": true,
  "paused": true
}
```

#### POST `/api/audit/resume`
Setzt eine Übung fort.

**Response:**
```json
{
  "ok": true,
  "paused": false
}
```

#### POST `/api/audit/events`
Fragt gefilterte Events ab.

**Request Body:**
```json
{
  "exerciseId": "string",
  "filters": {
    "type": "string",
    "actor": "S1",
    "fromTime": "ISO-8601 timestamp",
    "toTime": "ISO-8601 timestamp"
  }
}
```

---

### Templates (Übungsvorlagen)

#### GET `/api/templates`
Listet alle Templates auf.

**Response:**
```json
{
  "ok": true,
  "templates": [
    {
      "id": "string",
      "name": "string",
      "description": "string",
      "category": "hochwasser|sturm|schnee",
      "created": "ISO-8601 timestamp"
    }
  ]
}
```

#### GET `/api/templates/:templateId`
Lädt ein Template.

**Response:**
```json
{
  "ok": true,
  "template": {
    "id": "string",
    "name": "string",
    "content": {},
    "variables": []
  }
}
```

#### GET `/api/admin/scenario-templates`
Admin-only. Liefert die Vorlagen samt jeweiliger Revision aus Config.

#### PUT `/api/admin/scenario-templates/:id`
Admin-only. Body: `{"template":{"id":"...","title":"..."},"revision":0}`.
Revision 0 legt neu an; bestehende Vorlagen benötigen die aktuelle Revision.
Ein Konflikt liefert HTTP 409. Die Vorlagen-ID ist unveränderlich. Ein fehlerhaftes `drehbuch` liefert HTTP 400 mit allen Fehlern samt Pfad.

#### DELETE `/api/admin/scenario-templates/:id`
Admin-only. Body: `{"revision":1}`; löscht ausschließlich die aktuelle Revision.
Direkte Schreibzugriffe an den Chatbot-Template-Endpunkten sind gesperrt.

#### POST `/api/templates/:templateId/create-exercise`
Generiert eine Übung aus einem Template.

**Request Body:**
```json
{
  "variables": {
    "location": "Feldkirchen",
    "severity": "medium"
  }
}
```

**Response:**
```json
{
  "ok": true,
  "exerciseId": "string",
  "scenario": {}
}
```

---

### Katastrophen-Kontext

#### GET `/api/disaster/current`
Gibt den aktuellen Katastrophen-Kontext zurück.

**Response:**
```json
{
  "ok": true,
  "disaster": {
    "id": "string",
    "type": "hochwasser|sturm|schnee",
    "severity": "medium",
    "startTime": "ISO-8601 timestamp",
    "location": "string",
    "status": "active|completed"
  }
}
```

#### GET `/api/disaster/summary`
Katastrophen-Kontext-Zusammenfassung.

**Response:**
```json
{
  "ok": true,
  "summary": "string",
  "keyEvents": [],
  "currentPhase": "string"
}
```

#### POST `/api/disaster/init`
Initialisiert einen neuen Katastrophen-Kontext.

**Request Body:**
```json
{
  "type": "hochwasser",
  "severity": "medium",
  "location": "Feldkirchen",
  "initialConditions": {}
}
```

#### POST `/api/disaster/update`
Aktualisiert den Katastrophen-Kontext.

**Request Body:**
```json
{
  "phase": "string",
  "events": [],
  "conditions": {}
}
```

#### GET `/api/disaster/list`
Listet alle Katastrophen-Kontexte auf.

**Response:**
```json
{
  "ok": true,
  "disasters": [
    {
      "id": "string",
      "type": "string",
      "startTime": "ISO-8601 timestamp",
      "endTime": "ISO-8601 timestamp",
      "status": "active|completed"
    }
  ]
}
```

#### GET `/api/disaster/:disasterId`
Lädt eine spezifische Katastrophe.

#### POST `/api/disaster/finalize`
Finalisiert und schließt eine Katastrophe.

**Response:**
```json
{
  "ok": true,
  "disasterId": "string",
  "endTime": "ISO-8601 timestamp",
  "summary": "string"
}
```

#### POST `/api/disaster/record-suggestion`
Zeichnet LLM-Vorschläge für das Lernen auf.

**Request Body:**
```json
{
  "context": "string",
  "suggestion": "string",
  "accepted": true
}
```

---

### Feedback & Lernen

#### POST `/api/feedback`
Speichert Feedback zu einer LLM-Antwort.

**Request Body:**
```json
{
  "responseId": "string",
  "rating": 1-5,
  "comment": "string",
  "helpful": true
}
```

**Response:**
```json
{
  "ok": true,
  "feedbackId": "string"
}
```

#### GET `/api/feedback/list`
Listet alle Feedbacks auf.

**Response:**
```json
{
  "ok": true,
  "feedback": [
    {
      "id": "string",
      "responseId": "string",
      "rating": 4,
      "comment": "string",
      "timestamp": "ISO-8601 timestamp"
    }
  ]
}
```

#### GET `/api/feedback/stats`
Feedback-Statistiken.

**Response:**
```json
{
  "ok": true,
  "stats": {
    "totalFeedback": 150,
    "averageRating": 4.2,
    "helpfulPercentage": 85.5
  }
}
```

#### POST `/api/feedback/similar`
Findet ähnliche gelernte Antworten.

**Request Body:**
```json
{
  "query": "string",
  "topK": 5
}
```

**Response:**
```json
{
  "ok": true,
  "results": [
    {
      "response": "string",
      "similarity": 0.92,
      "context": "string"
    }
  ]
}
```

#### POST `/api/feedback/learned-context`
Gibt gelernten Antwort-Kontext zurück.

**Request Body:**
```json
{
  "query": "string"
}
```

**Response:**
```json
{
  "ok": true,
  "context": "string",
  "sources": []
}
```

---

### Administration

#### GET `/api/admin/rate-limit-stats`
Rate-Limit-Statistiken.

**Rate Limit**: ADMIN

**Response:**
```json
{
  "ok": true,
  "stats": {
    "totalRequests": 1000,
    "rateLimited": 5,
    "perEndpoint": {
      "/api/chat": {
        "requests": 500,
        "limited": 2
      }
    }
  }
}
```

#### GET `/api/events`
Event-Stream abrufen.

**Response (Server-Sent Events):**
```
Content-Type: text/event-stream

event: message
data: {"type": "update", "data": {}}
```

---

### UI-Routen

#### GET `/dashboard`
Chatbot-Dashboard.

#### GET `/`
Haupt-UI-Einstiegspunkt.

#### GET `/gui/**`
Statische GUI-Dateien.

---

## Konfigurationsvariablen

### Server-Konfiguration

```bash
# Express-Server-Port
PORT=4040

# Optionales Log-Verzeichnis
KANBAN_LOG_DIR=./logs

# Erzwingt sichere Cookies für HTTPS (1=ja, 0=nein)
KANBAN_COOKIE_SECURE=1

# Board-Cache-Dauer in Millisekunden
BOARD_CACHE_MAX_AGE_MS=60000

# Fahrzeug-Cache-TTL in Millisekunden
VEHICLE_CACHE_TTL_MS=10000

# Basis-Datenverzeichnis
DATA_DIR=./data

# Statische Dateien
PUBLIC_DIR=./public
```

---

### UI-Polling

```bash
# Fetcher-Status-Polling-Intervall (ms)
UI_STATUS_POLL_INTERVAL_MS=3000

# Aktivitäts-Status-Polling-Intervall (ms)
UI_ACTIVITY_POLL_INTERVAL_MS=1000
```

---

### Feuerwehr-Feed

```bash
# Ausgabedatei für Einsatzfeed
FF_OUT_FILE=./data/list_filtered.json

# GPS-Ausgabedatei
FF_GPS_OUT_FILE=./data/vehicles_gps.json

# Feed-Polling-Intervall (ms)
FF_POLL_INTERVAL_MS=60000

# Aktivitätsüberwachungs-Intervall (ms)
FF_ACTIVITY_SWEEP_INTERVAL_MS=60000

# Detailliertes Logging (1=aktiviert)
FF_DEBUG=1

# Endpunkt-Pfad für List
FF_LIST_PATH=/list

# Zusätzliche Query-Parameter
FF_LIST_EXTRA=""

# Feed-Staleness-Timeout (Minuten)
FF_LIST_TIMEOUT_MIN=2880

# GPS-Endpunkt-Pfad
FF_GPS_PATH=/status/gps

# Einzeldurchlauf-Modus (1=aktiviert)
FF_ONCE=0

# Benutzerdefiniertes CA-Zertifikat
FF_CA_FILE=./feuerwehr_fullchain.pem

# Lock-Datei-Pfad
FF_LOCK_FILE=""

# Auto-Stop nach Inaktivität (Minuten)
# Fetcher-Auto-Stopp: Adminpanel / Einsatzparameter

# Basic-Auth-Benutzername
FF_USERNAME=""

# Basic-Auth-Passwort
FF_PASSWORD=""

# Näherungssuche Standard-Radius (km)
# Suchradius und Grenzen: Adminpanel / Einsatzparameter
```

---

### Auto-Import & Auto-Print

```bash
# Standard-Import-Intervall (Sekunden)
AUTO_IMPORT_DEFAULT_INTERVAL_SEC=30

# Standard-Druck-Intervall (Minuten)
AUTO_PRINT_DEFAULT_INTERVAL_MINUTES=10
AUTO_PRINT_MIN_INTERVAL_MINUTES=1

# Mail-Schedule Standard-Intervall
MAIL_SCHEDULE_DEFAULT_INTERVAL_MINUTES=60

# API-Schedule Standard-Intervall
API_SCHEDULE_DEFAULT_INTERVAL_MINUTES=60
```

---

### WMS/Kartendienst

```bash
# WMS-Service-Port
WMS_PORT=8090

# WMS-Titel
WMS_TITLE="Lagekarte Board WMS"

# WMS-Beschreibung
WMS_ABSTRACT="Einsätze & Fahrzeuge"

# Labels anzeigen (1=ja)
WMS_LABELS=1

# Label-Schriftart
WMS_LABEL_FONT="12px Sans-Serif"

# Label-Farbe
WMS_LABEL_COLOR="#000000"

# Label-Umriss
WMS_LABEL_OUTLINE="#ffffff"
WMS_LABEL_OUTLINE_W=3

# Maximale Label-Länge
WMS_LABEL_TRIM=28

# Debug-Logging
WMS_DEBUG=0
```

---

### Druckverzeichnisse

```bash
# Meldungs-Druckverzeichnis
KANBAN_MELDUNG_PRINT_DIR=./data/prints/meldung

# Einsatz-Druckverzeichnis
KANBAN_EINSATZ_PRINT_DIR=./data/prints/einsatz

# Protokoll-Druckverzeichnis
KANBAN_PROTOKOLL_PRINT_DIR=./data/prints/protokoll

# Puppeteer Chromium-Pfad (optional)
PUPPETEER_EXECUTABLE_PATH=""
```

---

### Benutzersitzungen

GET und PUT `/api/user/session-policy` (nur Admin). Die Konfiguration enthält
`idleMinutes`, `sweepSeconds` und die aktuelle `revision`. Einstellungen werden
im Adminpanel im Bereich Zugang & Benutzer gespeichert. Standard: 15 Minuten
Inaktivität, 60 Sekunden Bereinigungsintervall.

---

### Aufgaben

```bash
# Standard-Fälligkeitsversatz (Minuten)
# Standard-Aufgabenfrist: Adminpanel / Einsatzparameter
```

---

### Mail/SMTP

SMTP, Stabsstellenpostfächer und automatische Mail-Auswertung werden im Adminpanel unter E-Mail verwaltet. Passwörter werden verschlüsselt in Config gespeichert. Die technischen Mail-Logs werden weiterhin per MAIL_LOG aktiviert.


---

### Chatbot LLM

```bash
# Profil-Auswahl
CHATBOT_PROFILE=default

# LLM-Server-URL (Ollama)
LLM_BASE_URL=http://127.0.0.1:11434

# Modell-Namen
LLM_CHAT_MODEL=llama3.1:8b
LLM_EMBED_MODEL=mxbai-embed-large   # der Installer trägt bge-m3 ein; Auswahl im Adminpanel geht vor; nach einer Änderung Index neu aufbauen
LLM_EMBED_NUM_GPU=                  # 0 = Embeddings auf der CPU, leer = Ollama entscheidet
LLM_MODEL_FAST=llama3.1:8b
LLM_MODEL_BALANCED=einfo-balanced

# Timeouts (ms)
LLM_TIMEOUT_FAST=30000
LLM_TIMEOUT_BALANCED=220000
LLM_CHAT_TIMEOUT_MS=60000
LLM_SIM_TIMEOUT_MS=300000
LLM_EMBED_TIMEOUT_MS=30000
LLM_TIMEOUT_MS=240000

# Kontext-Fenster
LLM_NUM_CTX=8192
LLM_NUM_BATCH=512

# Temperatur und Seed
LLM_TEMP=0.05
LLM_SEED=42

# Task-spezifische Modelle
LLM_TASK_START=balanced
LLM_TASK_OPS=balanced
LLM_TASK_CHAT=balanced

# Globale Modell-Überschreibung
LLM_MODEL=auto
```

---

### RAG & Embeddings

```bash
# Embedding-Dimension
RAG_DIM=1024

# Max. Index-Elemente
RAG_MAX_ELEM=50000

# Top K ähnliche abrufen
RAG_TOP_K=5

# Max. Kontext-Zeichen
RAG_MAX_CTX=2500

# Relevanz-Schwellenwert
RAG_SCORE_THRESHOLD=0.35

# Embedding-Cache-Größe
EMBED_CACHE_SIZE=200

# Prompt-Limits
PROMPT_MAX_BOARD=25
PROMPT_MAX_AUFGABEN=50
PROMPT_MAX_PROTOKOLL=30

# Memory-RAG
MEM_RAG_LONG_MIN_ITEMS=100
MEM_RAG_MAX_AGE_MIN=720
MEM_RAG_HALF_LIFE_MIN=120
MEM_RAG_LONG_TOP_K=12
```

---

### Simulation

```bash
# Haupt-Server-URL
MAIN_SERVER_URL=http://localhost:4040

# Auto-Step-Intervall (ms)
CHATBOT_AUTO_STEP_MS=120000

# Debug-Logging
CHATBOT_DEBUG=0
```

---

### GPU/Ollama

```bash
# CUDA-Geräte-Auswahl
CUDA_VISIBLE_DEVICES=0

# GPU-Layer für VRAM-Optimierung
OLLAMA_NUM_GPU=22

# Gleichzeitige Modelle
OLLAMA_MAX_LOADED_MODELS=1

# Modell-Keep-Alive-Zeit
OLLAMA_KEEP_ALIVE=30m
```

---

## Dateibasierte Konfigurationen

### Datenkonfigurationsdateien

Speicherort: `/home/user/EINFO/server/data/conf/`

- **auto-import.json**: Auto-Import-Einstellungen
- **mail-rules.json**: E-Mail-Regel-Definitionen
- **mail-schedule.json**: Geplante Mail-Templates
- **weather-categories.json**: Wetterwarnungs-Kategorien
- **types.json**: Fahrzeugtyp-Definitionen
- **group-alerted.json**: Gruppen-Alarmierungsstatus
- **vehicles.json**: Basis-Fahrzeugdefinitionen
- **api-schedule.json**: HTTP-Webhook-Schedules. URL absolut (`https://…`) oder relativ (`/api/…`): relative URLs gehen an den
  eigenen Server (`http://127.0.0.1:<PORT>`, Standard 4040) und hängen damit nicht vom Port ab. `lastRunAt` ist der letzte
  Versuch (auch bei Fehler, damit ein fehlgeschlagener Termin nicht jede Minute wiederholt wird), `lastError` der letzte Fehler.

### Szenariendateien

Speicherort: PostgreSQL Config; Installationsseeds: `server/db/seeds/scenarios/`

- **hochwasser_feldkirchen.json**: Hochwasser im Bezirk Feldkirchen
- **sturm_bezirk.json**: Sturm-Szenario
- **hochwasser_basic.json**: Basis-Hochwasser-Szenario

### Wissensbasis

Speicherort: `/home/user/EINFO/chatbot/knowledge/`

- **rollen_*.json**: Rollenspezifisches Wissen (S1-S6, LtStb, Einsatzleiter)
- **rag_*_hazards.json**: Gefahrenspezifische RAG-Daten (Hochwasser, Sturm, Muren, Schnee, Unfälle)
- **knowledge_index/**: Ausgelieferter Index (gebaut mit `mxbai-embed-large`)
- **data/knowledge_index/**: Am Gerät aufgebauter Index; hat Vorrang und bleibt bei Updates erhalten. `meta.json` nennt
  in `embedModel` das verwendete Modell. Passt es nicht zum eingestellten Embedding-Modell (Adminpanel, sonst `LLM_EMBED_MODEL`), sucht der Chatbot nur über Stichworte, bis
  der Index neu aufgebaut ist

`GET /api/user/admin/knowledge/files` (Admin) liefert neben `files` auch
`index: { builtWith, embedModel, fits, builtAt, files, chunks }` (`null` ohne lesbaren Index). `builtWith` ist das Modell des Index,
`embedModel` das eingestellte. `builtAt`: Ende des letzten Ingests, `null` beim ausgelieferten Index.

---

## Fehlerbehandlung & Statuscodes

### Standard-Fehlerantwort-Format

```json
{
  "ok": false,
  "error": "error_code",
  "detail": "Detaillierte Fehlermeldung"
}
```

### HTTP-Statuscodes

- **200**: OK - Erfolgreiche Anfrage
- **400**: Bad Request - Ungültige Anfrage-Parameter
- **403**: Forbidden - Keine Berechtigung oder System gesperrt
- **500**: Server Error - Interner Serverfehler
- **503**: Service Unavailable - Service nicht verfügbar (z.B. LLM offline)

### Typische Fehlercodes

- `master_locked`: System ist mit Master-Passwort gesperrt
- `not_authenticated`: Keine gültige Sitzung
- `permission_denied`: Unzureichende Berechtigungen
- `resource_not_found`: Ressource nicht gefunden
- `validation_error`: Validierungsfehler
- `llm_timeout`: LLM-Anfrage-Timeout
- `rate_limited`: Rate-Limit überschritten

---

## Authentifizierung

### Session-basierte Authentifizierung

Das System verwendet Cookie-basierte Sitzungen:

1. **Login**: POST `/api/user/login` mit Benutzerdaten
2. **Session-Cookie**: Server setzt `connect.sid` Cookie
3. **Geschützte Routen**: Senden Cookie bei jeder Anfrage
4. **Logout**: POST `/api/user/logout` zerstört Sitzung

### Master-Passwort-System

- System kann mit Master-Passwort gesperrt werden
- Gesperrtes System: Alle Anfragen (außer Unlock) werden mit 403 abgelehnt
- Entsperren: POST `/api/user/master/unlock`

### Rollenbasierte Berechtigungen

Rollen werden in der Benutzer-Datenbank definiert:
- **Admin**: Volle Systemzugriff
- **S1-S6**: Stabsfunktionen mit spezifischen Berechtigungen
- **Einsatzleiter**: Einsatzleitungs-Berechtigungen
- **Beobachter**: Nur-Lese-Zugriff

---

## Beispiele

### Beispiel 1: Benutzer-Login und Board abrufen

```bash
# 1. Login
curl -X POST http://localhost:4040/api/user/login \
  -H "Content-Type: application/json" \
  -d '{"username": "admin", "password": "secret"}' \
  -c cookies.txt

# 2. Board abrufen (mit Session-Cookie)
curl http://localhost:4040/api/board \
  -b cookies.txt
```

### Beispiel 2: Neue Einsatzkarte erstellen

```bash
curl -X POST http://localhost:4040/api/cards \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{
    "title": "Hochwasser Hauptstraße",
    "description": "Keller überflutet, 2 Personen betroffen",
    "priority": 1,
    "columnId": "eingehend"
  }'
```

### Beispiel 3: Fahrzeug zuweisen

```bash
curl -X POST http://localhost:4040/api/cards/card123/assign \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{
    "vehicleIds": ["FF_Feldkirchen_1", "FF_Feldkirchen_2"]
  }'
```

### Beispiel 4: Protokolleintrag erstellen

```bash
curl -X POST http://localhost:4040/api/protocol \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{
    "content": "14:30 - Einsatzbeginn Hochwasser Hauptstraße. FF Feldkirchen 1+2 alarmiert."
  }'
```

### Beispiel 5: Chatbot-Nachricht senden (Streaming)

```bash
curl -X POST http://localhost:3001/api/chat \
  -H "Content-Type: application/json" \
  -d '{
    "message": "Was sind die aktuellen Prioritäten?",
    "context": {
      "role": "S1",
      "simulationId": "sim123"
    }
  }'
```

### Beispiel 6: Simulation starten

```bash
curl -X POST http://localhost:3001/api/sim/start \
  -H "Content-Type: application/json" \
  -d '{"scenarioId": "hochwasser_feldkirchen"}'
```

### Beispiel 7: Fahrzeuge in der Nähe finden

```bash
curl "http://localhost:4040/api/nearby?lat=46.7167&lng=14.1833&radiusKm=5" \
  -b cookies.txt
```

### Beispiel 8: E-Mail senden

```bash
curl -X POST http://localhost:4040/api/mail/send \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{
    "to": "einsatzleiter@example.com",
    "subject": "Lagemeldung - Hochwasser",
    "text": "Aktueller Status: 3 Einsätze aktiv, 12 Fahrzeuge im Einsatz.",
    "from": "leitstelle@example.com"
  }'
```

### Beispiel 9: Audit-Trail starten

```bash
curl -X POST http://localhost:3001/api/audit/start \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Übung: Hochwasser 2026-01-05",
    "description": "Großübung Hochwasserszenario",
    "participants": ["S1", "S2", "S3", "S4", "Einsatzleiter"]
  }'
```

### Beispiel 10: Geplante E-Mail erstellen

```bash
curl -X POST http://localhost:4040/api/mail/schedule \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{
    "name": "Stündliche Lagemeldung",
    "enabled": true,
    "intervalMinutes": 60,
    "to": "stab@example.com",
    "subject": "Lagemeldung {{timestamp}}",
    "template": "Aktive Einsätze: {{activeIncidents}}\nVerfügbare Fahrzeuge: {{availableVehicles}}"
  }'
```

---

## Architektur-Entscheidungen

1. **Monorepo-Struktur**: Client und Server in Workspace-Konfiguration
2. **Express.js Framework**: Beide Server verwenden Express für HTTP-Routing
3. **JSON-basierte APIs**: Alle Datenaustausch via JSON (Limit: 10MB)
4. **Session-basierte Authentifizierung**: Cookie-basierte Sitzungen mit konfigurierbarem Timeout
5. **Umgebungsgesteuerte Konfiguration**: Alle Einstellungen via Umgebungsvariablen mit Fallback-Standards
6. **Mehrstufiges Rate-Limiting**: Chatbot verwendet Profile (STRICT, GENEROUS, ADMIN)
7. **Modulare Route-Handler**: Routen nach Feature-Domain aufgeteilt
8. **Streaming-Unterstützung**: Chatbot unterstützt Streaming-Antworten für Chat
9. **Async/Await-Pattern**: Modernes Async/Await für alle asynchronen Operationen
10. **Graceful Degradation**: Optionale Features (Mail, WMS) mit Fallback-Verhalten

---

## Zusammenfassung

EINFO ist ein **deutschsprachiges Einsatzleitsystem mit KI-gestützter Katastrophensimulation**:

- **50+ REST API-Endpoints** über zwei Server
- **30+ Umgebungskonfigurations-Variablen** für flexible Bereitstellung
- **Multi-Modell-LLM-Unterstützung** mit aufgabenspezifischem Routing
- **Umfassende Audit-Trail-Funktionen** für Übungen
- **Echtzeit-Einsatz-Board** mit Fahrzeugverfolgung und -zuweisung
- **Automatisierte Mail/Webhook-Planung** für Benachrichtigungen
- **Vector-RAG-System** für Wissensabruf in Simulationen
- **Produktionsreife Architektur** mit ordnungsgemäßer Trennung von Belangen

---

**Version**: 1.0
**Erstellt**: 2026-01-05
**Projekt**: EINFO - Einsatzleitsystem mit Katastrophensimulation


## Admin-Sicherungsverwaltung

Alle Endpunkte unter `/api/admin/backup` erfordern die Admin-Rolle.

| Methode und Pfad relativ zur Basis | Zweck |
|---|---|
| `GET /` und `PUT /config` | Dateipläne, Status und unabhängige Hauptschalter `autoInternal` und `autoExternal`. Änderungen eines bestehenden SSH-Schlüsselpfades erfordern `confirmKeyChange: true`. |
| `GET /database/schedules` und `PUT /database/schedules` | SQL- und Paketzeitpläne. `config` enthält die gespeicherten Werte, `effective` berücksichtigt die Hauptschalter und `next` zeigt den nächsten Lauf. |
| `GET /external/ssh/key`, `POST /external/ssh/key` | Öffentliche Identität lesen oder den Schlüssel erzeugen und den Pfad speichern. |
| `GET /external/ssh/key/download` | Öffentlichen SSH-Schlüssel herunterladen. |
| `POST /external/ssh/host` | Fingerabdruck für `{host, port}` abrufen. |
| `POST /external/ssh/host/confirm` | Nach unabhängiger Prüfung mit `{host, port, fingerprint, confirmed: true}` bestätigen. Der Server vergleicht den Wert erneut. |
| `POST /external/gpg` | Mit `{publicKey}` einen öffentlichen ASCII-GPG-Schlüssel importieren und den Empfänger speichern. |
| `POST /external/test` | SSH-Anmeldung und Schreibzugriff auf das Ziel prüfen. |
| `POST /database/packages` | Startet ein Sicherungspaket mit `type` und `confirmMaintenance: true`. Ein Vollpaket (`type: "full"`) ohne Bootstrap erfordert zusätzlich `confirmWithoutBootstrap: true`. Das Paketmanifest enthält `bootstrapIncluded`. |
| `GET /disaster-recovery/guide` | Notfallanleitung als Markdown-Datei herunterladen. |
| `GET /disaster-recovery/checks`, `PUT /disaster-recovery/checks` | Bestätigung der separaten privaten Schlüsselsicherung und Datum der letzten erfolgreichen Testwiederherstellung lesen oder speichern. `privateKeysConfirmed` ist ein Boolean. `lastSuccessfulTest` ist ein ISO-Kalenderdatum oder `null`. |
| `GET /database/packages/prerequisites` | Wartungs- und Bootstrap-Freigabe für Sicherungspakete prüfen. |
| `GET /archive-package` | Verfügbare Archiv-Pakete auflisten. |
| `POST /database/jobs/:id/restore` und `POST /database/packages/:id/restore` | Lokalen Dump oder lokales System-/Vollpaket zurückspielen. Query wie bei `POST /database/restore`, einschließlich Ziel, Vertrauens- und Verlustbestätigung und gegebenenfalls unabhängiger SHA-256. |
| `GET /external/inventory` | Vorhandene verschlüsselte Sicherungen am bestätigten Ziel auflisten; `checkedAt` (UTC/ISO-8601) bezeichnet den Beginn des Abrufs. Neuere lokale Transfer-/Löschbelege haben Vorrang. |
| `GET /external/inventory/:name/download` und `DELETE /external/inventory/:name` | Verschlüsseltes Archiv herunterladen oder die externe Kopie löschen. |

## Regionale ETB-Regeloptionen (Admin)

`GET /api/admin/etb-rules/regional/options` (nur authentifizierte Administratoren, keine Zwischenspeicherung)
liefert `defaults` (Installer-Standardregeln, unabhängig von der aktuellen gespeicherten Konfiguration),
`weather` (Schlüssel Quelle.Parameter mit `threshold` und `enabled`) und `stations` (verfügbare Pegel
mit `key`, `station`, `name`, `water`, `provider`, `thresholds.level` in cm und `thresholds.flow` in m³/s).
Nicht verfügbare Teilbereiche sind null, fehlende Grenzwerte null bzw. leere Arrays. Keine externen Abrufe;
Pegel stammen aus dem verfügbaren Dienststand. Die separate bestehende Schnittstelle
`GET/PUT /api/admin/etb-rules/regional` bleibt unverändert; ein Reset wird erst durch PUT gespeichert.

Die Pegeloptionen enthalten zusätzlich `point` ([Lon, Lat]) und `pegelScope` (BBox, Herkunft, Verfügbarkeit
des Oberliegernachweises und Stationszuordnung area/upstream/outside). Für Pegelregeln akzeptiert GET/PUT
das Feld `pegelScope` mit area, upstream, configured oder station; bei station ist eine Stations-ID erforderlich.
Bei älteren Regeln ohne Feld wird eine vorhandene Stations-ID als Einzelpegel interpretiert, sonst upstream.
Die automatische Auswertung nutzt dieselbe räumliche Zuordnung; manuelle ETB-Übernahmen bleiben unabhängig.

### Wartungssperre

GET /api/maintenance (ohne Anmeldung, auch während der Sperre erreichbar): `{"active":false}` oder `{"active":true,"message":"KI-Benchmark läuft. …"}`. Der Anmeldeschirm fragt alle 15 Sekunden ab. Andere API-Aufrufe enden während der Sperre weiter mit 503. Seitenaufrufe liefern die Oberfläche ohne Anmeldung, auch wenn der Browser noch eine Sitzung hat.

### Stabsunabhängiger Demomodus

GET /api/operational/status enthält zusätzlich `demoMode` (boolean).
PUT /api/admin/demo-mode (nur Admin), JSON `{"enabled":true}` bzw. false; Header X-EINFO-Operational-Scope mit aktuell gültigen id und generation (beide null ohne Arbeitsbereich; generation null im Normalbetrieb). Antwort: echter Stabstatus plus demoMode und changed. Der Wechsel wird technisch auditiert; bei vorhandenem Arbeitsbereich zusätzlich im Core-Audit. Die operative Scope-ID bleibt unverändert. Bei deaktiviertem Modus gelten die bisherigen Stabsstatus-Sperren.

GET /api/demo/logins (ohne Anmeldung, für den Anmeldeschirm): `{"demoMode":true,"logins":[{"label":"S3 Einsatz","count":7}]}`, absteigend nach Anzahl. Außerhalb des stabsunabhängigen Demomodus immer `{"demoMode":false,"logins":[]}`. `label` besteht aus Stabsstelle und Anzeigename, nie aus dem Benutzernamen; gleich beschriftete Konten sind zusammengezählt. 503, wenn die Datenbank nicht erreichbar ist.
GET /api/admin/login-stats (nur Admin): `{"logins":[…]}` wie oben, unabhängig vom Demomodus.
DELETE /api/admin/login-stats (nur Admin): setzt alle Anmeldezahlen auf null, Antwort `{"logins":[]}`. Wird als `identity.login-count.reset` in `system_audit` protokolliert.

GET /api/demo-videos (angemeldet): `{"videos":[{id,group,groupLabel,title,video,subtitles}]}` – alle MP4 aus `docs/video-hilfe/videos` (Gruppe `einfuehrung`) und `docs/video-hilfe/videos/meldewege` (Gruppe `meldewege`); `subtitles` ist null, wenn keine gleichnamige VTT-Datei existiert. Ordner per Umgebungsvariable `EINFO_VIDEO_DIR` überschreibbar.
GET /api/demo-videos/:group/:name.mp4 bzw. .vtt (angemeldet): liefert die Datei mit HTTP-Range-Unterstützung (206); nur Kleinbuchstaben, Ziffern und Bindestrich im Namen, sonst 404. Wird von der Videoauswahl beim Start im Demomodus verwendet.

### Wetterwarnungsstatus (benutzerbezogen)

- `GET /api/weather/alerts` (angemeldeter Benutzer): liefert die aktuell
  darstellbaren Warnungen mit stabiler Inhaltsrevision, `read`, `sounded`
  und `unreadCount`; authentifizierte Antwort ohne Browsercache.
- `POST /api/weather/alerts/read` mit `{"revisions":["<64-stellige SHA-256-Revision>"]}`:
  bestätigt nur aktuell angezeigte und noch gültige Revisionen des angemeldeten Benutzers.
- `POST /api/weather/alerts/sound` mit gleicher Eingabe: beansprucht die Tonfreigabe
  atomar. Nur für zurückgelieferte Revisionen darf der Browser einen Ton auslösen.
  Die Benutzeridentität wird stets aus der Session abgeleitet.
- Intern: `GET /api/internal/chatbot-regional-context` (Worker-Token)
  liefert den aktuellen gemeinsamen KI-Bereich und neu aggregierte Wetter-/Pegelwerte.
  `?scopeOnly=true` prüft den Bereichsschlüssel ohne Datenaggregation.

### Bestätigungspflichtige KI-Aktionen (Core)
- `GET /api/operational/ai-actions?role=S2`: verfügbare Aktionen für die authentifizierte Rolle; liefert den Arbeitsbereich im Header.
- `POST /api/operational/ai-actions/propose`: `{role,question}`, Header `X-EINFO-Operational-Scope`; erstellt einen zehn Minuten gültigen Vorschlag, keine operative Änderung.
- `POST /api/operational/ai-actions/:id/resolve`: `{role,confirm: true|false}` mit demselben Arbeitsbereich. Bestätigung und Änderung sind atomar; doppelte Bestätigung liefert das bestehende Ergebnis.
- `GET/PUT /api/admin/ai-actions`: globale Freigabe und Rollenmatrix (Admin, Änderung nur bei entsperrtem Master).

### KI-Gedächtnis
- Die Aktionen `memory.store`, `memory.correct`, `memory.forget` verwenden dieselbe Vorschlags-/Bestätigungs-API. Für systemweite Einträge sind Administratorrechte erforderlich.
- `GET /api/admin/ai-memory?kind=role&q=...`, `POST /api/admin/ai-memory`, `PUT /api/admin/ai-memory/:id`, `GET /api/admin/ai-memory/:id/history`: Administrator und entsperrter Master; Änderungen revisionsgesichert.
- Private Wissenseinträge werden nur vom Hauptserver anhand der authentifizierten Identität zusammengestellt; der interne Worker-Endpunkt stellt ausschließlich gemeinsame Einträge für die Lageanalyse bereit.

### KI-Einstellungen exportieren und importieren
Nur für Administratoren. Der Import verlangt zusätzlich einen entsperrten Master-Key (sonst 423).
- `GET /api/admin/ai-settings/export`: liefert `{file}` mit `format: "esas-ki-einstellungen"`, `formatVersion: 1`, `exportedAt`, `source` (Hostname der Anfrage) und `sections`. Zugangsdaten, Wissensbasis, KI-Gedächtnis, Rückmeldungen, gelernte Filtergewichte und Benchmarkdaten sind nicht enthalten.
- `POST /api/admin/ai-settings/preview`: `{file}`; vergleicht mit dem aktuellen Stand, ohne zu speichern. Antwort `sections` (je Abschnitt `id`, `label`, `manual`, `note`, `changeCount`, höchstens 50 `changes`, `warnings`, `error`), `missing`, `unknown` und `token`.
- `POST /api/admin/ai-settings/import`: `{file,sections:[id,…],token}`; übernimmt die gewählten Abschnitte in einer Transaktion. 409, wenn die Einstellungen seit der Prüfung geändert wurden, 400 bei ungültigen Werten. In beiden Fällen bleibt alles unverändert. Audit `aiSettings.import`.

### Arbeitsansichten (AP1)
- GET /api/workplaces: authentifiziert; liefert nur aktivierte, implementierte Ansichten der zugewiesenen Rollen mit Leserecht für mindestens ein ausgewähltes Modul.
- PUT /api/workplaces/:id/layout: authentifiziert, ausschließlich eigene freigegebene Arbeitsansicht; Body `{"layout":{"split":60,"items":[{"id":"board","position":"full"}]}}` (alle freigegebenen Module genau einmal; Position left/right/full, Spaltenanteil 30–75). `{"layout":null}` stellt den Standard wieder her. GET /api/workplaces enthält bei gespeicherter persönlicher Anordnung das Feld layout je Ansicht. Keine Änderung von Einsatzdaten, Modul- oder Rollenrechten.
- GET /api/admin/workplaces: Admin; Konfiguration und registrierte Arbeitsplatzdefinitionen der bestehenden Rollen.
- PUT /api/admin/workplaces: Admin, Master entsperrt; Anzeige-Konfiguration `{"roles":{"S1":{"enabled":true,"modules":["forces","sections","tasks","messages"]}}}`. Unbekannte Rollen/Module werden abgelehnt; keine Änderung von Rollenrechten.


### S1-Personalrecht (SKKM S. 41, 12–13 und 43)

Das bestehende Personalrecht ist über `apps.personal` (edit/view/none) der tatsächlichen Rolle S1 beschränkbar. Erfordert Einsatzboard-Lesezugriff; allgemeines Board-Edit bleibt unabhängig. Die vorhandenen Kartenendpunkte `assign`, `assign-fire-brigade`, `unassign`, `personnel` prüfen serverseitig innerhalb der Core-Transaktion: begrenzte Zuordnung freier Kräfte zu bzw. zwischen vorhandenen aktiven freien Bereichen mit Bezeichnung Reserve/Bereitstellungsraum, keine taktische Zuordnung oder Abziehen eingesetzter Kräfte. Personalzahl nur auf aktiven Karten. HTTP 403 bei unzulässigen Vorgängen. Keine neue operative Schnittstelle.

- PATCH /api/groups/:name/crew: S1 mit Personal-Schreibrecht und aktivierter S1-Kräfteverwaltung, operativer Scope-Header. JSON `{"total":31,"expectedTotal":21}` (nichtnegative ganze Zahlen); atomare Anpassung der Mannschaftsstärken und ggf. Anlage einer Zusatzmannschaft. HTTP 409 bei Zuordnung einer Einheit, fehlender Stärke oder abweichender bisheriger Summe; HTTP 403 ohne Berechtigung.

### ETB-Vorschläge gesammelt verwerfen

`POST /api/protokolle/etb/proposals/batch-decision` benötigt die bestehende ETB-Schreibberechtigung und den aktuellen operativen Scope. JSON: `scenarioId`, `sourceKeys` (eindeutige Quell-IDs), `decision: "reject"`, `notes` (Begründung). Alle Vorschläge müssen offen sein und zum aktiven Stabszeitraum gehören. Die Entscheidung erfolgt atomar; Antwort: `{ok:true,count:...}`. Bei Konflikten bleibt die gesamte Auswahl unverändert.

### PATCH /api/cards/:id/responsible
Kontaktänderung für nicht archivierte Kacheln aller Arten und Status. Authentifizierung, operativer Scope und Pflichtrevision wie bei PATCH /api/cards/:id. Berechtigt: Board-Schreibrecht oder explizites Kachel-Kontakt-Schreibrecht. Body: `{"revision":3,"responsible":{"name":"Kontakt","channel":{"type":"radio","value":"Funk 1"}}}`; null entfernt den Kontakt. Weitere Felder 403, fehlender responsible 400, fehlende Revision 428, Konflikt 409, archiviert 403. Stammdatenkontakte unterliegen der vorhandenen Sichtbarkeit. Historie und Benachrichtigung wie bei Kacheländerungen.


## Katastrophenkategorie und rollenbezogene Checklisten (Config v43)

- `GET /api/disaster-categories`: angemeldete Benutzer; Liste der Katastrophenkategorien. Adminpflege `GET/PUT /api/admin/catalogs/disasterCategories` wie die übrigen Stammdaten mit `items, revision`, unabhängig von `/api/types` und `incidentTypes` des Einsatzboards.

- `POST /api/protocol/stab/hochfahren`: JSON-Feld `katastrophenkategorie` (Wert des getrennten Katalogs; Alt-Feld `einsatzart` bleibt als Alias kompatibel, bei leerem Katalog `null`). Unbekannter Wert: 400. `ausgangslage` bleibt ein separates Feld; bestehende API-Aufrufe ohne das neue Feld werden als ohne Katastrophenkategorie behandelt. GUI verlangt die Auswahl bei nicht leerem Katalog. Die Antwort kann `checklistWarning` enthalten, der Stabsstart ist dann dennoch erfolgt.
- `PUT /api/admin/filtering-rules/scenario`: `artDesEreignisses` aus demselben Katalog; Änderung bei aktivem Stab gibt fehlende Aufgaben aus. Unverändert mitgesendete historische Werte und der Anzeigewert „Unbekannt“ bei NULL führen zu keiner impliziten Änderung. Ein tatsächlich geänderter Wert wird gegen den Katalog validiert.
- `POST /api/protocol/stab/checkliste`: LtStb/Admin, aktiver Scope (`X-EINFO-Operational-Scope`), keine Nutzdaten, Ergebnis `{ok:true,issued:n}`.
- `POST /api/aufgaben/:id/stop-repeat?role=S4`: aktive Wiederholung der offenen Aufgabe beenden, Scope und `revision` erforderlich. Schreibrecht für dieses Rollenboard oder LtStb/LtStbStv; sonst 403. Die Aufgabe bleibt bestehen.
- Nur Admin: `GET /api/admin/checklists/:role` liefert `items, disasterCategories, revision` (`incidentTypes` bleibt kompatibler Alias für die Katastrophenkategorien); `PUT` mit `items, revision` speichert rollenbezogen transaktional. Einträge: `id` (falls vorhanden), `incident_type`, `title`, `description`, `task_type`, `due_minutes`, `repeat_minutes`, `sort_order`, `active`. `__stabsbeginn__` gilt für jede Katastrophenkategorie.
- `GET /api/admin/checklists/:role/export?format=csv|json`: `{ok:true,text}`, CSV mit BOM und Semikolon; alte Kopfzeile `Einsatzart` wird weiterhin importiert. `POST /api/admin/checklists/:role/preview`: `{text,format,mode}` (merge/replace), Zeilenstatus und Probelauf-Token. `POST /api/admin/checklists/:role/import`: identische Daten plus Token, bei replace `confirmReplace:true`. Veralteter Probelauf: 409; Fehler: keine Änderung. Maximal 1 MB/2000 Zeilen, Rolle aus URL; unterstützte Rollen S1–S6, LTSTB, LTSTBSTV, EL (nicht MS). UTF-8-CSV mit optionalem BOM und Kopfzeile `Katastrophenkategorie;Titel;Beschreibung;Typ;Frist_Minuten;Wiederholung_Minuten;Reihenfolge;Aktiv`, gequotete Semikolon-/Zeilenumbruchfelder werden unterstützt. JSON: Array oder Objekt `items`, dieselben Feldnamen wie bei der Rollenpflege. Titel 1–200, Beschreibung maximal 4000 Zeichen; Frist 1–10080 Minuten (leer: Standardfrist), Wiederholung 15–1440 Minuten (leer: einmalig). `Stabsbeginn` im CSV entspricht `__stabsbeginn__`. Ergänzen aktualisiert anhand Katastrophenkategorie und Titel, ohne andere Einträge zu entfernen. Ersetzen betrifft ausschliesslich die gewählte Rolle.

## Optionales KI-Modellbenchmark-API (SQL, Entwicklungsstand)

Basis: `/api/admin/ki-benchmark`. Die Routen werden nur bei `EINFO_KI_BENCHMARK=1` eingebunden. Die optionale SQL-Installation in Core und Config ist separat nötig; siehe `docs/INSTALLATION.md`. Alle Anfragen erfordern eine gültige Sitzung mit Admin-Rolle, Schreibzugriffe zusätzlich einen entsperrten Master-Key. Der Server übernimmt die Benutzer-ID ausschließlich aus der Sitzung. Die normale Wartungssperre bleibt wirksam; Antworten sind nicht cachebar. Fehlende Modul-Tabellen ergeben HTTP 503. Der Schalter steuert allein die Verfügbarkeit des Moduls. Die Installation lässt die separate Ausführungsberechtigung ausgeschaltet. Ab Config-Modulrevision 3 setzen Administratoren sie mit `PUT /execution-grant` (Freigeben nur mit entsperrtem Master-Key); die Anwendung ruft dafür ausschließlich die protokollierende Datenbankfunktion `ki_benchmark_set_execution` auf und hat kein direktes Schreibrecht. Alternativ offline mit `sudo bash modules/ki-benchmark/install.sh enable` bzw. `disable`. Jede Änderung wird mit Zeitpunkt, Werkzeug, Systembenutzer, Rechner und bei `adminpanel` dem ESAS-Benutzer in Config protokolliert.

`POST /models` liest für `{task}` die konfigurierten Serverkennungen und Bezeichnungen, das Basismodell und das wirksame Zeitlimit. Mit zusätzlicher `serverId` sowie optionalem `offset` (0, 20, …) prüft der Dienst bis zu 20 installierte Modelle. Unterstützt sind `chat`, `summarization`, `situation-question`, `analysis`, `rag` (Geo-Suche mit der Chat-Konfiguration) und `scan` (nur Modelle mit Bilderkennung). Antwort mit `models`, `excluded`, `version` und `nextOffset`. Der Wert `inventoryId` kann im jeweiligen Kandidaten an `POST /prepare` übergeben werden. Abweichungen bei Server, Modell-Digest oder Ollama-Version verhindern die Planung. Die Angabe ersetzt keine serverseitige Prüfung.

`POST /profile` nimmt für einen vollständigen Textvergleich `{task,runId,index,rollback:false}` mit nullbasiertem Gruppenindex oder zum Rückfall `{task,rollback:true}` entgegen. Unterstützt sind `chat` und `summarization`. Die erste Antwort liefert nur die Vorschau. Erst dieselbe Anfrage mit `confirmed:true` und der zurückgegebenen `confirmation` speichert nach erneuter Prüfung. Keine freien Parameter oder URLs. Der Rückfall ist auch bei entzogener Ausführungsfreigabe möglich, solange das installierte Modul zugänglich ist. Der Modulstatus nennt die verfügbaren Aufgaben in `rollbackTasks`.

Der optionale Übungsdienst unterstützt Standardläufe für Stabschat, Zusammenfassung, Lagefragen, Lageanalyse, Geo-Suche und Meldezettel-Scan sowie Läufe mit den aktiven eigenen Fällen einer Textaufgabe. Bei fehlender Freigabe bleiben die Steuerbefehle gesperrt. Vor der Aufnahme prüft der Dienst den inaktiven Arbeitsbereich (geplant oder beendet) ohne Demo. Nach dem Warten auf laufende Anfragen und nach dem Setzen der Datenbanksperren prüft er die Sitzung, den Master-Lock, den Arbeitsbereich, Fetcher, Chatbot, Worker, Scan-Warteschlange und Sicherungen erneut. Externe Schreiber müssen nachweislich gestoppt sein. Eine fehlende explizite Bestätigung (Startdialog bzw. `externalWritersConfirmed:true` oder `EINFO_EXTERNAL_WRITERS=0`) sperrt die Aufnahme, ebenso `EINFO_EXTERNAL_WRITERS=1`. Die Bestätigung allein beweist keinen Prozessstillstand. Der Dienst prüft zusätzlich in Core, Config und Geo auf fremde Verbindungen. Auch ein zweiter Client mit gleichem Anwendungsnamen sperrt die Aufnahme. Der Dienst beendet keine fremden Sitzungen.

Während der eigenen Wartung sind nur die exakten Steuerpfade für Status, Pause und Abbruch über eine gültige Admin-Sitzung erreichbar. Diese Zugriffe verlängern die Sitzung nicht. Eine Rücksicherung öffnet keine dieser Ausnahmen. Bei unklarer Rücknahme bleibt die Wartung gesperrt.

Bei der bestehenden Admin-Anfrage `GET /api/user/admin/worker/config` zeigt der optionale Antwortheader `X-ESAS-KI-Benchmark` den Zustand `available`, `disabled`, `legacy` (bisherige Modulrechte) oder `unavailable`. Ohne Modul fehlt der Header. Der Client fragt in diesem Fall keinen Benchmark-Endpunkt ab. Im deaktivierten Zustand sind nur Status und Modulwechsel zulässig. Übrige Modulrouten liefern HTTP 409. Ein veralteter Wechsel auf den bereits gesetzten Zustand ergibt ebenfalls 409. Die getrennte Ausführungsberechtigung `enabled` ändert die Anwendung nur über `PUT /execution-grant`.

| Methode | Pfad relativ zur Basis | Funktion |
|---|---|---|
| GET | `/` | Installationsstatus, `disabled`, wirksames `enabled`, `executionAvailable` (Dienst geladen und SQL-Freigabe wirksam), Katalogversion sowie `execution` mit `granted` (gespeicherte Ausführungsfreigabe) und `lastChange` (`enabled`, `changedAt`, `user`, `host`, `tool` = `install.sh` oder `adminpanel`, `esasUser` bei `adminpanel` sonst `null`; ohne Änderung `null`) sowie `adminPanel` (Freigabe über das Adminpanel möglich, ab Config-Modulrevision 3). |
| PUT | `/execution-grant` | Nur `{"enabled":true}` oder `{"enabled":false}`. Admin-Rolle; Freigeben zusätzlich mit entsperrtem Master-Key (sonst 423), ohne aktiven Stab und Demomodus, ohne Wartungsmarker und bei aktiviertem Modul (sonst 409). Sperren ist immer möglich, außer während einer Wartung. Antwort `enabled`, `previous`, `changed` und der neue `execution`-Status. Ältere Modulrevision: 409 mit Hinweis auf `--mit-benchmark`. |
| GET | `/execution` | Aktueller und letzter Lauf des Prozesses, Wartungsstatus. `last.error` nennt fachliche Ablehnungsgründe im Klartext, bei unerwarteten Fehlern nur einen allgemeinen Hinweis; die Fehlerart steht im Serverprotokoll. |
| POST | `/prepare` | Für Standardläufe genau eine Aufgabe (`chat`, `summarization`, `situation-question`, `analysis`, `rag` = Geo-Suche) mit `mode` gleich `quick` oder `full` wählen. `knowledge-quick` und `knowledge-full` (nur `chat`) messen den Stabschat mit dem aktuellen Wissensindex; der Plan enthält den Fingerabdruck `knowledge` (`embedding`, `index`, `limits`, `digest`). Fehlt ein passender Index oder das Embedding-Modell: 409. Mit `{"mode":"scan","tasks":["scan"]}` werden alle aktiven Feldreferenzen der Meldezettel geplant (höchstens 500, ohne `profileChoices`). Mit `mode` gleich `custom` und genau einer Textaufgabe werden alle aktiven eigenen Fälle dieser Aufgabe geplant (keine `customCaseIds` vom Client, ausschließlich fiktive Textfälle ohne zusätzlichen Kontext). Die Antwort enthält die Lauf-ID. Für einen reinen GPU-Vergleich kann `profileChoices` den Wert `{"temperature":[],"contexts":[],"gpuLayers":[null,10,20,30]}` enthalten. Dabei steht `null` für die automatische Auswahl durch Ollama. |
| POST | `/prepare` | Alternativ ausschließlich `{"retryOf":"UUID-des-Ursprungslaufs"}` für die Fehlerwiederholung übergeben. Neue Lauf-ID, separater Start. Die JSON- und CSV-Ergebnisse enthalten `retryOf` und `originalIndex` (ab 0). |
| POST | `/runs/:id/start` | Geplanten oder pausierten Lauf anfordern. Optionaler Body nur `{"externalWritersConfirmed":true}`: bestätigt für diesen Lauf, dass außer ESAS kein Programm in die Datenbanken schreibt (ersetzt `EINFO_EXTERNAL_WRITERS=0`; fremde Datenbanksitzungen werden weiterhin geprüft, `EINFO_EXTERNAL_WRITERS=1` sperrt). Vor der Annahme stoppt der Server laufende Fetcher-, Chatbot- und Workerprozesse (laufender Einmal-Import: 409) und startet genau diese nach Ende des Laufs (auch Pause, Abbruch, Fehler) wieder, außer eine Wartungssperre besteht fort. Vor dem ersten Modellaufruf je Server werden einmal alle geladenen Modelle entladen. HTTP 202 bestätigt nur die Annahme. Der Status zeigt den Ausgang der Sperrprüfung. |
| POST | `/queue` | Mehrere geplante oder pausierte Läufe nacheinander ausführen: `{"runIds":["UUID",…],"continueOnFailure":true,"externalWritersConfirmed":true}`, 1 bis 50 Läufe in Ausführungsreihenfolge. 202 mit der ersten `runId` und `queued` (Zahl der folgenden). Vor jedem Lauf gelten dieselben Prüfungen wie bei `start`. Solange die Warteschlange läuft, lehnen `/models`, `/prepare`, `/profile`, `start` und `/queue` mit 409 ab. Pause und Abbruch beenden sie, zwischen zwei Läufen mit der ID aus `queue.current`. `GET /execution` liefert `queue` (`total`, `position`, `current`, `remaining`, `continueOnFailure`) und danach `lastQueue` (`total`, `completed`, `failed`, `open`, `reason`). Die Warteschlange liegt nur im Arbeitsspeicher. |
| POST | `/runs/:id/pause` | Pause an der nächsten Fallgrenze anfordern. Beendet eine Warteschlange. |
| POST | `/runs/:id/abort` | Kontrollierten Abbruch anfordern, beendet auch eine Warteschlange. Bereinigung und Freigabe im Status prüfen. |
| PUT | `/disabled` | Nur `{"disabled":true}` zum Deaktivieren oder `{"disabled":false}` zum Reaktivieren. Benutzerkennung aus der Sitzung. Gespeicherte Testfälle und Ergebnisse bleiben erhalten. |
| GET | `/catalog` | Unveränderliche Standardfälle, Standard-Mindestabdeckung, eigene Fälle und Revisionen (ohne Bildbytes). `coverage` zählt beim Meldezettel-Scan die aktiven freigegebenen Feldreferenzen, `scanImport` meldet die Importmöglichkeit |
| POST | `/cases` | Eigenen Fall anlegen; 201 mit ID und Version |
| POST | `/scan-import?confirmed=real-scan,privacy,reference` | Meldezettel als ZIP-Datei (`application/zip`, höchstens 200 MB, Format in `modules/ki-benchmark/MELDEZETTEL.md`). Ganze Blätter werden wie im Meldezettel-Scan in Feld-Ausschnitte zerlegt. 201 mit `{imported, revised, unchanged, sheets}`. Bei Fehlern 400 mit `error` und `details` (Zeile und Ursache), es wird nichts gespeichert. 423 bei gesperrtem Master-Key, 503 bei Wartung oder ausgelasteter Scan-Auswertung |
| PUT | `/cases/:id` | Neue Revision, Body `{expectedVersion, definition}`; bisherige aktive Revision wird deaktiviert |
| PATCH | `/cases/:id/enabled` | Aktivierung eines eigenen Falls über `{expectedVersion, enabled}` |
| GET | `/runs` | Antwort `{runs, deletable}`. Bis zu 100 letzte Läufe mit Status und Fortschritt, ohne Rohantworten. `kind` nennt Aufgabe und Umfang (z. B. `chat/quick`), `model` das erste Modell, `moreModels` weitere. `outdated` kennzeichnet Läufe, deren Testfälle nicht mehr dem aktuellen Katalog entsprechen (nicht startbar, kein Prüfpaket), `retryable` die Eignung für eine Fehlerwiederholung. `deletable` ist ab Core-Modulrevision 4 wahr. `knowledge` kennzeichnet Läufe mit Wissensbasis (vertrauliches Prüfpaket). Bei geplanten oder pausierten Läufen nennt `textRun` den Textmodus, etwa `chat/quick` |
| DELETE | `/runs/:id` | Genau einen Lauf mit Ergebnissen und Fachbewertungen löschen. Admin-Rolle und entsperrter Master-Key (sonst 423). Antwort `{deleted:true, id}`. 404 bei unbekanntem Lauf, 409 bei laufendem oder wiederherzustellendem Lauf, bei offener Wartung für diesen Lauf, bei einer geplanten oder pausierten Fehlerwiederholung dieses Laufs und vor Core-Modulrevision 4. Audit `kiBenchmark.deleteRun` in `system_audit`. |
| GET | `/runs/:id/review-package` | Nicht für Meldezettel-Scans und Läufe aus einem älteren Katalog (409 mit Grund). Prüfpaket mit Rohantworten für abgeschlossene fiktive Läufe (Standardläufe, eigene Textfälle). Frühere Simulationsläufe (`start`, `operations`) bleiben lesbar, sind aber nicht startbar und liefern kein Prüfpaket. Nur bei entsperrtem Master-Key. Läufe mit Wissensbasis: Schemaversion 2, `confidential: true`, `confidentialityNote`, `knowledge` (Fingerabdruck) und je Fall `knowledge.intent` sowie `knowledge.chunks` (`id`, `fileName`, `text`, `score`, `structured`, `reason`). Geo-Suche: je Fall `geo` mit fiktivem Bestand, erwarteten und gelieferten Kennungen und `exactSet`. Stabschat-Fälle nennen in `source` die maßgebliche Quelldatei und Seite (`null`: keine Fundstelle in den Unterlagen). Sonst Schemaversion 1, `runId`, `planDigest`, `catalogVersion`, `cases` und `packageSha256` (SHA-256 des kompakten JSON vor Anfügen der Prüfsumme). Danach folgen `run`, `measurements` und `descriptionSha256` (Prüfsumme über diese beiden), nicht Teil von `packageSha256`. `run` (`format: "esas-ki-benchmark-lauf"`, `formatVersion: 1`): `test` (`kind`, `title`, `cases`, `repetitions`, `steps`, `parameterComparison`, `retryOf`), `status`, `failure`, Zeitpunkte, `catalogVersion`, `templateDigest`, je Modellvariante in `models` Name, Digest, Server, `baseline`, `options` (gesendete Parameter; fehlt `num_gpu`, entscheidet Ollama), `think`, `timeoutMs`, `ollamaVersion`, `modelDefaults` (Vorgaben des Modellpakets, z. B. `presence_penalty`), `details` und `settings` (Aufgabenwerte, bei Chat samt `rag`) sowie `knowledge` (Embedding-Modell, Index, Suchgrenzen). `settingsComplete: false`: Lauf vor dieser Erweiterung geplant, `modelDefaults`, `details` und `settings` fehlen. `measurements`: je Fall `index` und Zeiten, Token und Speicher. |
| POST | `/runs/:id/review-package` | Claude-Bewertung als JSON mit unveränderter `runId`, `packageSha256` und vollständigem Array `cases`. Je Fall `index`, `answerSha256` (UTF-8 der Rohantwort), `factsValid`, `contextValid`, `score` (0–3), `note` (1–1.000 Zeichen). Atomare neue Revisionen mit Prüferart ki und importierendem Administrator. Bei Abweichung HTTP 409. |
| GET | `/runs/:id/reviews/:index` | Nur mit entsperrtem Master-Key und Modul-Core ab Version 3. Genau ein Fall eines abgeschlossenen Laufs mit vertraulicher Rohantwort und letzter Fachprüfung. Index ab 0. |
| POST | `/runs/:id/reviews/:index` | Neue menschliche Revision mit `score` (0–3) und `revision` (zuletzt gelesener Stand, initial 0), `factsValid` und `contextValid` als Wahrheitswerten sowie `note` mit 1 bis 1.000 Zeichen. HTTP 201 mit neuer Revision, 409 bei Konflikt. |
| GET | `/runs/:id/comparison` | Vergleich gespeicherter Ergebnisse innerhalb eines Laufs je Aufgabe, Modell, Server und Profil. Nur für Administratoren, auch bei aktivem Master-Lock lesbar. Keine Rohdaten. Maximal 10.000 Schritte und 128 Gruppen. |
| GET | `/runs/:id/export/json` bzw. `/runs/:id/export/csv` | Export vorhandener skalarer Messwerte (maximal 10.000 Ergebnisse, kein laufender Benchmark). JSON zusätzlich mit `run` wie im Prüfpaket, auch bei fehlgeschlagenen Läufen. |
| GET | `/runs/:id/export/pdf` | Lesbarer PDF-Ergebnisbericht mit aggregierten Gruppen, Stichprobenumfängen und Qualitätskennzeichen (maximal 10.000 Ergebnisse und 250 Vergleichsgruppen; kein laufender Benchmark) |

CSV und JSON enthalten je Ergebnis die Testfall-ID (`caseId`), die nullbasierte Wiederholung (`repetition`), die exakte Fallrevision (`catalogVersion`) und die gemeldete Ollama-Version (`ollamaVersion`). Fehlende historische Werte bleiben leer bzw. null. Rohprompts, Rohantworten und Referenzbilder bleiben ausgeschlossen. Ergänzend werden vorhandene skalare Werte für Quantisierung, Generierungsdauer und TTFT, Rollen-/Fakten-/Kontextprüfung, unzulässige Anwendungen, OCR-Fehleranzahl und Referenzlängen sowie Retrieval-K, Recall@K, reziproken Rang und `precisionAtK` (eindeutige korrekte Treffer geteilt durch tatsächlich zurückgegebene Treffer innerhalb der ersten K; bei leerer Ergebnisliste null) exportiert. Die gesamte zurückgegebene Liste wird getrennt bewertet: `retrievalExpectedCount`, `retrievalReturnedCount`, `retrievalMatchingCount`, `retrievalMissingCount`, `retrievalUnexpectedCount` (eindeutige zusätzliche IDs), `retrievalDuplicateCount` (weitere Vorkommen bereits enthaltener IDs), `retrievalExactSet` sowie `retrievalExactRequired`. Ist die exakte Treffermenge vorgeschrieben, zählen bestätigte Fehler als Fehlschläge und fehlende oder widersprüchliche Nachweise blockieren die Profil-Empfehlung; keine automatische Fachfreigabe. Der PDF-Bericht weist Präzision, exakte Treffermengen und Fehlerzählungen mit Messabdeckung getrennt pro K aus. Historische und nicht gemessene Werte bleiben leer bzw. null. Ollama-Residenzwerte sind Momentaufnahmen, keine RAM-/VRAM-Spitzenmessung. Bei `applicationRejected: true` ist die Simulationsanwendung nachweislich abgelehnt und zählt als Fehler; `false` bedeutet keine bestätigte Ablehnung, `null` bzw. leer unbekannt. Fehlender Anwendungsnachweis alleine gilt nicht als bestätigter Fehler, reicht aber nicht für das Simulations-K.-o.-Kriterium. Der PDF-Bericht weist Laufstatus, alle Vergleichsgruppen, gemessene Quantile, Qualitätskennzeichen, ausständige Fachprüfung und nicht gemessene Werte aus. Die vollständigen Einzelwerte bleiben in CSV/JSON; PDF ist keine Modellfreigabe. Überschrittene Exportgrenzen ergeben HTTP 413 ohne Datei.

Der Vergleich liefert `runId`, `status` und `groups`. Die Gruppen enthalten Fallzahlen, Format- und Fachprüfung mit jeweiligem Nenner, Pflichtfälle, Fehler, Versionsangaben, Systemmaxima und Latenzquantile. `deltaMs` ist die Differenz der Mediane zur Basis derselben Aufgabe. Ein Wert unter null bedeutet einen kürzeren Median. Bei fehlender Vergleichbarkeit oder unvollständigen Messungen bleibt er null. `incomparableReason` nennt bei abweichendem Fingerabdruck „nicht vergleichbar – Wissensbasis geändert“; `knowledge` zeigt Embedding-Modell, Zahl der Dokumente und Abschnitte sowie den Digest. Nur vollständig vergleichbare, abgeschlossene und qualitätsgeprüfte Ergebnisse können `reviewEligible` erreichen. `automaticAdoption` bleibt false. Pausierte, abgebrochene und fehlgeschlagene Läufe zeigen nur einen Zwischenstand. Inkonsistente Laufdaten und nicht auswertbare Zustände ergeben HTTP 409, überschrittene Grenzen HTTP 413.

Lokale Systemmessung in CSV und JSON je Modellanfrage. Für `hostCpuPercent`, `hostGpuPercent`, `hostRamBytes` und `hostVramBytes` gibt es jeweils die Endungen `Max` und `Samples` für das beobachtete Maximum und die Anzahl gültiger Stichproben. Der PDF-Bericht weist zusätzlich die Anzahl der Ergebnisse mit Messwerten je Gruppe aus. Der Worker erfasst nur bei Server-ID `local` und Loopback-Adresse Systemwerte. Unter Linux wird der belegte RAM aus MemTotal abzüglich MemAvailable berechnet. Die CPU-Auslastung bezieht sich auf Intervalle der gesamten Maschine, wobei Idle und I/O-Wartezeit als inaktiv gelten. Bei verfügbarem nvidia-smi werden die höchste Auslastung einer NVIDIA-Karte und die Summe des gleichzeitig belegten Grafikspeichers aller Karten erfasst. Abtastung zu Beginn und bei längeren Anfragen im Sekundentakt ohne überlappende Aufrufe, für CPU/RAM zusätzlich am Ende. Die Stichproben umfassen andere Prozesse und können kurze Spitzen übersehen. Messlücken, fehlende Sensoren, entfernte Server und ältere Ergebnisse ergeben leere Felder bzw. null. Gemessene Nullwerte bleiben erhalten.

Fall-Definition: `task`, `prompt`, `criterion`, optional `group`, `mandatory`, `expectedFacts` (Textliste) und `context` (JSON-Objekt). Für `task: "scan"` sind zusätzlich `image` (PNG/JPEG in Base64, UI maximal 7 MiB), `reference` (manuell verglichener Solltext), `confirmRealScan`, `confirmPrivacy` und `confirmReference` (alle explizit true) nötig. Der Server bindet die Freigabe und die Prüfsummen von Bild und Solltext an die authentifizierte Admin-Identität. Der Standardkatalog und produktive KI-Parameter werden dadurch nicht geändert.
