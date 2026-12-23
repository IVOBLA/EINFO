import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";

const row=(id,role,helpful,title)=>({scenario_id:"lage",suggestion_id:id,role_id:role,helpful,title,description:"Details "+title,notes:"",changed_at:"2026-12-23T09:00:00Z"});
const rows=[row("1","S2",false,"Drohnenbild anfordern"),row("2","S2",true,"Pegelstand abfragen"),
  row("3","S4",false,"Feldküche anfordern"),row("4","S4",true,"Treibstoff bestellen")];
const task=title=>({id:title,title,desc:"",status:"Neu"});

describe("Bewertungen im Prompt der Lageanalyse",()=>{
  let filter;
  beforeEach(async()=>{
    vi.resetModules();
    vi.stubEnv("EINFO_INTERNAL_SERVICE_TOKEN","test");
    vi.stubGlobal("fetch",vi.fn(async url=>({ok:true,json:async()=>String(url).endsWith("chatbot-feedback")
      ?{scope:{id:"lage"},rows,learning:false}
      :{scope:{id:"lage"},protocol:[],board:{columns:{}},taskBoards:{S2:{items:[task("Lagekarte führen")]},S4:{items:[task("Quartier planen")]}}}})));
    filter=await import("../server/suggestion_filter.js");
    await filter.initSuggestionFilter();
  });
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

  it("der gemeinsame Prompt mehrerer Rollen enthält weder Bewertungen noch Aufgabentexte",async()=>{
    const context=await filter.getExcludeContextForPrompt(["S2","S4"]);
    for(const text of [...rows.map(r=>r.title),"Lagekarte führen","Quartier planen"])expect(context).not.toContain(text);
  });
  it("der getrennte Prompt einer Rolle enthält nur deren eigene Bewertungen",async()=>{
    const context=await filter.getExcludeContextForPrompt(["S2"]);
    expect(context).toContain("Drohnenbild anfordern");
    expect(context).toContain("Pegelstand abfragen");
    expect(context).not.toContain("Feldküche");
    expect(context).not.toContain("Treibstoff");
    expect(context).toContain("Lagekarte führen");
    expect(context).not.toContain("Quartier planen");
  });
  it("abgelehnte Vorschläge werden nach der Gesamtanalyse weiterhin je Rolle entfernt",async()=>{
    const suggestion={title:"Drohnenbild anfordern",description:"Details Drohnenbild anfordern",priority:"medium"};
    expect(await filter.filterSuggestionsForRole([suggestion],"S2")).toEqual([]);
    expect(await filter.filterSuggestionsForRole([suggestion],"S4")).toEqual([suggestion]);
    // Doppelte Vorschläge zu vorhandenen Aufgaben fallen ebenfalls nach der Antwort weg.
    expect(await filter.filterSuggestionsForRole([{title:"Quartier planen",description:"",priority:"medium"}],"S4")).toEqual([]);
  });
});
