import {Slider} from "./Slider";
import { PlayIcon, PauseIcon, SkipBackIcon, SkipForwardIcon, RepeatIcon, SpeakerHighIcon, SpeakerSlashIcon, ArrowsOutIcon, DotsSixVerticalIcon, VinylRecordIcon, PictureInPictureIcon, ShuffleIcon } from "@phosphor-icons/react";
import { CoverImage } from "./CoverDrop";
import { shuffled, readList, type Cue } from "../studio";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { FullscreenPlayer } from "./FullscreenPlayer";
import { formatShortcut,shortcutFor,shortcutKey } from "../shortcuts";
import { ListeningRoom } from "./ListeningRoom";
import { dayKey } from "../activity";
import { api } from "../api";
import { fmtDuration, fmtFormat } from "../format";
import { playbackQueue, useStore } from "../store";

function drawWave(canvas: HTMLCanvasElement, peaks: number[] | null, progress: number) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const g = canvas.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const style=getComputedStyle(canvas);
  const accent=style.getPropertyValue("--wave").trim()||style.getPropertyValue("--color-accent").trim()||"#c9b3ff";
  const mid = h / 2;
  if (!peaks || peaks.length === 0) {
    g.fillStyle = "#232327";
    g.fillRect(0, mid, w, 1);
    g.fillStyle = accent;
    g.fillRect(0, mid, w * progress, 1);
    return;
  }
  const shape=style.getPropertyValue("--wave-shape").trim();
  const size=Number(style.getPropertyValue("--wave-width"))||2;
  const step=shape==="Line"?1:size+1;
  const bars = Math.floor(w / step);
  const cut = progress * w;
  const faint=style.getPropertyValue("--wave-dim").trim()||style.getPropertyValue("--color-faint").trim()||"#63636b";
  for (let i = 0; i < bars; i++) {
    const from = Math.floor((i * peaks.length) / bars);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / bars));
    let m = 0;
    for (let j = from; j < to; j++) m = Math.max(m, peaks[j] ?? 0);
    const bar = Math.max(1, (m / 255) * (h - 2));
    const x = i * step;
    g.fillStyle = x < cut ? accent : faint;
    if(shape==="Dots"){g.beginPath();g.arc(x,mid-bar/2,size/2,0,2*Math.PI);g.fill()}
    else if(shape==="Blocks"){for(let y=0;y<bar;y+=4)g.fillRect(x,h-y-3,size,3)}
    else g.fillRect(x,mid-bar/2,shape==="Line"?1:size,bar);
  }
  g.fillStyle = style.getPropertyValue("--color-ink").trim()||"#ffffff";
  g.fillRect(Math.min(w - 1, cut), 0, 1, h);
}

