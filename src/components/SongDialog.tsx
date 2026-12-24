import {MasterAnalysis} from "./MasterAnalysis";
import {TrackFields} from "./Inspector";
import {Branches} from "./Branches";
import { useEffect, useState } from "react";
import { api, type VideoSummary, type FileRow } from "../api";
import { Modal } from "../ui";
import { useStore } from "../store";
import { TrackProduction } from "./TrackProduction";
import { TrackCovers } from "./TrackCovers";
import { packsKey, readList, type Pack } from "../studio";
import { collaboratorsKey, readCollaborators } from "../collaborators";

import { CoverImage } from "./CoverDrop";
import { openReleaseFlow } from "./ReleaseFlow";
import { openRelease, openVideos, openFileVideos, reveal } from "../actions";

export function SongDialog({file,page}:{file: FileRow; page:"details"|"lyrics"|"art"|"history"}) {
  const row = useStore(s=>s.files.find(f=>f.id===file.id)) ?? file;
  const settings = useStore(s=>s.settings);
  const versions = useStore(s=>s.files).filter(f=>f.track_id===row.track_id).sort((a,b)=>b.mtime-a.mtime);
  const contacts = readCollaborators(settings[collaboratorsKey]);
  const packs = readList<Pack>(settings[packsKey]).filter(p=>p.songs.some(s=>s.track===row.track_id || s.file===row.id));
  const st = useStore.getState;
  const colour = settings["colour."+row.track_id];
  const [tab,show]=useState<typeof page|"branches">(page);
  const [videos,setVideos]=useState<VideoSummary[]>([]);
  const [releases,setReleases]=useState<[string,string][]>([]);
  const playing=useStore(s=>s.currentId===row.id && s.playing);
  const close=()=>st().set({dialog:null});
  useEffect(()=>{
    if(!row.track_id)return;
    void api.songReleases(row.track_id).then(setReleases).catch(st().fail);
    void api.listVideos().then(setVideos).catch(st().fail);
  },[row.track_id]);
  const linked=videos.filter(v=>v.links.track_id===row.track_id || versions.some(f=>f.id===v.links.file_id)||releases.some(([id])=>id===v.links.release_id));
  return <Modal title="Song workspace" width={840} onClose={close}>
    <div className="sticky top-0 z-10 border-b border-line bg-panel p-4">
      <div className="flex items-center gap-4">
        <button className="grid size-16 shrink-0 place-items-center overflow-hidden rounded bg-raised text-dim" onClick={()=>show("art")} title="Manage cover">{row.cover_path?<CoverImage className="size-full object-cover" path={row.cover_path}/>:"Cover +"}</button>
        <div className="min-w-0 flex-1"><h2 className="truncate text-lg font-semibold">{row.final_title||row.title||row.filename}</h2>
        <p className="truncate text-dim">{[row.artist||row.tag_artist,row.bpm&&row.bpm+" BPM",row.key,row.filename].filter(Boolean).join(" · ")}</p></div>
        <button className="btn btn-primary" disabled={row.missing} onClick={()=>playing?st().set({playing:false}):st().play(row.id,versions.filter(f=>!f.missing).map(f=>f.id))}>{playing?"Pause":"Play"}</button>
        <MasterAnalysis file={row} key={row.id}/>
        <button className="btn" disabled={row.missing} onClick={()=>{close();openFileVideos(row);}}>Make video</button>
        <button className="btn" onClick={()=>{close();openReleaseFlow([row.track_id!],[row.id]);}}>Release…</button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">{([["history","Overview"],["details","Details"],["lyrics","Lyrics & FL Studio"],["art","Artwork"],["branches","Branches"]] as const).map(([id,label])=>
        <button key={id} className="btn view-toggle" aria-pressed={tab===id} onClick={()=>show(id)}>{label}</button>)}</div>
    </div>
    <div hidden={tab!=="details"} className="mx-auto max-w-2xl p-4"><TrackFields key={row.id} files={[row]}/></div>
    <div hidden={tab!=="lyrics"}><TrackProduction key={row.id} expanded file={row}/></div>
    {tab==="art" && row.track_id && <TrackCovers file={{...row, track_id:row.track_id}}/>}
    {tab==="branches"&&versions.length>0&&<Branches files={versions} current={row.id} onSelect={v=>{st().select([v.id]);st().set({dialog:{type:"song",page:"history",file:v}});}}/>}
    {tab==="history" &&
      <div className="space-y-4 p-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="border border-line p-3"><h3 className="label mb-1">Releases · {releases.length}</h3>
          {releases.map(([id,name])=><button className="block w-full truncate text-left hover:text-accent" key={id} onClick={()=>{close();openRelease(id);}}>{name}</button>)}</div>
          <div className="border border-line p-3"><h3 className="label mb-1">Videos · {linked.length}</h3>
          {linked.map(v=><button className="block w-full truncate text-left hover:text-accent" key={v.id} onClick={()=>{close();openVideos(null,v.id);}}>{v.title}</button>)}</div>
        </div>
        <div className="flex items-center gap-2"><label className="flex items-center gap-2">Track colour
          <input type="color" value={colour||"#c1abfa"} onChange={e=>st().saveSetting("colour."+row.track_id,e.target.value)}/></label>
          <button className="btn" onClick={()=>st().saveSetting("colour."+row.track_id,"")}>Clear</button>
          <button className="btn ml-auto" onClick={()=>show("details")}>Edit details</button></div>
        <button className="btn" onClick={()=>show("branches")}>Versions &amp; master · {versions.length}</button>
        <h3 className="label">Collaborations</h3>
        {!packs.length && <p className="text-dim">Recipient packs including this song will appear here.</p>}
        {packs.map(p=><button key={p.id} className="block w-full truncate text-left hover:text-accent" onClick={()=>reveal(p.path)}>{contacts.find(c=>c.id===p.recipient)?.name||"Former contact"} · {p.name} · {p.sent?"Sent "+p.sent:"Prepared "+p.created}</button>)}
      </div>}
  </Modal>;
}
