import {test} from "node:test";
import assert from "node:assert/strict";
import {identifyWeatherAlerts,weatherAlertRevision} from "../services/weather/weatherAlertIdentity.js";
import {createWeatherAlertService} from "../services/weather/weatherAlertService.mjs";
const w={key:"first",type:1,level:2,start:"2026-12-10T12:00Z",end:"2026-12-11T12:00Z",gemeinden:["B","A"],text:"Sturm"};
test("stable revision across repeated fetches, provider IDs and municipality order",()=>{
  assert.equal(weatherAlertRevision(w),weatherAlertRevision({...w,key:"changed",updatedAt:"now",gemeinden:["A","B","A"]}));
  for(const changed of [{level:1},{start:"2026-12-10T13:00Z"},{end:"2026-12-12T12:00Z"},{gemeinden:["B"]},{text:"Neuer Text"}])
    assert.notEqual(weatherAlertRevision(w),weatherAlertRevision({...w,...changed}));
  assert.equal(identifyWeatherAlerts([w,{...w,key:"new"}]).length,1);
});
test("read status is user-specific and stale revisions cannot act on newer alerts",async()=>{
  let source=[w],sound=true;
  const rows=new Map();
  const repo={
    receipts:async(user,revs)=>revs.flatMap(r=>rows.get(user+r)||[]),
    record:async(user,selected,{read})=>selected.flatMap(({revision})=>{
      const key=user+revision,row=rows.get(key)||{revision};
      if(read)row.read_at=new Date();
      else if(row.read_at||row.sounded_at)return [];
      else row.sounded_at=new Date();
      rows.set(key,row);return [revision];
    })
  };
  const svc=createWeatherAlertService({repository:repo,readAlerts:async()=>({enabled:true,sound,warnings:source})});
  const [alert]=(await svc.list("user")).warnings;
  assert.equal((await svc.list("user")).unreadCount,1);
  assert.deepEqual(await svc.mark("user",[alert.revision],{read:false}),[alert.revision]);
  assert.deepEqual(await svc.mark("user",[alert.revision],{read:false}),[]);
  await svc.mark("user",[alert.revision],{read:true});
  assert.equal((await svc.list("user")).unreadCount,0);
  assert.equal((await svc.list("other")).unreadCount,1);
  source=[{...w,level:3}];
  assert.deepEqual(await svc.mark("user",[alert.revision],{read:true}),[]);
  assert.equal((await svc.list("user")).unreadCount,1);
  sound=false;
  assert.deepEqual(await svc.mark("user",[(await svc.list("user")).warnings[0].revision],{read:false}),[]);
  source=[];
  assert.equal((await svc.list("user")).warnings.length,0);
});