export function Player() {
  const currentId = useStore((s) => s.currentId);
  const compact=useStore(s=>s.settings["player.dock"]==="compact");
  const full=useStore(s=>s.fullscreenPlayer);
  const hotkey=useStore(s=>formatShortcut(shortcutFor(s.settings,"fullscreen")));
  const open = useStore(s=>s.playerOpen);
  const [rate,setRate]=useState(1);
  const playing = useStore((s) => s.playing);
  const queue = useStore((s) => s.queue);
  const files=useStore(s=>s.files);
  const file=useMemo(()=>files.find(f=>f.id===currentId),[files,currentId]);
  const audio = useRef<HTMLAudioElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const comparePosition = useRef(0);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [waveState, setWaveState] = useState<"idle" | "loading" | "failed">("idle");
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [loop, setLoop] = useState(false);
  const [volume, setVolume] = useState(() => {
    const v = Number(localStorage.getItem("vestige.volume") ?? "0.9");
    return v >= 0 && v <= 1 ? v : 0.9;
  });
  const st = useStore.getState;

  const [floating,float]=useState(false);
  const [muted,mute]=useState(false);
  const [hover,show]=useState<number|null>(null);
  const [pos,moveTo]=useState({x:20,y:60});
  const drag=useRef<{x:number;y:number}|null>(null);
  const [original,keepQueue]=useState<string[]|null>(null);
  const anchor=useStore(s=>s.anchor);
  const selected=useMemo(()=>files.find(f=>f.id===anchor && f.kind==="audio"&&!f.missing),[files,anchor]);
  const src = useMemo(() => (file && !file.missing ? convertFileSrc(file.path) : ""), [file?.path, file?.missing]); // eslint-disable-line react-hooks/exhaustive-deps
  const target=file&&!file.missing?file:selected;
  const matching=useStore(s=>s.settings["player.match"]==="on");
  const gain=matching&&file?.lufs!=null?Math.min(1,10**((-16-file.lufs)/20)):1;
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.repeat||!audio.current||!file||!src||shortcutKey(e)!==shortcutFor(st().settings,"bookmark"))return;
      if((e.target as Element)?.closest?.("input,textarea,select,[contenteditable=true]")||document.querySelector('[data-app-dialog] audio'))return;
      e.preventDefault();e.stopPropagation();
      const key="cues."+file.id;
      const notes=readList<Cue>(st().settings[key]);
      const at=audio.current.currentTime;
      st().saveSetting(key,JSON.stringify([...notes,{at,note:"Bookmark",hook:false}].sort((a,b)=>a.at-b.at)));
      st().toast("Bookmark · "+fmtDuration(at*1000),"ok");
    }
    window.addEventListener("keydown",key,true);
    return ()=>window.removeEventListener("keydown",key,true);
  },[file,src]);
  function shuffle(){
    if(original){st().set({queue:original});keepQueue(null);}
    else if(currentId){keepQueue(queue); st().set({queue:[currentId,...shuffled(queue.filter(id=>id!==currentId))]});}
  }
  function enter(){
    if(!target)return;
    if(file!==target)st().set({currentId:target.id,queue:playbackQueue(target.id),playing:false});
    st().set({fullscreenPlayer:true});
  }
  const toggle=()=>{if(!target)return;if(target!==file)st().play(target.id,playbackQueue(target.id));else st().set({playing:!playing});};
  useEffect(()=>{
    if (!original) return;
    const previousIds=new Set(original);
    if (original.length!==queue.length || !previousIds.has(currentId??"") || queue.some(id=>!previousIds.has(id))) keepQueue(null);
  },[queue,currentId,original]);
  useEffect(()=>{
    if(!floating)return;
    const fit=()=>moveTo(p=>({x:Math.max(0,Math.min(p.x,window.innerWidth-400)),y:Math.max(0,Math.min(p.y,window.innerHeight-92))}));
    fit();window.addEventListener("resize",fit);
    return ()=>window.removeEventListener("resize",fit);
  },[floating]);
  useEffect(()=>{if(full&&!src)st().set({fullscreenPlayer:false});},[full,src]);
  const total = length || (file?.duration_ms ?? 0) / 1000;
  const index = currentId ? queue.indexOf(currentId) : -1;

  useEffect(()=>{
    const el=audio.current;
    if(el) { el.defaultPlaybackRate=rate; el.playbackRate=rate; }
  },[rate,src]);
  useEffect(()=>{
    const el=audio.current;
    if(!el || !currentId || !src) return;
    const bookmark="position."+currentId;
    const remember=()=>{
      const val=el.ended || el.currentTime<1 || el.duration-el.currentTime<1 ? "0" : el.currentTime.toFixed(2);
      if((st().settings[bookmark]??"0")!==val)st().saveSetting(bookmark,val);
    };
    const tick=setInterval(()=>{if(!el.paused)remember();},10000);
    el.addEventListener("pause",remember);
    return ()=>{remember();clearInterval(tick);el.removeEventListener("pause",remember);};
  },[currentId,src]);
  useEffect(()=>{
    if(!navigator.mediaSession || !file) return;
    const session=navigator.mediaSession;
    session.metadata=new MediaMetadata({title:file.final_title||file.title||file.filename,artist:file.artist||file.tag_artist||""});
    session.setActionHandler("play",()=>st().set({playing:true}));
    session.setActionHandler("pause",()=>st().set({playing:false}));
    session.setActionHandler("nexttrack",()=>st().step(1));
    session.setActionHandler("previoustrack",()=>st().step(-1));
    return ()=>{for(const action of ["play","pause","nexttrack","previoustrack"] as const)session.setActionHandler(action,null);session.metadata=null;};
  },[file]);

  // Load a new track.
  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    comparePosition.current = st().compareAtCurrentTime ? el.currentTime :
      st().settings["player.resume"]==="on" ? Number(st().settings["position."+currentId]||0) : 0;
    if (st().compareAtCurrentTime) st().set({ compareAtCurrentTime: false });
    setTime(0);
    setLength(0);
    if (!src) {
      el.removeAttribute("src");
      el.load();
      return;
    }
    el.src = src;
    if (st().playing) el.play().catch(() => undefined);
  }, [src, currentId]);

  // Waveform (decoded and cached by the backend).
  useEffect(() => {
    setPeaks(null);
    if (!currentId || !src) { setWaveState("idle"); return; }
    let alive = true;
    setWaveState("loading");
    api
      .getWaveform(currentId)
      .then((w) => {
        if (!alive) return;
        setPeaks(w.peaks);
        setWaveState("idle");
        // The backend stored the measured peak; reflect it without a full reload.
        st().set({ files: st().files.map((f) => (f.id === currentId && f.hash === file?.hash ? { ...f, peak_db: w.peak_db } : f)) });
      })
      .catch(() => alive && setWaveState("failed"));
    return () => {
      alive = false;
    };
  }, [currentId, file?.hash, src]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = audio.current;
    if (!el || !src) return;
    if (playing && el.paused) el.play().catch(() => {if(el.paused && st().currentId===currentId)st().set({playing:false});});
    if (!playing && !el.paused) el.pause();
  }, [playing, src]);

  useEffect(() => {
    if (audio.current) audio.current.volume = volume*gain;
    localStorage.setItem("vestige.volume", String(volume));
  }, [volume,gain]);

  const activeDesign=useStore(s=>s.activeDesign);
  const redraw = useCallback(() => {
    if (canvas.current) drawWave(canvas.current, peaks, total > 0 ? Math.min(1, time / total) : 0);
  }, [peaks, time, total, activeDesign]);
  const latestDraw=useRef(redraw);
  useEffect(()=>{latestDraw.current=redraw;redraw();},[redraw]);
  useEffect(() => {
    const node=canvas.current;
    if(!node)return;
    const observer=new ResizeObserver(()=>latestDraw.current());
    observer.observe(node);
    return ()=>observer.disconnect();
  }, [floating]);
  useEffect(()=>{
    if(!playing||open||full)return;
    let frame=0;
    const tick=()=>{if(audio.current) setTime(audio.current.currentTime);frame=requestAnimationFrame(tick);};
    frame=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(frame);
  },[playing,open,full]);

  const seek = (e: MouseEvent) => {
    const el = audio.current;
    if (e.button!==0 || !el || !canvas.current || !total) return;
    const r = canvas.current.getBoundingClientRect();
    const to = (pos: number) => {
      el.currentTime = Math.max(0, Math.min(1, (pos - r.left) / r.width)) * total;
      setTime(el.currentTime);
    };
    to(e.clientX);
    const move = (ev: globalThis.MouseEvent) => to(ev.clientX);
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return (
    <div data-player data-compact={compact&&!floating} className={floating?"fixed z-40 grid w-[400px] grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-lg border border-line-strong bg-panel px-3 py-2 shadow-2xl":"flex h-[76px] shrink-0 items-center gap-3 border-t border-line bg-panel px-4"}
      style={floating?{left:pos.x,top:pos.y}:undefined}>
      <audio
        ref={audio} crossOrigin="anonymous"
        muted={muted} loop={loop}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (!Number.isFinite(el.duration)) return;
          setLength(el.duration);
          if (comparePosition.current > 0) {
            el.currentTime = Math.min(comparePosition.current, Math.max(0, el.duration - 0.05));
            comparePosition.current = 0;
          }
        }}
        onPlay={() => {
          st().set({ playing: true });
          if(!currentId || !file) return;
          const now=Date.now();
          const key="listen."+dayKey(new Date(now))+"."+currentId;
          const [count=0,last=0]=(st().settings[key]||"").split(",").map(Number);
          if(now-last>30000) st().saveSetting(key,(count+1)+","+now);
        }}
        onPause={e => {if(e.currentTarget.paused) st().set({ playing: false });}}
        onEnded={() => (index >= 0 && index < queue.length - 1 ? st().step(1) : st().set({ playing: false }))}
        onError={() => {
          if (!src) return;
          st().set({ playing: false });
          st().toast(`${file?.ext.toUpperCase() ?? "This file"} cannot be played by the built-in player yet (WAV, MP3, FLAC, OGG and M4A can).`, "error");
        }}
      />

      <div className="flex min-w-0 items-center gap-2.5" style={floating?{}:{width:"clamp(158px,20vw,280px)"}}>
        {floating && <button className="cursor-grab touch-none text-dim" title="Drag player"
          onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX-pos.x,y:e.clientY-pos.y};}}
          onPointerMove={e=>{if(drag.current)moveTo({x:Math.max(0,Math.min(innerWidth-400,e.clientX-drag.current.x)),y:Math.max(0,Math.min(innerHeight-92,e.clientY-drag.current.y))});}}
          onLostPointerCapture={()=>drag.current=null}><DotsSixVerticalIcon size={16}/></button>}
        <button data-dock-cover className="grid size-11 shrink-0 place-items-center overflow-hidden rounded border border-line bg-raised text-accent"
          title={target?"Open song workspace":"Select a song to play"} disabled={!target?.track_id}
          onClick={()=>target&&st().set({dialog:{type:"song",file:target,page:"history"}})}>
          {target?.cover_path?<CoverImage path={target.cover_path} className="size-full object-cover"/>:<VinylRecordIcon size={25}/>}
        </button>
        <div className={floating?"w-[116px]":"min-w-0"}>
          <div className="truncate font-semibold" title={target?.filename}>{target?.final_title||target?.title||target?.filename||"Choose a song"}</div>
          <div className="truncate text-xs text-dim">{target?[target.artist||target.tag_artist,target.bpm&&target.bpm+" BPM",target.key||fmtFormat(target)].filter(Boolean).join(" · "):"Space to play"}</div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button className="btn btn-ghost px-1" disabled={!src} onClick={()=>{if(audio.current && (time>3||index<=0))audio.current.currentTime=0;else st().step(-1);}} title="Restart or previous track"><SkipBackIcon weight="fill" size={16}/></button>
        <button className="grid size-9 place-items-center rounded-full bg-accent text-[var(--color-on-accent)] hover:brightness-110 disabled:opacity-40"
          disabled={!target} onClick={toggle} title="Play / pause (Space)" aria-label={playing?"Pause audio":"Play audio"}>
          {playing?<PauseIcon size={17} weight="fill"/>:<PlayIcon size={17} weight="fill"/>}
        </button>
        <button className="btn btn-ghost px-1" disabled={index<0||index>=queue.length-1} onClick={()=>st().step(1)} title="Next track"><SkipForwardIcon weight="fill" size={16}/></button>
      </div>
      <div className={floating?"order-last col-span-3 flex items-center gap-2":"flex min-w-0 flex-1 items-center gap-2"}>
        <span className="num w-10 shrink-0 text-right text-xs text-ink">{fmtDuration(time*1000)}</span>
        <div data-dock-wave className={"relative min-w-0 flex-1 "+(floating?"h-6":"h-11")}>
          <canvas ref={canvas} role="slider" aria-label="Seek audio" tabIndex={src?0:-1} aria-valuemin={0} aria-valuemax={total} aria-valuenow={time}
            className={"h-full w-full "+(src?"cursor-crosshair":"")} onMouseDown={seek}
            onMouseMove={e=>{if(src)show(Math.min(1,Math.max(0,e.nativeEvent.offsetX/e.currentTarget.clientWidth)));}} onMouseLeave={()=>show(null)}
            onKeyDown={e=>{if(audio.current && ["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();e.stopPropagation(); audio.current.currentTime=Math.max(0,Math.min(total,time+(e.key==="ArrowRight"?5:-5)));}}}/>
          {hover!==null&&src&&<div className="pointer-events-none absolute inset-y-0 border-l border-ink" style={{left:hover*100+"%"}}><span className="num absolute -top-3 -translate-x-1/2 rounded bg-raised px-1 text-xs">{fmtDuration(hover*total*1000)}</span></div>}
          {waveState==="loading"&&<span className="pointer-events-none absolute right-0 top-0 text-xs text-dim">Reading audio…</span>}
        </div>
        <span className="num w-10 shrink-0 text-xs text-dim">{fmtDuration(total*1000)}</span>
      </div>
      <div className="flex items-center gap-1">
        {!floating && <>
          <button className="btn btn-ghost px-1" disabled={queue.length<2} aria-pressed={!!original} title="Shuffle queue" onClick={shuffle}><ShuffleIcon className={original?"text-accent":""} size={17}/></button>
          <button className="btn btn-ghost px-1" aria-pressed={loop} onClick={()=>setLoop(!loop)} title="Loop this track"><RepeatIcon className={loop?"text-accent":""} size={17}/></button>
          <button className="btn mx-1" title={src?"Open waveform, loop tools and queue":"Play a song first"} disabled={!src} onClick={()=>st().set({playerOpen:true})}>Studio</button>
        </>}
        <button className="btn btn-ghost px-1" title={muted?"Unmute":"Mute"} onClick={()=>mute(!muted)}>{muted||!volume?<SpeakerSlashIcon size={17}/>:<SpeakerHighIcon size={17}/>}</button>
      {open && file && src && audio.current && <ListeningRoom key={file.id} audio={audio.current} file={file} time={time} total={total} peaks={peaks} rate={rate} changeRate={setRate} draw={drawWave}/>}
      {full && file && src && audio.current && <FullscreenPlayer file={file} audio={audio.current} time={time} total={total} peaks={peaks} draw={drawWave}
        loop={loop} repeat={()=>setLoop(!loop)} shuffled={!!original} shuffle={shuffle}
        muted={muted} mute={()=>mute(!muted)} volume={volume} changeVolume={v=>{mute(false);setVolume(v);}}/>}
      {!floating && <Slider
        min={0}
        max={1}
        step={0.01}
        value={volume}
        onChange={(e) => {mute(false);setVolume(Number(e.target.value));}}
        className="w-[68px] accent-accent"
        aria-label="Player volume"
      />}
        {!floating&&<button className="btn btn-ghost px-1" aria-label="Fullscreen player" disabled={!target} title={target?"Fullscreen player ("+hotkey+")":"Select a song first"} onClick={enter}><ArrowsOutIcon size={18}/></button>}
        <button className="btn btn-ghost px-1" title={floating?"Dock player":"Floating mini-player"} onClick={()=>float(!floating)}>{floating?<ArrowsOutIcon size={16}/>:<PictureInPictureIcon size={17}/>}</button>
      </div>
    </div>
  );
}
