import test from "node:test";
import assert from "node:assert/strict";
import {projectOperationalResources} from "../services/operationalResourceProjection.mjs";
import {createOperationalResourceCommands} from "../services/operationalResourceCommands.mjs";
test("resource projection preserves combined availability, locations, clones and group maps",()=>{
  const view=projectOperationalResources([{unit_id:"U",unit_label:"Pumpe",organization_label:"FF",crew:2,clone_of:"source",
    effective_available:false,unit_available:false,group_available:false,unavailable_until:"2026-12-04T13:00:00Z",
    group_unavailable_until:"2026-12-04T14:00:00Z",latitude:46.6,longitude:14.3,position_source:"gps"}],
  [{organization_label:"FF",available:false,unavailable_until:"2026-12-04T14:00:00Z",alerted:true}]);
  assert.deepEqual(view.vehicles[0],{id:"U",label:"Pumpe",ort:"FF",mannschaft:2,available:false,groupAvailable:false,
    unavailableUntil:"2026-12-04T14:00:00.000Z",cloneOf:"source",isClone:true,clone:"clone",latitude:46.6,longitude:14.3,source:"gps"});
  assert.deepEqual(view.availability,{FF:{available:false,until:"2026-12-04T14:00:00.000Z"}});
  assert.deepEqual(view.alerted,{FF:true});
});
test("resource commands verify scope and transform legacy request values",async()=>{
  const scope={id:"workspace",generation:null},actor={id:1,label:"CI"},calls=[];
  const domain={atomic:async(options,fn)=>{assert.deepEqual(options,{scope,board:true});return fn({resources:{
    setUnitAvailability:async args=>calls.push(args),recordPosition:async args=>calls.push(args),
  }});}};
  const service=createOperationalResourceCommands({domain,clock:()=>Date.parse("2026-12-04T12:00:00Z")});
  await service.unitAvailability({scope,actor,unitId:"U",payload:{available:false,reason:" Wartung ",until:"2026-12-04T13:00:00Z"}});
  assert.equal(calls[0].reason,"Wartung");
  for(const reason of [undefined,"","  "]){
    await assert.rejects(service.unitAvailability({scope,actor,unitId:"U",payload:{available:false,reason}}),{status:400});
    await assert.rejects(service.groupAvailability({scope,actor,organization:"FF",payload:{available:false,reason}}),{status:400});
  }
  assert.equal(calls.length,1);
  assert.equal(calls[0].until,"2026-12-04T13:00:00.000Z");
  await service.position({scope,actor,unitId:"U",clear:true});
  assert.equal(calls[1].lat,null);assert.equal(calls[1].lon,null);
  await assert.rejects(service.position({scope,actor,unitId:"U",payload:{lat:null,lng:14.3}}),{status:400});
});
