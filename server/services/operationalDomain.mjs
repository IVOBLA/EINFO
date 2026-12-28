import {createAiConversationRepository} from "./aiConversationRepository.mjs";
import {createEtbService,publicEtbEntry} from "../utils/einsatztagebuch.mjs";
import {createAiFeedbackRepository} from "./aiFeedbackRepository.mjs";
import {createAiMemoryRepository} from "./aiMemoryRepository.mjs";
import {createAiActionRepository} from "./aiActionRepository.mjs";
import {createSimulationRunRepository} from "./simulationRunRepository.mjs";
import {operationalClosed,operationalEtbAllowed} from "./operationalDemo.mjs";
// Composition boundary for the production cutover. Every command uses the
// same verified Core transaction and immutable workspace identity, never a
// file or a different database. HTTP/worker permission checks stay outside.
import {createOperationalEtbPublisher,listEtbRows} from "./operationalEtbRepository.mjs";
import {createOperationalScenarios} from "./operationalScenarios.mjs";
import {createOperationalIncidents} from "./operationalIncidents.mjs";
import {createOperationalUnits} from "./operationalUnits.mjs";
import {createOperationalResourceState} from "./operationalResourceState.mjs";
import {createOperationalProtocol} from "./operationalProtocol.mjs";
import {createOperationalProtocolLocks} from "./operationalProtocolLocks.mjs";
import {createOperationalTasks,lockOperationalTaskBoards} from "./operationalTasks.mjs";
import {createOperationalPayloads} from "./operationalPayloads.mjs";
import {createOperationalInitialSetup} from "./operationalInitialSetup.mjs";
import {projectOperationalResources} from "./operationalResourceProjection.mjs";
import {projectOperationalTaskBoards} from "./operationalTaskProjection.mjs";
import {projectOperationalProtocol} from "./operationalProtocolProjection.mjs";
import {projectOperationalBoard,projectOperationalCard} from "./operationalBoardProjection.mjs";
import {lockOperationalBoard} from "./operationalBoardLock.mjs";

