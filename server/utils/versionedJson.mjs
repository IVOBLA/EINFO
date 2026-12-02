import fs from "node:fs/promises";
export const fileVersion = st => [st.dev, st.ino, st.size, st.mtimeNs ?? st.mtimeMs, st.ctimeNs ?? st.ctimeMs].join(":");
export function createVersionedReader({maxEntries=128}={}) {
  const cache=new Map();
  let epoch=0;
  async function read(file) {
    const generation=epoch;
    const fd=await fs.open(file,"r");
    try {
      const version=fileVersion(await fd.stat({bigint:true}));
      const hit=cache.get(file);
      if(hit?.version===version)return structuredClone(hit.value);
      const value=JSON.parse(await fd.readFile("utf8"));
      if(epoch===generation && fileVersion(await fd.stat({bigint:true}))===version){
        if(cache.size>=maxEntries&&!cache.has(file))cache.delete(cache.keys().next().value);
        cache.set(file,{version,value});
      }
      return structuredClone(value);
    }finally{await fd.close();}
  }
  read.invalidate=file=>{epoch++;cache.delete(file);};
  read.clear=()=>{epoch++;cache.clear();};
  return read;
}
const read=createVersionedReader();
export const readVersionedJson=read;
export function invalidateVersionedJson(file){read.invalidate(file);}
