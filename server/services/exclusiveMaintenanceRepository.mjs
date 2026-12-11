const conflict=message=>Object.assign(Error(message),{status:409});
export function createExclusiveMaintenanceRepository({transaction}){
  const read=()=>transaction(async client=>{
    const {rows}=await client.query("SELECT operation_id::text AS id,purpose,actor_id AS actor,started_at FROM public.exclusive_maintenance WHERE singleton");
    return rows[0]??null;
  });
  const acquire=({id,purpose,actor})=>transaction(async client=>{
    const {rows}=await client.query("INSERT INTO public.exclusive_maintenance(singleton,operation_id,purpose,actor_id) VALUES(true,$1::uuid,$2,$3) ON CONFLICT(singleton) DO NOTHING RETURNING operation_id::text AS id,purpose,actor_id AS actor,started_at",[id,purpose,actor]);
    if(rows.length!==1)throw conflict("Exklusive Wartung bereits aktiv");
    return rows[0];
  });
  const release=id=>transaction(async client=>{
    const {rowCount}=await client.query("DELETE FROM public.exclusive_maintenance WHERE singleton AND operation_id=$1::uuid",[id]);
    if(rowCount!==1)throw conflict("Wartungsverriegelung stimmt nicht überein");
  });
  return Object.freeze({read,acquire,release});
}
