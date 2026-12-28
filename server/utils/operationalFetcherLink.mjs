// The worker never connects directly to Core or persists a second copy.
export function createOperationalWorkerLink({port=process.env.PORT||4040,token=process.env.EINFO_INTERNAL_SERVICE_TOKEN,fetchImpl=globalThis.fetch}={}){
  if(!token||!Number.isInteger(Number(port))||Number(port)<1||Number(port)>65535)throw Error("Worker-Autorisierung oder Port fehlt");
  async function request(path,payload,scope){
    const headers={"x-einfo-service-token":token};
    if(scope)headers["X-EINFO-Operational-Scope"]=JSON.stringify(scope);
    if(payload)headers["Content-Type"]="application/json";
    const response=await fetchImpl("http://127.0.0.1:"+Number(port)+"/api/internal/"+path,{
      headers,method:payload?"POST":"GET",...(payload?{body:JSON.stringify(payload)}:{}),
      signal:AbortSignal.timeout(30000),redirect:"error"
    });
    if(!response.ok){
      const reason=(await response.json().catch(()=>null))?.error;
      throw Object.assign(Error("Core-Worker: HTTP "+response.status),{status:response.status,reason:typeof reason==="string"?reason.slice(0,2000):null});
    }
    return response.json();
  }
  return request;
}
export function createOperationalFetcherLink(options){
  const request=createOperationalWorkerLink(options);
  async function capture(){
    const context=await request("fetcher-scope");
    if(!context?.scope?.id||!Number.isFinite(Date.parse(context.recordedAt)))throw Error("Core-Arbeitsbereich fehlt");
    return context;
  }
  async function submit(kind,context,items){
    if(!["incidents","gps"].includes(kind))throw Error("Unbekannte Feed-Art");
    return request("fetcher-"+kind,{items,recordedAt:context.recordedAt},context.scope);
  }
  return Object.freeze({capture,submit});
}
