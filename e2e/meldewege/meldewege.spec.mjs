import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {test,expect} from '@playwright/test';
import net from 'node:net';
import {BASE_URL} from '../support/helpers.mjs';
import {user} from '../support/credentials.mjs';
import {VIEWPORT, DEVICE_SCALE, AFTER_EXPLANATION_MS, MIN_STEP_MS, TYPE_DELAY_MS, wait, szeneBeginnt, erklaerungVorab, vorAktion, nachAktion, estimatedSpeechMs} from '../video-hilfe/pacing.mjs';
import {performance} from 'node:perf_hooks';
const ROOT=path.resolve('test-results/meldewege'), base=BASE_URL;
// Alle Sprechertexte stehen in sprechertexte.json; step() erhält nur den Schlüssel der Szene.
const TEXTE=JSON.parse(await fs.readFile(new URL('../video-hilfe/sprechertexte.json',import.meta.url),'utf8')).filme;
let b;
const contexts=[];
async function role(r){
 const context=await b.newContext({baseURL:base,viewport:VIEWPORT,locale:'de-AT',timezoneId:'Europe/Vienna',deviceScaleFactor:DEVICE_SCALE});
 await context.route(url=>url.origin!==base,route=>route.abort());await context.route('**/api/tileproxy/**',r=>r.abort());
 const u=user(r);const res=await context.request.post('/api/user/login',{data:{username:u.username,password:u.password}});if(!res.ok())throw Error('login '+r+' '+res.status());
 const page=await context.newPage();await page.addInitScript(role=>{
 document.addEventListener('DOMContentLoaded',()=>{
 const label=document.createElement('div');label.textContent='ESAS · ÜBUNG – fiktive Daten · '+role;Object.assign(label.style,{position:'fixed',bottom:'8px',left:'8px',zIndex:'2147483646',background:'#10243a',color:'white',padding:'8px 12px',borderRadius:'4px',font:'bold 18px sans-serif',pointerEvents:'none'});document.body.append(label);
 });window.addEventListener('pointermove',e=>{let m=document.querySelector('#video-help-pointer');if(!m){m=document.createElement('div');m.id='video-help-pointer';Object.assign(m.style,{position:'fixed',zIndex:'2147483647',width:'30px',height:'30px',border:'3px solid #d73535',borderRadius:'50%',pointerEvents:'none',transform:'translate(-50%,-50%)',transition:'left .45s ease-in-out, top .45s ease-in-out'});document.documentElement.append(m)}m.style.left=e.clientX+'px';m.style.top=e.clientY+'px'},true)
 },r);
 page.on('dialog',d=>d.accept().catch(()=>{})); // native browser print confirmation on isolated fixture only
 contexts.push(context);return {context,page,api:context.request,role:r};
}
async function close(s){await s.page.goto('/#/protokoll').catch(()=>{});await s.api.post('/api/user/logout').catch(()=>{});await s.context.close().catch(()=>{})}
async function click(l){await l.scrollIntoViewIfNeeded();await l.hover();await vorAktion();await l.click();await nachAktion()}
async function fill(l,v){await l.scrollIntoViewIfNeeded();await l.hover();await vorAktion();await l.fill(v);await nachAktion()}
async function check(l){await l.scrollIntoViewIfNeeded();await l.hover();await vorAktion();await l.check();await nachAktion()}
const byText=(p,s)=>p.getByRole('button',{name:s,exact:true});
async function open(s,n){await s.page.goto('/#/protokoll');await expect(s.page.getByRole('button',{name:'+ Eintrag anlegen'})).toBeVisible({timeout:15000});await s.page.goto('/#/protokoll/edit/'+n);await expect(s.page.getByText('Protokoll – Bearbeiten',{exact:false})).toBeVisible();await wait(650)}
async function list(s){const r=await s.api.get('/api/protocol');if(!r.ok())throw Error('list '+r.status());const d=await r.json();return Array.isArray(d)?d:d.items||d.entries||[]}
async function entry(s,n){const r=await s.api.get('/api/protocol/'+n);if(!r.ok())throw Error('entry '+n+' '+r.status());return (await r.json()).item}
let cues=[],folder,silent=false;
// Nach der zuletzt aufgezeichneten Szene folgt im Schnitt die benannte Personenanimation (person_scenes.ROUTES).
function after(name){if(silent)return;if(!cues.length)throw Error('Animation ohne vorherige Szene: '+name);const c=cues.at(-1);c.after=[...(c.after?[].concat(c.after):[]),name]}
// Vorbereitende Bedienung, die zu einem anderen Film gehört: echt ausgeführt, aber nicht aufgezeichnet.
async function unrecorded(fn){silent=true;try{await fn()}finally{silent=false}}
async function step(s,key,action){
 if(silent){await action();return}
 // Jede Szene genau einmal und in der Reihenfolge des Drehbuchs (Text führt, Bild folgt).
 const szenen=TEXTE[path.basename(folder)].szenen,soll=Object.keys(szenen)[cues.length];
 if(soll!==key)throw Error(path.basename(folder)+': Szene „'+key+'“ statt „'+soll+'“');
 const speech=szenen[key];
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
 try{szeneBeginnt(estimatedSpeechMs(speech));await wait(erklaerungVorab(estimatedSpeechMs(speech)));await action();await nachAktion()}
 finally{await cdp.send('Page.stopScreencast').catch(()=>{});await Promise.all(pending);await cdp.detach().catch(()=>{})}
 frameTimes.push(Math.round(performance.now()-start));
 await page.screenshot({path:path.join(dir,String(i++).padStart(5,'0')+'.jpg'),type:'jpeg',quality:95});
 // CDP emits changed frames, not a constant frame rate. Preserve wall-clock
 // timing and the final still, so no renderer may speed up clicks or remove pauses.
 // Gleiche Sprechdauer wie die Stimme im fertigen Film (speech.py/aussprache.json).
 const speechMs=estimatedSpeechMs(speech);
 const durationMs=Math.max(MIN_STEP_MS,frameTimes.at(-1)+AFTER_EXPLANATION_MS,speechMs+AFTER_EXPLANATION_MS);
 cues.push({speech,dir:path.relative(ROOT,dir),frames:i,frameTimes,durationMs,viewport:VIEWPORT,role:s.role,startUrl,endUrl:page.url()});
 console.log('STEP',path.basename(folder),cues.length,i,speech.slice(0,55));
}
const RECIPIENTS={MS:['LtStb','S2','S4'],S2:['LtStb']};
// S2 – Lage holt Auskünfte über gesperrte Straßen ein (SKKM: allgemeine Lage, Benützbarkeit der Verkehrswege).
async function create(s,isOut,tag){const rec=RECIPIENTS[s.role];
 const p=s.page;const inField=p.locator('textarea[name="information"]');const msg='ÜBUNG '+tag+': '+(isOut?'Welche Straßen in Musterort sind wegen des Hochwassers gesperrt?':'Wasserstand steigt, Sandsäcke werden benötigt.');
 await p.goto('/#/protokoll');await expect(byText(p,'+ Eintrag anlegen')).toBeEnabled({timeout:20000});
 await step(s,'neu',async()=>{await click(byText(p,'+ Eintrag anlegen'));await expect(byText(p,'Speichern')).toBeEnabled({timeout:20000});await check(p.locator('input[name="infoTyp"][value="Information"]'));await check(p.locator('input[name="richtung"][value="'+(isOut?'aus':'ein')+'"]'));});
 await step(s,'kopf',async()=>{await fill(p.locator('input[name="anvonName"]'),isOut?'S2':'FF Musterort');if(!isOut)await fill(p.locator('input[name="kanalNr"]'),'Funk');await fill((await inField.count())?inField:p.locator('[contenteditable="true"]').first(),msg)});
 await step(s,'ergeht',async()=>{if(isOut)await fill(p.locator('input[name="ergehtAnText"]'),'Bauhof Musterort');for(const r of rec) await check(p.locator('input[name="ergehtAn"][value="'+r+'"]'))});
 let nr;
 await step(s,'speichern',async()=>{const post=p.waitForResponse(r=>r.url().endsWith('/api/protocol')&&r.request().method()==='POST');await click(byText(p,'Speichern'));const r=await post;const j=await r.json();if(!r.ok())throw Error('save '+r.status()+' '+JSON.stringify(j));nr=j.nr;await expect(p).toHaveURL(/#\/protokoll\/?$/);if(!nr){const x=(await list(s)).find(x=>x.information===msg);nr=x?.nr};if(!nr)throw Error('no nr');await expect(p.getByText(msg,{exact:false}).first()).toBeVisible({timeout:15000})});
 return nr;
}
// Telefonate und direkte Abklärungen (z. B. Funk) einer Stabsstelle mit Stellen außerhalb des Stabes erfasst die
// Stabsstelle selbst als Eingang. Der Server vermerkt "Durch <Rolle> direkt kommuniziert"; keine LtStb-Bestätigung.
async function staffIncoming(s){const p=s.page;const msg='ÜBUNG 04: Telefonat mit dem Bauhof Musterort – Uferstraße gesperrt, Bergstraße frei.';let nr;
 await p.goto('/#/protokoll');await expect(byText(p,'+ Eintrag anlegen')).toBeEnabled({timeout:20000});
 await step(s,'telefonat',async()=>{await click(byText(p,'+ Eintrag anlegen'));await expect(byText(p,'Speichern')).toBeEnabled({timeout:20000});await check(p.locator('input[name="infoTyp"][value="Information"]'));await check(p.locator('input[name="richtung"][value="ein"]'))});
 await step(s,'gespraech',async()=>{
  await fill(p.locator('input[name="anvonName"]'),'Bauhof Musterort');await fill(p.locator('input[name="kanalNr"]'),'Telefon');await fill(p.locator('textarea[name="information"]'),msg);await check(p.locator('input[name="ergehtAn"][value="LtStb"]'));
  const post=p.waitForResponse(r=>r.url().endsWith('/api/protocol')&&r.request().method()==='POST');await click(byText(p,'Speichern'));const r=await post;const j=await r.json();if(!r.ok())throw Error('save '+r.status()+' '+JSON.stringify(j));nr=j.nr;await expect(p).toHaveURL(/#\/protokoll\/?$/);
  if(!nr)nr=(await list(s)).find(x=>x.information===msg)?.nr;if(!nr)throw Error('no nr');
  const x=await entry(s,nr);if(x.directCommunication?.role!=='S2'||x.directCommunication?.via!=='eingang')throw Error('direkt kommuniziert fehlt '+JSON.stringify(x.directCommunication));if(x.uebermittlungsart?.kanalNr!=='Telefon')throw Error('Kanal von S2 fehlt '+JSON.stringify(x.uebermittlungsart))});
 await open(s,nr);
 await step(s,'vermerk',async()=>{
  const t=p.getByText(/Durch S2 direkt kommuniziert/).first();await expect(t).toBeVisible({timeout:15000});await t.scrollIntoViewIfNeeded();
  const b=await t.boundingBox();await p.mouse.move(b.x+b.width+60,b.y+b.height/2,{steps:12});
  // Der kleine Vermerk wird für die Aufnahme zusätzlich groß eingeblendet (wörtlich aus der Oberfläche, wie bei captureTooltip).
  await t.evaluate(el=>{const box=document.createElement('div');box.id='recording-title-tooltip';box.textContent=el.textContent;
   Object.assign(box.style,{position:'fixed',left:'50%',bottom:'52px',transform:'translateX(-50%)',zIndex:'2147483645',padding:'12px 18px',background:'#fff',color:'#047857',border:'2px solid #047857',borderRadius:'4px',font:'bold 22px sans-serif',pointerEvents:'none'});
   el.style.outline='3px solid #047857';el.style.outlineOffset='3px';document.body.append(box)});
  await wait(4000)});
}
async function single(s,n){await open(s,n);const p=s.page;
 await step(s,'drucken',async()=>{const print=byText(p,'Drucken (1 Kopie)');await expect(print).toBeEnabled();await print.hover();await wait(800);const printed=p.waitForResponse(r=>r.url().endsWith('/print-single')&&r.request().method()==='POST');await print.click();const r=await printed;expect(r.ok(),await r.text()).toBe(true);await wait(1000)});await p.goto('/#/protokoll')
}
// Die Meldestelle arbeitet die handschriftliche Ergänzung des Leiters ein; der Einzeldruck sperrt das nicht.
async function incorporate(s,n,addRecipient,channel=null){await open(s,n);const p=s.page;
 await step(s,'einarbeiten',async()=>{
  if(channel)await fill(p.locator('input[name="kanalNr"]'),channel);
  if(addRecipient)await check(p.locator('input[name="ergehtAn"][value="'+addRecipient+'"]'));
  const area=p.locator('textarea[name="information"]');const field=(await area.count())?area:p.locator('[contenteditable="true"]').first();
  const now=(await area.count())?await field.inputValue():(await field.innerText()).trim();
  await fill(field,now+' Rückmeldung bis 14:00 Uhr.');
  const put=p.waitForResponse(r=>/\/api\/protocol\/\d+$/.test(r.url())&&r.request().method()==='PUT');await click(byText(p,'Speichern'));const r=await put;if(!r.ok())throw Error('incorporate '+r.status()+' '+await r.text());
  await expect(p).toHaveURL(/#\/protokoll\/?$/);const x=await entry(s,n);if(!String(x.information).includes('Rückmeldung bis 14:00 Uhr.'))throw Error('Ergänzung fehlt');if(addRecipient&&!x.ergehtAn?.includes(addRecipient))throw Error('Empfänger fehlt');if(channel&&x.uebermittlungsart?.kanalNr!==channel)throw Error('Kanal fehlt');
 });
}
async function completeChannel(s,n){await open(s,n);const p=s.page;
 await step(s,'kanal',async()=>{
  const k=p.locator('input[name="kanalNr"]');await expect(k).toBeEditable({timeout:15000});await fill(k,'Telefon');
  await expect(p.locator('input[name="ergehtAn"][value="S2"]')).toBeDisabled();
  const put=p.waitForResponse(r=>/\/api\/protocol\/\d+$/.test(r.url())&&r.request().method()==='PUT');await click(byText(p,'Speichern'));const r=await put;if(!r.ok())throw Error('channel '+r.status()+' '+await r.text());
  await expect(p).toHaveURL(/#\/protokoll\/?$/);if((await entry(s,n)).uebermittlungsart?.kanalNr!=='Telefon')throw Error('Kanal fehlt');
 });
}
// Auszeichnung und Bestätigung durch den Leiter des Stabes in ESAS.
async function digital(s,n,add,massnahme,verantwortlich=''){await open(s,n);const p=s.page;
 await step(s,'auszeichnen',async()=>{await expect(byText(p,'Speichern')).toBeEnabled({timeout:15000});await expect(p.locator('input[name="ergehtAn"][value="LtStb"]')).toBeChecked();await check(p.locator('input[name="ergehtAn"][value="'+add+'"]'));await p.locator('input[name="m_massnahme_0"]').scrollIntoViewIfNeeded();await fill(p.locator('input[name="m_massnahme_0"]'),massnahme);if(verantwortlich)await fill(p.locator('input[name="m_verantwortlich_0"]'),verantwortlich)});
 await step(s,'bestaetigen',async()=>{const cb=p.getByLabel('bestätigt:');await expect(cb).toBeEnabled({timeout:15000});await check(cb);await wait(450);await expect(cb).toBeChecked();const put=p.waitForResponse(r=>/\/api\/protocol\/\d+$/.test(r.url())&&r.request().method()==='PUT');await click(byText(p,'Speichern'));const r=await put;if(!r.ok())throw Error('confirm '+r.status());await expect(p).toHaveURL(/#\/protokoll\/?$/);const x=await entry(s,n);if(!x.otherRecipientConfirmation?.confirmed)throw Error('not confirmed')});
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
// Zeile in der Meldungsübersicht: erwartete Darstellung prüfen, Kurzinfo der Zeile oder der Nummer einblenden.
async function overviewLine(s,n,key,{gelb=null,grau=false,info='zeile',erwartet=/Erstellt|Geändert|geändert/}={}){
 const p=s.page;await p.goto('/#/protokoll');await expect(byText(p,'Alle')).toBeVisible({timeout:15000});
 const row=overviewRow(p,n);await expect(row).toBeVisible({timeout:15000});
 if(gelb===true)await expect(row).toHaveClass(/bg-yellow-50/);
 const nr=row.locator('td').nth(1).locator('span');
 if(grau)await expect(nr).toHaveAttribute('title',/Bestätigung ausstehend/);
 await step(s,key,async()=>{await row.scrollIntoViewIfNeeded();await captureTooltip(info==='nummer'?nr:row,erwartet)});
}
async function openFromOverview(s,n){const p=s.page;
 await step(s,'oeffnen',async()=>{
  await click(overviewRow(p,n));await expect(p.getByText('Protokoll – Bearbeiten',{exact:false})).toBeVisible();
  await wait(1200);await p.goto('/#/protokoll');await expect(overviewRow(p,n)).toBeVisible();
  await expect(overviewRow(p,n)).not.toHaveClass(/bg-(yellow|red)-50/);await overviewRow(p,n).hover();
 });
}
// Nach dem Abschluss: unter „Offen“ verschwunden, unter „Alle“ mit grünem Haken.
async function overviewDone(s,n){const p=s.page;await p.goto('/#/protokoll');await expect(byText(p,'Alle')).toBeVisible({timeout:15000});
 await click(byText(p,'Offen'));await expect(overviewRow(p,n)).toHaveCount(0);
 await step(s,'liste',async()=>{await byText(p,'Offen').hover();await wait(1500);await click(byText(p,'Alle'));const row=overviewRow(p,n);await expect(row).toBeVisible();const done=row.getByTitle('Durch Meldestelle erledigt',{exact:true});await expect(done).toBeVisible();await done.hover()});
}
async function review(s,n,key,direct=false,bestaetigung=false){await open(s,n);const p=s.page;
 await step(s,key,async()=>{
  if(direct){const t=p.getByText(/Durch .* direkt kommuniziert/i).first();await t.scrollIntoViewIfNeeded();await expect(t).toBeVisible();await t.hover();return}
  if(bestaetigung){const b=p.getByText(/Bestätigt durch/i).first();await b.scrollIntoViewIfNeeded();await expect(b).toBeVisible();await b.hover();await wait(5200)}
  const text=p.locator('textarea[name="information"]');if(await text.count())await text.hover();await wait(1100);
  const e=p.locator('input[name="ergehtAn"][value="S2"]');await e.scrollIntoViewIfNeeded();await e.hover()});
}
// Ausgang ohne digitale Genehmigung: Verteildruck gesperrt, Erledigt fragt nach der Abzeichnung.
async function printLocked(s,n){await open(s,n);const p=s.page;await step(s,'druck_gesperrt',async()=>{await expect(byText(p,'Drucken')).toBeDisabled();await byText(p,'Drucken').hover();await wait(1500)})}
const DIALOG=/bereits durch LtStb manuell abgezeichnet/;
async function cancelDone(s){const p=s.page;await step(s,'abbrechen',async()=>{await click(byText(p,'Erledigt'));await expect(p.getByText(DIALOG)).toBeVisible();await wait(2600);await click(byText(p,'Abbrechen').last());await expect(p.getByText(DIALOG)).toHaveCount(0);await expect(byText(p,'Erledigt')).toBeEnabled()})}
async function done(s,n,manual=false){const p=s.page;
 await step(s,'erledigt',async()=>{await click(byText(p,'Erledigt'));if(manual){await expect(p.getByText(DIALOG)).toBeVisible();await wait(1800);await click(byText(p,'Ok'))}await expect.poll(async()=> (await entry(s,n)).DuMeBest,{timeout:30000}).toBe(true);await expect(p).toHaveURL(/#\/protokoll\/?$/,{timeout:30000})});
}
async function locked(s,n){await open(s,n);const p=s.page;await step(s,'gesperrt',async()=>{await expect(byText(p,'Erledigt')).toBeDisabled();await expect(byText(p,'Drucken')).toBeEnabled();await byText(p,'Drucken').hover();await wait(600)})}
async function finish(label){const soll=Object.keys(TEXTE[label].szenen).length;if(cues.length!==soll)throw Error(label+': '+cues.length+' statt '+soll+' Szenen');await fs.writeFile(path.join(folder,'cues.json'),JSON.stringify(cues));console.log('FILM DONE',label)}
async function run(label){folder=path.join(ROOT,label);await fs.mkdir(folder,{recursive:true});cues=[];let n;
 const as=async(r,fn)=>{const x=await role(r);try{return await fn(x)}finally{await close(x)}};
 const PRUEFEN='Antwort des Bauhofs prüfen';
 if(label==='Meldestelle-Eingang-LtStb-ohne-computer'){
  // Der Leiter des Stabes arbeitet in diesem Meldeweg ausschließlich am Ausdruck, nicht in ESAS.
  await as('MS',async m=>{n=await create(m,false,'01');await single(m,n);after('handoff');after('return');
   await incorporate(m,n,'S3');await review(m,n,'kontrolle');await done(m,n);await locked(m,n);after('distribute');await overviewDone(m,n)});
 }else if(label==='Meldestelle-Eingang-LtStb-mit-computer'){
  await as('MS',async m=>{n=await create(m,false,'02');after('digital')});
  await as('LTSTB',async l=>{await overviewLine(l,n,'uebersicht',{gelb:true});await openFromOverview(l,n);await digital(l,n,'S3','Sandsäcke bereitstellen','S4')});
  await as('MS',async m=>{await overviewLine(m,n,'zurueck',{gelb:true});await review(m,n,'kontrolle');await done(m,n);after('distribute');await overviewDone(m,n)});
 }else if(label==='Stabsstelle-Ausgang-LtStb-ohne-computer'){
  // Der Leiter des Stabes genehmigt am Ausdruck; S2 bringt den Zettel zur Meldestelle.
  await as('S2',async a=>{n=await create(a,true,'03');await single(a,n);after('handoff');after('deliver')});
  await as('MS',async m=>{await incorporate(m,n,'S4','Telefon');await printLocked(m,n);await cancelDone(m);await done(m,n,true);after('transmit');after('distribute');await overviewDone(m,n)});
 }else if(label==='Stabsstelle-Ausgang-LtStb-mit-computer'){
  await as('S2',async a=>{n=await create(a,true,'04');after('digital')});
  await as('LTSTB',async l=>{await digital(l,n,'S4',PRUEFEN,'S2')});
  await as('S2',async a=>{await staffIncoming(a)});
 }else if(label==='Meldestelle-Ausgang-LtStb-ohne-computer'){
  await unrecorded(async()=>{await as('S2',async a=>{n=await create(a,true,'05');await single(a,n)})});
  await as('MS',async m=>{await overviewLine(m,n,'sehen',{grau:true,info:'nummer',erwartet:/Bestätigung ausstehend/});after('deliver');
   await incorporate(m,n,'S4','Telefon');await review(m,n,'kontrolle');await done(m,n,true);after('transmit');after('distribute');await overviewDone(m,n)});
 }else if(label==='Meldestelle-Ausgang-LtStb-mit-computer'){
  await unrecorded(async()=>{await as('S2',async a=>{n=await create(a,true,'06')});await as('LTSTB',async l=>{await digital(l,n,'S4',PRUEFEN,'S2')})});
  await as('MS',async m=>{await overviewLine(m,n,'sehen',{gelb:true,info:'nummer',erwartet:/Bestätigt durch/});
   await review(m,n,'kontrolle',false,true);await completeChannel(m,n);after('transmit');await open(m,n);await done(m,n);after('distribute');await overviewDone(m,n)});
 }else throw Error('Unbekannter Meldeweg '+label);
 await finish(label);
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
 await step(s,'neu',async()=>{await click(byText(p,'+ Neue E-Mail'))});
 await step(s,'ausfuellen',async()=>{
 await fill(p.getByPlaceholder(/Name oder Adresse tippen/),'bauhof@example.invalid');await fill(p.getByLabel('Betreff'),'Übung: Erreichbarkeit des Bezirksstabes');await fill(p.locator('[contenteditable="true"]').first(),'Übungsnachricht: Der Bezirksstab ist ab sofort unter dieser E-Mail-Adresse und über Funk erreichbar.');await check(p.getByLabel('Ins Protokoll (Ausgang)'));await expect(p.getByText(/keine Bestätigung durch den LtStb nötig/)).toBeVisible()});
 await step(s,'senden',async()=>{
 const post=p.waitForResponse(r=>r.url().endsWith('/send')&&r.request().method()==='POST');await click(byText(p,'Senden'));const res=await post;expect(res.ok(),await res.text()).toBe(true);await expect(p.getByText(/Gesendet und als Protokoll Nr/)).toBeVisible({timeout:15000});const x=(await list(s)).find(x=>x.directCommunication?.role==='S6');expect(x).toBeTruthy();nr=x.nr;expect(received).toBe(1)});after('mail');
 }finally{await close(s)}
 const m=await role('MS');try{
 const original=await entry(m,nr);expect(original.anvon).toBe('An: bauhof@example.invalid');
 // Aus der E-Mail erzeugt: ergeht an LtStb und Kanal E-Mail automatisch vorbelegt.
 expect(original.ergehtAn).toContain('LtStb');expect(original.uebermittlungsart?.kanalNr).toBe('E-Mail');
 await overviewLine(m,nr,'uebersicht',{gelb:true,info:'nummer',erwartet:/direkt kommuniziert/i});
 await open(m,nr);await step(m,'pruefen',async()=>{const p=m.page;await expect(p.locator('input[name="kanalNr"]')).toHaveValue('E-Mail');await p.locator('input[name="kanalNr"]').hover();await wait(1500);await expect(p.locator('input[name="ergehtAn"][value="LtStb"]')).toBeChecked();await p.locator('input[name="ergehtAn"][value="LtStb"]').scrollIntoViewIfNeeded();await p.locator('input[name="ergehtAn"][value="LtStb"]').hover();await wait(900)});
 await review(m,nr,'vermerk',true);await done(m,nr);after('distribute');await overviewDone(m,nr);
 const completed=await entry(m,nr);
 expect(completed.DuMeBest).toBe(true);
 expect(completed.anvon).toBe(original.anvon);
 expect(completed.information).toBe(original.information);
 expect(completed.directCommunication).toEqual(original.directCommunication);
 expect(completed.msManualLtStbConfirmation?.confirmed).not.toBe(true);
 expect(completed.otherRecipientConfirmation?.confirmed).not.toBe(true);
 }finally{await close(m)}
 await finish(label);
 }finally{server.close()}
}
// Die Nummer im Testtitel wählt im Workflow die Matrix-Variante ("Meldeweg 01-"); die Dateinamen sind sprechend.
const variants=[['01','Meldestelle-Eingang-LtStb-ohne-computer'],['02','Meldestelle-Eingang-LtStb-mit-computer'],['03','Stabsstelle-Ausgang-LtStb-ohne-computer'],['04','Stabsstelle-Ausgang-LtStb-mit-computer'],['05','Meldestelle-Ausgang-LtStb-ohne-computer'],['06','Meldestelle-Ausgang-LtStb-mit-computer']];
for(const [nr,v] of variants)test('Meldeweg '+nr+'-'+v,async({browser})=>{b=browser;await setup();await run(v)});
test('Meldeweg 07-Stabsstelle-Ausgang-Direkt-Email-computer',async({browser})=>{b=browser;await setup();await direct()});

