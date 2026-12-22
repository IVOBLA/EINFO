import express from "express";
import {createConfigModuleStore} from "../services/configModuleStore.mjs";

const invalid=(message,status=400)=>Object.assign(Error(message),{status});
export function updatePromptTemplate(templates,name,content){
  if(!/^[A-Za-z0-9_-]+\.txt$/.test(name))throw invalid("invalid_template_name");
  if(!Object.hasOwn(templates,name))throw invalid("template_not_found",404);
  if(typeof content!=="string"||Buffer.byteLength(content)>131072||content.includes("\0"))
    throw invalid("invalid_content");
  return {...templates,[name]:content};
}
// Rule of the delivered chat template since Config revision 46. The migration
// never touches an edited template, so the admin panel points to the gap.
export const SOURCE_RULE="Nenne Quellen, Zitate, Paragraphen und Seitenzahlen nur, wenn sie im Abschnitt „WISSEN AUS DER KNOWLEDGE-BASE“ wörtlich vorkommen. Steht dort keine Fundstelle zur Frage, nenne keine Quellen, keine Zitate, keine Paragraphen und keine Seitenzahlen. Schreibe stattdessen kurz: „keine Fundstelle in der Wissensbasis“";
export function promptTemplateHints(templates){
  const name="chat_user_prompt.txt",text=templates?.[name];
  if(typeof text!=="string"||/keine\s+Fundstelle\s+in\s+der\s+Wissensbasis/i.test(text))return [];
  return [{name,message:"Die Chat-Vorlage wurde angepasst und deshalb beim Update nicht geändert. Ihr fehlt die Regel, dass Quellen nur bei Fundstellen in der Wissensbasis genannt werden. Ohne diese Regel kann der Chat Quellen erfinden.",rule:SOURCE_RULE}];
}
export function createPromptTemplateRoutes({requireAdmin,store=createConfigModuleStore("promptTemplates")}){
  const router=express.Router();
  const fail=(res,err)=>res.status(err.status||503).json({ok:false,error:err.message});
  router.get("/",async(_req,res)=>{
    try{
      const templates=await store.get();
      res.json({ok:true,templates:Object.keys(templates).sort().map(name=>({name,displayName:name.replace(/\.txt$/,"").replace(/_/g," ")})),hints:promptTemplateHints(templates)});
    }catch(err){fail(res,err);}
  });
  router.get("/:name",async(req,res)=>{
    try{
      const {name}=req.params,templates=await store.get();
      if(!Object.hasOwn(templates,name))throw invalid("template_not_found",404);
      res.json({ok:true,name,content:templates[name]});
    }catch(err){fail(res,err);}
  });
  router.put("/:name",requireAdmin,async(req,res)=>{
    try{
      await store.update(current=>updatePromptTemplate(current,req.params.name,req.body?.content),req.user?.id);
      res.json({ok:true,message:"Template gespeichert"});
    }catch(err){fail(res,err);}
  });
  return router;
}
