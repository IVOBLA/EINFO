import React, { useState } from "react";

const EMPTY = {
  name: "",
  url: "",
  maxzoom: 19,
  tms: false,
  opacity: 100,
  subdomains: "",
  attribution: "",
  type: "map",
};

export function MapLayerEditModal({ layer, onSave, onClose }) {
  const [form, setForm] = useState(layer ? { ...layer } : { ...EMPTY });

  const set = (key, val) => setForm((f) => ({ ...f, [key]: val }));

  const handleSubmit = () => {
    const url = form.url.trim();
    if (!url) return;
    const name = form.name.trim() || url;
    onSave({ ...form, name, url });
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl shadow-2xl w-full max-w-md p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center mb-4">
          <h4 className="font-semibold text-base">Karte / Overlay bearbeiten</h4>
          <button
            className="text-gray-400 hover:text-gray-700 text-xl leading-none"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="space-y-3 text-sm">
          {/* URL */}
          <div>
            <label className="block text-gray-600 mb-1">
              *URL z.B.{" "}
              <span className="text-red-500">
                https://server.at/&#123;z&#125;/&#123;x&#125;/&#123;y&#125;.png
              </span>
              :
            </label>
            <input
              type="text"
              className="w-full border rounded px-2 py-1"
              value={form.url}
              onChange={(e) => set("url", e.target.value)}
              placeholder="https://tile.example.com/{z}/{x}/{y}.png"
            />
          </div>

          {/* Name */}
          <div>
            <label className="block text-gray-600 mb-1">*Name:</label>
            <input
              type="text"
              className="w-full border rounded px-2 py-1"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
            />
          </div>

          {/* Max Zoom */}
          <div className="flex items-center gap-3">
            <label className="text-gray-600 whitespace-nowrap">*Tiles verfügbar bis Zoom:</label>
            <input
              type="number"
              className="border rounded px-2 py-1 w-20"
              min={0}
              max={22}
              value={form.maxzoom}
              onChange={(e) => set("maxzoom", Number(e.target.value))}
            />
          </div>

          {/* TMS */}
          <div className="flex items-center gap-2">
            <label className="text-gray-600">TMS Koordinaten:</label>
            <input
              type="checkbox"
              checked={form.tms}
              onChange={(e) => set("tms", e.target.checked)}
            />
          </div>

          {/* Opacity */}
          <div className="flex items-center gap-3">
            <label className="text-gray-600 whitespace-nowrap">Transparenz für Overlay:</label>
            <input
              type="number"
              className="border rounded px-2 py-1 w-20"
              min={0}
              max={100}
              value={form.opacity}
              onChange={(e) => set("opacity", Number(e.target.value))}
            />
          </div>

          {/* Subdomains */}
          <div>
            <label className="block text-gray-600 mb-1">
              Sub-Domains &quot;,&quot;-getrennt (&#123;s&#125;):
            </label>
            <input
              type="text"
              className="w-full border rounded px-2 py-1"
              value={form.subdomains}
              onChange={(e) => set("subdomains", e.target.value)}
              placeholder="a,b,c"
            />
          </div>

          {/* Attribution */}
          <div>
            <label className="block text-gray-600 mb-1">Attribution / Copyright:</label>
            <input
              type="text"
              className="w-full border rounded px-2 py-1"
              value={form.attribution}
              onChange={(e) => set("attribution", e.target.value)}
            />
          </div>

          {/* Karte / Overlay */}
          <div className="flex items-center gap-6">
            <label className="flex items-center gap-1 text-gray-600">
              <input
                type="checkbox"
                checked={form.type === "map"}
                onChange={(e) => e.target.checked && set("type", "map")}
              />
              Karte
            </label>
            <label className="flex items-center gap-1 text-gray-600">
              <input
                type="checkbox"
                checked={form.type === "overlay"}
                onChange={(e) => e.target.checked && set("type", "overlay")}
              />
              Overlay
            </label>
          </div>

          <p className="text-xs text-gray-500">
            Mit einem kostenlosen Account kannst du den Layer auf der Datenbank speichern
          </p>
        </div>

        <div className="flex justify-end gap-2 mt-5">
          <button
            className="px-3 py-1.5 rounded bg-gray-500 text-white text-sm hover:bg-gray-600"
            onClick={onClose}
          >
            Abbrechen
          </button>
          <button
            className="px-3 py-1.5 rounded bg-blue-600 text-white text-sm hover:bg-blue-700"
            onClick={handleSubmit}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
