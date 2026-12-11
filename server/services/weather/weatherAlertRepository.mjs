import {coreTransaction,withCoreDbClient} from "../../db/runtime.mjs";
const hash = /^[0-9a-f]{64}$/;
export function validateAlertRevisions(revisions) {
  if(!Array.isArray(revisions)||revisions.length>1000||revisions.some(r=>typeof r!=="string"||!hash.test(r)))
    throw Object.assign(Error("Ungültige Wetterwarnungs-Revisionen"),{status:400});
  return [...new Set(revisions)];
}
function actor(userId) {
  if(typeof userId!=="string"||!userId.trim()||userId.length>200||userId.includes("\0"))
    throw Object.assign(Error("UNAUTHORIZED"),{status:401});
  return userId;
}
export function createWeatherAlertRepository({read=withCoreDbClient,transaction=coreTransaction}={}) {
  async function receipts(userId,revisions) {
    actor(userId);
    if(!revisions.length) return [];
    return read(async c=>(await c.query("SELECT revision, read_at, sounded_at FROM public.weather_warning_receipts WHERE user_id=$1 AND revision=ANY($2::text[])",[userId,revisions])).rows);
  }
  async function record(userId,warnings,{read:isRead}) {
    actor(userId);
    if(!warnings.length) return [];
    const revisions=warnings.map(w=>w.revision);
    const expires=warnings.map(w=>Number.isFinite(Date.parse(w.end))?new Date(w.end).toISOString():new Date(Date.now()+30*86400e3).toISOString());
    // ON CONFLICT locks the per-user revision. Only one browser can claim
    // sound, and cannot claim it after a concurrent read.
    return transaction(async c=>{
      const rows=(await c.query(`INSERT INTO public.weather_warning_receipts(user_id,revision,read_at,sounded_at,expires_at)
        SELECT $1,u.revision,CASE WHEN $4::boolean THEN now() END,CASE WHEN NOT $4::boolean THEN now() END,u.expires
        FROM unnest($2::text[],$3::timestamptz[]) AS u(revision,expires)
        ON CONFLICT(user_id,revision) DO UPDATE SET
          read_at=COALESCE(public.weather_warning_receipts.read_at,EXCLUDED.read_at),
          sounded_at=COALESCE(public.weather_warning_receipts.sounded_at,EXCLUDED.sounded_at),
          expires_at=GREATEST(public.weather_warning_receipts.expires_at,EXCLUDED.expires_at)
        WHERE CASE WHEN $4::boolean THEN public.weather_warning_receipts.read_at IS NULL
          ELSE public.weather_warning_receipts.read_at IS NULL AND public.weather_warning_receipts.sounded_at IS NULL END
        RETURNING revision`,[userId,revisions,expires,isRead])).rows;
      return rows.map(r=>r.revision);
    });
  }
  return Object.freeze({receipts,record});
}
