import {Slider} from "./Slider";
import {memo,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {getCurrentWindow} from "@tauri-apps/api/window";
import {ArrowsInIcon,PlayIcon,PauseIcon,PlaylistIcon,QuotesIcon,RepeatIcon,ShuffleIcon,SkipBackIcon,SkipForwardIcon,SpeakerHighIcon,SpeakerSlashIcon,SunDimIcon,StarIcon} from "@phosphor-icons/react";
import {type FileRow} from "../api";
import {useStore} from "../store";
import {readList,type Cue} from "../studio";
import {fmtDuration} from "../format";
import {lyricKey,plainLines,readLines} from "../lyrics";
import {shortcutFor,shortcutKey} from "../shortcuts";
import {toggleFileFavourites} from "../actions";
import {Sleeve} from "./RecordDeck";
import logo from "../../src-tauri/icons/32x32.png";
import "./fullscreen.css";
import {SongDisc,DiscButton} from "./DiscDesigner";
import {Clock,PlayerArt,Signal} from "./PlayerArt";
import {choosePlayer,defaults,players} from "../appearance";
import {convertFileSrc} from "@tauri-apps/api/core";
import "./playerSkins.css";

const st=useStore.getState;
const titleOf=(f:FileRow)=>f.final_title||f.title||f.filename;
const Artwork=memo(Sleeve);
const stamp=(v:number)=>fmtDuration(v*1000);
let transition=Promise.resolve();

// Serialise entry and exit even if Escape lands before the first native call completes.
function useScreen(){
  useEffect(()=>{
    const win=getCurrentWindow();
    let restore=false;
    transition=transition.then(async()=>{
      if(!await win.isFullscreen()){await win.setFullscreen(true);restore=true;}
    }).catch(e=>st().fail(e));
    return ()=>{
      transition=transition.then(async()=>{if(restore)await win.setFullscreen(false);}).catch(e=>st().fail(e));
    };
  },[]);
}

const Queue=memo(function Queue({id}:{id:string}){
  const files=useStore(s=>s.files);
  const queue=useStore(s=>s.queue);
  const lookup=useMemo(()=>new Map(files.map(f=>[f.id,f])),[files]);
  const active=useRef<HTMLButtonElement>(null);
  useEffect(()=>{active.current?.scrollIntoView({block:"nearest"});},[id]);
  return <div className="listen-list" aria-label="Playback queue">
    {queue.map((key,i)=>{
      const row=lookup.get(key);
      return <button key={key} ref={key===id?active:null} disabled={!row||row.missing} aria-current={key===id}
        onClick={()=>st().play(key,queue)}>
        <small>{String(i+1).padStart(2,"0")}</small>
        <span className="truncate">{row?titleOf(row):"Unavailable"}</span>
        <small>{row&&fmtDuration(row.duration_ms)}</small>
      </button>;
    })}
  </div>;
});

function Words({file,time,jump}:{file:FileRow;time:number;jump:(t:number)=>void}){
  const raw=useStore(s=>s.settings[lyricKey(file.id)]);
  const lines=useMemo(()=>{
    const draft=readLines(raw);
    return (draft.some(l=>l.text.trim())?draft:plainLines(file.lyrics||"")).filter(l=>l.text.trim());
  },[raw,file.lyrics]);
  const at=lines.reduce((active,l,i)=>l.start!==null&&l.start<=time?i:active,-1);
  const active=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{
    const line=active.current;
    const list=line?.parentElement;
    if(!line||!list)return;
    const center=()=>{
      const rect=line.getBoundingClientRect();
      list.scrollTop+=rect.top-list.getBoundingClientRect().top+(rect.height-list.clientHeight)/2;
    };
    center();
    const observer=new ResizeObserver(center);
    observer.observe(list);
    return ()=>observer.disconnect();
  },[at,file.id]);
  return <div key={file.id} className="listen-list listen-words" aria-label="Song lyrics">
    {!lines.length&&<p>No lyrics saved. Open the song workspace to write or time lyrics.</p>}
    {lines.map(({text,start,end},i)=> start===null?<p key={i}>{text}</p>:
      <button key={i} ref={at===i?active:null} aria-current={at===i&&(end==null||time<end)} onClick={()=>jump(start)} title={"Seek to "+stamp(start)}>{text}</button>)}
  </div>;
}

