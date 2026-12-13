import test from "node:test";
import assert from "node:assert/strict";
import {contactRows,contactStatus,filterContactRows} from "../src/utils/s6ContactOverview.mjs";
test("S6 distinguishes missing, incomplete, present, masked and deleted contacts",()=>{
 assert.equal(contactStatus(null),"missing");
 assert.equal(contactStatus({name:"Max"}),"incomplete");
 assert.equal(contactStatus({name:"Max",channel:{value:"123"}}),"present");
 assert.equal(contactStatus({name:"Max",channelHidden:true}),"hidden");
 assert.equal(contactStatus({name:"Max",contactMissing:true}),"stale");
});
test("S6 lists all nonarchived kinds and states, independently of board display filters",()=>{
 const board={columns:{neu:{items:[{id:1,content:"Keller",cardKind:"incident"}]},"in-bearbeitung":{items:[{id:2,content:"Abschnitt",cardKind:"section",responsible:{name:"Max"}}]},erledigt:{items:[{id:3,cardKind:"area",responsible:{name:"Eva",channelHidden:true}},{id:4,archivedAt:"2026"}]}}};
 const rows=contactRows(board);
 assert.deepEqual(rows.map(x=>[x.kind,x.status]),[["Einsatzstelle","missing"],["Abschnitt","incomplete"],["Freier Bereich","hidden"]]);
 assert.deepEqual(filterContactRows(rows,"open","").map(x=>x.card.id),[1,2]);
 assert.deepEqual(filterContactRows(rows,"complete","eva").map(x=>x.card.id),[3]);
 assert.equal(filterContactRows(rows,"missing","max").length,0);
});
