import test from "node:test";
import assert from "node:assert/strict";
import {assertUnitCatalogChange} from "../services/unitCatalogSafety.mjs";
import {authorizedWmsRequest,deriveWmsToken,readWmsUnitTemplates} from "../utils/wmsCatalogClient.mjs";

test("vehicle ID removal does not orphan present or past assignments, clones or manual positions",()=>{
  const v={id:"v-1",label:"TLF",ort:"FF",mannschaft:6};
  for(const cards of [[{assignedVehicles:["v-1"]}],[{everVehicles:["TLF"]}],[{everVehicleLabels:{"v-1":"TLF"}}]]){
    const board={columns:{neu:{items:cards}}};
    assert.throws(()=>assertUnitCatalogChange([v],[],board,[],{}),{status:409});
  }
  assert.throws(()=>assertUnitCatalogChange([v],[],null,[{id:"clone",cloneOf:"v-1"}],{}),{status:409});
  assert.throws(()=>assertUnitCatalogChange([v],[],null,[],{"v-1":{lat:1}}),{status:409});
  assert.throws(()=>assertUnitCatalogChange([],[v],null,[{id:"V-1"}],{}),{status:409});
  assert.doesNotThrow(()=>assertUnitCatalogChange([v],[],null,[],{}));
  assert.doesNotThrow(()=>assertUnitCatalogChange([v],[{...v,mannschaft:7}],null,[],{}));
});

test("WMS uses the scoped loopback catalog token, fails closed on outage and redirects",async()=>{
  const token=deriveWmsToken("private");
  const req={headers:{"x-einfo-wms-token":token},socket:{remoteAddress:"127.0.0.1"}};
  assert.equal(authorizedWmsRequest(req,token),true);
  assert.equal(authorizedWmsRequest({...req,socket:{remoteAddress:"192.0.2.1"}},token),false);
  assert.equal(authorizedWmsRequest(req,"wrong"),false);
  const rows=[{id:"a"}];
  assert.deepEqual(await readWmsUnitTemplates({env:{EINFO_DB_CONFIG_PASSWORD:"private",PORT:"9090"},fetchImpl:async(url,options)=>{
    assert.equal(url,"http://127.0.0.1:9090/api/internal/wms-unit-templates");
    assert.equal(options.headers["x-einfo-wms-token"],token);
    assert.equal(options.redirect,"error");
    return {ok:true,json:async()=>rows};
  }}),rows);
  await assert.rejects(readWmsUnitTemplates({env:{EINFO_WMS_CATALOG_TOKEN:token},fetchImpl:async()=>({ok:false})}),/nicht verfügbar/);
});
