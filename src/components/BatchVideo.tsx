import {create} from "zustand";
import {QueueIcon} from "@phosphor-icons/react";
import {api} from "../api";
import {openUploads,openVideos} from "../actions";
import {uploadActivity,uploadStatus,uploadKey} from "../uploadActivity";
import {useMemo,useState} from "react";
import {open} from "@tauri-apps/plugin-dialog";
import {cancelJob,clearHistory,enqueue,forgetBatch,pauseQueue,retryJobs,useQueue} from "../renderQueue";
import {useStore} from "../store";
import {type VideoDraft,type VideoProject} from "../api";
import {reveal} from "../actions";
import {Modal} from "../ui";

const formats = [
  ["landscape","Landscape","1280×720"],
  ["portrait","Vertical","720×1280"],
  ["square","Square","720×720"],
] as const;
type Aspect=VideoDraft["aspect"];
const report=(e:unknown)=>useStore.getState().fail(e);

const jobPanel=create<{visible:boolean}>(()=>({visible:false}));
const setShow=(visible:boolean)=>jobPanel.setState({visible});

export function JobsButton({rail=false}:{rail?:boolean}) {
  return <QueueButton sidebar rail={rail} busy={false} openProject={id=>openVideos(null,id)}/>;
}

export function QueueButton({openProject,busy,sidebar=false,rail=false}:{openProject:(id:string)=>void;busy:boolean;sidebar?:boolean;rail?:boolean}){
  const inVideo=useStore(s=>s.view==="videos");
  const show=jobPanel(s=>s.visible) && sidebar!==inVideo;
  const scans=Object.values(useStore(s=>s.scans));
  const settings=useStore(s=>s.settings);
  const uploads=useMemo(()=>uploadActivity(settings).filter(a=>a.state==="failed"||a.state==="uploading"),[settings]);
  const {batches,paused,error}=useQueue();
  const active=batches.flatMap(b=>b.jobs).filter(j=>j.status==="Queued"||j.status==="Rendering").length;
  const issues=batches.filter(b=>b.jobs.some(j=>j.status==="Failed"||j.status==="Interrupted")).length;
  const total=active+scans.length+uploads.length+issues;
  return <>
    {sidebar?<button aria-label="Background jobs" className={rail?"jobs-rail":"command-trigger jobs-trigger"} data-active={total>0} onClick={()=>setShow(true)}>
      <QueueIcon size={rail?19:16}/>{!rail&&<>Jobs<span className="ml-auto num text-dim">{total||""}</span></>}
    </button>:<button aria-label="Render queue" className="btn" onClick={()=>setShow(true)}>Render queue{paused?" · paused":active?" · "+active:""}</button>}
    {show&&<Modal title="Background jobs" width={680} onClose={()=>setShow(false)} footer={<>
      <button className="btn mr-auto" disabled={!batches.some(b=>b.jobs.every(j=>j.status==="Done"))} onClick={()=>void clearHistory().catch(report)}>Clear completed</button>
      <button className="btn" onClick={()=>void pauseQueue(!paused).catch(report)}>{paused?"Resume queue":"Pause queue"}</button>
      <button className="btn btn-primary" onClick={()=>setShow(false)}>Close</button>
    </>}>
      <div className="space-y-3 p-4">
        {!!scans.length&&<section className="space-y-2">
          <h3 className="label">Library scans</h3>
          {scans.map(p=><div key={p.root_id} className="flex items-center gap-3">
            <div className="min-w-0 flex-1"><p className="truncate" title={p.current}>{p.current||"Finding files…"}</p>
            {p.phase==="indexing"&&<span className="num text-dim">{p.done} / {p.total}</span>}</div>
            <button className="btn" onClick={()=>void api.cancelScan(p.root_id).catch(report)}>Cancel scan</button>
          </div>)}
        </section>}
        {!!uploads.length&&<section className="space-y-2">
          <h3 className="label">YouTube · active and unresolved</h3>
          {uploads.map(a=><div className="flex items-center gap-3 border-b border-line pb-2" key={uploadKey(a.request.projectId,a.request.exportPath)}>
            <div className="min-w-0 flex-1"><p className="truncate">{a.request.title}</p>
              <span className="text-dim">{uploadStatus(a)}</span>{a.error&&<p className="break-words text-warn">{a.error}</p>}</div>
            <button className="btn" onClick={()=>{setShow(false);openUploads(a.request.projectId,a.request.exportPath);}}>Review upload</button>
          </div>)}
        </section>}
        <h3 className="label">Render queue</h3>
        {error&&<p role="alert">{error}</p>}
        <p className="text-dim">{paused?"Paused. Retry interrupted jobs, then resume the queue.":"Jobs run one at a time. Pause holds the next export. Cancel stops the selected job."} Removing history leaves MP4s on disk.</p>
        {batches.length>0&&<p className="text-xs text-dim">Jobs use the saved edit from when you queued them. Source files must remain available.</p>}
        {!batches.length&&<p>Choose Export MP4 or Batch export to add a job.</p>}
        {batches.map(b=><section key={b.id} className="card p-3">
          <div className="flex items-center gap-2"><strong className="mr-auto truncate">{b.draft.title}</strong>
            {b.jobs.some(j=>["Failed","Interrupted","Cancelled"].includes(j.status))&&<button className="btn" disabled={busy} title="Open the latest project. Retry uses the queued edit." onClick={()=>{setShow(false);openProject(b.projectId);}}>Open project</button>}
            {!b.jobs.some(j=>j.status==="Rendering"||j.status==="Queued")&&<button className="btn btn-ghost" onClick={()=>void forgetBatch(b.id).catch(report)}>Remove from history</button>}
          </div>
          {b.jobs.map(j=><div key={j.id} className="recipe-row">
            <div className="min-w-0 flex-1"><div>{j.aspect??b.draft.aspect} · {j.status}</div>
              <div className="truncate text-xs text-dim" title={j.path||j.folder}>{j.path||j.folder}</div>
              {j.error&&<div className="text-warn break-words">{j.error}</div>}
            </div>
            {j.path?<><button className="btn" onClick={()=>reveal(j.path!)}>Reveal</button>
             <button className="btn" title="Prepare this export for review before uploading" onClick={()=>{setShow(false);openUploads(b.projectId,j.path!);}}>YouTube…</button></>:
             j.status==="Rendering"||j.status==="Queued"?<button className="btn" onClick={()=>void cancelJob(j.id).catch(report)}>Cancel render</button>:
             <><button className="btn" onClick={()=>void retryJobs(b.id,undefined,j.id).catch(report)}>Retry</button>
             <button className="btn" onClick={async()=>{try{
               const dir=await open({directory:true,multiple:false});
               if(typeof dir==="string")await retryJobs(b.id,dir,j.id);
             }catch(e){report(e);}}}>Retry elsewhere…</button></>}
          </div>)}
        </section>)}
      </div>
    </Modal>}
  </>;
}

