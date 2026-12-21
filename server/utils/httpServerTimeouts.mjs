// HTTP-Zeitgrenzen des ESAS-Servers. Keep-Alive bewusst länger als die
// Pausen direkter Clients (Tests, interne Dienste): Bei Nodes Standard von
// 5 s schließt der Server eine ruhende Verbindung, während ein Client sie
// gerade wiederverwendet; der Client sieht dann ECONNRESET. nginx hält zum
// Upstream keine Keep-Alive-Verbindungen. Header-Timeout bleibt größer.
export const HTTP_KEEP_ALIVE_TIMEOUT_MS = 65000;
export const HTTP_HEADERS_TIMEOUT_MS = 66000;
