import type {Collection,FileRow} from "./api";

export const recipeKey="automation.recipes.v1";
export interface Step {action:"tag"|"collection";value:string}
export const steps=(r:Recipe):Step[]=>[{action:r.action,value:r.value},...(r.extra??[])];
export interface Recipe {
  extra?:Step[];
  id:string; name:string; enabled:boolean; since:number; root:string; format:string;
  contains:string; status:string; action:"tag"|"collection"; value:string;
}
export function readRecipes(raw?:string):Recipe[]|null{
  if(!raw)return [];
  try{
    const data=JSON.parse(raw);
    if(Array.isArray(data)&&data.every(r=>r&&typeof r.enabled==="boolean"&&Number.isSafeInteger(r.since)&&r.since>=0&&
      ["id","name","root","format","contains","status","value"].every(k=>typeof r[k]==="string")&&
      (r.action==="tag"||r.action==="collection")&&r.value.trim()&&
      (r.extra===undefined||Array.isArray(r.extra)&&r.extra.length<=11&&r.extra.every((step:Step)=>step&&["tag","collection"].includes(step.action)&&typeof step.value==="string"&&step.value.trim()))))return data;
  }catch{/* Preserve unreadable settings. */}
  return null;
}

// Conditions apply to one physical version. Actions apply once to the logical song.
export function recipeMatches(rule:Recipe,files:FileRow[],collections:Collection[]){
  const actions=steps(rule);
  const membership=new Map(collections.map(c=>[c.id,new Set(c.track_ids)]));
  if(actions.some(a=>!a.value.trim()||a.action==="collection"&&!membership.has(a.value)))return [];
  const seen=new Set<string>();
  const contains=rule.contains.trim().toLowerCase();
  return files.filter(f=>{
    if(f.kind!=="audio"||f.missing||!f.track_id||seen.has(f.track_id)||f.imported_at<rule.since)return false;
    if(rule.root&&rule.root!==f.root_id||rule.status&&rule.status!==f.status)return false;
    if(rule.format&&rule.format!==f.ext.toLowerCase()||!f.filename.toLowerCase().includes(contains))return false;
    if(actions.every(a=>a.action==="collection"?membership.get(a.value)?.has(f.track_id!):
      f.tags.some(t=>t.toLowerCase()===a.value.trim().toLowerCase())))return false;
    seen.add(f.track_id);
    return true;
  });
}

export function pendingCount(raw:string|undefined,files:FileRow[],collections:Collection[]){
  return (readRecipes(raw)??[]).reduce((sum,r)=>r.enabled?sum+recipeMatches(r,files,collections).length:sum,0);
}

