// client/src/utils/maplibre.js
// MapLibre GL ab Version 6: ESM ohne default-Export, der Web-Worker liegt als eigene Datei
// neben dem Modul und wird über import.meta.url gesucht. Im Vite-Bundle stimmt dieser Pfad
// nicht mehr ("Worker failed to load") – daher die Worker-Datei als Asset einbinden und
// MapLibre den Pfad ausdrücklich mitteilen. Alle Komponenten importieren MapLibre von hier.
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

maplibregl.setWorkerUrl(workerUrl);

export default maplibregl;
