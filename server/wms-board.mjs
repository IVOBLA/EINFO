#!/usr/bin/env node
import "./utils/deployRuntimeGuard.mjs";
import "./utils/loadEnv.mjs";
import { installTechnicalConsole, technicalHttpErrors } from "./utils/technicalLogger.mjs";
import { wmsLogMiddleware } from "./utils/wmsLogger.mjs";

/**
 * wms-board.mjs
 * WMS 1.3.0, der die Positionslogik aus MapModal.jsx nachbildet.
 *
 * Daten-QUELLEN (nur lesen, keine Änderungen):
 *  - DATA_DIR/board.json                 (Einsätze, nur "neu" & "in-bearbeitung")
 *  - Config-Datenbank                       (Fahrzeugstammdaten)
 *  - DATA_DIR/vehicles-extra.json        (Stammdaten, Zusatz)
 *  - DATA_DIR/vehicles_gps.json          (Live-GPS: { realname, lat, lng })
 *  - DATA_DIR/vehicles-overrides.json    (manuelle Fahrzeugpositionen)
 *
 * Layer:
 *  - lage:all
 *  - lage:incidents
 *  - lage:vehicles
 *
 * Zeichnung:
 *  - Incidents: rote Punkte
 *  - Fahrzeuge: blau; Labels "Label (Ort)"
 *  - Zugeordnete & ohne GPS/Override: ringförmig 10 m um Einsatz (50°-Schritt)
 *
 * ENV:
 *  WMS_PORT=8090
 *  DATA_DIR=./data
 *  WMS_TITLE="Lagekarte WMS (MapModal-Logik)"
 *  WMS_ABSTRACT="Einsätze & Fahrzeuge wie MapModal"
 *  WMS_LABELS=1
 *  WMS_LABEL_FONT="12px Sans-Serif"
 *  WMS_LABEL_COLOR="#000"
 *  WMS_LABEL_OUTLINE="#fff"
 *  WMS_LABEL_OUTLINE_W=3
 *  WMS_LABEL_TRIM=28
 */
import express from "express";
import { readWmsUnitTemplates } from "./utils/wmsCatalogClient.mjs";
import { loadWmsBoardFeatures } from "./utils/wmsBoardFeatures.mjs";
import path from "path";
import url from "url";
import proj4 from "proj4";
import { createCanvas } from "@napi-rs/canvas";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

/* ---------- Konfiguration ---------- */
const PORT       = Number(process.env.WMS_PORT || 8090);
const DATA_DIR   = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, "data");
const CAPS_TITLE = process.env.WMS_TITLE || "Lagekarte WMS (MapModal-Logik)";
const CAPS_ABS   = process.env.WMS_ABSTRACT || "Einsätze & Fahrzeuge (Positionen wie MapModal)";

/* Styles & Labels */
const LABELS_ENABLED   = (process.env.WMS_LABELS || "1") === "1";
const LABEL_FONT       = process.env.WMS_LABEL_FONT || "12px Sans-Serif";
const LABEL_COLOR      = process.env.WMS_LABEL_COLOR || "#000000";
const LABEL_OUTLINE    = process.env.WMS_LABEL_OUTLINE || "#ffffff";
const LABEL_OUTLINE_W  = Math.max(0, Number(process.env.WMS_LABEL_OUTLINE_W || 3));
const LABEL_TRIM       = Math.max(6, Number(process.env.WMS_LABEL_TRIM || 28));

const S_INC_FILL   = "#e53935";
const S_INC_STROKE = "#b71c1c";
const S_INC_R      = 6;

const S_VEH_FILL   = "#1e88e5";
const S_VEH_STROKE = "#0d47a1";
const S_VEH_R      = 5;

/* Projektionen */
const EPSG4326 = "+proj=longlat +datum=WGS84 +no_defs";
// Web-Mercator (Kugel, wie Leaflet/OSM). NICHT "+datum=WGS84": das ist das ellipsoidische
// Mercator (EPSG:3395) und verschiebt Punkte in Kärnten um ~21 km nach Süden (46,72° -> 46,53°).
const EPSG3857 = "+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs";
const WORLD3857 = [-20037508.34, -20037508.34, 20037508.34, 20037508.34];

/* ---------- Projektion & Zeichnen ---------- */
function projPixel(CRS, BBOX, WIDTH, HEIGHT) {
  return (lonlat) => {
    if (CRS.toUpperCase() === "EPSG:3857") {
      const m = proj4(EPSG4326, EPSG3857, lonlat);
      const [minx,miny,maxx,maxy] = BBOX;
      const x = ( (m[0] - minx) / (maxx - minx) ) * WIDTH;
      const y = HEIGHT - ( (m[1] - miny) / (maxy - miny) ) * HEIGHT;
      return [x,y];
    }
    if (CRS.toUpperCase() === "EPSG:4326") {
      const [minx,miny,maxx,maxy] = BBOX;
      const x = ( (lonlat[0] - minx) / (maxx - minx) ) * WIDTH;
      const y = HEIGHT - ( (lonlat[1] - miny) / (maxy - miny) ) * HEIGHT;
      return [x,y];
    }
    throw new Error("CRS not supported");
  };
}

