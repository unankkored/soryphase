import { useMemo, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { api, type FileRow } from "../api";
import { cues, reviseLyrics, lyricKey, lyricText, parseLyrics, plainLines, readLines, stamp, type Line } from "../lyrics";
import { useStore } from "../store";
import { Modal } from "../ui";
import { useEdits } from "../useEdits";

export function LyricsStudio({file, initial, apply, close, writing=false}: {
  writing?:boolean;
  file: FileRow; initial: string; apply?: (plain:string) => void; close: () => void;
}) {
  const key = lyricKey(file.id);
  const [seed] = useState(() => {
    const draft = readLines(useStore.getState().settings[key]);
    return draft.length ? draft : plainLines(initial);
  });
  const {value: lines, edit, undo, redo} = useEdits(seed);
  const [write,setWrite]=useState(writing);
  const [name,setName]=useState("");
  const historyKey="lyrics.history."+(file.track_id||file.id);
  type Revision={name:string;file:string;data:string};
  const raw=useStore(s=>s.settings[historyKey]);
  const history:Revision[]=useMemo(()=>{
    try {
      const entries=JSON.parse(raw||"[]");
      return entries.filter((e:Revision)=>typeof e?.name==="string"&&typeof e.data==="string"&&readLines(e.data).length);
    }catch{return [];}
  },[raw]);
  const [duration,setDuration] = useState((file.duration_ms ?? 0)/1000);
  const [at,setAt] = useState(0);
  const [paste,setPaste] = useState<string|null>(null);
  const [armed,arm] = useState(false);
  const [cursor,select] = useState(0);
  const [error,fail] = useState("");
  const [follow,setFollow] = useState(true);
  const audio = useRef<HTMLAudioElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const plain = lines.map(l => l.text).join("\n");
  const count = lines.filter(l => l.text.trim()).length;
  const synced = lines.filter(l => l.text.trim() && l.start != null).length;
  let warning = "";
  try { cues(lines,duration); } catch (e) { warning = String(e); }
  const current = lines.reduce((idx,l,i) => l.start != null && l.start <= at && l.text.trim() ? i : idx, -1);
  const active = at < (lines[current]?.end ?? duration) ? current : -1;
  const next = lines.findIndex((l,i) => i >= cursor && l.text.trim());
  const focus = armed ? next : active;
  useEffect(() => {
    if ((lines !== seed || useStore.getState().settings[key]) && JSON.stringify(lines) !== useStore.getState().settings[key]) useStore.getState().saveSetting(key,JSON.stringify(lines));
  },[lines,key,seed]);
  useEffect(() => {
    if (follow && focus >= 0) rows.current?.children[focus]?.scrollIntoView({block:"nearest"});
  },[focus,follow]);
  function update(i:number, patch:Partial<Line>, group="") {
    edit(lines.map((l,j) => j === i ? {...l,...patch} : l),group);
  }
  function mark() {
    if (next < 0 || !audio.current) return;
    update(next,{start: Math.round(audio.current.currentTime*1000)/1000, end:undefined});
    select(next+1);
    if (!lines.slice(next+1).some(l=>l.text.trim())) arm(false);
  }
  useEffect(() => {
    if (!armed) return;
    const keydown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || (e.target as HTMLElement)?.closest("textarea,input,select")) return;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) mark();
    };
    window.addEventListener("keydown",keydown,true);
    return () => window.removeEventListener("keydown",keydown,true);
  });
  async function download(ext:"lrc"|"txt"|"srt") {
    try {
      fail("");
      const content = lyricText(lines,duration,ext);
      const path = await save({defaultPath:file.filename.replace(/\.[^.]+$/,"")+"."+ext, filters:[{name:ext.toUpperCase(), extensions:[ext]}]});
      if (path) { await api.exportLyrics(path,content); useStore.getState().toast("Lyrics exported","ok"); }
    } catch(e) { fail(String(e)); }
  }
  return <Modal workspace title={"Lyrics · " + file.filename} onClose={close} footer={<>
    <span className="mr-auto text-dim">Autosaves per recording</span>
    {(["txt","lrc","srt"] as const).map(ext => <button key={ext} className="btn" title={!count?"Add lyrics first":ext!=="txt"&&(warning||count!==synced)?warning||"Time every line before exporting":"Save a separate "+ext.toUpperCase()+" file"} disabled={!count || (ext!=="txt" && (!!warning || count!==synced))}
      onClick={()=>void download(ext)}>Export {ext.toUpperCase()}</button>)}
    <button className="btn" onClick={close}>Back</button>
    {apply && <button className="btn btn-primary" onClick={()=>{apply(plain);close();}}>Use as song draft</button>}
  </>}>
    <div className="lyric-workspace flex h-[calc(100dvh-10rem)] min-h-[360px] flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn view-toggle" aria-pressed={write} onClick={()=>{arm(false);setWrite(true);}}>Write</button>
        <button className="btn view-toggle" aria-pressed={!write} onClick={()=>setWrite(false)}>Sync</button>
        <button className="btn" aria-expanded={paste!==null} onClick={()=>{arm(false);setPaste(paste===null?"":null);}}>Paste lyrics</button>
        <label className="btn cursor-pointer">Import TXT / LRC / SRT<input className="hidden" type="file" accept=".lrc,.txt,.srt" onChange={async e=>{
          const f=e.target.files?.[0]; e.target.value="";
          if (!f) return;
          try {
            if (f.size>500000) throw Error("Choose a file under 500 KB.");
            edit(parseLyrics(await f.text(), f.name.split(".").pop()!.toLowerCase()));
            arm(false);select(0);fail("");
          } catch(err) {fail(String(err));}
        }}/></label>
        <button className="btn" title="Replace draft with the plain lyrics, clearing all timestamps" onClick={()=>{edit(plainLines(initial));select(0);arm(false);}}>Load song text</button>
        <button className="btn" disabled={!undo} onClick={()=>{undo?.();select(Math.max(0,cursor-1));}}>Undo</button>
        <button className="btn" disabled={!redo} onClick={redo}>Redo</button>
        <span className="ml-auto text-dim">{plain.match(/\S+/g)?.length ?? 0} words · {synced} / {count} lines timed</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Draft name" className="field max-w-48" value={name} placeholder="Draft name" maxLength={64} onChange={e=>setName(e.target.value)}/>
        <button className="btn" disabled={!name.trim()||!count} onClick={()=>{
          useStore.getState().saveSetting(historyKey,JSON.stringify([{name:name.trim(),file:file.id,data:JSON.stringify(lines)},...history]));
          setName("");
        }}>Save version</button>
        <select aria-label="Restore lyric draft" className="field max-w-60" value="" disabled={!history.length} onChange={e=>{
          const saved=history[Number(e.target.value)];
          if(!saved)return;
          const restored=readLines(saved.data);
          edit(saved.file===file.id?restored:restored.map(l=>({text:l.text,start:null})));
          arm(false);select(0);fail("");
        }}>
          <option value="" disabled>Saved drafts · {history.length}</option>
          {history.map((h,i)=><option key={i} value={i}>{h.name}{h.file===file.id?"":" · words only"}</option>)}
        </select>
        {plain!==initial&&<span className="text-dim">Different words · Load song text resets timing</span>}
      </div>
      {paste!==null && <div className="flex min-h-0 flex-col gap-2">
        <textarea autoFocus aria-label="Plain lyrics" className="field min-h-16 resize-y" rows={5} maxLength={500000}
          placeholder="Paste your lyrics here. Each line becomes a separate cue." value={paste} onChange={e=>setPaste(e.target.value)}/>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn btn-primary" disabled={!paste.trim()} onClick={()=>{
            edit(plainLines(paste.trim()));setPaste(null);arm(false);select(0);fail("");
          }}>{count?"Replace draft and timing":"Use lyrics"}</button>
          {!!count && <button className="btn" disabled={!paste.trim()} onClick={()=>{
            edit([...lines,...plainLines(paste.trim())]);setPaste(null);arm(false);select(lines.length);fail("");
          }}>Append lines</button>}
          <button className="btn" onClick={()=>setPaste(null)}>Cancel</button>
        </div>
      </div>}
      <div className="flex items-center gap-3">
        <audio ref={audio} controls className="h-10 min-w-0 flex-1" src={convertFileSrc(file.path)} onLoadedMetadata={e=>setDuration(e.currentTarget.duration)}
          onTimeUpdate={e=>setAt(e.currentTarget.currentTime)} onError={()=>fail("Playback unavailable. Check the audio file and format.")}/>
        <button className="btn" onClick={()=>{ setWrite(false); if (next<0) select(0); arm(!armed); }}>{armed?"Stop timing":"Start timing"}</button>
        {armed && <button className="btn btn-primary" disabled={next<0} onClick={mark}>Stamp line · Space</button>}
        <label><input type="checkbox" checked={follow} onChange={e=>setFollow(e.target.checked)}/> Follow</label>
      </div>
      <p className="text-dim">{write?"Write one line per cue. Check timing after replacing lines. Undo restores the previous draft.":armed ? "Play the song and press Space as each highlighted line starts. Click a line number to retime from there." :
        "Edit the lines or paste a verse. Click a time to listen. Finish timing every line to use it in Videos → Lyrics."}</p>
      {(error || warning) && <p className="text-warn" role="alert">{error || warning}</p>}
      {write&&<textarea className="field min-h-0 flex-1 resize-none p-4 text-base leading-7" aria-label="Write lyrics" maxLength={500000} value={plain} placeholder="Write your first line…" onChange={e=>{edit(reviseLyrics(lines,e.target.value),"write");select(0);}}/>}
      <div hidden={write} className="min-h-0 flex-1 overflow-y-auto border border-line" ref={rows}>
        {lines.map((l,i)=><div key={i} className={"flex items-center gap-2 border-b border-line px-2 py-1 "+(i===focus?"bg-accent-soft":i===active?"bg-raised":"")}>
          <button className="btn w-12" title="Time from here" onClick={()=>{select(i);arm(true);}}>{i+1}</button>
          <button className="btn num w-28" disabled={l.start==null} onClick={()=>{if(audio.current) audio.current.currentTime=l.start!;}}>{l.start==null?"—":stamp(l.start)}</button>
          <input className="field max-w-24" aria-label={"Line "+(i+1)+" seconds"} type="number" min={0} max={duration} step={0.01} placeholder="sec"
            value={l.start??""} onChange={e=>update(i,{start:e.target.value===""?null:+e.target.value,end:undefined},"time"+i)}/>
          <textarea className="field min-w-0 flex-1" rows={Math.min(4,l.text.split("\n").length)} aria-label={"Lyric line "+(i+1)} value={l.text}
            onChange={e=>update(i,{text:e.target.value},"text"+i)}
            onPaste={e=>{
              const text=e.clipboardData.getData("text");
              if(!text.includes("\n")) return;
              e.preventDefault();
              edit([...lines.slice(0,i),...plainLines(l.text.slice(0,e.currentTarget.selectionStart)+text.trimEnd()+l.text.slice(e.currentTarget.selectionEnd)).map((p,j)=>j?p:{...l,text:p.text}),...lines.slice(i+1)]);
            }}/>
          <button className="btn" title="Insert line below" onClick={()=>edit([...lines.slice(0,i+1),...plainLines(""),...lines.slice(i+1)])}>+</button>
          <button className="btn" title="Remove line" onClick={()=>edit(lines.length===1?plainLines(""):lines.filter((_,j)=>j!==i))}>×</button>
        </div>)}
      </div>
    </div>
  </Modal>;
}
