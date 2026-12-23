import {readFileSync} from "node:fs";
import {describe,it,expect} from "vitest";

// Der Workspace installiert über die Lockdatei im Hauptordner. Die eigene Lockdatei des Chatbots wird dabei
// nicht geprüft; veraltet sie, scheitert eine eigenständige Installation mit "npm ci" (Codex #865).
describe("chatbot/package-lock.json",()=>{
  it("passt zu package.json",()=>{
    const read=name=>JSON.parse(readFileSync(new URL("../"+name,import.meta.url),"utf8"));
    const manifest=read("package.json"),locked=read("package-lock.json").packages[""];
    for(const group of ["dependencies","devDependencies"])expect(locked[group]).toEqual(manifest[group]);
  });
});