function drawPoint(ctx, x, y, style) {
  const r = style.radius ?? 5;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI*2);
  if (style.fill) { ctx.fillStyle = style.fill; ctx.fill(); }
  if (style.stroke) { ctx.lineWidth = style.lineWidth ?? 1; ctx.strokeStyle = style.stroke; ctx.stroke(); }
}

function trimLabel(s) {
  if (!s) return "";
  const t = String(s);
  return t.length <= LABEL_TRIM ? t : t.slice(0, Math.max(0, LABEL_TRIM - 1)) + "…";
}

function drawText(ctx, text, x, y, align="left", baseline="middle") {
  ctx.font = LABEL_FONT;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  if (LABEL_OUTLINE_W > 0) {
    ctx.lineWidth = LABEL_OUTLINE_W;
    ctx.strokeStyle = LABEL_OUTLINE;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = LABEL_COLOR;
  ctx.fillText(text, x, y);
}

function parseParams(q) {
  const p = {};
  for (const [k,v] of Object.entries(q)) p[k.toUpperCase()] = Array.isArray(v)? v[0] : (v ?? "");
  return p;
}

function capabilities(baseUrl) {
  const layersXml = `
    <Layer queryable="1"><Name>lage:all</Name><Title>Alle</Title><CRS>EPSG:3857</CRS><CRS>EPSG:4326</CRS>
      <EX_GeographicBoundingBox><westBoundLongitude>-180</westBoundLongitude><eastBoundLongitude>180</eastBoundLongitude><southBoundLatitude>-85</southBoundLatitude><northBoundLatitude>85</northBoundLatitude></EX_GeographicBoundingBox>
      <BoundingBox CRS="EPSG:3857" minx="${WORLD3857[0]}" miny="${WORLD3857[1]}" maxx="${WORLD3857[2]}" maxy="${WORLD3857[3]}"/>
    </Layer>
    <Layer queryable="1"><Name>lage:incidents</Name><Title>Einsätze</Title><CRS>EPSG:3857</CRS><CRS>EPSG:4326</CRS>
      <EX_GeographicBoundingBox><westBoundLongitude>-180</westBoundLongitude><eastBoundLongitude>180</eastBoundLongitude><southBoundLatitude>-85</southBoundLatitude><northBoundLatitude>85</northBoundLatitude></EX_GeographicBoundingBox>
      <BoundingBox CRS="EPSG:3857" minx="${WORLD3857[0]}" miny="${WORLD3857[1]}" maxx="${WORLD3857[2]}" maxy="${WORLD3857[3]}"/>
    </Layer>
    <Layer queryable="1"><Name>lage:vehicles</Name><Title>Fahrzeuge</Title><CRS>EPSG:3857</CRS><CRS>EPSG:4326</CRS>
      <EX_GeographicBoundingBox><westBoundLongitude>-180</westBoundLongitude><eastBoundLongitude>180</eastBoundLongitude><southBoundLatitude>-85</southBoundLatitude><northBoundLatitude>85</northBoundLatitude></EX_GeographicBoundingBox>
      <BoundingBox CRS="EPSG:3857" minx="${WORLD3857[0]}" miny="${WORLD3857[1]}" maxx="${WORLD3857[2]}" maxy="${WORLD3857[3]}"/>
    </Layer>
  `;
  return `<?xml version="1.0" encoding="UTF-8"?>
<WMS_Capabilities version="1.3.0"
  xmlns="http://www.opengis.net/wms"
  xmlns:xlink="http://www.w3.org/1999/xlink"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.opengis.net/wms http://schemas.opengis.net/wms/1.3.0/capabilities_1_3_0.xsd">
  <Service>
    <Name>WMS</Name>
    <Title>${CAPS_TITLE}</Title>
    <Abstract>${CAPS_ABS}</Abstract>
    <OnlineResource xlink:href="${baseUrl}"/>
  </Service>
  <Capability>
    <Request>
      <GetCapabilities>
        <Format>text/xml</Format>
        <DCPType><HTTP><Get><OnlineResource xlink:href="${baseUrl}"/></Get></HTTP></DCPType>
      </GetCapabilities>
      <GetMap>
        <Format>image/png</Format>
        <DCPType><HTTP><Get><OnlineResource xlink:href="${baseUrl}"/></Get></HTTP></DCPType>
      </GetMap>
    </Request>
    <Exception><Format>XML</Format></Exception>
    <Layer>
      <Title>${CAPS_TITLE}</Title>
      <CRS>EPSG:3857</CRS><CRS>EPSG:4326</CRS>
      <EX_GeographicBoundingBox>
        <westBoundLongitude>-180</westBoundLongitude>
        <eastBoundLongitude>180</eastBoundLongitude>
        <southBoundLatitude>-85</southBoundLatitude>
        <northBoundLatitude>85</northBoundLatitude>
      </EX_GeographicBoundingBox>
      <BoundingBox CRS="EPSG:3857" minx="${WORLD3857[0]}" miny="${WORLD3857[1]}" maxx="${WORLD3857[2]}" maxy="${WORLD3857[3]}"/>
      ${layersXml}
    </Layer>
  </Capability>
</WMS_Capabilities>`;
}

/* ---------- Server ---------- */
installTechnicalConsole("wms");
const app = express();
app.use(technicalHttpErrors("wms"));
app.disable("x-powered-by");
app.use((_,res,next)=>{ res.setHeader("Access-Control-Allow-Origin","*"); next(); });
app.use(wmsLogMiddleware);

app.get("/wms", async (req, res) => {
  try {
    const P = parseParams(req.query);
    const SERVICE = (P.SERVICE || "WMS").toUpperCase();
    const REQUEST = (P.REQUEST || "").toUpperCase();
    if (SERVICE !== "WMS") return res.status(400).send("Invalid SERVICE");

    const baseUrl = `${req.protocol}://${req.get("host")}${req.path}`;

    if (!REQUEST || REQUEST === "GETCAPABILITIES") {
      res.set("Content-Type", "text/xml; charset=utf-8");
      return res.send(capabilities(baseUrl));
    }
    if (REQUEST !== "GETMAP") return res.status(400).send("Unsupported REQUEST");

    const LAYER  = (P.LAYERS || "lage:all").split(",")[0];
    const WIDTH  = Math.max(1, parseInt(P.WIDTH || "1024", 10));
    const HEIGHT = Math.max(1, parseInt(P.HEIGHT || "768", 10));
    const CRS    = P.CRS || P.SRS || "EPSG:3857";
    const BBOX   = (P.BBOX || "").split(",").map(Number);
    const FORMAT = (P.FORMAT || "image/png").toLowerCase();
    const TRANSPARENT = (P.TRANSPARENT || "TRUE").toUpperCase() === "TRUE";
    if (!(BBOX.length === 4 && BBOX.every(Number.isFinite))) return res.status(400).send("Invalid BBOX");
    if (FORMAT !== "image/png") return res.status(400).send("FORMAT not supported (image/png)");

    // Canvas
    const canvas = createCanvas(WIDTH, HEIGHT);
    const ctx = canvas.getContext("2d");
    if (!TRANSPARENT) { ctx.fillStyle = "#ffffff"; ctx.fillRect(0,0,WIDTH,HEIGHT); }

    const proj = projPixel(CRS, BBOX, WIDTH, HEIGHT);

    // Dieselben Positionen wie die Markerinformationen der Lagekarte.
    const markers = await loadWmsBoardFeatures(DATA_DIR,{readUnitTemplates:()=>readWmsUnitTemplates()});
    for (const marker of markers) {
      if (marker.kind === "incident" && (LAYER === "lage:incidents" || LAYER === "lage:all")) {
        const [x,y] = proj([marker.lng, marker.lat]);
        drawPoint(ctx, x, y, { fill: S_INC_FILL, stroke: S_INC_STROKE, radius: S_INC_R, lineWidth: 2 });
      }
      if (marker.kind === "vehicle" && (LAYER === "lage:vehicles" || LAYER === "lage:all")) {
        const [x,y] = proj([marker.lng, marker.lat]);
        drawPoint(ctx, x, y, { fill: S_VEH_FILL, stroke: S_VEH_STROKE, radius: S_VEH_R, lineWidth: 2 });
        if (LABELS_ENABLED) {
          const txt = trimLabel(marker.unit ? `${marker.label} (${marker.unit})` : marker.label);
          drawText(ctx, txt, x + 10, y - 6, "left", "middle");
        }
      }
    }

    const buffer = canvas.toBuffer("image/png");
    res.set("Content-Type", "image/png");
    return res.send(buffer);

  } catch (e) {
    console.error("[WMS ERROR]", e.stack || e.message);
    res.status(500).send("WMS error");
  }
});

app.listen(PORT, () => {
  console.log(`[WMS] http://localhost:${PORT}/wms?service=WMS&request=GetCapabilities`);
  console.log(`[WMS] DATA_DIR = ${DATA_DIR}`);
});
