import {Slider} from "./Slider";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FileRow } from "../api";
import { openFileVideos } from "../actions";
import {shortcutFor} from "../shortcuts";
import { fmtDuration } from "../format";
import { useStore } from "../store";
import { Modal } from "../ui";
import { CoverImage } from "./CoverDrop";
import { readList, shuffled, type Cue } from "../studio";

const st = useStore.getState;
const stamp = (v:number) => fmtDuration(1000*v);
export function ListeningRoom({audio,file,time,total,peaks,rate,changeRate,draw}:{
  audio:HTMLAudioElement; file:FileRow; time:number; total:number; peaks:number[]|null;
  rate:number; changeRate:(rate:number)=>void; draw:(canvas:HTMLCanvasElement,peaks:number[]|null,progress:number)=>void;
}) {
  const key = "cues."+file.id;
  const raw = useStore(s=>s.settings[key]);
  const notes = useMemo(()=>readList<Cue>(raw),[raw]);
  const queue = useStore(s=>s.queue);
  const files = useStore(s=>s.files);
  const lookup = useMemo(()=>new Map(files.map(f=>[f.id,f])),[files]);
  const match=useStore(s=>s.settings["player.match"]==="on");
  const resume = useStore(s=>s.settings["player.resume"]==="on");
  const playing = useStore(s=>s.playing);
  const [text,setText]=useState("");
  const [zoom,setZoom]=useState(1);
  const [start,setStart]=useState(0);
  const [end,setEnd]=useState(total);
  const [loop,setLoop]=useState(false);
  const full=useStore(s=>s.fullscreenPlayer);
  const [devices,setDevices]=useState<MediaDeviceInfo[]>([]);
  const wave=useRef<HTMLCanvasElement>(null);
  const span=total/zoom;
  const left=Math.max(0,Math.min(total-span,time-span/2));
  const close=()=>st().set({playerOpen:false});
  const last=end || total;
  const jump=(sec:number)=>{ if(total) audio.currentTime=Math.min(total,Math.max(0,sec)); };
  const save=(items:Cue[])=>st().saveSetting(key,JSON.stringify(items.sort((a,b)=>a.at-b.at)));
  function add(hook=false) {
    if (!text.trim()&&!hook) return;
    save([...notes.map(n=>hook?{...n,hook:false}:n),{at:audio.currentTime,note:text.trim()||"Hook",hook}]);
    setText("");
  }
  useEffect(()=>{
    if(!wave.current || !total) return;
    const visible=peaks?.slice(Math.floor(left/total*peaks.length),Math.ceil((left+span)/total*peaks.length))??null;
    const redraw=()=>{if(wave.current)draw(wave.current,visible,(time-left)/span);};
    redraw(); window.addEventListener("resize",redraw);
    return ()=>window.removeEventListener("resize",redraw);
  },[peaks,total,span,left,time,full,draw]);
  useEffect(()=>{
    if(!loop || last<=start) return;
    const prior=audio.loop;
    audio.loop=true;
    const id=setInterval(()=>{if(!audio.paused && (audio.currentTime>=last||audio.currentTime<start))audio.currentTime=start;},25);
    return ()=>{clearInterval(id);audio.loop=prior;};
  },[audio,loop,start,last]);
  useEffect(()=>{ void navigator.mediaDevices?.enumerateDevices().then(d=>setDevices(d.filter(x=>x.kind==="audiooutput"))).catch(()=>{}); },[]);
  useEffect(()=>{
    if(full)return;
    const key=(e:KeyboardEvent)=>{
      if((e.target as HTMLElement)?.closest?.("input,textarea,select,button") || e.ctrlKey || e.altKey)return;
      if(e.code==="Space"){e.preventDefault();if(!e.repeat)st().set({playing:!st().playing});}
      if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();jump(audio.currentTime+(e.key==="ArrowRight"?5:-5));}
    };
    window.addEventListener("keydown",key);
    return ()=>window.removeEventListener("keydown",key);
  },[audio,total,full]);
  const clip={start,length:last-start};
  return <Modal title="Playback studio" width={880} onClose={close}>
    <div className="mx-auto max-w-6xl space-y-3 p-4">
      <div className="flex items-center gap-4">
        {file.cover_path && <CoverImage path={file.cover_path} className="size-16 rounded"/>}
        <div className="min-w-0 flex-1"><h2 className="truncate text-xl font-semibold">{file.final_title||file.title||file.filename}</h2>
          <p className="truncate text-dim">{[file.artist||file.tag_artist,file.filename,file.bpm&&file.bpm+" BPM",file.key].filter(Boolean).join(" · ")}</p></div>
        <button className="btn" disabled={queue.indexOf(file.id)<=0} onClick={()=>st().step(-1)}>Previous</button>
        <button className="btn" disabled={queue.indexOf(file.id)>=queue.length-1} onClick={()=>st().step(1)}>Next</button>
        <button className="btn" onClick={()=>st().set({fullscreenPlayer:true})}>Full screen</button>
      </div>
      <div className="rounded border border-line bg-bg p-3">
        <canvas ref={wave} className="h-24 w-full cursor-crosshair" title="Click to seek within the visible waveform"
          onClick={e=>{const r=e.currentTarget.getBoundingClientRect();jump(left+span*(e.clientX-r.left)/r.width);}}/>
        <div className="flex items-center gap-2">
          <button className="btn btn-primary w-16 justify-center" onClick={()=>st().set({playing:!playing})}>{playing?"Pause":"Play"}</button>
          <span className="num">{stamp(time)}</span>
          <Slider className="min-w-0 flex-1 accent-accent" aria-label="Song position" min={0} max={total} step={0.01} value={time} onChange={e=>jump(+e.target.value)}/>
          <span className="num">{stamp(total)}</span>
          <select className="field w-auto" aria-label="Waveform zoom" value={zoom} onChange={e=>setZoom(+e.target.value)}>
            {[1,2,4,8,16].map(n=><option key={n} value={n}>Zoom {n}×</option>)}</select>
          <select className="field w-auto" aria-label="Playback speed" value={rate} onChange={e=>changeRate(+e.target.value)}>
            {[0.5,0.75,0.9,1,1.1,1.25,1.5,2].map(n=><option key={n} value={n}>{n}× speed</option>)}</select>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" onClick={()=>setStart(Math.max(0,Math.min(time,last-0.1)))}>In · {stamp(start)}</button>
        <Slider aria-label="Clip start" min={0} max={total} step={0.01} value={start} onChange={e=>setStart(Math.max(0,Math.min(last-0.1,+e.target.value)))}/>
        <Slider aria-label="Clip end" min={0} max={total} step={0.01} value={last} onChange={e=>setEnd(Math.min(total,Math.max(start+0.1,+e.target.value)))}/>
        <button className="btn" onClick={()=>setEnd(Math.min(total,Math.max(time,start+0.1)))}>Out · {stamp(last)}</button>
        <button className="btn view-toggle" aria-pressed={loop} onClick={()=>{if(!loop)jump(start);setLoop(!loop);}}>Loop selection</button>
        <button className="btn" disabled={clip.length<0.1} onClick={()=>{close();st().set({playing:false,dialog:{type:"pack",files:[file],clip}});}}>Export clip…</button>
        <button className="btn" disabled={clip.length<0.1} onClick={()=>{close();st().set({playing:false});openFileVideos(file,undefined,clip);}}>Make video</button>
      </div>
      <div className="grid grid-cols-[1.5fr_1fr] gap-4">
        <div className="min-w-0"><h3 className="label mb-2">Timestamp notes · {shortcutFor(st().settings,"bookmark")} to bookmark</h3>
          <form className="mb-2 flex gap-2" onSubmit={e=>{e.preventDefault();add();}}>
            <input className="field min-w-0 flex-1" placeholder="Note at playhead…" aria-label="Timestamp note" value={text} onChange={e=>setText(e.target.value)}/>
            <button className="btn" disabled={!text.trim()}>Add note</button>
            <button type="button" className="btn" onClick={()=>add(true)}>Mark hook</button>
          </form>
          {notes.map((n,i)=><div className="flex items-center gap-2 border-t border-line py-1" key={i}>
            <button className="min-w-0 flex-1 truncate text-left" onClick={()=>jump(n.at)} title={n.note}><span className="num mr-2 text-accent">{stamp(n.at)} {n.hook&&"◆"}</span>{n.note}</button>
            <button className="btn btn-ghost" onClick={()=>{setStart(n.at);setEnd(Math.min(total,notes.find(x=>x.at>n.at)?.at??n.at+30));jump(n.at);}}>Select clip</button>
            <button className="btn btn-ghost" aria-label={"Remove note "+n.note} onClick={()=>save(notes.filter(x=>x!==n))}>×</button></div>)}
        </div>
        <div className="min-w-0"><div className="mb-2 flex items-center justify-between"><h3 className="label">Queue · {queue.length}</h3>
          <button className="btn" title="Review this queue from the current song, one copy per song" onClick={()=>{
            const start=Math.max(0,queue.indexOf(file.id));
            const ordered=[...queue.slice(start),...queue.slice(0,start)].map(id=>lookup.get(id)).filter((f):f is FileRow=>!!f?.track_id&&!f.missing);
            if(ordered.length)st().set({playerOpen:false,playing:false,dialog:{type:"shortlist",files:ordered}});
          }}>Shortlist</button>
          <button className="btn" onClick={()=>st().set({queue:[file.id,...shuffled(queue.filter(x=>x!==file.id))]})}>Shuffle</button>
          <button className="btn" onClick={()=>st().set({queue:[file.id]})}>Clear queue</button></div>
          {queue.map(id=><div key={id} className="flex items-center gap-2 border-t border-line py-1">
            <button className={"flex-1 truncate text-left "+(id===file.id?"text-accent":"")} disabled={!lookup.has(id)} onClick={()=>st().play(id,queue)}>{lookup.get(id)?.title||lookup.get(id)?.filename||"Unavailable"}</button>
            {id!==file.id&&<button aria-label="Remove queued song" onClick={()=>st().set({queue:queue.filter(x=>x!==id)})}>×</button>}</div>)}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-2">
        <label className="flex items-center gap-2" title="Playback only. Reduces measured tracks above −16 LUFS."><input type="checkbox" checked={match} onChange={e=>st().saveSetting("player.match",e.target.checked?"on":"off")}/>Match loudness</label>
        {match&&<span className="num text-dim">{file.lufs==null?"Measure this track in Master analysis":Math.min(0,-16-file.lufs).toFixed(1)+" dB"}</span>}
        <label className="flex items-center gap-2"><input type="checkbox" checked={resume} onChange={e=>st().saveSetting("player.resume",e.target.checked?"on":"off")}/>Resume position</label>
        <label className="flex items-center gap-2"><input type="checkbox" defaultChecked={audio.preservesPitch} onChange={e=>audio.preservesPitch=e.target.checked}/>Preserve pitch when changing speed</label>
        {devices.length>0 && "setSinkId" in audio && <select className="field w-auto" aria-label="Output device" defaultValue={audio.sinkId}
          onChange={e=>{const select=e.currentTarget;void audio.setSinkId(select.value).catch(err=>{select.value=audio.sinkId;st().fail(err);});}}>
          <option value="">System default</option>{devices.filter(d=>d.deviceId).map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||"Output "+(i+1)}</option>)}</select>}
      </div>
    </div>
  </Modal>;
}
