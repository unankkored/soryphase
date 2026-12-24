import {Slider} from "./Slider";
import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { api, errText, type FileRow } from "../api";
import { fmtDuration, fmtFormat, plural } from "../format";
import { useStore } from "../store";
import { Modal } from "../ui";
import { readList, shuffled, uniqueSongs, type Cue } from "../studio";
import { openReleaseFlow } from "../releaseFlowStore";
import { CoverImage } from "./CoverDrop";

export const shortlistKey = "library.lastShortlist";
const st = useStore.getState;

/** A pass only advances this queue. Keeps are ordinary, immediately saved collection members. */
export function Shortlist({ files: input, onClose }: { files: FileRow[]; onClose: () => void }) {
  const collections = useStore(s => s.collections);
  const lastId = useStore(s => s.settings[shortlistKey]);
  const [destination, setDestination] = useState(() => collections.find(c => c.id === lastId)?.id ??
    collections.find(c => c.name.toLowerCase() === "shortlist")?.id ?? "");
  const [name, setName] = useState("Shortlist");
  const [index, setIndex] = useState(0);
  const [files,setFiles]=useState(()=>uniqueSongs(input));
  const [length,setLength]=useState(0);
  const [from,setFrom]=useState("start");
  const [automatic,setAutomatic]=useState(false);
  const begin=useRef(0);
  const [decisions,setDecisions]=useState<{id:string; action:string}[]>([]);
  const kept=decisions.filter(d=>d.action==="keep").length;
  const session="shortlist.progress";
  const touched=useRef(false);
  const [resume,setResume]=useState<string|undefined>(()=>st().settings[session]);
  const picks=files.filter(f=>decisions.some(d=>d.action==="keep"&&d.id===f.id));
  const remaining=files.slice(index).reduce((s,f)=>s+Math.min(length||Infinity,(f.duration_ms||0)/1000),0);
  function decide(action:string) {
    if(!file)return;
    setDecisions(prev=>[...prev,{id:file.id,action}]);
    jump(index+1);
  }
  async function undo() {
    const last=decisions.at(-1);
    const prev=files.find(f=>f.id===last?.id);
    if(!last||!prev||busy)return;
    setBusy(true);
    try {
      if(last.action==="keep"&&prev.track_id&&destination) {
        await api.setCollectionMembers(destination,[prev.track_id],false);
        st().set({collections:await api.listCollections()});
      }
      setDecisions(decisions.slice(0,-1));
      jump(files.indexOf(prev));
    }catch(e){setError(errText(e));}finally{setBusy(false);}
  }
  useEffect(()=>{
    if(!decisions.length && !index) {
      if(touched.current){st().saveSetting(session,"");setResume(undefined);}
      return;
    }
    touched.current=true;
    st().saveSetting(session,JSON.stringify({ids:files.map(f=>f.id),index,decisions,destination,name}));
  },[decisions,index]);
  function restore() {
    try {
      const saved=JSON.parse(resume!);
      const byId=new Map(st().files.map(f=>[f.id,f]));
      const original:FileRow[]=saved.ids.map((id:string)=>byId.get(id));
      if(original.some(f=>!f||f.missing)||(saved.destination&&!collections.some(c=>c.id===saved.destination)))throw Error();
      setFiles(original);setDecisions(saved.decisions);setName(saved.name);setDestination(saved.destination);jump(saved.index);
      setResume(undefined);
    }catch{setError("Some saved files or the collection are unavailable.");}
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const audio = useRef<HTMLAudioElement>(null);
  const [autoplay, setAutoplay] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [volume, setVolume] = useState(() => {
    const initial = Number(localStorage.getItem("vestige.volume") ?? "0.9");
    return initial >= 0 && initial <= 1 ? initial : 0.9;
  });
  const file = files[index];
  const list = collections.find(c => c.id === destination);
  const already = file?.track_id && list?.track_ids.includes(file.track_id);
  const title = file?.final_title || file?.title || file?.filename;
  useEffect(() => { st().set({ playing: false }); }, []);
  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    el.volume = volume;
    if (autoplay) void el.play().catch(() => {});
    return () => el.pause();
  }, [index, autoplay,file?.id]);

  function jump(next: number) {
    setError("");
    setTime(0);
    setPlaying(false);
    setAutoplay(!!audio.current && !audio.current.paused);
    setIndex(next);
  }

  async function keep() {
    if (!file?.track_id || busy || already) return;
    setBusy(true);
    setError("");
    try {
      const id = destination || await api.saveCollection(null, name.trim());
      if (!destination) {
        setDestination(id);
        st().set({ collections: await api.listCollections() });
      }
      await api.setCollectionMembers(id, [file.track_id], true);
      st().set({ collections: await api.listCollections() });
      st().saveSetting(shortlistKey, id);
      decide("keep");
    } catch (e) { setError(errText(e)); }
    finally { setBusy(false); }
  }

  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(busy||e.ctrlKey||e.altKey||e.metaKey||e.repeat||(e.target as Element)?.matches?.("input,select,textarea"))return;
      const k=e.key.toLowerCase();
      if(!["k","p","m","s","u"," "].includes(k))return;
      if(k===" "&&(e.target as Element)?.matches?.("button")) return;
      e.preventDefault(); e.stopPropagation();
      if(k==="u")void undo();
      else if(k===" ") {const a=audio.current;if(a?.paused)void a.play().catch(()=>{});else a?.pause();}
      else if(k==="k"){if(destination||name.trim())void keep();}
      else decide(k==="p"?"pass":k==="m"?"maybe":"skip");
    };
    window.addEventListener("keydown",key,true);
    return ()=>window.removeEventListener("keydown",key,true);
  });
  function cue(el:HTMLAudioElement){
    if(!file||!Number.isFinite(el.duration))return;
    const hook=readList<Cue>(st().settings["cues."+file.id]).find(c=>c.hook);
    begin.current=from==="hook"?Math.min(hook?.at||0,Math.max(0,el.duration-0.1)):
      from==="random"?Math.random()*Math.max(0,el.duration-(length||1)):0;
    el.currentTime=begin.current;
  }
  useEffect(()=>{if(audio.current)cue(audio.current);},[length,from]);
  return <Modal title="Shortlist" width={645} onClose={() => { if (!busy) onClose(); }}
    footer={<>
      <span className="mr-auto text-dim">{kept} added · {plural(files.length, "song")}</span>
      {list && <button className="btn" disabled={busy} onClick={() => {
        onClose();
        st().set({ collectionId: list.id, search: "" });
        st().select([]);
        st().setView("collections");
      }}>Open collection</button>}
      {file && <button className="btn" disabled={busy} title="Replace the player queue with the remaining songs" onClick={()=>{
        const queue=[...new Set(files.slice(index).map(f=>f.id))];
        onClose();
        st().play(file.id,queue);
      }}>Play remaining</button>}
      <button className="btn" disabled={busy} onClick={onClose}>Done</button>
    </>}>
    <div className="shortlist-panel space-y-4 p-4">
      <progress className="session-progress" aria-label="Songs reviewed" value={index} max={files.length||1}/>
      <label className="flex items-center gap-3"><span className="shrink-0 text-dim">Keep in</span>
        <select aria-label="Shortlist collection" className="field min-w-0" value={destination} disabled={busy || !!kept}
          onChange={event => { setDestination(event.target.value); setError(""); }}>
          <option value="">New collection…</option>
          {collections.map(collection => <option value={collection.id} key={collection.id}>{collection.name}</option>)}
        </select>
        {!destination && <input className="field min-w-0" aria-label="New shortlist name" value={name}
          disabled={busy} maxLength={80} onChange={event => setName(event.target.value)} />}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <select className="field w-auto" aria-label="Excerpt length" value={length} onChange={e=>setLength(+e.target.value)}>
          <option value={0}>Full length</option>{[15,30,60].map(v=><option key={v} value={v}>{v} sec</option>)}</select>
        <select className="field w-auto" aria-label="Excerpt start" value={from} onChange={e=>setFrom(e.target.value)}>
          <option value="start">From start</option><option value="random">Random point</option><option value="hook">Hook or start</option></select>
        <label className="flex items-center gap-1"><input type="checkbox" checked={automatic} onChange={e=>setAutomatic(e.target.checked)}/>Auto-next</label>
        <button className="btn" disabled={busy||!!decisions.length} onClick={()=>{jump(0);setFiles(shuffled(files));}}>Shuffle</button>
        {resume&&!decisions.length&&<button className="btn" disabled={busy} onClick={restore}>Resume</button>}
        <span className="num ml-auto">≤ {fmtDuration(remaining*1000)} left</span>
      </div>
      <p className="text-xs text-dim">K keeps immediately · P passes · M saves for review · S skips · U undoes. Files and ratings stay unchanged.</p>
      {file ? <>
        <div className="flex items-center gap-4 border-t border-line pt-4">
          {file.cover_path && <CoverImage path={file.cover_path} className="size-20 rounded-md" />}
          <div className="min-w-0 flex-1">
            <p className="label">Song {index + 1} of {files.length}</p>
            <h2 className="truncate text-xl font-semibold" title={title}>{title}</h2>
            <p className="truncate text-dim" title={file.filename}>{file.filename}</p>
            <p className="num mt-1 text-silver">{[file.artist || file.tag_artist, fmtFormat(file), file.bpm && `${file.bpm} BPM`, file.key].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
        <audio ref={audio} key={file.id} preload="metadata" src={convertFileSrc(file.path)}
          onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onLoadedMetadata={e=>cue(e.currentTarget)}
          onEnded={()=>{if(automatic){decide("skip");setAutoplay(true);}}}
          onTimeUpdate={e => {
            const el=e.currentTarget;
            setTime(el.currentTime);
            if(length && !el.paused && el.currentTime>=begin.current+length){
              el.pause();
              if(automatic){decide("skip");setAutoplay(true);} else el.currentTime=begin.current;
            }
          }}
          onError={() => setError("Couldn’t play this file. Check the source or pass to the next song.")} />
        <div className="flex items-center gap-3 rounded-lg border border-line bg-bg p-3">
          <button className="btn w-16 justify-center" aria-label="Shortlist playback" onClick={() => {
            const el = audio.current;
            if (el?.paused) void el.play().catch(() => setError("Couldn’t play this file. Try another export."));
            else el?.pause();
          }}>{playing ? "Pause" : "Play"}</button>
          <span className="num text-dim">{fmtDuration(time * 1000)}</span>
          <Slider className="min-w-0 flex-1 accent-accent" aria-label="Shortlist position" min={0}
            step={0.01} max={(file.duration_ms ?? 0) / 1000} disabled={!file.duration_ms} value={time}
            onChange={e => { if (audio.current) audio.current.currentTime = Number(e.target.value); }} />
          <span className="num text-dim">{fmtDuration(file.duration_ms)}</span>
          <Slider className="w-20 accent-accent" aria-label="Shortlist volume" min={0} max={1} step={0.01}
            value={volume} onChange={e => {
              const value = Number(e.target.value);
              setVolume(value);
              if (audio.current) audio.current.volume = value;
            }} />
        </div>
      </> : <p className="border-t border-line py-4 text-lg font-semibold">You’ve reached the end of this selection.</p>}
      {error && <p role="alert" className="text-warn">{error}</p>}
      <div className="flex gap-2">
        <button className="btn btn-lg" disabled={busy || index === 0} onClick={() => jump(index - 1)}>Previous</button>
        <button className="btn btn-lg" disabled={busy||!decisions.length} onClick={()=>void undo()}>Undo</button>
        {file && <>
          <button className="btn btn-lg ml-auto" disabled={busy} onClick={()=>decide("skip")}>Skip</button>
          <button className="btn btn-lg" disabled={busy} onClick={()=>decide("maybe")}>Maybe</button>
          <button className="btn btn-lg justify-center px-6" disabled={busy} onClick={() => decide("pass")}>{already ? "Next" : "Pass"}</button>
          <button className="btn btn-primary btn-lg min-w-28 justify-center" disabled={busy || !!already || (!destination && !name.trim())}
            onClick={() => void keep()}>{already ? "Already kept" : busy ? "Saving…" : "Keep"}</button>
        </>}
      </div>
      <div className="flex gap-2">
        {!file&&decisions.some(d=>d.action==="maybe"&&!list?.track_ids.includes(files.find(f=>f.id===d.id)?.track_id??""))&&<button className="btn" disabled={busy} onClick={()=>{
          const revisit=uniqueSongs(files.filter(f=>decisions.some(d=>d.id===f.id&&d.action==="maybe")&&!list?.track_ids.includes(f.track_id!)));
          if(!revisit.length)return;
          setFiles([...files,...revisit]);setDecisions(decisions.filter(d=>d.action!=="maybe"));jump(index===files.length?files.length:index);
        }}>Review maybes</button>}
        {picks.length>0&&<>
          <button className="btn" disabled={busy} onClick={()=>{onClose();openReleaseFlow([...new Set(picks.map(f=>f.track_id!))]);}}>Release picks</button>
          <button className="btn" disabled={busy} onClick={()=>{onClose();st().set({dialog:{type:"pack",files:uniqueSongs(picks)}});}}>Pack picks</button>
        </>}
      </div>
    </div>
  </Modal>;
}
