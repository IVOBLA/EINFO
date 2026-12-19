const conflict=message=>Object.assign(Error(message),{status:409});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const requireLeaseId=leaseId=>{if(typeof leaseId!=="string"||!uuid.test(leaseId))throw conflict("Wartungsverriegelungskennung fehlt oder ist ungültig");};
export function createExclusiveMaintenanceRepository({transaction}){
  const read=()=>transaction(async client=>{
    const {rows}=await client.query("SELECT operation_id::text AS id,lease_id::text AS \"leaseId\",purpose,actor_id AS actor,started_at FROM public.exclusive_maintenance WHERE singleton");
    return rows[0]??null;
  });
  const acquire=async({id,purpose,actor,leaseId})=>{
    requireLeaseId(leaseId);
    return transaction(async client=>{
      const {rows}=await client.query("INSERT INTO public.exclusive_maintenance(singleton,operation_id,purpose,actor_id,lease_id) VALUES(true,$1::uuid,$2,$3,$4::uuid) ON CONFLICT(singleton) DO NOTHING RETURNING operation_id::text AS id,lease_id::text AS \"leaseId\",purpose,actor_id AS actor,started_at",[id,purpose,actor,leaseId]);
      if(rows.length!==1)throw conflict("Exklusive Wartung bereits aktiv");
      return rows[0];
    });
  };
  const release=async(id,leaseId)=>{
    requireLeaseId(leaseId);
    return transaction(async client=>{
      const {rowCount}=await client.query("DELETE FROM public.exclusive_maintenance WHERE singleton AND operation_id=$1::uuid AND lease_id=$2::uuid",[id,leaseId]);
      if(rowCount!==1)throw conflict("Wartungsverriegelung stimmt nicht überein");
    });
  };
  // This is deliberately not a new transaction: the row lock must outlive
  // the application callback and remain held until its Core rollback.
  const lockMarker=async(client,id,leaseId)=>{
    requireLeaseId(leaseId);
    const {rows}=await client.query("SELECT public.lock_exclusive_maintenance($1::uuid,$2::uuid) AS locked",[id,leaseId]);
    return rows.length===1&&rows[0].locked===true;
  };
  const lockProbe=async(client,id,leaseId)=>{
    requireLeaseId(leaseId);
    const {rows}=await client.query("SELECT public.begin_maintenance_probe($1::uuid,$2::uuid) AS locked",[id,leaseId]);
    return rows.length===1&&rows[0].locked===true;
  };
  return Object.freeze({read,acquire,release,lockMarker,lockProbe});
}

// Startup and restored-target checks cannot clear a marker. Until verified
// recovery is implemented, even an orphaned marker prevents normal operation.
export async function assertNoPersistedMaintenance(repository){
  const marker=await repository.read();
  if(marker!==null)throw Object.assign(Error("Exklusive Wartung: geprüfte Wiederherstellung erforderlich"),{code:"EINFO_MAINTENANCE_RECOVERY_REQUIRED",status:503});
}
