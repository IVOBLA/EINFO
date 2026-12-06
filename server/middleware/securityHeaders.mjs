// Sicherheits-Header für alle Antworten (API, SPA, Downloads) – unabhängig davon,
// ob EINFO hinter nginx (Domain/HTTPS) oder direkt im LAN (HTTP) läuft.
//
// - X-Content-Type-Options: nosniff  – Browser rät keine Inhaltstypen (z. B. bei
//   Uploads/Anhängen, die sonst als HTML/Script interpretiert werden könnten).
// - X-Frame-Options: SAMEORIGIN       – fremde Seiten dürfen EINFO nicht einbetten
//   (Clickjacking). Eigene iframes derselben Herkunft (DJI-Viewer) bleiben möglich.
// - Referrer-Policy: same-origin      – keine EINFO-Adressen (Meldungs-/Einsatz-IDs)
//   an externe Kartendienste, Webseiten oder Links.
// - Strict-Transport-Security          – nur wenn die Anfrage nachweislich per HTTPS
//   über den lokalen nginx kam; ohne includeSubDomains, damit andere Dienste der
//   Domain nicht unbeabsichtigt auf HTTPS gezwungen werden.
//
// Bewusst keine Content-Security-Policy und keine Permissions-Policy: Karten
// (WMS/Kacheln), Leaflet-Inline-Styles und die Spracheingabe (Mikrofon) würden
// ohne vorherige Messung und Abnahme brechen.
export const HSTS_MAX_AGE_SECONDS = 15552000; // 180 Tage

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export function viaLocalHttpsProxy(req) {
  const remote = req.socket?.remoteAddress || "";
  if (!LOOPBACK.has(remote)) return false; // X-Forwarded-Proto nur vom lokalen nginx vertrauen
  const proto = String(req.headers?.["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  return proto === "https";
}

export function securityHeaders({ hstsMaxAge = HSTS_MAX_AGE_SECONDS } = {}) {
  return function securityHeadersMiddleware(req, res, next) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "same-origin");
    if (hstsMaxAge > 0 && (req.socket?.encrypted || viaLocalHttpsProxy(req))) {
      res.setHeader("Strict-Transport-Security", `max-age=${hstsMaxAge}`);
    }
    next();
  };
}