const fail=message=>Object.assign(Error(message),{status:409});
function factories(transaction,dataDir,verifiedLifecycle){
  const scenarios=verifiedLifecycle??createOperationalScenarios({transaction});
  const options={scenarios,transaction};
  return Object.freeze({scenarios,incidents:createOperationalIncidents(options),units:createOperationalUnits(options),
    resources:createOperationalResourceState(options),protocol:createOperationalProtocol(options),protocolLocks:createOperationalProtocolLocks(options),tasks:createOperationalTasks(options),
    aiActions:createAiActionRepository({transaction}),simulation:createSimulationRunRepository({transaction}),aiMemory:createAiMemoryRepository({transaction}),aiFeedback:createAiFeedbackRepository({transaction}),aiConversation:createAiConversationRepository({transaction}),payloads:createOperationalPayloads({dataDir,transaction})});
}
function methods(service,names,adapt,invoke=(work=>work())){
  return Object.freeze(Object.fromEntries(names.map(name=>[name,(args={})=>invoke(()=>service[name](adapt(args)))])));
}
function scopedRead(services,state,ensureOpen,client){
  const scenarioId=state.scenario_id;
  const adapt=args=>({...args,scenarioId});
  const cache=new Map();
  // Snapshot-local data only. Identical reads share a promise; returned
  // objects are cloned so one consumer cannot alter another's results.
  const stable=value=>Array.isArray(value)?value.map(stable):value instanceof Date?value.toISOString():
    value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
  function read(name,service,method,args={}){
    ensureOpen();
    const key=JSON.stringify([name,method,stable(args)]);
    if(!cache.has(key))cache.set(key,Promise.resolve().then(()=>service[method](adapt(args))));
    return cache.get(key).then(value=>structuredClone(value));
  }
  const readers=(name,service,methods)=>Object.freeze(Object.fromEntries(methods.map(method=>[method,args=>read(name,service,method,args)])));
  const incidents=readers("incidents",services.incidents,["list","history","removedMapLinks"]);
  const tasks=readers("tasks",services.tasks,["list","listByRoles","history"]);
  const resources=readers("resources",services.resources,["list","groups","positionHistory"]);
  const protocol=readers("protocol",services.protocol,["list","listByGz","history","journal","printHistory","printJournal"]);
  return Object.freeze({
    incidents,
    aiActions:readers("aiActions",services.aiActions,["get"]),
    simulationRun:()=>{ensureOpen();return services.simulation.load({scope:{id:scenarioId,generation:state.generation}});},
    aiMemory:readers("aiMemory",services.aiMemory,["list","forRoles","sharedRevision"]),
    aiFeedback:readers("aiFeedback",services.aiFeedback,["forAnalysis"]),
    board:async(args={})=>projectOperationalBoard(await incidents.list(args)),
    units:readers("units",services.units,["list"]),
    resources,
    resourceView:async({at=new Date(),includeDeployment=false}={})=>projectOperationalResources(await resources.list({at,includeDeployment}),await resources.groups({at})),
    tasks,
    taskBoards:async({roleIds})=>projectOperationalTaskBoards(await tasks.listByRoles({roleIds}),roleIds,state.scenario_id),
    protocol,
    // Nur für Leser mit dem Recht „Protokolle“; die Prüfung liegt beim Aufrufer.
    journalEntries:async()=>{ensureOpen();return (await listEtbRows(client,scenarioId)).map(publicEtbEntry);},
    printCursor:async({mode})=>{
      ensureOpen();
      if(!["auto","line"].includes(mode))throw Error("Drucklauf ungültig");
      return (await client.query(`SELECT snapshot FROM public.operational_audit
        WHERE scenario_id=$1 AND entity_type='print_delivery' AND entity_id=$2 AND action='cursor'
        ORDER BY recorded_at DESC,id DESC LIMIT 1`,[scenarioId,mode])).rows[0]?.snapshot??null;
    },
    lifecycleJournal:async()=>{
      ensureOpen();
      return (await client.query("SELECT id,scenario_id,recorded_at,actor_label,action,snapshot FROM public.operational_audit WHERE scenario_id=$1 AND entity_type='scenario' AND action IN ('start','end') ORDER BY recorded_at,id",[scenarioId])).rows;
    },
    operationalJournalRows:async()=>{
      ensureOpen();
      // One statement for board, task and resource history. Keep even deleted/archived rows.
      return (await client.query(`WITH histories AS (
        SELECT 'incident'::text AS family,h.incident_id::text AS entity_id,h.revision,h.recorded_at,h.action,h.actor_label,h.snapshot,
          lag(h.snapshot) OVER(PARTITION BY h.incident_id ORDER BY h.revision) AS previous
        FROM public.incident_history h JOIN public.incidents i ON i.id=h.incident_id WHERE i.scenario_id=$1
        UNION ALL
        SELECT 'task',h.task_id::text,h.revision,h.recorded_at,h.action,h.actor_label,h.snapshot,
          lag(h.snapshot) OVER(PARTITION BY h.task_id ORDER BY h.revision)
        FROM public.task_history h JOIN public.tasks t ON t.id=h.task_id WHERE t.scenario_id=$1
        UNION ALL
        SELECT entity_type,entity_id,0::bigint,recorded_at,action,actor_label,snapshot,NULL::jsonb
        FROM public.operational_audit WHERE scenario_id=$1 AND entity_type IN('unit','group','attachment')
      ) SELECT family,entity_id,revision,recorded_at,action,actor_label,snapshot,previous FROM histories ORDER BY recorded_at,family,entity_id,revision`,[scenarioId])).rows;
    },
    // Kennung genau der Daten, aus denen protocolEntries() entsteht. Einsätze, Aufgaben, Sperren oder
    // GPS-Positionen ändern sie nicht, sonst lädt jeder Browser die ganze Liste umsonst neu.
    // - Jede Bearbeitung erhöht die Revision und schreibt genau eine Historienzeile (Primärschlüssel).
    // - „Board zurücksetzen“ (core-019) löst nur incident_id, ohne neue Revision: daher eigens enthalten.
    // - Drucknachweise werden nur angefügt. Titel und Stab fließen in Altbestände ohne businessContext ein.
    // - Die Datenbank-OID, weil eine Rücksicherung Core durch eine andere Datenbank ersetzt.
    // Neue Quellen in projectOperationalProtocol müssen hier ergänzt werden.
    protocolVersion:async()=>{
      ensureOpen();
      const {rows:[row]}=await client.query(`SELECT
        (SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()) AS database_oid,
        (SELECT md5(string_agg(e.id::text||':'||e.revision||':'||coalesce(e.incident_id::text,'-'),',' ORDER BY e.gz))
          FROM public.protocol_entries e WHERE e.scenario_id=$1) AS entries,
        (SELECT md5(string_agg(p.id::text,',' ORDER BY p.id)) FROM public.protocol_print_history p
          JOIN public.protocol_entries e ON e.id=p.entry_id WHERE e.scenario_id=$1) AS prints`,[scenarioId]);
      return [row.database_oid,row.entries,row.prints,state.title??null,state.stab??null];
    },
    protocolEntries:async()=>projectOperationalProtocol(await protocol.list(),await protocol.journal(),await protocol.printJournal(),state),
    protocolEntry:async({nr})=>{
      const [row]=await protocol.listByGz({numbers:[nr]});
      if(!row)throw Object.assign(Error("NOT_FOUND"),{status:404});
      return projectOperationalProtocol([row],await protocol.history({id:row.id}),await protocol.printHistory({id:row.id}),state)[0];
    },
    // A verified file handle is a resource, not cacheable data.
    payloads:Object.freeze({...methods(services.payloads,["openVerified"],adapt),...readers("payloads",services.payloads,["list"])})
  });
}
export function createOperationalDomain({transaction,dataDir}){
  if(typeof transaction!=="function")throw new TypeError("Core transaction required");
  const lifecycle=createOperationalScenarios({transaction});
  const etb=createOperationalEtbPublisher({scenarios:lifecycle});
  const initialSetup=createOperationalInitialSetup({dataDir,transaction});
  // One coherent snapshot for all read models; do not open a new transaction
  // for each service. Keep the lifecycle lock for readers that open files or
  // have external effects. SQL-only HTTP projections can use MVCC alone.
  async function snapshot(fn,{readOnly=false}={}){
    // REPEATABLE READ + FOR SHARE may see a lifecycle row changed since
    // acquiring the MVCC snapshot (40001). A fresh transaction is safe
    // only before the consumer callback starts, never after file/IO effects.
    for(let attempt=0;;attempt++){
      let invoked=false;
      try{
        return await transaction(async client=>{
          await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"+(readOnly?" READ ONLY":""));
          let closed=false;
          const bound=factories(work=>{
            if(closed)throw fail("Operativer Lesezugriff beendet");
            return work(client);
          },dataDir);
          try{
            const state=await bound.scenarios.read({lock:!readOnly});
            invoked=true;
            return await fn(state,state.scenario_id===null?null:scopedRead(bound,state,()=>{if(closed)throw fail("Operativer Lesezugriff beendet");},client));
          }finally{closed=true;}
        });
      }catch(error){
        if(readOnly||invoked||error?.code!=="40001"||attempt>=2)throw error;
      }
    }
  }
  // Cross-domain side effects are committed with the originating command.
  // The caller declares board/role locks in advance to preserve the existing
  // lifecycle -> board -> role board -> entity/protocol lock order.
  async function atomic({scope,board=false,roleIds=[]},fn){
    if(typeof board!=="boolean"||!Array.isArray(roleIds)||roleIds.some(r=>typeof r!=="string"||!r.trim()||r.length>200))
      throw fail("Operative Sperrbereiche ungültig");
    const roles=[...new Set(roleIds)].sort();
    const expected=Object.freeze({id:scope?.id,generation:scope?.generation});
    return transaction(async client=>{
      const lifecycle=createOperationalScenarios({transaction:work=>work(client)});
      // Äußere Sperre im Board-Modus (auch beendeter Stab); Journale/Aufgaben/Ablage
      // prüfen innen strenger (verified), damit nach Stabsende nichts in ETB/GB gelangt.
      const ended=()=>Object.assign(fail("Stab beendet: Einsatztagebuch, Geschäftsbuch und Aufgaben sind abgeschlossen. Einsatzboard und Lagekarte laufen weiter.",409),{code:"EINFO_WORKSPACE_ENDED"});
      return lifecycle.withBoard(expected,async({scenario,next})=>{
        const isEnded=operationalClosed(scenario)&&!scenario.active;
        if(board)await lockOperationalBoard(client,expected.id);
        await lockOperationalTaskBoards(client,expected.id,roles);
        let tail=Promise.resolve(),failed,closed=false;
        const inFlight=new Set();
        // Nested services reuse this client. Serialize commands even if a
        // caller invokes several concurrently. A caught nested error poisons
        // the whole unit of work rather than committing a partial change.
        const nested=work=>{
          if(closed)return Promise.reject(fail("Operativer Transaktionsbereich beendet"));
          const result=tail.then(async()=>{
            if(failed)throw failed;
            try{return await work(client);}catch(e){failed=e;throw e;}
          });
          tail=result.then(()=>undefined,()=>undefined);
          return result;
        };
        // The outer lock has already verified the immutable lifecycle scope.
        // Reuse that state for every nested command rather than querying it
        // again for each task, incident or assignment.
        const verified=(scope,work,mode)=>nested(client=>{
          if(scope?.id!==expected.id||scope?.generation!==expected.generation||(mode==="active"&&!operationalEtbAllowed(scenario)))
            throw fail("Arbeitsbereich oder Startgeneration veraltet");
          if(isEnded&&mode!=="board")throw ended();
          return work({client,next,scenario});
        });
        const bound=factories(nested,dataDir,{
          withOperational:(scope,work)=>verified(scope,work,"operational"),
          withActive:(scope,work)=>verified(scope,work,"active"),
          withBoard:(scope,work)=>verified(scope,work,"board"),
        });
        const adapt=args=>({...args,scope:expected});
        const invoke=work=>{
          const pending=(async()=>{try{if(closed)throw fail("Operativer Transaktionsbereich beendet");return await work();}catch(e){failed??=e;throw e;}})();
          inFlight.add(pending);
          pending.then(()=>inFlight.delete(pending),()=>inFlight.delete(pending));
          return pending;
        };
        const drain=async()=>{while(inFlight.size)await Promise.allSettled([...inFlight]);await tail;};
        const requireBoard=args=>{if(!board)throw fail("Board-Sperre nicht deklariert");return adapt(args);};
        const requireRole=args=>{if(!roles.includes(args.roleId))throw fail("Rollenboard-Sperre nicht deklariert");return adapt(args);};
        const command=Object.freeze({
          etb:Object.freeze({add:({body,user})=>invoke(()=>createEtbService({withTransaction:nested}).add(body,user,expected))}),
          aiActions:methods(bound.aiActions,["get","append"],requireBoard,invoke),
          simulation:methods(bound.simulation,["load","start","step"],requireBoard,invoke),
          aiMemory:methods(bound.aiMemory,["get","create","revise"],requireBoard,invoke),
          aiConversation:methods(bound.aiConversation,["store"],adapt,invoke),
          aiFeedback:methods(bound.aiFeedback,["store"],adapt,invoke),
          incidents:Object.freeze({
            ...methods(bound.incidents,["create","get","revise","findByMapLink","move","archive","purge"],requireBoard,invoke),
            list:(args={})=>invoke(()=>{requireBoard({});return bound.incidents.list({...args,scenarioId:expected.id});}),
            item:async({id})=>invoke(async()=>{
              requireBoard({});
              const rows=await bound.incidents.list({scenarioId:expected.id,incidentId:id});
              if(rows.length!==1)throw Object.assign(Error("Einsatzstelle nicht gefunden"),{status:404});
              return projectOperationalCard(rows[0]);
            }),
          }),
          units:Object.freeze({...methods(bound.units,["register","registerTemplates","transfer"],requireBoard,invoke),
            list:()=>invoke(()=>{requireBoard({});return bound.units.list({scenarioId:expected.id});})}),
          resources:Object.freeze({...methods(bound.resources,["setBrigadeCrew","setUnitAvailability","setGroupStatus","setGroupAlerts","recordPosition","recordGpsBatch","acceptFeedSnapshot"],requireBoard,invoke),
            list:()=>invoke(()=>{requireBoard({});return bound.resources.list({scenarioId:expected.id});}),
            groups:()=>invoke(()=>{requireBoard({});return bound.resources.groups({scenarioId:expected.id});})}),
          tasks:Object.freeze({
            // One read for the declared, already locked roles only. No
            // caller-provided scenario or additional roles are accepted.
            boards:()=>invoke(async()=>projectOperationalTaskBoards(
              await bound.tasks.listByRoles({scenarioId:expected.id,roleIds:roles}),roles,expected.id)),

            ...methods(bound.tasks,["create","ensureFromProtocol","get","exists","findByClientId","linkFromProtocol","revise","remove","reorder"],requireRole,invoke),
            createChecklistBatch:args=>invoke(()=>{
              if(!Array.isArray(args.tasks)||args.tasks.some(task=>!roles.includes(task.roleId)))throw fail("Rollenboard-Sperre nicht deklariert");
              return bound.tasks.createChecklistBatch(adapt(args));
            }),
            ensureFromProtocolBatch:args=>invoke(()=>{
              if(!Array.isArray(args.tasks)||args.tasks.some(task=>!roles.includes(task.roleId)))throw fail("Rollenboard-Sperre nicht deklariert");
              return bound.tasks.ensureFromProtocolBatch(adapt(args));
            }),
            item:async({roleId,taskId})=>invoke(async()=>{
              requireRole({roleId});
              const rows=await bound.tasks.listByRoles({scenarioId:expected.id,roleIds:[roleId],taskId});
              if(rows.length!==1)throw Object.assign(Error("Aufgabe nicht gefunden"),{status:404});
              return projectOperationalTaskBoards(rows,[roleId],expected.id)[roleId].items[0];
            }),
          }),
          protocolLocks:methods(bound.protocolLocks,["acquire","lockedNumbers","release","releaseForActor"],adapt,invoke),
          protocol:Object.freeze({
            ...methods(bound.protocol,["create","createIntake","findIntakeReplay","getLocked","revise","completeActions","recordPrint","printCursor","advancePrintCursor"],adapt,invoke),
            ...methods(bound.protocol,["resolveGz","list"],args=>({...args,scenarioId:expected.id}),invoke),
            item:async({nr})=>invoke(async()=>{
              const [row]=await bound.protocol.listByGz({scenarioId:expected.id,numbers:[nr]});
              if(!row)throw Object.assign(Error("NOT_FOUND"),{status:404});
              return projectOperationalProtocol([row],await bound.protocol.history({scenarioId:expected.id,id:row.id}),
                await bound.protocol.printHistory({scenarioId:expected.id,id:row.id}),scenario)[0];
            }),
          }),
          // Anhänge von Aufgaben bleiben auch nach Stabsende pflegbar (Vorgabe 07.12.2026);
          // die übrige Dateiablage ist nach Stabsende abgeschlossen.
          payloads:methods(bound.payloads,["publish","list","remove","auditInvite"],args=>{if(isEnded&&args?.parent?.kind!=="task")throw ended();return {...args,scenarioId:expected.id};},invoke),
        });
        try{
          const value=await fn(command,scenario);
          await drain();
          if(failed)throw failed;
          return value;
        }finally{closed=true;await drain();}
      });
    });
  }
  const {releaseForActors:releaseProtocolLocks,clearForRestore:clearRestoredProtocolLocks}=createOperationalProtocolLocks({scenarios:lifecycle,transaction});
  return Object.freeze({lifecycle,etb,initialSetup,snapshot,atomic,releaseProtocolLocks,clearRestoredProtocolLocks});
}
