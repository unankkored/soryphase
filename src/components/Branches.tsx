import {trackGroups} from "../trackLibrary";
import {CompareAudio} from "./CompareAudio";
import {fmtDate,fmtDuration} from "../format";
import {useState} from "react";
import {open} from "@tauri-apps/plugin-dialog";
import {invoke} from "@tauri-apps/api/core";
import {api,type FileRow} from "../api";
import {useStore} from "../store";
import {lineage,type Branch} from "../companion";
import {reveal} from "../actions";
const st=useStore.getState;
export function Branches({files,current,onSelect}:{files:FileRow[];current:string;onSelect:(file:FileRow)=>void}){
  const key="studio.branches."+files[0]!.track_id;
  const raw=useStore(s=>s.settings[key]);
  const [compare,setCompare]=useState<string[]>([]);
  const [comparing,showCompare]=useState(false);
  const id=current;
  const choose=(id:string)=>onSelect(files.find(f=>f.id===id)!);
  const takes=trackGroups(files,files)[0]?.versions??[];
  const [busy,setBusy]=useState(false);
  const [drafts,setDrafts]=useState<Record<string,string>>({});
  const all=useStore(s=>s.files);
  let tree:Record<string,Branch>;
  try{tree=JSON.parse(raw||"{}");}catch{return <p>Branch history unreadable. Restore a backup before editing.</p>;}
  const file=files.find(f=>f.id===id)??files[0]!;
  const project=all.find(f=>f.id===file.project_file_id&&f.ext.toLowerCase()==="flp"&&!f.missing);
  const selected=tree[file.id]||{};
  const draft=drafts[file.id]||"";
  function update(patch:Partial<Branch>){
    const next={...tree,[file.id]:{...selected,...patch}};
    st().saveSetting(key,JSON.stringify(next));
  }
  function walk(parent:string,depth:number):{f:FileRow;depth:number}[]{
    if(depth>files.length)return [];
    return files.filter(f=>(tree[f.id]?.parent||"")===parent).flatMap(f=>[{f,depth},...walk(f.id,depth+1)]);
  }
  const ordered=walk("",0);
  for(const f of files)if(!ordered.some(x=>x.f.id===f.id))ordered.push({f,depth:0});
  async function copy(target:FileRow){
    setBusy(true);
    try{
      const destination=await open({directory:true,multiple:false});
      if(!destination)return;
      const path=await invoke<string>("studio_snapshot",{id:target.id,destination});
      update({copies:[path,...(selected.copies??[])]});
    }catch(e){st().fail(e);}finally{setBusy(false);}
  }
  return <div className="studio-desk">
    <div className="flex items-center gap-2"><strong className="mr-auto">Versions · {files.length} files</strong>
      <button className="btn" disabled={compare.length!==2} onClick={()=>showCompare(true)}>Compare · {compare.length}/2</button></div>
    {comparing&&<CompareAudio files={compare.map(id=>files.find(f=>f.id===id)!)} onClose={()=>showCompare(false)}/>}
    {ordered.map(({f:entry,depth})=>{
      const formats=takes.find(t=>t.files.some(x=>x.id===entry.id))?.files.filter(x=>tree[x.id]?.parent===tree[entry.id]?.parent)??[entry];
      if(formats[0]?.id!==entry.id)return null;
      const f=formats.find(x=>x.id===id)??formats.find(x=>compare.includes(x.id))??entry;
      return <div className="studio-row" style={{marginLeft:Math.min(depth,8)*16}} key={f.id}>
      <input type="checkbox" aria-label={"Compare "+f.filename} checked={compare.includes(f.id)} disabled={f.missing||(!compare.includes(f.id)&&compare.length>=2)} onChange={e=>setCompare(e.target.checked?[...compare,f.id]:compare.filter(x=>x!==f.id))}/>
      {formats.some(x=>x.id!==f.id&&compare.includes(x.id))&&<button className="btn" onClick={()=>setCompare(compare.filter(id=>!formats.some(x=>x.id===id)))}>Clear take</button>}
      <button disabled={busy} aria-pressed={file.id===f.id} className="btn view-toggle min-w-0 flex-1 truncate text-left" onClick={()=>choose(f.id)}>{depth?"└ ":""}{tree[f.id]?.label||f.version_label||f.filename}{f.preferred?" ★":""}</button>
      {formats.length>1?<select className="field w-28" aria-label={"Format for "+f.filename} value={f.id} disabled={busy} onChange={e=>choose(e.target.value)}>
        {formats.map(v=><option key={v.id} value={v.id}>{v.ext.toUpperCase()} {v.preferred?"★":""} {v.missing?"Missing":""}</option>)}</select>:<small>{f.ext.toUpperCase()} · {f.missing?"Missing":fmtDuration(f.duration_ms??0)}</small>}
      <button className="btn" disabled={f.missing} onClick={()=>st().play(f.id,[f.id])}>Listen</button>
      {f.preferred&&<button className="btn" disabled={f.missing&&!f.master_hash} onClick={()=>void api.lockMaster(f.id,!f.master_hash).then(()=>st().refresh()).catch(st().fail)}>{f.master_hash?"Unlock master":"Lock master"}</button>}
      {!f.preferred&&<button className="btn" disabled={f.missing||!!f.master_hash} title={f.master_hash?"Unlock the preferred master first":"Restore as the preferred file"} onClick={()=>void api.preferVersion(f.id).then(()=>st().refresh()).catch(st().fail)}>Prefer</button>}
    </div>})}
    <fieldset disabled={busy} className="space-y-3 min-w-0">
      <div className="flex items-center gap-2"><p className="mr-auto truncate font-semibold">{file.filename}</p><button className="btn" disabled={file.missing} onClick={()=>st().set({dialog:{type:"pack",files:[file]}})}>Export…</button></div>
      <p className="text-dim">{[fmtDate(file.mtime),fmtDuration(file.duration_ms??0),file.lufs!=null&&file.lufs+" LUFS",file.true_peak_db!=null&&file.true_peak_db+" dBTP"].filter(Boolean).join(" · ")}</p>
      {file.master_hash&&file.preferred&&<p className="text-warn">{file.master_hash===file.hash?"Official master · locked":"Locked master changed on disk"}</p>}
      <input key={file.id} className="field" placeholder="Version notes" aria-label={"Notes for "+file.filename} defaultValue={st().settings["version.notes."+file.id]||""} onBlur={e=>st().saveSetting("version.notes."+file.id,e.target.value)}/>
      <div className="studio-grid">
        <label>Branch name<input className="field" aria-label="Branch name" maxLength={90} value={selected.label||""} onChange={e=>update({label:e.target.value})}/></label>
        <label>Based on<select className="field" aria-label="Based on" value={selected.parent||""} onChange={e=>update({parent:e.target.value})}><option value="">Original idea</option>
          {files.filter(f=>f.id!==file.id&&!lineage(f.id,tree).includes(file.id)).map(f=><option key={f.id} value={f.id}>{tree[f.id]?.label||f.filename}</option>)}</select></label>
        <label>Contributors<input className="field" maxLength={400} value={selected.credit||""} onChange={e=>update({credit:e.target.value})}/></label>
        <label>Remix notes<input className="field" maxLength={400} placeholder="Private by default" value={selected.rights||""} onChange={e=>update({rights:e.target.value})}/></label>
      </div>
      <p className="text-dim">Local notes only. Snapshots are separate verified copies. FLP copies do not include samples or plugins.</p>
      <div className="flex gap-2"><button disabled={file.missing} className="btn" onClick={()=>void copy(file)}>Snapshot audio…</button>
        <button className="btn" disabled={!project} title={project?.filename||"Link an FLP in Lyrics & FL Studio first"} onClick={()=>project&&void copy(project)}>Snapshot FLP…</button></div>
      {selected.copies?.map(path=><button key={path} className="block w-full truncate text-left text-accent" onClick={()=>reveal(path)}>Reveal · {path}</button>)}
      <div className="flex gap-2"><input className="field" aria-label="Version suggestion" placeholder="Leave a suggestion for this take" maxLength={600} value={draft} onChange={e=>setDrafts({...drafts,[file.id]:e.target.value})}/>
        <button className="btn" disabled={!draft.trim()} onClick={()=>{update({notes:[{text:draft.trim(),at:new Date().toLocaleDateString(),accepted:false},...selected.notes??[]]});setDrafts({...drafts,[file.id]:""});}}>Add suggestion</button></div>
      {selected.notes?.map((n,i)=><div className="studio-row" key={i}><p className="flex-1 break-words min-w-0">{n.text} <small>{n.at}</small></p><button className="btn" aria-pressed={n.accepted} onClick={()=>update({notes:selected.notes?.map((v,j)=>i===j?{...v,accepted:!v.accepted}:v)})}>{n.accepted?"Accepted · reopen":"Accept"}</button>
        <button className="btn" onClick={()=>{setDrafts({...drafts,[file.id]:n.text});}} disabled={!!draft}>Quote</button></div>)}
    </fieldset>
  </div>;
}
