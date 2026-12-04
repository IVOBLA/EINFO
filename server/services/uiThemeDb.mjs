// AP5: Config database is authoritative for UI theme. Installer seeds the
// repository default; missing DB/data is an error, never a local-file reset.
import {randomUUID} from "node:crypto";
import {configTransaction,withConfigDbClient} from "../db/runtime.mjs";
const unavailable=()=>Object.assign(new Error("UI-Theme-Konfiguration fehlt"),{status:503});
export const DEFAULT_THEME=Object.freeze({
  version:"1.0.0",
  colors:Object.freeze({
    col_new:"#dc2626",col_progress:"#d97706",col_done:"#059669",col_accent:"#1e40af",
    col_surface:"rgba(255,255,255,.92)",col_surface_hover:"rgba(255,255,255,.98)",
  }),
  watermark:Object.freeze({image:"/Logo.png",opacity:0.18,sizeVw:90,maxPx:900,posX:50,posY:50,grayscale:true}),
});
function clamp(val,min,max){
  const n=Number(val);return Number.isFinite(n)?Math.min(max,Math.max(min,n)):min;
}
export function sanitizeTheme(body){
  const colors={};
  for(const key of Object.keys(DEFAULT_THEME.colors)){
    const val=body?.colors?.[key];
    colors[key]=typeof val==="string"&&val.trim()?val.trim():DEFAULT_THEME.colors[key];
  }
  const wm=body?.watermark||{};
  return {version:DEFAULT_THEME.version,colors,watermark:{
    image:typeof wm.image==="string"&&wm.image.trim()?wm.image.trim():DEFAULT_THEME.watermark.image,
    opacity:clamp(wm.opacity,0,1),sizeVw:clamp(wm.sizeVw,10,200),maxPx:clamp(wm.maxPx,100,2000),
    posX:clamp(wm.posX,0,100),posY:clamp(wm.posY,0,100),
    grayscale:typeof wm.grayscale==="boolean"?wm.grayscale:DEFAULT_THEME.watermark.grayscale,
  }};
}
export function createUiThemeStore({read=withConfigDbClient,transaction=configTransaction}={}){
  async function get(){
    return read(async client=>{
      const row=(await client.query(`SELECT COALESCE(s.settings,d.settings) AS settings FROM public.module_defaults d
        LEFT JOIN public.module_settings s ON s.module=d.module WHERE d.module='uiTheme'`)).rows[0];
      if(!row?.settings||Array.isArray(row.settings)||typeof row.settings!=="object")throw unavailable();
      return sanitizeTheme({...DEFAULT_THEME,...row.settings,colors:{...DEFAULT_THEME.colors,...row.settings.colors},
        watermark:{...DEFAULT_THEME.watermark,...row.settings.watermark}});
    });
  }
  async function save(input,actor){
    if(typeof actor!=="string"||!actor.trim()||actor.length>200)throw Object.assign(new Error("Benutzer-ID fehlt"),{status:401});
    const theme=sanitizeTheme(input);
    if(JSON.stringify(theme).length>65536)throw Object.assign(new Error("UI-Theme zu groß"),{status:400});
    return transaction(async client=>{
      if(!(await client.query("SELECT 1 FROM public.module_defaults WHERE module='uiTheme'")).rowCount)throw unavailable();
      const updated=await client.query(`INSERT INTO public.module_settings(module,revision,settings,changed_by)
        VALUES('uiTheme',1,$1::jsonb,$2)
        ON CONFLICT(module) DO UPDATE SET revision=module_settings.revision+1,settings=EXCLUDED.settings,
          changed_by=EXCLUDED.changed_by,changed_at=clock_timestamp() RETURNING settings,revision`,[JSON.stringify(theme),actor]);
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'ui-theme.update','config','completed',$2,$3::jsonb)`,[actor,randomUUID(),JSON.stringify({module:"uiTheme",revision:Number(updated.rows[0].revision)})]);
      return updated.rows[0].settings;
    });
  }
  return Object.freeze({get,save});
}
