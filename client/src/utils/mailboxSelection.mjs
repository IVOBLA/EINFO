export function toggleMailSelection(selected,visibleIds,{id,anchor,checked,shift}){
  const selection=new Set(selected);
  const from=visibleIds.indexOf(anchor),to=visibleIds.indexOf(id);
  const ids=shift&&from!==-1&&to!==-1?visibleIds.slice(Math.min(from,to),Math.max(from,to)+1):[id];
  for(const key of ids){
    if(checked)selection.add(key);
    else selection.delete(key);
  }
  return selection;
}

export function mailDeletionPrompt({all,folder,role,count}){
  const name=folder==="sent"?"Gesendet":"Eingang";
  const quantity=count===1?"1 E-Mail":count+" E-Mails";
  const question=all?`Alle ${quantity} im Ordner „${name}“ der Rolle „${role}“ löschen?`:`${quantity} aus der Auswahl löschen?`;
  return question+(folder==="inbox"?"\nDer Löschvorgang wird auch am Mailserver ausgeführt.":"")+"\nProtokolleinträge und separat abgelegte Anhänge bleiben erhalten.";
}

// In an embedded workplace, do not expose other mailboxes authorized for the user.
export function visibleMailboxes(mailboxes,fixedRole){
  return fixedRole?mailboxes.filter(b=>String(b.role).toUpperCase()===fixedRole.toUpperCase()):mailboxes;
}
