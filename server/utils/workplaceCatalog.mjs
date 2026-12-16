// Display metadata shared by the authoritative server permission filter and the client.
// Existing components only; this does not confer any application permission.
export const MODULE_CATALOG=Object.freeze({
  contacts:Object.freeze({title:"Kontaktübersicht",app:"einsatzboard",height:380,minHeight:300,ownScroll:true,wide:true}),
  board:Object.freeze({title:"Einsatzboard",app:"einsatzboard",height:650,minHeight:520,ownScroll:true,wide:true}),
  map:Object.freeze({title:"Karte",app:"einsatzboard",height:300,minHeight:300}),
  forces:Object.freeze({title:"Kräfteverwaltung",app:"einsatzboard",height:520,minHeight:300,ownScroll:true}),
  sections:Object.freeze({title:"Kräfte nach Zuordnung",app:"einsatzboard",height:520,minHeight:300}),
  tasks:Object.freeze({title:"Aufgaben",app:"aufgabenboard",height:380,minHeight:300,ownScroll:true}),
  messages:Object.freeze({title:"Meldungen",app:"protokoll",height:380,minHeight:300,ownScroll:true}),
  mailbox:Object.freeze({title:"Postfach (E-Mail)",app:"postfach",height:520,minHeight:300,ownScroll:true,wide:true}),
  etb:Object.freeze({title:"Einsatztagebuch",app:"protokolle",height:300,minHeight:300}),
});

export function preferredWorkplaceModule(id){return id==="S1"?"forces":id==="S6"?"contacts":id==="S5"?"mailbox":"board";}
