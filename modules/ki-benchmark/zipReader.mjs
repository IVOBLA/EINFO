// Minimal, bounded ZIP reader for the Meldezettel import. Everything stays in
// memory: no file is written, entry names are only used as lookup keys.
import {inflateRawSync,crc32} from "node:zlib";
const bad=message=>Object.assign(Error(message),{status:400});
export const ZIP_LIMITS=Object.freeze({entries:400,entryBytes:25*1024*1024,totalBytes:400*1024*1024});
export function readZip(buffer,{entries:maxEntries,entryBytes,totalBytes}=ZIP_LIMITS){
  if(!Buffer.isBuffer(buffer)||buffer.length<22)throw bad("Keine gültige ZIP-Datei");
  let end=-1;
  for(let i=buffer.length-22;i>=Math.max(0,buffer.length-22-65535);i--)
    if(buffer.readUInt32LE(i)===0x06054b50&&i+22+buffer.readUInt16LE(i+20)===buffer.length){end=i;break;}
  if(end<0)throw bad("Keine gültige ZIP-Datei");
  const count=buffer.readUInt16LE(end+10),size=buffer.readUInt32LE(end+12),start=buffer.readUInt32LE(end+16);
  if(buffer.readUInt16LE(end+4)!==0||buffer.readUInt16LE(end+8)!==count||count===0xffff||size===0xffffffff||start===0xffffffff||start+size>end)
    throw bad("Mehrteilige oder ZIP64-Archive werden nicht unterstützt");
  if(count>maxEntries)throw bad("ZIP-Datei enthält mehr als "+maxEntries+" Einträge");
  const files=new Map();
  let total=0,at=start;
  for(let n=0;n<count;n++){
    if(at+46>end||buffer.readUInt32LE(at)!==0x02014b50)throw bad("ZIP-Verzeichnis beschädigt");
    const flags=buffer.readUInt16LE(at+8),method=buffer.readUInt16LE(at+10),crc=buffer.readUInt32LE(at+16),
      packed=buffer.readUInt32LE(at+20),plain=buffer.readUInt32LE(at+24),nameLength=buffer.readUInt16LE(at+28),local=buffer.readUInt32LE(at+42);
    const raw=buffer.subarray(at+46,at+46+nameLength);
    at+=46+nameLength+buffer.readUInt16LE(at+30)+buffer.readUInt16LE(at+32);
    // UTF-8 flag or plain ASCII; other names (old CP437 tools) stay readable.
    const name=raw.toString(flags&0x800?"utf8":"latin1").replaceAll("\\","/").normalize("NFC");
    if(name.startsWith("/")||/^[a-z]:/i.test(name)||name.split("/").includes("..")||/[\x00-\x1f]/.test(name))throw bad("Unzulässiger Dateiname in der ZIP-Datei");
    if(name.endsWith("/")||/(^|\/)(__MACOSX|\.)/.test(name))continue;
    if(flags&1)throw bad("Verschlüsselte ZIP-Dateien werden nicht unterstützt");
    if(plain>entryBytes||(total+=plain)>totalBytes)throw bad("Entpackte Dateien überschreiten die zulässige Größe");
    if(local+30>start||buffer.readUInt32LE(local)!==0x04034b50)throw bad("ZIP-Eintrag beschädigt");
    const from=local+30+buffer.readUInt16LE(local+26)+buffer.readUInt16LE(local+28);
    if(from+packed>start)throw bad("ZIP-Eintrag beschädigt");
    const body=buffer.subarray(from,from+packed);
    let data;
    try{data=method===0?Buffer.from(body):method===8?inflateRawSync(body,{maxOutputLength:Math.max(1,plain)}):null;}
    catch{throw bad("ZIP-Eintrag beschädigt");}
    if(!data)throw bad("Nicht unterstütztes ZIP-Kompressionsverfahren");
    if(data.length!==plain||crc32(data)!==crc)throw bad("ZIP-Eintrag beschädigt");
    if(files.has(name))throw bad("Doppelter Dateiname in der ZIP-Datei");
    files.set(name,data);
  }
  return files;
}
