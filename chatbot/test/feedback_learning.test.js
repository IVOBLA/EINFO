import {describe,it,expect} from "vitest";
import {buildFeedbackLearningContext} from "../server/suggestion_filter.js";
const row=(overrides={})=>({scenario_id:"old",suggestion_id:"x",role_id:"S3",title:"Straße prüfen",description:"Erkundung",notes:"Begründung",helpful:false,...overrides});
describe("dauerhaftes Erfahrungswissen",()=>{
  it("berücksichtigt nur wiederholt negativ bewertete Vergleichsvorschläge",()=>{
    expect(buildFeedbackLearningContext([row()])).toBe("");
    expect(buildFeedbackLearningContext([row(),row()])).toBe("");
    expect(buildFeedbackLearningContext([row(),row({suggestion_id:"y"})])).toContain("Wiederholt ungeeignet:");
  });
  it("verwendet fachliche Korrekturen ohne Sicherheitsregeln zu überschreiben",()=>{
    const context=buildFeedbackLearningContext([row({helpful:true,corrected_title:"Zufahrt erkunden"})]);
    expect(context).toContain("Zufahrt erkunden");
    expect(context).toContain("Sicherheitsregeln haben Vorrang");
  });
});
