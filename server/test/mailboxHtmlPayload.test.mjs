import test from "node:test";
import assert from "node:assert/strict";
import {splitMailboxHtml,outboundMailboxHtml} from "../utils/mailboxHtmlPayload.mjs";

test("Inlinebild über 500.000 Zeichen: vollständiger Attachment-Payload, kein Base64 im Core",()=>{
  const image="data:image/png;base64,"+Buffer.alloc(400_000,65).toString("base64");
  const html='<p>Vorher</p><img src="'+image+'" /><p>Nachher</p>';
  assert.ok(html.length>500_000);
  assert.equal(outboundMailboxHtml(html),html);
  const split=splitMailboxHtml(html);
  assert.equal(split.hasInlineImages,true);
  assert.equal(split.inlineHtml,html);
  assert.equal(split.safeHtml,"<p>Vorher</p><p>Nachher</p>");
});
test("Textlimit bleibt bestehen, mehrere Bilder werden separat gehalten",()=>{
  const html='<img alt="Bild" src="data:image/png;base64,AAA" />abc<img src="data:image/jpeg;base64,BBB" />';
  assert.deepEqual(splitMailboxHtml(html,2),{safeHtml:"ab",hasInlineImages:true,inlineHtml:html});
  assert.deepEqual(splitMailboxHtml("abcd",2),{safeHtml:"ab",hasInlineImages:false,inlineHtml:null});
  assert.equal(outboundMailboxHtml("abcd",2),"ab");
});
