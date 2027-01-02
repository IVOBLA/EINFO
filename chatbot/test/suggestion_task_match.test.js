import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";

let filter,boards;
const suggestion=(title,description="",extra={})=>({title,description,priority:"high",...extra});
const task=(title,desc="",status="Neu")=>({id:title,title,desc,status});
const run=(role,...suggestions)=>filter.filterSuggestionsForRole(suggestions,role);

describe("Vergleich der KI-Vorschläge mit vorhandenen Aufgaben",()=>{
  beforeEach(async()=>{
    vi.resetModules();
    vi.stubEnv("EINFO_INTERNAL_SERVICE_TOKEN","test");
    boards={};
    vi.stubGlobal("fetch",vi.fn(async url=>({ok:true,json:async()=>String(url).endsWith("chatbot-feedback")
      ?{scope:{id:"lage"},rows:[],learning:false}
      :{scope:{id:"lage"},protocol:[],board:{columns:{}},taskBoards:boards}})));
    filter=await import("../server/suggestion_filter.js");
  });
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

  it("verwirft keine fremden Vorschläge wegen der Ziffer im Rollenkürzel oder einer gleichen Zahl",async()=>{
    boards={S3:{items:[task("Ablöse für Probeweg 3 einteilen","15 Kräfte ab 13 Uhr")]},S4:{items:[task("Verpflegung für 60 Personen bestellen","4x vegetarisch")]}};
    const [rescue]=await run("S3",suggestion("Rettung der Bewohner am Bergweg planen","S3 plant die Rettung der 15 eingeschlossenen Personen."));
    expect(rescue.similarTask).toBeUndefined();
    const [power]=await run("S4",suggestion("Notstromdauer im Pflegezentrum Süd abfragen","S4 fragt die Dauer für 60 Personen ab."));
    expect(power.similarTask).toBeUndefined();
  });

  it("blendet einen Vorschlag aus, der gegenüber der offenen Aufgabe nichts Neues enthält",async()=>{
    boards={S2:{items:[task("Tragfähigkeit der Brücke Nord klären","S2 klärt die Tragfähigkeit bei Pegel 3,2 m.","In Bearbeitung")]}};
    expect(await run("S2",suggestion("Tragfähigkeit der Brücke Nord klären","Die Tragfähigkeit ist bei Pegel 3,2 m zu klären."))).toEqual([]);
  });

  it.each([
    ["anderer Ort im Titel","Medikamentenbedarf im Notquartier West klären","","Medikamentenbedarf im Notquartier Ost klären",""],
    ["andere Nummer","Ablöse für Probeweg 3 einteilen","","Ablöse für Probeweg 5 einteilen",""],
    ["andere Zone","Warnung für Zone A erstellen","","Warnung für Zone B erstellen",""],
    ["zusätzliche Maßnahme in der Beschreibung","Brücke prüfen","","Brücke prüfen","Brücke nicht betreten, sofort vollständig sperren und großräumig umfahren lassen."],
    ["Verneinung","Brücke Nord sperren","","Brücke Nord nicht sperren",""],
    ["weiterer Bedarf","Pumpen anfordern","","Weitere Pumpen anfordern",""],
    ["anderes Geschoß","Wohnung im EG räumen","","Wohnung im OG räumen",""],
    ["anderer Ort in der Beschreibung","Schadensstelle erkunden","Buchegg","Schadensstelle erkunden","Kirchau"]
  ])("lässt neuen Bedarf sichtbar: %s",async(_name,taskTitle,taskDesc,title,description)=>{
    boards={S3:{items:[task(taskTitle,taskDesc)]}};
    const result=await run("S3",suggestion(title,description));
    expect(result).toHaveLength(1);
    expect(result[0].similarTask).toEqual({title:taskTitle,status:"Neu"});
  });

  it("kennzeichnet umformulierte und erledigte Aufgaben, statt den Vorschlag zu verwerfen",async()=>{
    boards={S2:{items:[task("Tragfähigkeit der Brücke Nord klären","","Erledigt")]}};
    const same=await run("S2",suggestion("Tragfähigkeit der Brücke Nord klären"));
    const reworded=await run("S2",suggestion("Abfrage der Brückentragfähigkeit","S2 fragt die Tragfähigkeit der Brücke Nord ab."));
    for(const [row] of [same,reworded])expect(row.similarTask).toEqual({title:"Tragfähigkeit der Brücke Nord klären",status:"Erledigt"});
  });

  it("verrät keine Aufgaben anderer Rollen und übernimmt keine Kennzeichnung aus der Modellantwort",async()=>{
    boards={S2:{items:[task("Quartier planen","","Erledigt")]},S4:{items:[]}};
    const [row]=await run("S4",suggestion("Quartier planen","",{similarTask:{title:"erfunden",status:"Erledigt"}}));
    expect(row).not.toHaveProperty("similarTask");
  });

  it("der Prompt nennt weiterhin nur offene Aufgaben als vorhanden",async()=>{
    boards={S2:{items:[task("Lagekarte führen"),task("Pegel ablesen","","Erledigt")]}};
    const context=await filter.getExcludeContextForPrompt(["S2"]);
    expect(context).toContain("Lagekarte führen");
    expect(context).not.toContain("Pegel ablesen");
  });
});
