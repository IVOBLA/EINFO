const conflict=message=>Object.assign(Error(message),{status:409,code:"EINFO_MAINTENANCE_CONFLICT"});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const requireLeaseId=leaseId=>{if(typeof leaseId!=="string"||!uuid.test(leaseId))throw conflict("Wartungsverriegelungskennung fehlt oder ist ungültig");};
// Peer transactions are only for installations coordinating all three DBs.
// Each peer has an independent pool. Never borrow another Core slot.
export function createExclusiveMaintenanceRepository({transaction,configTransaction,geoTransaction}){
  const coordinated=configTransaction!==undefined||geoTransaction!==undefined;
  if(coordinated&&[configTransaction,geoTransaction].some(fn=>typeof fn!=="function"))
    throw TypeError("Config und Geo müssen gemeinsam abgesichert werden");
  const peers=coordinated?[configTransaction,geoTransaction]:[];
  const checkPeers=async leaseId=>{
    const verified=await Promise.all(peers.map(peer=>peer(async client=>{
      const {rows}=await client.query("SELECT lease_id::text AS held FROM einfo_meta.maintenance_gate WHERE singleton");
      return rows.length===1&&rows[0].held===leaseId;
    })));
    if(verified.some(ok=>ok!==true))throw conflict("Wartungsverriegelung in Config oder Geo stimmt nicht überein");
    if(coordinated&&leaseId!==null){
      // Check after the ACL transaction committed. Previously connected
      // importers must drain before any worker is allowed to start.
      const {rows}=await geoTransaction(c=>c.query(
        "SELECT NOT has_database_privilege('einfo_geo_importer',current_database(),'CONNECT') AND NOT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND usename='einfo_geo_importer') AS idle"));
      if(rows.length!==1||rows[0].idle!==true)throw conflict("Geo-Import aktiv oder Status unbekannt");
    }
  };
  async function changePeer(peer,leaseId,acquire,allowIdle=false){
    return peer(async client=>{
      const {rows}=await client.query("SELECT einfo_meta.switch_maintenance_lease($1::uuid,$2::boolean) AS changed",[leaseId,acquire]);
      if(rows.length===1&&rows[0].changed===true)return;
      if(!acquire&&allowIdle){
        const idle=await client.query("SELECT lease_id IS NULL AS idle FROM einfo_meta.maintenance_gate WHERE singleton");
        if(idle.rows.length===1&&idle.rows[0].idle===true)return;
      }
      throw conflict("Wartungsverriegelung in Config oder Geo konnte nicht umgeschaltet werden");
    });
  }
  const read=()=>transaction(async client=>{
    const {rows}=await client.query("SELECT operation_id::text AS id,lease_id::text AS \"leaseId\",purpose,actor_id AS actor,started_at FROM public.exclusive_maintenance WHERE singleton");
    return rows[0]??null;
  });
  const insertMarker=async({id,purpose,actor,leaseId})=>{
    requireLeaseId(leaseId);
    return transaction(async client=>{
      const {rows}=await client.query("INSERT INTO public.exclusive_maintenance(singleton,operation_id,purpose,actor_id,lease_id) VALUES(true,$1::uuid,$2,$3,$4::uuid) ON CONFLICT(singleton) DO NOTHING RETURNING operation_id::text AS id,lease_id::text AS \"leaseId\",purpose,actor_id AS actor,started_at",[id,purpose,actor,leaseId]);
      if(rows.length!==1)throw conflict("Exklusive Wartung bereits aktiv");
      return rows[0];
    });
  };
  const releaseReserved=async(id,leaseId,recovery,count)=>{
    requireLeaseId(leaseId);
    return transaction(async client=>{
      const {rowCount}=await client.query("DELETE FROM public.exclusive_maintenance WHERE singleton AND operation_id=$1::uuid AND lease_id=$2::uuid",[id,leaseId]);
      if(rowCount!==1)throw conflict("Wartungsverriegelung stimmt nicht überein");
      // The uncommitted DELETE pins the Core generation while releasing the
      // peers. A partial failure rolls it back, preserving the recovery marker.
      for(let i=count-1;i>=0;i--)await changePeer(peers[i],leaseId,false,recovery);
      if(coordinated)await checkPeers(null);
    });
  };
  const release=(id,leaseId,{recovery=false}={})=>releaseReserved(id,leaseId,recovery===true,peers.length);
  // This is deliberately not a new transaction: the row lock must outlive
  // the application callback and remain held until its Core rollback.
  const pinMarker=async(client,id,leaseId)=>{
    requireLeaseId(leaseId);
    const {rows}=await client.query("SELECT public.lock_exclusive_maintenance($1::uuid,$2::uuid) AS locked",[id,leaseId]);
    return rows.length===1&&rows[0].locked===true;
  };
  const acquire=async request=>{
    // Commit the recovery anchor first. No worker may run before all peers
    // are reserved and the application has rechecked its admission state.
    const marker=await insertMarker(request);
    if(!coordinated)return marker;
    const {id,leaseId}=request;
    let attempted=0;
    try{
      await transaction(async client=>{
        if(!await pinMarker(client,id,leaseId))throw conflict("Wartungsverriegelung verloren");
        for(const peer of peers){
          attempted++;
          try{await changePeer(peer,leaseId,true);}
          catch(error){
            // A NOWAIT rejection occurred before this peer could change.
            if(error?.code==="55P03")attempted--;
            throw error;
          }
        }
        await checkPeers(leaseId);
      });
      return marker;
    }catch(error){
      await releaseReserved(id,leaseId,true,attempted);
      throw error;
    }
  };
  const lockMarker=async(client,id,leaseId)=>{
    if(!await pinMarker(client,id,leaseId))return false;
    if(coordinated)await checkPeers(leaseId);
    return true;
  };
  const lockProbe=async(client,id,leaseId)=>{
    requireLeaseId(leaseId);
    if(coordinated)await checkPeers(leaseId);
    const {rows}=await client.query("SELECT public.begin_maintenance_probe($1::uuid,$2::uuid) AS locked",[id,leaseId]);
    return rows.length===1&&rows[0].locked===true;
  };
  return Object.freeze({read,acquire,release,lockMarker,lockProbe,...(coordinated?{checkPeers}:{})});
}

// Startup and restored-target checks cannot clear a marker. Until verified
// recovery is implemented, even an orphaned marker prevents normal operation.
export async function assertNoPersistedMaintenance(repository){
  const marker=await repository.read();
  if(marker===null)await repository.checkPeers?.(null);
  if(marker!==null)throw Object.assign(Error("Exklusive Wartung: geprüfte Wiederherstellung erforderlich"),{code:"EINFO_MAINTENANCE_RECOVERY_REQUIRED",status:503});
}
