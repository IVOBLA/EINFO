// client/src/utils/navTargets.js
//
// Menü rechts unten (CornerHelpLogout): EINE Liste für alle Seiten, damit überall dieselben Einträge in derselben
// Reihenfolge erscheinen. Die aktuelle Seite wird jeweils ausgeblendet.
//   E Einsatz · A Aufgaben · M Meldestelle · K Kontakte · @ Postfach · D Dateiablage

const go = (href) => () => { window.location.href = href; };

export const NAV_TARGETS = [
  { key: "einsatz", label: "E", title: "Zur Einsatzübersicht", onClick: go("/") },
  { key: "aufgaben", label: "A", title: "Zum Aufgaben-Board", onClick: go("/aufgaben") },
  { key: "meldestelle", label: "M", title: "Zur Meldestelle", onClick: go("/#/protokoll") },
  { key: "kontakte", label: "K", title: "Zu Kontakte", onClick: go("/#/kontakte") },
  { key: "postfach", label: "@", title: "Zum Postfach (E-Mail)", onClick: go("/#/postfach") },
  { key: "dateien", label: "D", title: "Zur Dateiablage", onClick: go("/#/dateien") },
];

export function getNavButtons(currentKey) {
  return NAV_TARGETS.filter((entry) => entry.key !== currentKey);
}
