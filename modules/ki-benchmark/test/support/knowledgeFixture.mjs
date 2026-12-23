// Small, entirely fictional knowledge base plus Ollama double with embedding
// endpoint. No text of the real documents, no real index, no network.
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {createServer} from "node:http";
import os from "node:os";
import path from "node:path";
import {CONFIG} from "../../../../chatbot/server/config.js";

export const fictionalChunks=[
  ["fiktiv_rollen.txt","FIKTIV-A: Die Stelle Alpha führt die Liste der Kräfte."],
  ["fiktiv_rollen.txt","FIKTIV-B: Die Stelle Beta beschafft Material und Treibstoff."],
  ["fiktiv_ablauf.txt","FIKTIV-C: Nach der Feststellung folgt die Bewertung."]
];
const vector=text=>{
  const v=Array(8).fill(0);
  for(const [i,char] of [...text].entries())v[i%8]+=char.codePointAt(0)%17;
  return v.map(n=>n+1);
};
export async function writeIndex(dir,chunks=fictionalChunks,embedModel="mxbai-embed-large",{shift=0,meta,embedDigest}={}){
  const generation=String(Math.random());
  await writeFile(path.join(dir,"embeddings.json"),JSON.stringify({dim:8,generation,vectors:chunks.map(([,text])=>vector(text).map(n=>n+shift))}));
  await writeFile(path.join(dir,"meta.json"),JSON.stringify({dim:8,generation,embedModel,...(embedDigest?{embedDigest}:{}),
    chunks:chunks.map(([fileName,text],id)=>({id,fileName,text,...(meta?{meta}:{})}))}));
}
export async function knowledgeIndex(t){
  const dir=await mkdtemp(path.join(os.tmpdir(),"einfo-kb-"));
  const previous=CONFIG.knowledgeIndexLocalDir;
  await writeIndex(dir);
  CONFIG.knowledgeIndexLocalDir=dir;
  const restore=async()=>{CONFIG.knowledgeIndexLocalDir=previous;await rm(dir,{recursive:true,force:true});};
  t?.after(restore);
  return {dir,restore,write:(...args)=>writeIndex(dir,...args)};
}
export const model={name:"local:test",digest:"a".repeat(64)};
export const embedding={name:"mxbai-embed-large:latest",digest:"e".repeat(64)};
export async function ollamaDouble(t,{reply="Fiktive Antwort",capabilities=["completion"]}={}){
  const resident=new Map(),requests=[],state={foreign:null,embedStatus:200};
  const server=createServer(async(req,res)=>{
    const parts=[];for await(const part of req)parts.push(part);
    const body=parts.length?JSON.parse(Buffer.concat(parts).toString()):null;
    const send=data=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(data));};
    requests.push({path:req.url,body});
    if(req.url==="/api/version")return send({version:"test"});
    if(req.url==="/api/tags")return send({models:[model,{...embedding,digest:state.embedTag??embedding.digest}]});
    if(req.url==="/api/show")return send({capabilities:body.model===embedding.name?["embedding"]:capabilities});
    if(req.url==="/api/ps")return send({models:[...resident.values()].map(m=>({...m,size:10,size_vram:5,context_length:4096}))});
    if(req.url==="/api/embed"){
      if(state.embedHang){state.embedHang();return;}
      if(state.embedStatus!==200){res.statusCode=state.embedStatus;return send({error:"embed"});}
      resident.set(embedding.name,{...embedding,digest:state.embedDigest??embedding.digest});return send({embeddings:[vector(body.input)]});
    }
    if(req.url==="/api/generate"&&body.keep_alive===0){resident.delete(body.model);return send({done:true});}
    if(req.url==="/api/chat"&&body.keep_alive===0){resident.delete(body.model);return send({done:true});}
    if(req.url==="/api/chat"){
      resident.set(model.name,model);
      if(state.foreign)resident.set(state.foreign.name,state.foreign);
      return send({message:{content:typeof reply==="function"?reply(body):reply},done:true,eval_count:4,eval_duration:1e8});
    }
    res.statusCode=404;res.end();
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const close=async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));};
  t?.after(close);
  return {baseUrl:"http://127.0.0.1:"+server.address().port,resident,requests,state,close};
}
