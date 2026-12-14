import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {test,expect} from '@playwright/test';
import net from 'node:net';
import {BASE_URL} from '../support/helpers.mjs';
import {user} from '../support/credentials.mjs';
import {VIEWPORT, DEVICE_SCALE, BEFORE_ACTION_MS, AFTER_ACTION_MS, AFTER_EXPLANATION_MS, MIN_STEP_MS, TYPE_DELAY_MS, wait, estimatedSpeechMs} from '../video-hilfe/pacing.mjs';
import {performance} from 'node:perf_hooks';
const ROOT=path.resolve('test-results/meldewege'), base=BASE_URL;
let b;
const contexts=[];
async function role(r){
 const context=await b.newContext({baseURL:base,viewport:VIEWPORT,locale:'de-AT',timezoneId:'Europe/Vienna',deviceScaleFactor:DEVICE_SCALE});
 await context.route(url=>url.origin!==base,route=>route.abort());await context.route('**/api/tileproxy/**',r=>r.abort());
 const u=user(r);const res=await context.request.post('/api/user/login',{data:{username:u.username,password:u.password}});if(!res.ok())throw Error('login '+r+' '+res.status());
 const page=await context.newPage();await page.addInitScript(role=>{
 document.addEventListener('DOMContentLoaded',()=>{
 const label=document.createElement('div');label.textContent='ESAS · ÜBUNG – fiktive Daten · '+role;Object.assign(label.style,{position:'fixed',bottom:'8px',left:'8px',zIndex:'2147483646',background:'#10243a',color:'white',padding:'8px 12px',borderRadius:'4px',font:'bold 18px sans-serif',pointerEvents:'none'});document.body.append(label)
 });window.addEventListener('pointermove',e=>{let m=document.querySelector('#video-help-pointer');if(!m){m=document.createElement('div');m.id='video-help-pointer';Object.assign(m.style,{position:'fixed',zIndex:'2147483647',width:'30px',height:'30px',border:'3px solid #d73535',borderRadius:'50%',pointerEvents:'none',transform:'translate(-50%,-50%)'});document.documentElement.append(m)}m.style.left=e.clientX+'px';m.style.top=e.clientY+'px'},true)
 },r);
 page.on('dialog',d=>d.accept().catch(()=>{})); // native browser print confirmation on isolated fixture only
 contexts.push(context);return {context,page,api:context.request,role:r};
}
async function close(s){await s.page.goto('/#/protokoll').catch(()=>{});await s.api.post('/api/user/logout').catch(()=>{});await s.context.close().catch(()=>{})}
async function click(l){await l.scrollIntoViewIfNeeded();await l.hover();await wait(BEFORE_ACTION_MS);await l.click();await wait(AFTER_ACTION_MS)}
async function fill(l,v){await l.scrollIntoViewIfNeeded();await l.hover();await wait(BEFORE_ACTION_MS);await l.fill(v);await wait(AFTER_ACTION_MS)}
async function check(l){await l.scrollIntoViewIfNeeded();await l.hover();await wait(BEFORE_ACTION_MS);await l.check();await wait(AFTER_ACTION_MS)}
const byText=(p,s)=>p.getByRole('button',{name:s,exact:true});
async function open(s,n){await s.page.goto('/#/protokoll');await expect(s.page.getByRole('button',{name:'+ Eintrag anlegen'})).toBeVisible({timeout:15000});await s.page.goto('/#/protokoll/edit/'+n);await expect(s.page.getByText('Protokoll – Bearbeiten',{exact:false})).toBeVisible();await wait(650)}
async function list(s){const r=await s.api.get('/api/protocol');if(!r.ok())throw Error('list '+r.status());const d=await r.json();return Array.isArray(d)?d:d.items||d.entries||[]}
async function entry(s,n){const r=await s.api.get('/api/protocol/'+n);if(!r.ok())throw Error('entry '+n+' '+r.status());return (await r.json()).item}
let cues=[],folder,silent=false;
// Nach der zuletzt aufgezeichneten Szene folgt im Schnitt die benannte Personenanimation (person_scenes.ROUTES).
function after(name){if(silent)return;if(!cues.length)throw Error('Animation ohne vorherige Szene: '+name);const c=cues.at(-1);c.after=[...(c.after?[].concat(c.after):[]),name]}
// Vorbereitende Bedienung, die zu einem anderen Film gehört: echt ausgeführt, aber nicht aufgezeichnet.
async function unrecorded(fn){silent=true;try{await fn()}finally{silent=false}}
async function step(s,speech,action){
 if(silent){await action();return}
 const dir=path.join(folder,String(cues.length).padStart(2,'0'));await fs.mkdir(dir,{recursive:true});
 const page=s.page;await page.evaluate(()=>document.getElementById('recording-title-tooltip')?.remove());const startUrl=page.url();let i=0;const cdp=await s.context.newCDPSession(page);const pending=[];
 const frameTimes=[];const start=performance.now();
 cdp.on('Page.screencastFrame',e=>{
  const idx=i++;
  frameTimes.push(Math.round(performance.now()-start));
  pending.push(fs.writeFile(path.join(dir,String(idx).padStart(5,'0')+'.jpg'),Buffer.from(e.data,'base64')));
  cdp.send('Page.screencastFrameAck',{sessionId:e.sessionId}).catch(()=>{})
 });
 await cdp.send('Page.startScreencast',{format:'jpeg',quality:92,maxWidth:VIEWPORT.width,maxHeight:VIEWPORT.height,everyNthFrame:1});
 try{await wait(BEFORE_ACTION_MS);await action();await wait(AFTER_ACTION_MS)}
 finally{await cdp.send('Page.stopScreencast').catch(()=>{});await Promise.all(pending);await cdp.detach().catch(()=>{})}
 frameTimes.push(Math.round(performance.now()-start));
 await page.screenshot({path:path.join(dir,String(i++).padStart(5,'0')+'.jpg'),type:'jpeg',quality:95});
 // CDP emits changed frames, not a constant frame rate. Preserve wall-clock
 // timing and the final still, so no renderer may speed up clicks or remove pauses.
 // Gleiche Sprechdauer wie die Piper-Stimme im fertigen Film (speech.py/aussprache.json).
 const speechMs=estimatedSpeechMs(speech);
 const durationMs=Math.max(MIN_STEP_MS,frameTimes.at(-1)+AFTER_EXPLANATION_MS,speechMs+AFTER_EXPLANATION_MS);
 cues.push({speech,dir:path.relative(ROOT,dir),frames:i,frameTimes,durationMs,viewport:VIEWPORT,role:s.role,startUrl,endUrl:page.url()});
 console.log('STEP',path.basename(folder),cues.length,i,speech.slice(0,55));
}
const RECIPIENTS={MS:['LtStb','S2','S4'],S2:['LtStb']};
async function create(s,isOut,tag){const rec=RECIPIENTS[s.role];
 const p=s.page;const inField=p.locator('textarea[name="information"]');const msg='ÜBUNG '+tag+': '+(isOut?'Materialtransport zum Bereitstellungsraum anfordern.':'Wasserstand steigt, Sandsäcke werden benötigt.');
 await p.goto('/#/protokoll');await expect(byText(p,'+ Eintrag anlegen')).toBeEnabled({timeout:20000});
 await step(s, isOut?'Ein Ausgang entsteht immer bei einer Stabsstelle. Hier erfasst S2 ihre Meldung an eine externe Stelle als Ausgang. Mit Eintrag anlegen öffnet sie ein neues Formular und wählt beim Typ Info und bei der Richtung Ausgang.':'Die Meldestelle erfasst eine von außerhalb erhaltene Meldung als Eingang. Mit Eintrag anlegen öffnet sie ein neues Formular und wählt beim Typ Info und bei der Richtung Eingang.',async()=>{await click(byText(p,'+ Eintrag anlegen'));await expect(byText(p,'Speichern')).toBeEnabled({timeout:20000});await check(p.locator('input[name="infoTyp"][value="Information"]'));await check(p.locator('input[name="richtung"][value="'+(isOut?'aus':'ein')+'"]'));});
 await step(s,isOut?'Im Feld Von trägt S2 sich als Absender ein. Den Kanal lässt S2 leer; ihn ergänzt die Meldestelle bei der Übermittlung. Unter Information oder Auftrag halten Sie die Nachricht vollständig und eindeutig fest. Prüfen Sie Datum und Uhrzeit.':'Im Feld Von geben Sie die meldende Stelle an. Im Feld Kanal steht, wie die Meldung übermittelt wurde, zum Beispiel Funk oder Telefon. Unter Information oder Auftrag halten Sie die Nachricht vollständig und eindeutig fest. Prüfen Sie Datum und Uhrzeit, denn diese Angaben machen den Meldeverlauf später nachvollziehbar.',async()=>{await fill(p.locator('input[name="anvonName"]'),isOut?'S2':'FF Musterort');if(!isOut)await fill(p.locator('input[name="kanalNr"]'),'Funk');await fill((await inField.count())?inField:p.locator('[contenteditable="true"]').first(),msg)});
 await step(s,isOut?'Bei einem Ausgang ist der externe Empfänger ein Pflichtfeld, im Beispiel der Bauhof Musterort. Unter Ergeht an markiert S2 den Leiter des Stabes. Weitere betroffene Sachgebiete ergänzt ausschließlich der Leiter. Die internen Empfänger ersetzen nicht die externe Übermittlung.':'Unter Ergeht an markieren Sie immer den Leiter des Stabes. Je nach Vereinbarung wählt die Meldestelle S2 und S4 vor oder der Leiter legt die weiteren Empfänger selbst fest. Er kontrolliert die Zuordnung und passt sie bei Bedarf an.',async()=>{for(const r of rec) await check(p.locator('input[name="ergehtAn"][value="'+r+'"]'));if(isOut)await fill(p.locator('input[name="ergehtAnText"]'),'Bauhof Musterort')});
 let nr;
 await step(s,'Mit Speichern wird die Meldung im Geschäftsbuch erfasst. ESAS vergibt die laufende Protokollnummer. Sie müssen diese nicht selbst eingeben. Kontrollieren Sie danach die Meldungsübersicht: Der gespeicherte Text muss dort mit der neuen Nummer erscheinen.',async()=>{const post=p.waitForResponse(r=>r.url().endsWith('/api/protocol')&&r.request().method()==='POST');await click(byText(p,'Speichern'));const r=await post;const j=await r.json();if(!r.ok())throw Error('save '+r.status()+' '+JSON.stringify(j));nr=j.nr;await expect(p).toHaveURL(/#\/protokoll\/?$/);if(!nr){const x=(await list(s)).find(x=>x.information===msg);nr=x?.nr};if(!nr)throw Error('no nr');await expect(p.getByText(msg,{exact:false}).first()).toBeVisible({timeout:15000})});
 return nr;
}
// Telefonate und direkte Abklärungen (z. B. Funk) einer Stabsstelle mit Stellen außerhalb des Stabes erfasst die
// Stabsstelle selbst als Eingang. Der Server vermerkt "Durch <Rolle> direkt kommuniziert"; keine LtStb-Bestätigung.
async function staffIncoming(s){const p=s.page;const msg='ÜBUNG 04: Telefonat mit dem Bauhof Musterort – Material steht ab 14 Uhr bereit.';let nr;
 await p.goto('/#/protokoll');await expect(byText(p,'+ Eintrag anlegen')).toBeEnabled({timeout:20000});
 await step(s,'Wichtig: Alle Telefonate und direkten Abklärungen, zum Beispiel über Funk, die eine Stabsstelle mit Stellen außerhalb des Stabes führt, erfasst die Stabsstelle selbst als Eingang in ESAS. Das gilt für alle Stabsstellen außer dem Leiter des Stabes und der Meldestelle.',async()=>{await click(byText(p,'+ Eintrag anlegen'));await expect(byText(p,'Speichern')).toBeEnabled({timeout:20000});await check(p.locator('input[name="infoTyp"][value="Information"]'));await check(p.locator('input[name="richtung"][value="ein"]'))});
 await step(s,'S2 trägt die Gegenstelle im Feld Von ein und im Feld Kanal den Weg des Gesprächs, hier Telefon. Das Ergebnis hält S2 unter Information fest. Unter Ergeht an markiert S2 den Leiter des Stabes. Bei diesem Eingang setzt die Stabsstelle den Kanal selbst. Dann speichert S2.',async()=>{
  await fill(p.locator('input[name="anvonName"]'),'Bauhof Musterort');await fill(p.locator('input[name="kanalNr"]'),'Telefon');await fill(p.locator('textarea[name="information"]'),msg);await check(p.locator('input[name="ergehtAn"][value="LtStb"]'));
  const post=p.waitForResponse(r=>r.url().endsWith('/api/protocol')&&r.request().method()==='POST');await click(byText(p,'Speichern'));const r=await post;const j=await r.json();if(!r.ok())throw Error('save '+r.status()+' '+JSON.stringify(j));nr=j.nr;await expect(p).toHaveURL(/#\/protokoll\/?$/);
  if(!nr)nr=(await list(s)).find(x=>x.information===msg)?.nr;if(!nr)throw Error('no nr');
  const x=await entry(s,nr);if(x.directCommunication?.role!=='S2'||x.directCommunication?.via!=='eingang')throw Error('direkt kommuniziert fehlt '+JSON.stringify(x.directCommunication));if(x.uebermittlungsart?.kanalNr!=='Telefon')throw Error('Kanal von S2 fehlt '+JSON.stringify(x.uebermittlungsart))});
 await open(s,nr);
 await step(s,'Unten im Formular steht Durch S2 direkt kommuniziert mit Datum und Uhrzeit. Eine Bestätigung durch den Leiter des Stabes ist hier nicht nötig, genauso wie bei einer direkt aus dem Postfach versendeten E-Mail.',async()=>{
  const t=p.getByText(/Durch S2 direkt kommuniziert/).first();await expect(t).toBeVisible({timeout:15000});await t.scrollIntoViewIfNeeded();
  const b=await t.boundingBox();await p.mouse.move(b.x+b.width+60,b.y+b.height/2,{steps:12});
  // Der kleine Vermerk wird für die Aufnahme zusätzlich groß eingeblendet (wörtlich aus der Oberfläche, wie bei captureTooltip).
  await t.evaluate(el=>{const box=document.createElement('div');box.id='recording-title-tooltip';box.textContent=el.textContent;
   Object.assign(box.style,{position:'fixed',left:'50%',bottom:'52px',transform:'translateX(-50%)',zIndex:'2147483645',padding:'12px 18px',background:'#fff',color:'#047857',border:'2px solid #047857',borderRadius:'4px',font:'bold 22px sans-serif',pointerEvents:'none'});
   el.style.outline='3px solid #047857';el.style.outlineOffset='3px';document.body.append(box)});
  await wait(4000)});
}
async function single(s,n){await open(s,n);const p=s.page;
 await step(s,s.role==='MS'?'Die Meldestelle druckt den gespeicherten Eingang mit Drucken, eine Kopie, einmal aus. Diesen Ausdruck legt sie dem Leiter des Stabes zur Kontrolle vor.':'Die Stabsstelle druckt die Meldung mit Drucken, eine Kopie, am Drucker aus. Der Ausdruck wird dem Leiter des Stabes zur Abzeichnung vorgelegt.',async()=>{const print=byText(p,'Drucken (1 Kopie)');await expect(print).toBeEnabled();await print.hover();await wait(800);const printed=p.waitForResponse(r=>r.url().endsWith('/print-single')&&r.request().method()==='POST');await print.click();const r=await printed;expect(r.ok(),await r.text()).toBe(true);await wait(1000)});await p.goto('/#/protokoll')
}
// Papierweg: Der Leiter des Stabes kontrolliert die vorgelegte Meldung tatsächlich in ESAS.
async function leaderControl(s,n,isOut){await open(s,n);const p=s.page;
 await step(s,'Der Leiter des Stabes öffnet die vorgelegte Meldung in ESAS und kontrolliert Ergeht an. Er ergänzt S3 als weiteres zuständiges Sachgebiet und speichert. '+(isOut?'Den Ausdruck zeichnet er ab. ':'')+'Eine inhaltliche Ergänzung vermerkt er handschriftlich am Ausdruck: Rückmeldung bis 14 Uhr.',async()=>{
  await expect(byText(p,'Speichern')).toBeEnabled({timeout:15000});
  await expect(p.locator('input[name="ergehtAn"][value="LtStb"]')).toBeChecked();
  await check(p.locator('input[name="ergehtAn"][value="S3"]'));
  const put=p.waitForResponse(r=>/\/api\/protocol\/\d+$/.test(r.url())&&r.request().method()==='PUT');await click(byText(p,'Speichern'));const r=await put;if(!r.ok())throw Error('leader '+r.status()+' '+await r.text());
  await expect(p).toHaveURL(/#\/protokoll\/?$/);const x=await entry(s,n);if(!x.ergehtAn?.includes('S3'))throw Error('S3 fehlt');
 });
}
// Die Meldestelle arbeitet die handschriftliche Ergänzung des Leiters ein; der Einzeldruck sperrt das nicht.
async function incorporate(s,n,speech,addRecipient=null,channel=null){await open(s,n);const p=s.page;
 await step(s,speech,async()=>{
  if(channel)await fill(p.locator('input[name="kanalNr"]'),channel);
  if(addRecipient)await check(p.locator('input[name="ergehtAn"][value="'+addRecipient+'"]'));
  const area=p.locator('textarea[name="information"]');const field=(await area.count())?area:p.locator('[contenteditable="true"]').first();
  const now=(await area.count())?await field.inputValue():(await field.innerText()).trim();
  await fill(field,now+' Rückmeldung an den Leiter bis 14:00 Uhr.');
  const put=p.waitForResponse(r=>/\/api\/protocol\/\d+$/.test(r.url())&&r.request().method()==='PUT');await click(byText(p,'Speichern'));const r=await put;if(!r.ok())throw Error('incorporate '+r.status()+' '+await r.text());
  await expect(p).toHaveURL(/#\/protokoll\/?$/);const x=await entry(s,n);if(!String(x.information).includes('Rückmeldung an den Leiter bis 14:00 Uhr.'))throw Error('Ergänzung fehlt');if(addRecipient&&!x.ergehtAn?.includes(addRecipient))throw Error('Empfänger fehlt');if(channel&&x.uebermittlungsart?.kanalNr!==channel)throw Error('Kanal fehlt');
 });
}
async function completeChannel(s,n,speech){await open(s,n);const p=s.page;
 await step(s,speech,async()=>{
  const k=p.locator('input[name="kanalNr"]');await expect(k).toBeEditable({timeout:15000});await fill(k,'Telefon');
  await expect(p.locator('input[name="ergehtAn"][value="S2"]')).toBeDisabled();
  const put=p.waitForResponse(r=>/\/api\/protocol\/\d+$/.test(r.url())&&r.request().method()==='PUT');await click(byText(p,'Speichern'));const r=await put;if(!r.ok())throw Error('channel '+r.status()+' '+await r.text());
  await expect(p).toHaveURL(/#\/protokoll\/?$/);if((await entry(s,n)).uebermittlungsart?.kanalNr!=='Telefon')throw Error('Kanal fehlt');
 });
}
async function msSees(s,n,speech){const p=s.page;await p.goto('/#/protokoll');const row=overviewRow(p,n);
 await step(s,speech,async()=>{await expect(row).toBeVisible({timeout:15000});await row.scrollIntoViewIfNeeded();await row.hover();await wait(900)});
}
async function digital(s,n,isOut,withMeasure,add,closing=''){await open(s,n);const p=s.page;
 await step(s,'Der Leiter des Stabes öffnet die Meldung in ESAS, kontrolliert Inhalt und Ergeht an und ergänzt '+add+' als zuständiges Sachgebiet. '+(withMeasure?'Er ergänzt eine noch offene Maßnahme.':'Eine weitere Maßnahme ist nicht erforderlich.'),async()=>{await expect(byText(p,'Speichern')).toBeEnabled({timeout:15000});await expect(p.locator('input[name="ergehtAn"][value="LtStb"]')).toBeChecked();await check(p.locator('input[name="ergehtAn"][value="'+add+'"]'));if(withMeasure){await p.locator('input[name="m_massnahme_0"]').scrollIntoViewIfNeeded();await fill(p.locator('input[name="m_massnahme_0"]'),'Rückmeldung zum Material prüfen')}});
 await step(s,'Am Formularende wählt der berechtigte Leiter bestätigt und speichert. ESAS hält Rolle, Benutzer und Zeit fest. S3 darf nur bestätigen, wenn Leiter und Stellvertreter nicht angemeldet sind.'+(closing?' '+closing:''),async()=>{const cb=p.getByLabel('bestätigt:');await expect(cb).toBeEnabled({timeout:15000});await check(cb);await wait(450);await expect(cb).toBeChecked();const put=p.waitForResponse(r=>/\/api\/protocol\/\d+$/.test(r.url())&&r.request().method()==='PUT');await click(byText(p,'Speichern'));const r=await put;if(!r.ok())throw Error('confirm '+r.status());await expect(p).toHaveURL(/#\/protokoll\/?$/);const x=await entry(s,n);if(!x.otherRecipientConfirmation?.confirmed)throw Error('not confirmed')});
}
function overviewRow(p,n){
 return p.locator('tbody tr').filter({has:p.locator('td:nth-child(2)').getByText(new RegExp('^'+String(n)+'(?:/.*)?$'))});
}
// Browser-native title tooltips are not included in CDP page screencasts.
// Mirror the actual title verbatim in a recording-only callout, without changing application code.
async function captureTooltip(locator,expected){
 await locator.hover();await expect(locator).toHaveAttribute('title',expected);
 await locator.evaluate(el=>{
  const box=document.createElement('div');box.id='recording-title-tooltip';box.textContent=el.title;
  Object.assign(box.style,{position:'fixed',left:'50%',bottom:'52px',transform:'translateX(-50%)',zIndex:'2147483645',maxWidth:'760px',whiteSpace:'pre-wrap',padding:'12px 18px',background:'#fff',color:'#172033',border:'2px solid #53677d',borderRadius:'4px',font:'18px sans-serif',pointerEvents:'none'});
  document.body.append(box);
 });
 // Keep the callout in the final still so it remains visible throughout narration.
 // step() removes it before the next scene starts.
 await wait(5000)
}
async function overview(s,n,phase){
 const p=s.page;
 await p.goto('/#/protokoll');
 await expect(byText(p,'Alle')).toBeVisible({timeout:15000});
 if(phase==='done'){await click(byText(p,'Offen'));await expect(overviewRow(p,n)).toHaveCount(0);await step(s,'Im Filter Offen fehlen erledigte Meldungen. Wechseln Sie nun zu Alle, um auch abgeschlossene Einträge zu sehen.',async()=>{await click(byText(p,'Alle'));await expect(overviewRow(p,n)).toBeVisible()});}
 const row=overviewRow(p,n);
 await expect(row).toBeVisible({timeout:15000});
 const nr=row.locator('td').nth(1).locator('span');
 const status=await nr.getAttribute('title')||'';
 const classes=await row.getAttribute('class')||'';
 const highlighted=classes.includes('bg-yellow-50')||classes.includes('bg-red-50');
 if(phase==='new')await expect(row).toHaveClass(/bg-yellow-50/);
 if(phase==='changed-digital')await expect(row).toHaveClass(/bg-(yellow|red)-50/);
 const priority=classes.includes('bg-red-50');
 const colour=priority?'hellrot bei Priorität':'gelb';
 const prefix=highlighted?'Diese Meldung ist '+colour+' hinterlegt: Sie wurde von jemand anderem neu angelegt oder geändert und der aktuelle Stand wurde noch nicht geöffnet.':'Diese Zeile ist derzeit nicht farbig hinterlegt. Eigene Änderungen werden normalerweise nicht gelb markiert.';
 const count=(await row.locator('td').nth(2).innerText()).trim();
 let explanation='Die Spalte Druck zeigt '+count+' Ausdrucke. '+(phase==='new'?'Ein Ausdruck ist weder Bestätigung noch Erledigung. ':'');
 const singlePrinted=((await entry(s,n)).history||[]).some(h=>h?.action==='print_single_non_ms');
 if(count==='0'&&singlePrinted)explanation+='Die Spalte zählt nur die Ausdrucke für die Verteilung; der Einzeldruck zur Vorlage beim Leiter wird nicht mitgezählt. ';
 if(status.includes('Bestätigung ausstehend'))explanation+='Die graue Darstellung bedeutet, dass eine erforderliche Bestätigung noch aussteht. ';
 if(status.includes('Bestätigt durch')){const color=status.includes('Offene Aufgaben')?'red':'emerald';await expect(nr).toHaveClass(new RegExp('border-'+color+'-500'));explanation+='Der '+(color==='red'?'rote':'grüne')+' Kreis um die Nummer kennzeichnet die digitale Bestätigung. Grün bedeutet keine offenen Maßnahmen, rot bedeutet offene Maßnahmen. ';}
 if(status.includes('Offene Aufgaben'))explanation+='';
 if(/direkt kommuniziert/i.test(status))explanation+='Der Hinweis direkt kommuniziert kennzeichnet den direkten Versand aus dem Stabspostfach. ';
 const star=row.getByTitle('Durch LtStb bestätigt',{exact:true});
 const done=row.getByTitle('Durch Meldestelle erledigt',{exact:true});
 if(await star.count())explanation+='Der gelbe Stern zeigt die Bestätigung durch den Leiter oder dessen Stellvertreter. ';
 if(phase==='done'){await expect(done).toBeVisible();explanation+='Der grüne Haken zeigt: Die Meldestelle hat die Meldung erledigt. Unter Offen ist sie nicht mehr sichtbar; Alle zeigt auch abgeschlossene Meldungen. '; }
 await step(s,phase==='new'?prefix+' Gelb steht für neue oder geänderte Meldungen, hellrot für priorisierte ungesehene Meldungen. Die Kurzinfo zeigt Bearbeiter und Änderungsdetails.':prefix,async()=>{
  await row.scrollIntoViewIfNeeded();await captureTooltip(row,/Geändert|geändert/);
 });
 await step(s,explanation+' Über der Protokollnummer können Sie zusätzliche Statusinformationen abrufen.',async()=>{
  await captureTooltip(nr,/gedruckt/);
 });
 if(phase.startsWith('handover')){
  await step(s,phase==='handover'?'Die abgezeichnete Meldung liegt nun bei der Meldestelle. Wie die Meldestelle den Ausgang übermittelt und abschließt, zeigt der Film Meldestelle, Ausgang, wenn der Leiter des Stabes ohne Computer arbeitet.':'Der Ausgang ist digital bestätigt. Wie die Meldestelle ihn übermittelt und abschließt, zeigt der Film Meldestelle, Ausgang, wenn der Leiter des Stabes mit Computer arbeitet.',async()=>{await row.hover();await wait(900)});
 }
 if(phase==='new'){
  await step(s,'Öffnen Sie die Meldung durch Anklicken der Zeile. Damit wird der aktuelle Änderungsstand für diesen Benutzer in diesem Browser als gesehen gespeichert. Nach der Rückkehr entfällt die Markierung; eine neue Änderung kann sie erneut auslösen.',async()=>{
   await click(row);await expect(p.getByText('Protokoll – Bearbeiten',{exact:false})).toBeVisible();
   await p.goto('/#/protokoll');await expect(overviewRow(p,n)).toBeVisible();
   await expect(overviewRow(p,n)).not.toHaveClass(/bg-(yellow|red)-50/);
  });
 }
}
async function finalize(s,n,isOut,manual,direct=false,afterCheck=null){await open(s,n);const p=s.page;
 await step(s,isOut&&!direct&&manual?'Ohne Bestätigung darf die Meldestelle einen Ausgang bearbeiten, aber nicht drucken. Der Druckknopf ist ausgegraut.':direct?'Der Vermerk direkt kommuniziert zeigt an, dass dieser Ausgang bereits über das Postfach übermittelt wurde. Deshalb ist keine zusätzliche Bestätigung durch den Leiter erforderlich. Vergleichen Sie Empfänger und Nachricht mit dem gespeicherten Eintrag.':'Die Meldestelle kontrolliert Empfänger und Vollständigkeit des gespeicherten Eintrags.',async()=>{if(isOut)await expect(byText(p,'Drucken')).toBeDisabled();if(direct){const t=p.getByText(/Durch .* direkt kommuniziert/i).first();await t.scrollIntoViewIfNeeded();await expect(t).toBeVisible()}else{await p.getByRole('button',{name:/^Drucken/}).first().hover();await wait(950);await p.locator('input[name="ergehtAn"][value="S2"]').scrollIntoViewIfNeeded();await p.locator('input[name="ergehtAn"][value="S2"]').hover()}});
 if(afterCheck){await afterCheck();await open(s,n)}
 if(manual&&isOut){
  await step(s,'Erledigt öffnet den tatsächlichen Bestätigungsdialog. Wenn die Abzeichnung fehlt, wählen Sie Abbrechen. Es wird nichts abgeschlossen.',async()=>{await click(byText(p,'Erledigt'));await expect(p.getByText(/bereits durch LtStb manuell abgezeichnet/)).toBeVisible();await wait(1100);await click(byText(p,'Abbrechen').last());await expect(p.getByText(/bereits durch LtStb manuell abgezeichnet/)).toHaveCount(0);await expect(byText(p,'Erledigt')).toBeEnabled()});
  await step(s,'Nach tatsächlicher manueller Abzeichnung und Archivierung des Originalformulars wählen Sie erneut Erledigt und bestätigen mit Ok. Nur dann schließt ESAS die Meldung ab.',async()=>{await click(byText(p,'Erledigt'));await expect(p.getByText(/bereits durch LtStb manuell abgezeichnet/)).toBeVisible();await wait(900);await click(byText(p,'Ok'));await expect.poll(async()=> (await entry(s,n)).DuMeBest,{timeout:30000}).toBe(true);await expect(p).toHaveURL(/#\/protokoll\/?$/,{timeout:30000})})
 }else{
 await step(s,isOut&&!direct?'Der digital bestätigte Ausgang wird ohne zusätzliche manuelle Abzeichnungsbestätigung mit Erledigt abgeschlossen.':direct?'Nur die Meldestelle wählt Erledigt. Der Eintrag wird gespeichert und abgeschlossen.':'Erst nach der Kontrolle durch den Leiter wählt die Meldestelle Erledigt. Der Eintrag wird gespeichert und abgeschlossen.',async()=>{await click(byText(p,'Erledigt'));await expect.poll(async()=> (await entry(s,n)).DuMeBest,{timeout:30000}).toBe(true);await expect(p).toHaveURL(/#\/protokoll\/?$/,{timeout:30000})})
 }
 await step(s,isOut&&!direct?'Die Meldung ist im Protokoll abgeschlossen. Erledigt ist kein Versandbefehl: Die Übermittlung an den externen Empfänger erfolgt getrennt über den vorgesehenen Kanal.':'Die Meldung ist im Protokoll abgeschlossen und kann nicht mehr bearbeitet werden.',async()=>{await open(s,n);await expect(byText(p,'Erledigt')).toBeDisabled();await expect(byText(p,'Drucken')).toBeEnabled();await byText(p,'Drucken').hover();await wait(600)});
}
async function run(label){folder=path.join(ROOT,label);await fs.mkdir(folder,{recursive:true});cues=[];let n;
 const as=async(r,fn)=>{const x=await role(r);try{return await fn(x)}finally{await close(x)}};
 if(label==='Meldestelle-Eingang-LtStb-ohne-computer'){
  // Der Leiter des Stabes arbeitet in diesem Meldeweg ausschließlich am Ausdruck, nicht in ESAS.
  await as('MS',async m=>{n=await create(m,false,'01');await single(m,n);after('handoff');after('return');
   await incorporate(m,n,'Zurück am Arbeitsplatz pflegt die Meldestelle die Änderungen des Leiters in ESAS ein: Sie ergänzt S3 unter Ergeht an und übernimmt den handschriftlichen Vermerk in das Feld Information. Das ist auch nach dem Einzeldruck möglich, solange die Meldung nicht erledigt ist.','S3');
   await finalize(m,n,false,true);after('distribute');await overview(m,n,'done')});
 }else if(label==='Meldestelle-Eingang-LtStb-mit-computer'){
  await as('MS',async m=>{n=await create(m,false,'02');after('digital')});
  await as('LTSTB',async l=>{await overview(l,n,'new');await digital(l,n,false,true,'S3')});
  await as('MS',async m=>{await overview(m,n,'changed-digital');await finalize(m,n,false,false);after('distribute');await overview(m,n,'done')});
 }else if(label==='Stabsstelle-Ausgang-LtStb-ohne-computer'){
  // Der Leiter des Stabes kontrolliert, ergänzt und zeichnet am Ausdruck ab; S2 bringt den Zettel zur Meldestelle.
  await as('S2',async a=>{n=await create(a,true,'03');await single(a,n);after('handoff');after('deliver')});
  await as('MS',async m=>{await incorporate(m,n,'Die Meldestelle vervollständigt den Ausgang anhand des abgezeichneten Zettels: Sie trägt den Kanal Telefon ein, ergänzt das vom Leiter vermerkte Sachgebiet S4 unter Ergeht an und übernimmt seinen Vermerk in das Feld Information.','S4','Telefon');
   await finalize(m,n,true,true,false,async()=>after('transmit'));after('distribute');await overview(m,n,'done')});
 }else if(label==='Stabsstelle-Ausgang-LtStb-mit-computer'){
  await as('S2',async a=>{n=await create(a,true,'04');after('digital')});
  await as('LTSTB',async l=>{await digital(l,n,true,true,'S4','Wie die Meldestelle den Kanal ergänzt, den Ausgang übermittelt und abschließt, zeigt der Film Meldestelle, Ausgang, wenn der Leiter des Stabes mit Computer arbeitet.')});
  await as('S2',async a=>{await staffIncoming(a)});
 }else if(label==='Meldestelle-Ausgang-LtStb-ohne-computer'){
  // S2 erfasst und druckt; der Leiter kontrolliert, ergänzt und zeichnet am Zettel ab (nicht in ESAS).
  await unrecorded(async()=>{await as('S2',async a=>{n=await create(a,true,'05');await single(a,n)})});
  await as('MS',async m=>{await msSees(m,n,'S2 hat diesen Ausgang in ESAS erfasst und ausgedruckt; der Leiter des Stabes hat den Zettel kontrolliert, ergänzt und abgezeichnet. Die Meldestelle sieht den Ausgang bereits in der Meldungsübersicht.');after('deliver');
   await incorporate(m,n,'Die Meldestelle vervollständigt den Ausgang anhand des abgezeichneten Zettels: Sie trägt den Kanal Telefon ein, ergänzt das vom Leiter vermerkte Sachgebiet S4 unter Ergeht an und übernimmt seinen Vermerk in das Feld Information.','S4','Telefon');
   await finalize(m,n,true,true,false,async()=>after('transmit'));after('distribute');await overview(m,n,'done')});
 }else if(label==='Meldestelle-Ausgang-LtStb-mit-computer'){
  await unrecorded(async()=>{await as('S2',async a=>{n=await create(a,true,'06')});await as('LTSTB',async l=>{await digital(l,n,true,false,'S4')})});
  await as('MS',async m=>{await msSees(m,n,'Ein Ausgang entsteht immer bei einer Stabsstelle. S2 hat diese Meldung in ESAS erfasst, der Leiter des Stabes hat das Sachgebiet S4 ergänzt und digital bestätigt. Die Meldestelle übernimmt nun Übermittlung und Abschluss.');
   await overview(m,n,'changed-digital');
   await finalize(m,n,true,false,false,async()=>{await completeChannel(m,n,'Die Meldestelle ergänzt den Kanal, über den sie den Ausgang übermittelt: Telefon. Nach der Bestätigung durch den Leiter ist nur noch dieses Feld änderbar; alle anderen Angaben bleiben gesperrt.');after('transmit')});
   after('distribute');await overview(m,n,'done')});
 }else throw Error('Unbekannter Meldeweg '+label);
 await fs.writeFile(path.join(folder,'cues.json'),JSON.stringify(cues));console.log('FILM DONE',label)
}
async function setup(){let l=await role('LTSTB');try{const status=await l.api.get('/api/operational/status');if(!status.ok())throw Error('status '+status.status());if((await status.json()).active===true)return;const r=await l.api.post('/api/protocol/stab/hochfahren',{headers:{'X-EINFO-Operational-Scope':status.headers()['x-einfo-operational-scope'],'X-EINFO-Lifecycle-Request':randomUUID()},data:{einsatztitel:'Videohilfe – fiktive Stabsübung',dienststelle:'Übungsstab',exercise:true}});if(!r.ok())throw Error('start '+r.status()+' '+await r.text())}finally{await close(l)}}

// The loopback SMTP sink accepts only the fictitious test message; never contacts an external SMTP service.
async function direct(){
 const label='Stabsstelle-Ausgang-Direkt-Email-computer';folder=path.join(ROOT,label);await fs.mkdir(folder,{recursive:true});cues=[];
 let received=0; const server=net.createServer(socket=>{
  socket.setEncoding('utf8');socket.write('220 local-test ESMTP\r\n');let buffer='',data=false;
  socket.on('data',chunk=>{buffer+=chunk;let end;while((end=buffer.indexOf('\r\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+2);
   if(data){if(line==='.') {data=false;received++;socket.write('250 queued locally\r\n')}continue}
   if(/^EHLO /i.test(line))socket.write('250-local-test\r\n250 AUTH PLAIN\r\n');
   else if(/^AUTH PLAIN /i.test(line))socket.write('235 accepted\r\n');
   else if(/^MAIL FROM:|^RCPT TO:/i.test(line))socket.write('250 OK\r\n');
   else if(line==='DATA'){data=true;socket.write('354 end with dot\r\n')}
   else if(line==='QUIT'){socket.end('221 bye\r\n')}
   else socket.write('250 OK\r\n');
  }});
 });await new Promise((ok,err)=>server.listen(25252,'127.0.0.1',ok).once('error',err));
 try{
 const admin=await role('ADMIN');try{const current=await admin.api.get('/api/admin/mailbox');expect(current.ok()).toBe(true);const {config}=await current.json();let r=await admin.api.put('/api/admin/mailbox',{data:{revision:config.revision,mailboxes:{S6:{enabled:true,address:'s6@example.invalid',displayName:'S6 Übung',confirmBeforeSend:false,smtp:{host:'127.0.0.1',port:25252,user:'uebung',pass:'lokaler-test',secure:false,starttls:false}}}}});expect(r.ok(),await r.text()).toBe(true)}finally{await close(admin)}
 const s=await role('S6');let nr;try{
 const p=s.page;await p.goto('/#/postfach');await expect(byText(p,'+ Neue E-Mail')).toBeEnabled();
 await step(s,'Die Stabsstelle öffnet ihr eigenes E-Mail-Postfach und wählt Neue E-Mail.',async()=>{await click(byText(p,'+ Neue E-Mail'))});
 await step(s,'Empfänger, Betreff und Meldungstext ausfüllen. Prüfen Sie besonders Empfängeradresse und Nachricht. Aktivieren Sie Ins Protokoll, Ausgang, damit der Versand zugleich dokumentiert wird. ESAS zeigt den Hinweis direkt kommuniziert und erklärt, warum keine zusätzliche Bestätigung erforderlich ist.',async()=>{
 await fill(p.getByPlaceholder(/Name oder Adresse tippen/),'bauhof@example.invalid');await fill(p.getByLabel('Betreff'),'Übung Materialtransport');await fill(p.locator('[contenteditable="true"]').first(),'Übungsnachricht: Material zum Bereitstellungsraum transportieren.');await check(p.getByLabel('Ins Protokoll (Ausgang)'));await expect(p.getByText(/keine Bestätigung durch den LtStb nötig/)).toBeVisible()});
 await step(s,'Senden versendet die E-Mail und legt gleichzeitig den Protokollausgang an.',async()=>{
 const post=p.waitForResponse(r=>r.url().endsWith('/send')&&r.request().method()==='POST');await click(byText(p,'Senden'));const res=await post;expect(res.ok(),await res.text()).toBe(true);await expect(p.getByText(/Gesendet und als Protokoll Nr/)).toBeVisible({timeout:15000});const x=(await list(s)).find(x=>x.directCommunication?.role==='S6');expect(x).toBeTruthy();nr=x.nr;expect(received).toBe(1)});after('mail');
 }finally{await close(s)}
 const m=await role('MS');try{
 const original=await entry(m,nr);expect(original.anvon).toBe('An: bauhof@example.invalid');
 // Aus der E-Mail erzeugt: ergeht an LtStb und Kanal E-Mail automatisch vorbelegt.
 expect(original.ergehtAn).toContain('LtStb');expect(original.uebermittlungsart?.kanalNr).toBe('E-Mail');
 await overview(m,nr,'new');
 await open(m,nr);await step(m,'Die Meldestelle bearbeitet den Eintrag fertig. ESAS hat beim Senden den Kanal E-Mail und unter Ergeht an den Leiter des Stabes automatisch eingetragen. Sie kontrolliert diese Angaben.',async()=>{const p=m.page;await expect(p.locator('input[name="kanalNr"]')).toHaveValue('E-Mail');await expect(p.locator('input[name="ergehtAn"][value="LtStb"]')).toBeChecked();await p.locator('input[name="ergehtAn"][value="LtStb"]').hover();await wait(900)});
 await finalize(m,nr,true,false,true);after('distribute');await overview(m,nr,'done');
 const completed=await entry(m,nr);
 expect(completed.DuMeBest).toBe(true);
 expect(completed.anvon).toBe(original.anvon);
 expect(completed.information).toBe(original.information);
 expect(completed.directCommunication).toEqual(original.directCommunication);
 expect(completed.msManualLtStbConfirmation?.confirmed).not.toBe(true);
 expect(completed.otherRecipientConfirmation?.confirmed).not.toBe(true);
 }finally{await close(m)}
 await fs.writeFile(path.join(folder,'cues.json'),JSON.stringify(cues));console.log('FILM DONE',label)
 }finally{server.close()}
}
// Die Nummer im Testtitel wählt im Workflow die Matrix-Variante ("Meldeweg 01-"); die Dateinamen sind sprechend.
const variants=[['01','Meldestelle-Eingang-LtStb-ohne-computer'],['02','Meldestelle-Eingang-LtStb-mit-computer'],['03','Stabsstelle-Ausgang-LtStb-ohne-computer'],['04','Stabsstelle-Ausgang-LtStb-mit-computer'],['05','Meldestelle-Ausgang-LtStb-ohne-computer'],['06','Meldestelle-Ausgang-LtStb-mit-computer']];
for(const [nr,v] of variants)test('Meldeweg '+nr+'-'+v,async({browser})=>{b=browser;await setup();await run(v)});
test('Meldeweg 07-Stabsstelle-Ausgang-Direkt-Email-computer',async({browser})=>{b=browser;await setup();await direct()});

