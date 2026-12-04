// Fachliche, installationsunabhängige Defaults. Model host, embedding model,
// vector dimensions and hardware are deployment/index parameters, not search policy.
export const chatbotBehaviorFields=Object.freeze([
  ["ragTopK","RAG: maximale Trefferzahl",5,1,100,1],
  ["ragMaxContextChars","RAG: maximale Kontextzeichen",2500,100,100000,1],
  ["ragScoreThreshold","RAG: Mindestähnlichkeit",0.35,0,1,0.01],
  ["memoryLongScenarioMinItems","Gedächtnissuche: Mindestobjekte für langen Einsatz",100,1,100000,1],
  ["memoryMaxAgeMinutes","Gedächtnissuche: maximales Alter (Minuten)",720,1,10080,1],
  ["memoryRecencyHalfLifeMinutes","Gedächtnissuche: Halbwertszeit (Minuten)",120,1,10080,1],
  ["memoryLongScenarioTopK","Gedächtnissuche: Trefferzahl bei langem Einsatz",12,1,100,1],
  ["promptMaxBoardItems","Kontext: maximale Einsatzstellen",25,1,5000,1],
  ["promptMaxTasks","Kontext: maximale Aufgaben",50,1,5000,1],
  ["promptMaxProtocol","Kontext: maximale Meldungen",30,1,5000,1],
  ["defaultSeed","LLM: Zufallsstartwert",42,0,2147483647,1],
]);
export const defaultChatbotBehavior=Object.freeze(Object.fromEntries(chatbotBehaviorFields.map(([key,,value])=>[key,value])));
export function validateChatbotBehavior(value){
  if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==chatbotBehaviorFields.length)
    throw Object.assign(Error("Unvollständige KI-Kontextparameter"),{status:400});
  const result={};
  for(const [key,label,,min,max,step] of chatbotBehaviorFields){
    const n=value[key];
    if(typeof n!=="number"||!Number.isFinite(n)||n<min||n>max||step===1&&!Number.isInteger(n))
      throw Object.assign(Error(label+": ungültiger Wert ("+min+"–"+max+")"),{status:400});
    result[key]=n;
  }
  return result;
}
