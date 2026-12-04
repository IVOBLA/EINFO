// Exercise templates are read-only for the chatbot. Admin updates go through EINFO.
import {chatbotDatabaseRegistry} from "./database_registry.js";
let cachedTemplates=null;
const safeKey=id=>typeof id==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(id);

export async function loadAllTemplates(){
  const rows=await chatbotDatabaseRegistry.withConfigDbClient(async c=>(await c.query(
    "SELECT template FROM public.chatbot_scenario_templates ORDER BY template_key")).rows);
  cachedTemplates=rows.map(({template:t})=>({
    id:t.id,title:t.title,description:t.description||"",difficulty:t.difficulty||"medium",
    duration_minutes:t.duration_minutes||60,mode:t.mode||"free",
    event_type:t.scenario_context?.event_type||"Unbekannt",_fileName:t.id+".json",file:t.id+".json"
  }));
  return cachedTemplates;
}
export async function loadTemplate(id){
  if(!safeKey(id))return null;
  return chatbotDatabaseRegistry.withConfigDbClient(async c=>(await c.query(
    "SELECT template FROM public.chatbot_scenario_templates WHERE template_key=$1",[id])).rows[0]?.template??null);
}
export function getTemplateList(){return cachedTemplates||[];}
export async function saveTemplate(){throw Object.assign(Error("Szenariovorlagen im EINFO-Adminpanel ändern"),{status:403});}
export async function deleteTemplate(){throw Object.assign(Error("Szenariovorlagen im EINFO-Adminpanel ändern"),{status:403});}

/**
 * Validiert ein Template
 */
export function validateTemplate(template) {
  const errors = [];
  
  if (!template?.id || typeof template.id !== "string") {
    errors.push("id fehlt oder ist ungültig");
  }
  if (!template?.title || typeof template.title !== "string") {
    errors.push("title fehlt oder ist ungültig");
  }
  if (template?.difficulty && !["easy", "medium", "hard"].includes(template.difficulty)) {
    errors.push("difficulty muss easy, medium oder hard sein");
  }
  if (template?.mode && !["free", "guided", "realtime"].includes(template.mode)) {
    errors.push("mode muss free, guided oder realtime sein");
  }
  
  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Erstellt eine Übung aus einem Template
 */
export async function createExerciseFromTemplate(templateId) {
  const template = await loadTemplate(templateId);
  if (!template) return null;
  
  const exerciseId = `ex_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  
  return {
    exerciseId,
    templateId: template.id,
    templateTitle: template.title,
    mode: template.mode || "free",
    initialState: template.initial_state || {},
    triggers: template.triggers || [],
    successCriteria: template.success_criteria || {}
  };
}
