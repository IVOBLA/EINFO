// server/utils/protocolClaims.mjs
// Versand einer wartenden E-Mail und Verwerfen derselben Meldung schließen sich gegenseitig aus. Der Versand über
// SMTP liegt außerhalb der Datenbanktransaktion, eine Zeilensperre reicht daher nicht. Der ESAS-Server ist ein
// einzelner Prozess, die Reservierung im Speicher genügt; nach einem Neustart läuft kein Versand mehr.
const claims=new Set();
export const PROTOCOL_BUSY=Symbol("reserviert");
/** Führt work aus, solange die Meldung reserviert ist; PROTOCOL_BUSY, wenn sie gerade anderweitig reserviert ist. */
export async function withProtocolClaim({scopeId,nr},work){
  const key=JSON.stringify([scopeId,Number(nr)]);
  if(claims.has(key))return PROTOCOL_BUSY;
  claims.add(key);
  try{return await work();}finally{claims.delete(key);}
}
