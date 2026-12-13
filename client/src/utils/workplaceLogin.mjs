const roleId=role=>String(typeof role==="string"?role:role?.id??role?.role??role?.name??"").trim().toUpperCase();

// Only the server-authorized, enabled workplace list is considered.
export function preferredWorkplace(user,workplaces){
  if(!Array.isArray(workplaces))return null;
  const primary=roleId(user?.role);
  return workplaces.find(workplace=>roleId(workplace.id)===primary)??workplaces[0]??null;
}
export function loginTarget(user,workplaces,desktop){
  if(roleId(user?.role)==="ADMIN")return "/user-admin";
  const workplace=desktop?preferredWorkplace(user,workplaces):null;
  if(workplace?.id)return "/#/arbeitsplatz/"+encodeURIComponent(workplace.id);
  if(Array.isArray(user?.roles)&&user.roles.some(role=>roleId(role)==="ADMIN"))return "/user-admin";
  return "/aufgaben";
}
export async function resolveLoginTarget(user,{desktop,loadWorkplaces}){
  if(!desktop||roleId(user?.role)==="ADMIN")return loginTarget(user,[],desktop);
  try{
    const data=await loadWorkplaces();
    return loginTarget(user,data?.workplaces,desktop);
  }catch{
    // A successful login must not fail because the optional workplace config is unavailable.
    return loginTarget(user,[],desktop);
  }
}
