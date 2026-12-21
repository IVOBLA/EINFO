// Session pruning modifies Config and may trigger Core protocol-lock cleanup.
// Run the complete cycle under the same gate as ordinary operational writers.
export async function sweepExpiredSessions({identity,notify,runBackground}){
  let delay=60000;
  try{
    await runBackground(async()=>{
      delay=(await identity.getSessionPolicy()).sweepSeconds*1000;
      const expired=await identity.pruneExpiredSessions();
      await notify(expired.map(row=>({userId:Number(row.user_id),digest:row.token_digest})));
    });
  }catch{/* database maintenance or not yet provisioned */}
  return delay;
}
