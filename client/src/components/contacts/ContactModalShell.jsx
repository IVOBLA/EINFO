import React from "react";

export default function ContactModalShell({ title, children, onClose }) {
  return (
    <div className="fixed inset-0 z-[120] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-auto bg-white/90 rounded-xl shadow-xl p-4 md:p-5 watermark-panel">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="px-2 py-1 rounded border bg-white hover:bg-gray-50">Schließen</button>
        </div>
        {children}
      </div>
    </div>
  );
}
