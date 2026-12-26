import {test} from "node:test";
import assert from "node:assert/strict";
import {VIEWPORT, DEVICE_SCALE, BEFORE_ACTION_MS, AFTER_ACTION_MS, AFTER_EXPLANATION_MS, MIN_STEP_MS, SPEECH_WPM, stepHold, captionCues} from "./pacing.mjs";

test("fixed capture geometry and deliberately calm actions", () => {
  assert.deepEqual(VIEWPORT, {width:1920,height:1080});
  assert.equal(DEVICE_SCALE, 1);
  assert.ok(MIN_STEP_MS >= 2500 && AFTER_EXPLANATION_MS >= 650);
  assert.ok(BEFORE_ACTION_MS >= 650 && AFTER_ACTION_MS >= 900);
  assert.ok(SPEECH_WPM <= 105);
});
test("no next action until narration and reading pause are complete", () => {
  for (const [speech, action] of [[2000,1000],[6000,1000],[1000,12000],[28000,5000]]) {
    const hold = stepHold(speech, action);
    assert.ok(hold >= AFTER_EXPLANATION_MS);
    assert.ok(action + hold >= MIN_STEP_MS);
    assert.ok(action + hold >= speech + AFTER_EXPLANATION_MS);
  }
  assert.equal(stepHold(1000, 1000, 20000), 20000);
});
test("captions are consecutive, short and retain all text", () => {
  const text = "Kontrollieren Sie vor dem Speichern die Empfänger. Die Meldestelle muss den tatsächlichen Versand getrennt sicherstellen.";
  const cues = captionCues(text, 500, 14000);
  assert.equal(cues.map(c=>c.text).join(" "),text);
  assert.equal(cues[0].start,500);
  assert.equal(cues.at(-1).end,14000);
  cues.forEach((c,i)=>{
    assert.ok(c.text.length<=76 && c.end>c.start);
    if(i) assert.equal(c.start,cues[i-1].end);
  });
});
test("speech estimate matches the production voice (same table and target rate as speech.py)", async () => {
  const {spokenText, syllables, estimatedSpeechMs, sentences, TARGET_SPS, TYPE_DELAY_MS} = await import("./pacing.mjs");
  assert.equal(spokenText("z. B. S2 – Lage, LtStb"), "zum Beispiel Ess zwei, Lage, Leiter des Stabes");
  assert.equal(spokenText("Im Stab hakt S1 das Häkchen an, danach die Stabsstelle."), "Im Staab hakt Ess eins das Hähkchen an, danach die Staabsstelle.");
  assert.deepEqual(sentences("Die Meldung enthält z. B. einen Auftrag. Anschließend speichern."), ["Die Meldung enthält z. B. einen Auftrag.", "Anschließend speichern."]);
  assert.equal(syllables("Anschließend speichern"), 5);
  const ms = estimatedSpeechMs("Anschließend speichern. Anschließend speichern.");
  assert.equal(ms, Math.round(1000 * (0.7 + 2 * 5 / TARGET_SPS + 0.8)));
  assert.ok(TYPE_DELAY_MS >= 80 && TYPE_DELAY_MS <= 120);
});

test("Unterrichtstakt: erst erklären, dann zeigen, am Ende nicht nachlaufen", async () => {
  const {erklaerungVorab, ruhig, RUHIG_VOR_MS, RUHIG_NACH_MS} = await import("./pacing.mjs");
  assert.ok(RUHIG_VOR_MS > BEFORE_ACTION_MS && RUHIG_NACH_MS > AFTER_ACTION_MS);
  assert.equal(erklaerungVorab(2000), 700);
  assert.equal(erklaerungVorab(10000), 1800);
  assert.equal(erklaerungVorab(30000), 2800);
  assert.ok(ruhig(4000, 10000) && !ruhig(6000, 10000) && !ruhig(1, 0) && !ruhig(500, 4000));
});
