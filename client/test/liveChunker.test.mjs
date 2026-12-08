import test from "node:test";
import assert from "node:assert/strict";
import { createSegmenter, startLiveChunker } from "../src/utils/liveChunker.js";

const RATE = 1000; // 1 Frame = 100 Samples = 100 ms
const frame = (amp) => new Float32Array(100).fill(amp);

test("Segmenter: Schnitt nach Sprechpause, Stille allein ergibt keinen Block", () => {
  const seg = createSegmenter({ rate: RATE, silenceMs: 300, maxSeconds: 10, preRollMs: 200 });
  for (let i = 0; i < 20; i++) assert.deepEqual(seg.push(frame(0)), []); // nur Stille
  for (let i = 0; i < 5; i++) assert.deepEqual(seg.push(frame(0.5)), []);
  assert.deepEqual(seg.push(frame(0)), []);
  assert.deepEqual(seg.push(frame(0)), []);
  const out = seg.push(frame(0)); // 300 ms Pause -> Block
  assert.equal(out.length, 1);
  // Vorlauf (200 ms) + 500 ms Sprache + 300 ms Pause
  assert.equal(out[0].length, 1000);
  assert.deepEqual(seg.flush(), []);
});

test("Segmenter: Zwangsschnitt bei maxSeconds und Rest beim Beenden", () => {
  const seg = createSegmenter({ rate: RATE, silenceMs: 300, maxSeconds: 1, preRollMs: 0 });
  let blocks = [];
  for (let i = 0; i < 15; i++) blocks = blocks.concat(seg.push(frame(0.5)));
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].length, 1000);
  const rest = seg.flush();
  assert.equal(rest.length, 1);
  assert.equal(rest[0].length, 500);
});
 
test("Live-Chunker: Stopp während blockiertem AudioContext.resume verhindert Audioaufbau",async()=>{
  const original=globalThis.window;
  let resume,closed=0,graph=0;
  globalThis.window={AudioContext:class{
    state="suspended";
    resume(){ return new Promise(r=>{resume=r;}); }
    close(){ closed++;return Promise.resolve(); }
    createMediaStreamSource(){graph++;throw Error("Kein Audioaufbau nach Abbruch");}
  }};
  const controller=new AbortController();
  try{
    const starting=startLiveChunker({}, {onChunk:()=>assert.fail("Kein Upload"),signal:controller.signal});
    assert.equal(typeof resume,"function");
    controller.abort();
    assert.equal(await starting,null);
    assert.equal(closed,1);
    resume();
    await Promise.resolve();
    assert.equal(graph,0);
  }finally{if(original===undefined)delete globalThis.window;else globalThis.window=original;}
});
