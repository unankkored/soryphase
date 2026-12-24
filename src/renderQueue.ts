import {create} from "zustand";
import {invoke} from "@tauri-apps/api/core";
import {api,type VideoProject,type VideoDraft,type VideoExport} from "./api";
import {useStore} from "./store";

export type Aspect=VideoDraft["aspect"];
type Status="Queued"|"Rendering"|"Done"|"Failed"|"Cancelled"|"Interrupted";
type Job={id:string;aspect:Aspect|null;folder:string;status:Status;path?:string;error?:string};
type Batch={id:string;projectId:string;draft:VideoDraft;jobs:Job[]};
type Queue={batches:Batch[];paused:boolean;error:string;finished?:{id:string;path:string}};
const key="video.renderQueue.v1";
export const useQueue=create<Queue>(()=>({batches:[],paused:false,error:""}));
const state=useQueue.getState;
const set=useQueue.setState;
const app=useStore.getState;
let started=false;
let working=false;
let writes=Promise.resolve();
const pendingCancel=new Set<string>();

export function restoreQueue(){
  if(started)return;
  started=true;
  try{
    const raw=app().settings[key];
    if(!raw)return;
    const data=JSON.parse(raw);
    if(!Array.isArray(data.batches))throw Error();
    let interrupted=false;
    for(const b of data.batches){
      if(!b.draft||typeof b.draft.title!=="string"||!Array.isArray(b.jobs))throw Error();
      for(const job of b.jobs){
        if(job.status==="Rendering"){job.status="Interrupted";interrupted=true;}
      }
    }
    const pending=data.batches.some((b:Batch)=>b.jobs.some(j=>j.status==="Queued"));
    set({batches:data.batches,paused:pending||!!data.paused||interrupted});
    if(pending||interrupted)app().toast("Videos · Review unfinished exports in Render queue");
  }catch{set({error:"Could not read the saved render queue. Restore a database backup before exporting."});}
}

// Publish the next state to the UI immediately, but always commit it before launching a child.
function persist(patch:Partial<Queue>){
  if(state().error) return Promise.reject(Error(state().error));
  set(patch);
  const value=JSON.stringify({paused:state().paused,batches:state().batches});
  writes=writes.then(()=>api.setSetting(key,value));
  writes.catch(()=>set({error:"Queue storage failed. Restart and check your disk before retrying."}));
  return writes;
}
function update(id:string,patch:Partial<Job>){
  return persist({batches:state().batches.map(b=>({...b,jobs:b.jobs.map(j=>j.id===id?{...j,...patch}:j)}))});
}
export async function enqueue(project:VideoProject,folder:string,aspects:(Aspect|null)[]){
  restoreQueue();
  const batch:Batch={id:crypto.randomUUID(),projectId:project.id,draft:project.draft,
    jobs:aspects.map(aspect=>({id:crypto.randomUUID(),aspect,folder,status:"Queued"}))};
  await persist({batches:[...state().batches,batch]});
  kick();
  return batch.id;
}
export async function retryJobs(batchId:string,folder?:string,only?:string){
  await persist({batches:state().batches.map(b=>b.id!==batchId?b:{...b,jobs:b.jobs.map(j=>
    (!only||only===j.id)&&["Cancelled","Failed","Interrupted"].includes(j.status)
    ?{...j,folder:folder||j.folder,status:"Queued",error:undefined}:j)})});
  kick();
}
export async function pauseQueue(paused:boolean){
  await persist({paused});
  if(!paused)kick();
}
export async function clearHistory(){
  await persist({batches:state().batches.filter(b=>b.jobs.some(j=>j.status!=="Done"))});
}
export async function forgetBatch(id:string){
  await persist({batches:state().batches.filter(b=>b.id!==id||b.jobs.some(j=>j.status==="Rendering"||j.status==="Queued"))});
}
export async function cancelJob(id:string){
  const job=state().batches.flatMap(b=>b.jobs).find(j=>j.id===id);
  if(job?.status==="Queued"){await update(id,{status:"Cancelled"});return;}
  if(job?.status!=="Rendering")return;
  pendingCancel.add(id);
  // A click can beat the IPC that registers the process.
  while(pendingCancel.has(id)){
    if(await invoke<boolean>("cancel_render",{jobId:id}))break;
    await new Promise(resolve=>setTimeout(resolve,45));
  }
}
function kick(){void pump().catch(e=>app().fail(e));}
async function pump(){
  if(working)return;
  working=true;
  try{
    while(!state().paused&&!state().error){
      const batch=state().batches.find(b=>b.jobs.some(j=>j.status==="Queued"));
      const job=batch?.jobs.find(j=>j.status==="Queued");
      if(!batch||!job)return;
      await update(job.id,{status:"Rendering"});
      let output:VideoExport;
      try{
        if(pendingCancel.has(job.id))throw Error("Render cancelled");
        output=await invoke<VideoExport>("render_video",{id:batch.projectId,destination:job.folder,
          aspect:job.aspect,jobId:job.id,snapshot:batch.draft});
      }catch(e){
        const cancelled=String(e).includes("Render cancelled");
        await update(job.id,cancelled?{status:"Cancelled"}:{status:"Failed",error:String(e)});
        if(!cancelled)app().toast("Export failed · See Videos → Render queue","error");
        continue;
      }finally{pendingCancel.delete(job.id);}
      await update(job.id,{status:"Done",path:output.path});
      set({finished:{id:batch.projectId,path:output.path}});
      app().toast("MP4 exported · "+batch.draft.title,"ok");
    }
  }finally{working=false;}
}

