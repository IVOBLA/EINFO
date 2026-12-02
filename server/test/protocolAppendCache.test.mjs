import test from "node:test";
import assert from "node:assert/strict";
import {appendProtocolCache} from "../utils/protocolAppendCache.mjs";
test("Append reuses the saved prefix and isolates the new entry from downstream mutations",()=>{
  const existing=[{nr:1,history:[{action:"create"}]}],payload={nr:2,history:[{action:"create"}]};
  const a=appendProtocolCache(existing,null,[...existing,payload]);
  assert.deepEqual(JSON.parse(a.text),a.items);
  payload.history.push({action:"update"});
  assert.equal(a.items[1].history.length,1);
  const b=appendProtocolCache(a.items,a.text,[...a.items,{nr:3}]);
  assert.deepEqual(JSON.parse(b.text),b.items);
  assert.throws(()=>appendProtocolCache(a.items,a.text,[{nr:1},a.items[1],{nr:3}]));
  assert.equal(appendProtocolCache([],null,[{nr:1}]).text,'[{"nr":1}]');
});
