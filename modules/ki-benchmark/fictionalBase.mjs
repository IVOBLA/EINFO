// Nachweis des Ausgangszustands gespeicherter Simulationsläufe. Die Fälle selbst sind seit 28.12.2026 entfernt; die Läufe bleiben
// lesbar und untereinander vergleichbar.
const VERSION="leer-2026-12-21.1",hash=/^[a-f0-9]{64}$/;
export function validBaseProof(value){
  return !!value&&typeof value==="object"&&value.version===VERSION&&hash.test(value.digest??"")&&Object.keys(value).length===2;
}
