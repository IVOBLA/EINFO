// Shared read projections for the server, catalog editor and least-privilege chatbot.
export async function readUnitTemplates(client,{chatbot=false}={}){
  return (await client.query(chatbot
    ?"SELECT id,label,ort,mannschaft FROM public.chatbot_unit_templates ORDER BY sort_order,id"
    :"SELECT id,label,organization AS ort,crew AS mannschaft FROM public.unit_templates ORDER BY sort_order,id")).rows;
}
export async function loadCatalogItems(client,key){
  if(key==="unitTemplates")return readUnitTemplates(client);
  if(key==="incidentTypes")return (await client.query("SELECT name FROM public.incident_types ORDER BY sort_order,name")).rows.map(row=>row.name);
  if(key==="disasterCategories")return (await client.query("SELECT name FROM public.disaster_categories ORDER BY sort_order,name")).rows.map(row=>row.name);
  if(key==="groupLocations")return (await client.query("SELECT name,lat,lon FROM public.group_locations ORDER BY name")).rows;
  if(key!=="weatherCategories")throw Error("Unbekannter Stammdatenkatalog");
  const row=(await client.query(`SELECT COALESCE(s.settings,d.settings) AS settings FROM public.module_defaults d
    LEFT JOIN public.module_settings s ON s.module=d.module WHERE d.module='weatherCategories'`)).rows[0];
  if(!Array.isArray(row?.settings)||row.settings.some(v=>typeof v!=="string"||!v.trim()))throw Error("Wetterkategorien fehlen oder sind ungültig");
  return row.settings.map(v=>v.trim());
}
