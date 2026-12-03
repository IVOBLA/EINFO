import test from "node:test";
import assert from "node:assert/strict";
import {journalPeriod} from "../utils/journalPeriod.mjs";
test("Zeitraum stammt aus allen tatsächlichen Journalzeilen, nicht aus Reihenfolge oder Dateiänderung",()=>{
  assert.deepEqual(journalPeriod("ZEITPUNKT;INFORMATION\r\n03.12.2026, 12:00:00;\"Text\r\nzweite Zeile\"\r\n01.12.2026, 08:10:11;Alt\r\n02.12.2026, 11:20:00;Mitte\r\n"),
    {status:"complete",from:"01.12.2026 08:10:11",to:"03.12.2026 12:00:00",entryCount:3});
  assert.deepEqual(journalPeriod("GZ;DATUM;UHRZEIT\r\n5;03.12.2026;10:00:00\r\n6;;\r\n7;31.02.2026;07:00:00\r\n"),
    {status:"partial",from:"03.12.2026 10:00:00",to:"03.12.2026 10:00:00",entryCount:3});
  assert.deepEqual(journalPeriod("timestamp;user\r\n2026-07-01T22:10:01Z;S3\r\n"),
    {status:"complete",from:"02.07.2026 00:10:01",to:"02.07.2026 00:10:01",entryCount:1});
  assert.deepEqual(journalPeriod("LFD. NR.;DATUM;UHRZEIT\r\n"),{status:"empty",entryCount:0});
  assert.equal(journalPeriod("GZ;DATUM;UHRZEIT\r\n1;;\r\n").status,"unknown");
});
