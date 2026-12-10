export const AI_ACTION_LABELS={
  "board.create":"Einsatzstelle / Bereich anlegen","board.edit":"Einsatzstelle / Bereich bearbeiten",
  "board.move":"Einsatzstatus ändern","board.assignVehicle":"Fahrzeug zuordnen","board.assignBrigade":"Feuerwehr zuordnen",
  "protocol.create":"Meldung anlegen","etb.create":"Einsatztagebuch-Eintrag anlegen",
  "geo.store":"Geografisches Wissen merken","geo.correct":"Geografisches Wissen korrigieren","geo.forget":"Geografisches Wissen vergessen",
  "memory.store":"Wissen merken","memory.correct":"Wissen korrigieren","memory.forget":"Wissen vergessen",
  "task.create":"Aufgabe anlegen","task.edit":"Aufgabe bearbeiten","task.status":"Aufgabenstatus ändern",
};
export const AI_ACTION_FIELDS={datum:"Datum",zeit:"Uhrzeit (Wien)",direction:"Richtung",messageType:"Meldungsart",sender:"An / Von",channel:"Kanal",recipients:"Ergeht an",information:"Information",address:"Absender / Empfänger",eventTime:"Ereigniszeit",gz:"Geschäftszahl",incidentId:"Einsatzstellen-ID",scope:"Gültigkeitsbereich",subject:"Thema",content:"Information",validUntil:"Gültig bis",title:"Titel",description:"Beschreibung",notes:"Anmerkungen",location:"Adresse",typ:"Einsatztyp",
  cardKind:"Kachelart",areaCardId:"Übergeordneter Bereich (ID)",latitude:"Breitengrad",longitude:"Längengrad",
  columnId:"Status",to:"Neuer Status",vehicleId:"Fahrzeug (ID)",groupName:"Feuerwehr",desc:"Beschreibung",
  responsible:"Verantwortlich",dueAt:"Fälligkeit",relatedIncidentId:"Einsatzbezug (ID)",status:"Status"};
export const aiActionValue=value=>value===null?"Entfernen":String(value);
