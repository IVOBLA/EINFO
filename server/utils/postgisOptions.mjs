// Shared allowlist for console and chatbot; never reads or exposes DB connection credentials.
export const DEFAULT_AVAILABILITY=Object.freeze({okTtlMs:300000,failTtlMs:15000,queryTimeoutMs:2000});
export const DEFAULT_CONFIG=Object.freeze({schema:"public",statementTimeoutMs:5000,maxRows:200,logSql:false,logResponse:false,
  logErrors:true,persistLogs:true,maskSensitive:true,region:null,availability:DEFAULT_AVAILABILITY});
const bounded=(value,defaultValue,min,max)=>{
  const num=Number(value);
  return Number.isSafeInteger(num)?Math.min(max,Math.max(min,num)):defaultValue;
};
export function cleanPostgisOptions(value={}){
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Ungültige Geo-Optionen");
  const flags={};
  for(const key of ["logSql","logResponse","logErrors","persistLogs","maskSensitive"])
    flags[key]=typeof value[key]==="boolean"?value[key]:DEFAULT_CONFIG[key];
  return {region:typeof value.region==="string"&&/^AT-[1-9]$/.test(value.region)?value.region:null,schema:["public","einfo","einfo_local"].includes(value.schema)?value.schema:"public",
    statementTimeoutMs:bounded(value.statementTimeoutMs,5000,100,60000),maxRows:bounded(value.maxRows,200,1,10000),...flags,
    availability:{okTtlMs:bounded(value.availability?.okTtlMs,300000,1000,3600000),
      failTtlMs:bounded(value.availability?.failTtlMs,15000,1000,3600000),
      queryTimeoutMs:bounded(value.availability?.queryTimeoutMs,2000,500,60000)}};
}
