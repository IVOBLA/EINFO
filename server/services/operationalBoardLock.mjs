// Board-specific writers lock the scenario before this transaction-level
// lock. It serializes incident card ordering and group/unit transfers only
// within the same scenario, not ETB or unrelated protocol requests.
export function lockOperationalBoard(client,scenarioId){
  return client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71362))",[scenarioId]);
}
