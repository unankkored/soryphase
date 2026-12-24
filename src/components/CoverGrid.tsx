import {Slider} from "./Slider";
import type { ReactNode } from "react";
import { useMemo } from "react";
import { useStore } from "../store";
import { fileMenu } from "../actions";
import { openMenu } from "../ui";
import { type TrackGroup, isReadableAudio } from "../trackLibrary";
import { Sleeve } from "./RecordDeck";
import { fmtDuration } from "../format";

export function CoverGrid({tracks,empty}:{tracks:TrackGroup[];empty:ReactNode}) {
  const compact=useStore(s=>s.settings["grid.style"]==="rows");
  const columns=useStore(s=>s.settings["grid.group"]||"All");
  const width=Number(useStore(s=>s.settings["grid.size"]))||145;
  const selection=useStore(s=>s.selection);
  const files=useStore(s=>s.files);
  const st=useStore.getState;
  const groups=useMemo(()=>{
    const map=new Map<string,TrackGroup[]>();
    const names=new Map(files.map(f=>[f.id,f.filename]));
    for(const t of tracks){
      const f=t.file;
      const key=(columns==="Artist"?f.artist||f.tag_artist:columns==="Key"?f.key:columns==="Status"?f.status:
        columns==="Project"?names.get(f.project_file_id??""):columns==="BPM"?f.bpm?.toString():
        columns==="Import month"?new Date(f.imported_at).toISOString().slice(0,7):"All")||"Unassigned";
      if(!map.has(key))map.set(key,[]);
      map.get(key)!.push(t);
    }
    return [...map].sort(([a],[b])=>a.localeCompare(b,undefined,{numeric:true}));
  },[files,tracks,columns]);
  const ordered=groups.flatMap(([,rows])=>rows.map(t=>t.file));
  const ids=ordered.map(f=>f.id);
  const queue=ordered.filter(isReadableAudio).map(f=>f.id);
  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-1">
      Group by<select aria-label="Group covers" className="field w-auto" value={columns} onChange={e=>st().saveSetting("grid.group",e.target.value)}>
        {["All","Artist","Project","Import month","Key","BPM","Status"].map(k=><option key={k}>{k}</option>)}</select>
      <button className="btn view-toggle" aria-pressed={compact} onClick={()=>st().saveSetting("grid.style",compact?"tiles":"rows")}>Compact cards</button>
      {!compact&&<><span className="ml-auto text-dim">Cover size</span><Slider aria-label="Cover size" min={100} max={280} step={5} value={width} onChange={e=>st().saveSetting("grid.size",e.target.value)}/></>}
    </div>
    <div className="min-h-0 flex-1 overflow-auto p-3">{!tracks.length&&empty}
      {groups.map(([name,list])=><section key={name}>
        <h3 className="label my-2">{name} · {list.length}</h3>
        <div className="grid gap-3" style={{gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,"+(compact?250:width)+"px),1fr))"}}>
          {list.map(({file:f})=>{
            const picked=selection.has(f.id);
            const title=f.final_title||f.title||f.filename;
            return <button key={f.id} className={(compact?"sleeve-row ":"")+"min-w-0 rounded border p-2 text-left "+(picked?"border-accent bg-accent-soft":"border-transparent hover:bg-hover")}
              style={{contentVisibility:"auto",containIntrinsicSize:"auto "+(compact?50:width+60)+"px"}}
              onClick={e=>{
                const anchor=st().anchor, a=anchor?ids.indexOf(anchor):-1,b=ids.indexOf(f.id);
                if(e.shiftKey&&a>=0)st().select(ids.slice(Math.min(a,b),Math.max(a,b)+1),anchor);
                else if(e.ctrlKey)st().select(picked?[...selection].filter(id=>id!==f.id):[...selection,f.id],f.id);
                else st().select([f.id]);
              }}
              draggable onDragStart={e=>e.dataTransfer.setData("application/x-vestige-files",JSON.stringify(picked?ids.filter(id=>selection.has(id)):[f.id]))}
              onDoubleClick={()=>{if(f.track_id)st().set({dialog:{type:"song",file:f,page:"history"}});}}
              onContextMenu={e=>{openMenu(e,fileMenu(picked?ordered.filter(x=>selection.has(x.id)):[f],queue));}}>
              <span className="sleeve block aspect-square overflow-hidden rounded"><Sleeve file={f}/></span>
              <span className="mt-2 block truncate font-semibold" title={title}>{title}</span>
              <span className="block truncate text-xs text-dim">{f.artist||f.tag_artist||f.ext.toUpperCase()} · {fmtDuration(f.duration_ms)}{compact&&f.bpm?" · "+f.bpm+" BPM":""}{compact&&f.key?" · "+f.key:""}</span>
            </button>;
          })}
        </div>
      </section>)}
    </div>
  </div>;
}