type Props={
  file:FileRow; audio:HTMLAudioElement;time:number;total:number;peaks:number[]|null;
  volume:number;muted:boolean;loop:boolean;shuffled:boolean;
  changeVolume:(n:number)=>void;mute:()=>void;repeat:()=>void;shuffle:()=>void;
  draw:(canvas:HTMLCanvasElement,peaks:number[]|null,progress:number)=>void;
};
export function FullscreenPlayer({file,audio,time,total,peaks,volume,muted,loop,shuffled,changeVolume,mute,repeat,shuffle,draw}:Props){
  const dialog=useRef<HTMLDialogElement>(null),canvas=useRef<HTMLCanvasElement>(null);
  const queue=useStore(s=>s.queue),playing=useStore(s=>s.playing);
  const fade=useStore(s=>s.settings["player.hide"]!=="off");
  const quiet=useStore(s=>s.settings["player.background"]==="plain");
  const [panel,setPanel]=useState<"lyrics"|"queue"|null>(null);
  const d=useStore(s=>s.activeDesign)||defaults;
  const previewing=useStore(s=>!!s.appearancePreview);
  const override=useStore(s=>s.appearancePreview?"":s.settings["player.skin"]);
  const look=override&&players.includes(override)?override:choosePlayer(d,file.track_id||file.id,file.tag_album);
  const visual=d.visual==="Auto"?({"Studio":"Meters","Oscilloscope":"Oscilloscope","Spectrogram":"Spectrogram","2000s":"Spectrum","Industrial":"Spectrum"} as Record<string,string>)[look]||"Off":d.visual;
  const [tint,setTint]=useState("");
  useEffect(()=>{
    setPanel(look==="Lyrics"?"lyrics":null);
  },[look]);
  useEffect(()=>{
    setTint("");
    if(!d.autoColour||!file.cover_path)return;
    const img=new Image();img.crossOrigin="anonymous";img.onload=()=>{
      const canvas=document.createElement("canvas");canvas.width=canvas.height=1;
      const ctx=canvas.getContext("2d")!;ctx.drawImage(img,0,0,1,1);
      try{const rgb=ctx.getImageData(0,0,1,1).data;setTint("rgb("+Array.from(rgb.slice(0,3)).map(v=>Math.round(88+v*.65)).join(",")+")")}catch{/* use manual accent */}
    };
    img.src=convertFileSrc(file.cover_path);return ()=>{img.onload=null};
  },[d.autoColour,file.cover_path]);
  const [idle,hide]=useState(false);
  const timer=useRef(0);
  const index=useMemo(()=>queue.indexOf(file.id),[queue,file.id]);
  const cueData=useStore(s=>s.settings["cues."+file.id]);
  const markers=useMemo(()=>readList<Cue>(cueData),[cueData]);
  const exit=()=>st().set({fullscreenPlayer:false});
  const jump=useCallback((t:number)=>{if(total>0)audio.currentTime=Math.max(0,Math.min(t,total));},[total,audio]);
  const wake=useCallback(()=>{
    hide(false);window.clearTimeout(timer.current);
    if(fade&&playing&&!panel)timer.current=window.setTimeout(()=>hide(true),3300);
  },[playing,panel,fade]);
  useEffect(()=>wake(),[look,wake]);
  useEffect(()=>{wake();return ()=>window.clearTimeout(timer.current);},[wake,file.id]);
  useScreen();
  useLayoutEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    node.focus({preventScroll:true});
    return ()=>node.close();
  },[]);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      wake();
      if(document.querySelector("[data-disc-editor][open]"))return;
      if(e.target instanceof HTMLSelectElement && e.key!=="Escape")return;
      const chord=shortcutKey(e);
      const matches=(name:"fullscreen"|"previous"|"next"|"play")=>chord===shortcutFor(st().settings,name);
      const range=e.target instanceof HTMLInputElement;
      if(e.key==="Escape"||matches("fullscreen"))exit();
      else if(matches("play")){if(!e.repeat)st().set({playing:!st().playing});}
      else if(matches("previous"))st().step(-1);
      else if(matches("next"))st().step(1);
      else if(!range&&(e.key==="ArrowLeft"||e.key==="ArrowRight"))jump(audio.currentTime+(e.key==="ArrowRight"?5:-5));
      else return;
      e.preventDefault();e.stopImmediatePropagation();
    };
    window.addEventListener("keydown",key,true);
    return ()=>window.removeEventListener("keydown",key,true);
  },[audio,jump,wake]);
  useEffect(()=>{
    const node=canvas.current!;
    const paint=()=>draw(node,peaks,total?Math.min(1,audio.currentTime/total):0);
    const resize=new ResizeObserver(paint);
    resize.observe(node);
    let frame=0,last=0;
    const tick=(now:number)=>{if(now-last>32){paint();last=now;}frame=requestAnimationFrame(tick);};
    if(playing)frame=requestAnimationFrame(tick);
    audio.addEventListener("seeked",paint);
    paint();
    return ()=>{resize.disconnect();cancelAnimationFrame(frame);audio.removeEventListener("seeked",paint);};
  },[playing,draw,peaks,total,audio,d,look,tint]);
  const title=titleOf(file);
  return createPortal(<dialog ref={dialog} data-app-dialog data-listener aria-label="Fullscreen player"
    data-look={look} data-artonly={d.artOnly&&!panel} data-right={panel==="lyrics"?d.lyricSide==="Left":d.side==="Right"}
    data-progress={d.progress} data-lyric-motion={d.lyricMotion}
    style={{"--listen-accent":tint||d.playerColour||"#a3eee0","--art-size":d.coverSize/100,"--turn":d.rotate+"deg","--lyric-size":d.lyricSize/100,"--lyric-font":d.lyricFont==="Default"?"inherit":d.lyricFont,
      "--wave":tint||d.playerColour||d.wave||"var(--listen-accent)","--wave-shape":d.progress==="Blocks"?"Blocks":d.waveShape} as React.CSSProperties}
    data-idle={idle} data-plain={quiet} onMouseMove={wake} onPointerDown={wake} onFocus={wake}
    onCancel={e=>{e.preventDefault();exit();}}>
    {!quiet&&d.backdrop&&(d.backdrop.startsWith("data:video")?<video className="player-wall" muted autoPlay loop playsInline src={d.backdrop}/>:<img alt="" className="player-wall" src={d.backdrop}/>)}
    {!quiet&&!d.backdrop&&<div className="listen-glow" aria-hidden="true"><Artwork file={file}/></div>}
    <header className="listen-fade">
      <span className="listen-brand"><img src={logo} alt="" width="25"/>Soryphase</span>
      {d.clock&&<Clock/>}
      <select disabled={previewing} title={previewing?"Previewing draft · Esc to return to Appearance Studio":"Change player layout"} aria-label="Fullscreen skin" className="look-switch" value={override||""} onChange={e=>st().saveSetting("player.skin",e.target.value)}>
        <option value="">Preset · {choosePlayer(d,file.track_id||file.id,file.tag_album)}</option>
        {players.map(p=><option key={p}>{p}</option>)}
      </select>
      {look==="CD"&&<DiscButton compact file={file}/>}
      <button title="Artwork backdrop" aria-label="Artwork backdrop" aria-pressed={!quiet} onClick={()=>st().saveSetting("player.background",quiet?"art":"plain")}><SunDimIcon/></button>
      <button aria-pressed={panel==="lyrics"} onClick={()=>setPanel(panel==="lyrics"?null:"lyrics")}><QuotesIcon/>Lyrics</button>
      <button aria-pressed={panel==="queue"} onClick={()=>setPanel(panel==="queue"?null:"queue")}><PlaylistIcon/>Queue</button>
      {markers.length>0&&<select className="field max-w-40" aria-label="Jump to bookmark" value="" onChange={e=>jump(Number(e.target.value))}>
        <option value="" disabled>Markers · {markers.length}</option>
        {markers.map((m,i)=><option key={i} value={m.at}>{stamp(m.at)} · {m.note}</option>)}
      </select>}
      <button onClick={()=>{exit();st().set({playerOpen:true});}}>Studio</button>
      <button className="listen-exit" title="Exit fullscreen (Esc)" aria-label="Exit fullscreen" onClick={exit}><ArrowsInIcon/>Esc</button>
    </header>
    <main>
      <button className="listen-cover" aria-label="Toggle playback" title="Play or pause" onClick={()=>st().set({playing:!playing})}>
        {look==="CD"?<span className="song-disc" style={{animationDuration:60/Math.max(1,d.spin)+"s",animationPlayState:playing&&d.spin?"running":"paused"}}><SongDisc file={file}/></span>:<PlayerArt look={look} playing={playing} spin={d.spin}><Artwork key={file.id} file={file}/></PlayerArt>}
      </button>
      <section className="listen-info">
        <div className="listen-kicker"><i data-live={playing}/>{playing?"Now playing":"Paused"}{index>=0&&<span>{String(index+1).padStart(2,"0")} / {String(queue.length).padStart(2,"0")}</span>}</div>
        <h1 title={title}>{title}</h1>
        {(file.artist||file.tag_artist)&&<div className="listen-artist">{file.artist||file.tag_artist}</div>}
        {panel==="lyrics"?<Words file={file} time={time} jump={jump}/>:panel==="queue"?<Queue id={file.id}/>:
          d.metadata&&<div className="listen-meta">{[file.ext.toUpperCase(),file.bpm&&file.bpm+" BPM",file.key,file.version_label].filter(Boolean).map((label,i)=><span key={i}>{label}</span>)}</div>}
        {!panel&&visual!=="Off"&&<Signal id={file.id} audio={audio} mode={visual} gain={d.sensitivity}/>}
      </section>
    </main>
    <footer className="listen-fade">
      <div className="listen-progress">
        <span>{stamp(time)}</span>
        <div><canvas ref={canvas}/><input type="range" min="0" max={total||1} step=".01" value={time} disabled={!total}
          aria-label="Fullscreen position" aria-valuetext={stamp(time)} onChange={e=>jump(+e.target.value)}/></div>
        <span>{stamp(total)}</span>
      </div>
      <div className="listen-bar">
        <button aria-pressed={file.favourite} title="Favourite" aria-label="Favourite" onClick={()=>void toggleFileFavourites([file])}><StarIcon weight={file.favourite?"fill":"regular"}/></button>
        <div>
          <button aria-pressed={shuffled} aria-label="Shuffle" title="Shuffle" disabled={queue.length<2} onClick={shuffle}><ShuffleIcon/></button>
          <button title="Previous or restart" aria-label="Previous or restart" onClick={()=>audio.currentTime>3||index<=0?jump(0):st().step(-1)}><SkipBackIcon weight="fill"/></button>
          <button className="listen-play" title="Play / pause" aria-label={playing?"Pause":"Play"} onClick={()=>st().set({playing:!playing})}>{playing?<PauseIcon weight="fill"/>:<PlayIcon weight="fill"/>}</button>
          <button title="Next track" aria-label="Next" disabled={index<0||index>=queue.length-1} onClick={()=>st().step(1)}><SkipForwardIcon weight="fill"/></button>
          <button aria-pressed={loop} title="Repeat track" aria-label="Repeat track" onClick={repeat}><RepeatIcon/></button>
        </div>
        <div><button title={muted?"Unmute":"Mute"} aria-label="Toggle mute" onClick={mute}>{muted||!volume?<SpeakerSlashIcon/>:<SpeakerHighIcon/>}</button>
          <Slider aria-label="Fullscreen volume" min="0" max="1" step=".01" value={muted?0:volume} onChange={e=>changeVolume(+e.target.value)}/></div>
      </div>
    </footer>
  </dialog>,document.body);
}
