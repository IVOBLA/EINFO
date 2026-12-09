// client/src/utils/pdfPrint.js
//
// Vom Server erzeugte PDF (Meldungsdruck, Leerformular) drucken.
//   Chrome/Edge: PDF in einem unsichtbaren iframe laden und dessen Druckdialog öffnen (wie bisher).
//   Firefox:     Der Druck eines PDF in einem versteckten iframe bleibt bei „Vorschau wird vorbereitet“ hängen
//                (der eingebaute PDF-Betrachter rendert in einem 0×0-Rahmen nicht). Die PDF wird deshalb in
//                einem neuen Tab geöffnet und dort der Druckdialog des Betrachters angeboten.

export const isFirefox = (ua = typeof navigator !== "undefined" ? navigator.userAgent : "") => /firefox\//i.test(ua) && !/seamonkey/i.test(ua);

let frame = null;

/**
 * @param url      Adresse der PDF (gleicher Ursprung)
 * @returns "iframe" | "tab" | "blocked"  – "tab": Nutzer druckt im neuen Tab, "blocked": Popup-Sperre
 */
export function printPdf(url, { ua, openWindow = (u) => window.open(u, "_blank"), doc = typeof document !== "undefined" ? document : null } = {}) {
  if (isFirefox(ua)) {
    // Der Nutzer druckt im Betrachter des neuen Tabs (Druck-Symbol bzw. Strg+P)
    const w = openWindow(url);
    if (!w) return "blocked";
    try { w.opener = null; } catch { /* egal */ }
    return "tab";
  }
  const src = `${url}#toolbar=0&navpanes=0&scrollbar=0`;
  if (!frame || !doc.body.contains(frame)) {
    frame = doc.createElement("iframe");
    frame.title = "Druck";
    // außerhalb des sichtbaren Bereichs, aber mit echter Größe (manche Betrachter rendern sonst nicht)
    Object.assign(frame.style, { position: "fixed", left: "-10000px", top: "0", width: "800px", height: "1130px", border: "0" });
    doc.body.appendChild(frame);
  }
  frame.onload = () => {
    setTimeout(() => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } catch {
        openWindow(url);
      }
    }, 150);
  };
  frame.src = src;
  return "iframe";
}
