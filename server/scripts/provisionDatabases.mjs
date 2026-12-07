// System installer adapter. Input/output is redirected by root to mode 0600
// files; neither bootstrap passwords nor PostgreSQL SQL/error details go to logs.
import pg from "pg";
import { provisionDatabaseArchitecture } from "../db/provision.mjs";
import { installationEnvironment, renderInstallationEnvironment } from "../db/installBootstrap.mjs";
import { DATABASE_ROLES, databaseName, readDatabaseBootstrap, verifyDatabaseIdentity } from "../db/registry.mjs";
import { backupDatabaseTarget } from "../db/backupTargets.mjs";
import { chatbotDatabaseEnvironment } from "../db/workerEnvironment.mjs";

async function readBootstrap(){
  let input="";
  for await(const chunk of process.stdin){input+=chunk; if(input.length>32768)throw new Error("Bootstrap zu groß");}
  return input.trim()?JSON.parse(input):null;
}
const mode=process.argv[2];
let admin;
try {
  const bootstrap=await readBootstrap();
  if(["runtime","import","wms"].includes(mode)){
    process.stdout.write(renderInstallationEnvironment(bootstrap,mode));
  }else{
    const recovery=mode==="recovery"||mode==="recovery-resume";
    if(!["install","upgrade"].includes(mode)&&!recovery)throw new Error("Unbekannter Installationsmodus");
    if(bootstrap)installationEnvironment(bootstrap,"runtime",{allowMissingSecretKey:!recovery});
    const adminOptions={host:"/var/run/postgresql",port:5432,user:"postgres",database:"postgres",connectionTimeoutMillis:5000};
    admin=new pg.Client(adminOptions);
    await admin.connect();
    const connectOwner=async database=>{
      const client=new pg.Client({...adminOptions,database});
      await client.connect();
      return client;
    };
    const env=await provisionDatabaseArchitecture({admin,connectOwner,suppliedBootstrap:bootstrap,allowFresh:mode!=="upgrade",recovery,resumeRecovery:mode==="recovery-resume"});
    const runtime=readDatabaseBootstrap(env);
    const chatbot=readDatabaseBootstrap(chatbotDatabaseEnvironment(env),["geo","config"]);
    const importer={...runtime.geo,user:env.EINFO_DB_IMPORT_USER,password:env.EINFO_DB_IMPORT_PASSWORD};
    for(const target of [...DATABASE_ROLES.map(role=>runtime[role]),chatbot.geo,chatbot.config,importer,...DATABASE_ROLES.map(role=>backupDatabaseTarget(role,"manual",env))]){
      const client=new pg.Client({host:target.host,port:target.port,database:databaseName(target.role),
        user:target.user,password:target.password,connectionTimeoutMillis:5000});
      try{await client.connect();await verifyDatabaseIdentity(client,target);}
      finally{await client.end();}
    }
    process.stdout.write(JSON.stringify(env,null,2)+"\n");
  }
}catch{
  console.error("EINFO-DB: Installation/Prüfung fehlgeschlagen. Keine automatische Reparatur oder Altmigration; Datenbanken und geschützten Bootstrap prüfen.");
  process.exitCode=1;
}finally{await admin?.end();}