export function BatchVideo({draft,save,close}:{
  draft:VideoDraft;save:()=>Promise<VideoProject>;close:()=>void;
}){
  const [folder,setFolder]=useState("");
  const [chosen,setChosen]=useState<Aspect[]>(formats.map(([aspect])=>aspect));
  const [id,setId]=useState("");
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const {batches,paused}=useQueue();
  const jobs=batches.find(b=>b.id===id)?.jobs??[];
  const busy=saving||jobs.some(j=>j.status==="Rendering"||j.status==="Queued");
  const pending=chosen.filter(aspect=>!jobs.some(j=>j.aspect===aspect&&j.status==="Done"));
  async function start(){
    if(busy||!pending.length||!folder.trim())return;
    setSaving(true);setError("");
    try{
      if(id)await retryJobs(id,folder.trim());
      else setId(await enqueue(await save(),folder.trim(),chosen));
    }catch(e){setError(String(e));}
    finally{setSaving(false);}
  }
  return <Modal title="Batch export" width={560} onClose={()=>{if(!saving)close();}} footer={<>
    <span className="mr-auto text-dim" role="status">{jobs.filter(j=>j.status==="Done").length} of {chosen.length} saved</span>
    <button className="btn" disabled={saving} onClick={close}>{busy?"Run in background":"Close"}</button>
    {!busy&&!!pending.length&&<button className="btn btn-primary" disabled={!folder.trim()} onClick={()=>void start()}>
      {jobs.length?"Retry remaining":"Save and export"} ({pending.length})</button>}
  </>}>
    <div className="space-y-3 p-4">
      <strong className="block truncate">{draft.title}</strong>
      <p className="text-dim">{draft.fill?"Fill can crop edges on other canvases.":"Fit keeps the full frame."} Your saved canvas stays the same.</p>
      {paused&&<button className="btn" onClick={()=>void pauseQueue(false).catch(report)}>Resume queue</button>}
      {formats.map(([aspect,name,size])=>{
        const job=jobs.find(j=>j.aspect===aspect);
        return <div key={aspect} className="border-b border-line pb-2">
          <div className="flex items-center gap-3">
            <label className="flex flex-1 items-center gap-2"><input type="checkbox" checked={chosen.includes(aspect)}
              disabled={busy||!!jobs.length} onChange={e=>setChosen(e.target.checked?[...chosen,aspect]:chosen.filter(a=>a!==aspect))}/>
              {name} <span className="num text-dim">{size}</span></label>
            <span className={job?.error?"text-warn":"text-dim"}>{job?.status}</span>
            {(job?.status==="Queued"||job?.status==="Rendering")&&<button className="btn" onClick={()=>void cancelJob(job.id).catch(report)}>Cancel render</button>}
            {job?.path&&<button className="btn" title={job.path} onClick={()=>reveal(job.path!)}>Reveal</button>}
          </div>
          {job?.error&&<p className="break-words text-warn">{job.error}</p>}
        </div>;
      })}
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1">Export folder<input className="field mt-1" value={folder} disabled={busy} placeholder="Choose an existing folder" onChange={e=>setFolder(e.target.value)}/></label>
        <button className="btn" disabled={busy} onClick={async()=>{
          try{const dir=await open({directory:true,multiple:false});if(typeof dir==="string")setFolder(dir);}
          catch(e){setError(String(e));}
        }}>Browse…</button>
      </div>
      <p className="text-xs text-dim">Dimensions are added to each filename. Existing files stay untouched. View progress and retry jobs in Render queue.</p>
      {error&&<p role="alert" className="text-warn">{error}</p>}
    </div>
  </Modal>;
}

