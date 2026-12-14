const roleId=role=>String(typeof role==="string"?role:role?.id??role?.role??role?.name??"").trim().toUpperCase();

// Arbeitsansichten sind für breite Bildschirme gedacht, auch bei Touch-Bedienung.
export const WORKPLACE_MEDIA_QUERY="(min-width: 768px)";

// Only the server-authorized, enabled workplace list is considered.
// Preserve the user's role priority, not the global order of configured roles.
export function preferredWorkplace(user,workplaces){
  if(!Array.isArray(workplaces))return null;
  const ids=[user?.role,...(Array.isArray(user?.roles)?user.roles:[])].map(roleId).filter(Boolean);
  for(const id of ids){
    const workplace=workplaces.find(w=>roleId(w.id)===id);
    if(workplace)return workplace;
  }
  return null;
}
export function loginTarget(user,workplaces,desktop){
  if(roleId(user?.role)==="ADMIN")return "/user-admin";
  const workplace=desktop?preferredWorkplace(user,workplaces):null;
  if(workplace?.id)return "/#/arbeitsplatz/"+encodeURIComponent(workplace.id);
  if(Array.isArray(user?.roles)&&user.roles.some(role=>roleId(role)==="ADMIN"))return "/user-admin";
  return "/aufgaben";
}
// Load the authorized configuration once, in the destination app. A slow or
// temporarily unavailable API must not be interpreted as no enabled workplace.
export function loginEntry(user,desktop){
  if(!desktop||roleId(user?.role)==="ADMIN")return loginTarget(user,[],desktop);
  return "/#/start";
}
