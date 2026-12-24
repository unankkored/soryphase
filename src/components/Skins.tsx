import {Slider} from "./Slider";
import {createPortal} from "react-dom";
import {extra,isLightColour} from "../appearance";
import {useEffect,useLayoutEffect,useState,useMemo,useRef,type CSSProperties} from "react";
import {save} from "@tauri-apps/plugin-dialog";
import {invoke} from "@tauri-apps/api/core";
import {compileSkin,skinTargets,starterSkin} from "../skin";
import {useStore} from "../store";
import {blank,current,choices,ranges,THEMES,pack,unpack,savedSkins,type Skin,type Design} from "../appearance";
import {isReadableAudio} from "../trackLibrary";
import {Sleeve} from "./RecordDeck";
import {SongDisc} from "./DiscDesigner";
import {PlayerArt} from "./PlayerArt";
import "./appearance.css";

const st=useStore.getState;
const stop=()=>st().set({appearancePreview:undefined,skinPreview:""});
function install(skin:Skin){
  const write=st().saveSetting;
  write("ui.theme",skin.base);write("ui.background",skin.background);write("ui.accent",skin.accent);
  write("ui.skinCss",skin.css);write("ui.skinName",skin.name);write("ui.design",JSON.stringify(skin.design));
  const history=readNames(st().settings["ui.skinRecent"]);
  const key=skin.name||THEMES.find(t=>t.id===skin.base)?.label;
  if(key)write("ui.skinRecent",JSON.stringify([key,...history.filter(n=>n!==key)].slice(0,8)));
  stop();
}
function reset(){
  st().saveSetting("ui.artistSkins","off");st().saveSetting("player.skin","");install(blank);
}
function readNames(raw?:string):string[]{
  try{const a=JSON.parse(raw||"[]");return Array.isArray(a)?a.filter(x=>typeof x==="string"):[]}catch{return []}
}
export function useAppearance(){
  const settings=useStore(s=>s.settings);
  const preview=useStore(s=>s.appearancePreview);
  const artist=useStore(s=>s.settings["ui.artistSkins"]==="on"?(s.artistFilter||s.files.find(f=>f.id===s.currentId)?.artist_id):null);
  const base=useMemo(()=>{
    const named=artist&&settings["skin.artist."+artist];
    return (named&&savedSkins(settings["ui.skins"]||"").find(item=>item.name===named))||current(settings);
  },[artist,settings["ui.skins"],settings["skin.artist."+artist],settings["ui.theme"],settings["ui.accent"],settings["ui.background"],settings["ui.skinName"],settings["ui.skinCss"],settings["ui.design"]]);
  return preview||base;
}
export function SkinLayer(){
  const skin=useAppearance(),d=skin.design;
  useLayoutEffect(()=>{
    const root=document.documentElement;
    st().set({activeDesign:d});
    const style=document.createElement("style");
    style.id="visual-skin";
    style.textContent=designCSS(d);
    document.head.appendChild(style);
    if(d.wall)root.style.setProperty("--skin-wall","url("+d.wall+")");
    return ()=>{style.remove();root.style.removeProperty("--skin-wall")};
  },[d]);
  useLayoutEffect(()=>{
    if(!skin.css.trim())return;
    const el=document.createElement("style");
    try{el.textContent=compileSkin(skin.css)}catch{return}
    el.id="user-skin";document.head.appendChild(el);
    return ()=>el.remove();
  },[skin.css]);
  useEffect(()=>{
    function recover(e:KeyboardEvent){
      if(e.ctrlKey&&e.altKey&&e.code==="Backspace"){e.preventDefault();e.stopImmediatePropagation();reset()}
    }
    window.addEventListener("keydown",recover,true);
    return ()=>window.removeEventListener("keydown",recover,true);
  },[]);
  return null;
}
const groups={
  Colours:{panel:"Panel",ink:"Text",line:"Border",hover:"Hover",gradient:"Gradient"},
  Type:{font:"Font",size:"Size",weight:"Weight",spacing:"Spacing"},
  Controls:{radius:"Corners",border:"Border width",bevel:"Bevel",shadow:"Shadow",density:"Density",motion:"Transition speed"},
  Surface:{texture:"Texture",opacity:"Panel opacity",blur:"Background blur"},
  Waveform:{wave:"Played",waveDim:"Remaining",waveShape:"Shape",waveWidth:"Thickness"},
  Fullscreen:{player:"Player layout",side:"Artwork side",coverSize:"Cover size",rotate:"Rotation",spin:"Turntable RPM",clock:"Date and time",metadata:"Metadata",artOnly:"Artwork only",playerColour:"Player accent",autoColour:"Use cover colour",progress:"Progress",visual:"Visualiser",sensitivity:"Sensitivity",lyricFont:"Lyric font",lyricSide:"Lyric side",lyricSize:"Lyric size",lyricMotion:"Lyric transitions",random:"Shuffle layouts by"}
};
type Group=keyof typeof groups;
function colours(item:Skin){
  const base=THEMES.find(t=>t.id===item.base)??THEMES[0]!;
  const bg=item.background||base.background,accent=item.accent||base.accent;
  const ink=parseInt(bg.slice(1,3),16)*.299+parseInt(bg.slice(3,5),16)*.587+parseInt(bg.slice(5),16)*.114>145?"#161616":"#fafafa";
  return {"--demo-bg":bg,"--demo-ink":item.design.ink||ink,"--demo-accent":accent,"--demo-panel":item.design.panel||"color-mix(in srgb,var(--demo-bg),var(--demo-ink) 8%)"} as CSSProperties;
}
function designCSS(d:Design){
    const vars=Object.entries({panel:d.panel,ink:d.ink,line:d.line,hover:d.hover}).filter(([,v])=>v).map(([k,v])=>"--color-"+k+":"+v+"!important;").join("");
    const texture=["none","var(--grain-url)","repeating-linear-gradient(174deg,transparent 0 6px,#8882 7px,transparent 8px 31px)","repeating-linear-gradient(transparent 0 20px,#7893 21px,transparent 22px)","linear-gradient(105deg,#8881,#aaa4,#6661)","repeating-linear-gradient(transparent 0 2px,#0003 2px 3px)","repeating-linear-gradient(90deg,#8882 0 1px,transparent 1px 20px),repeating-linear-gradient(#8882 0 1px,transparent 1px 20px)"][choices.texture!.indexOf(d.texture)];
    const layers=[d.gradient&&"linear-gradient(125deg,transparent,"+d.gradient+"65)",d.texture!=="None"&&(d.texture==="Grain"?"var(--grain-url)":texture)].filter(Boolean);
    const css=[
      ":root{"+vars+(d.wave?"--wave:"+d.wave+";":"")+(d.waveDim?"--wave-dim:"+d.waveDim+";":"")+"--wave-width:"+d.waveWidth+";--wave-shape:"+d.waveShape+";}",
      "body #root{"+(d.font!=="Default"?"font-family:"+d.font+"!important;":"")+(d.size!==13?"font-size:"+d.size+"px;":"")+(d.weight?"font-weight:"+d.weight+";":"")+(d.spacing?"letter-spacing:"+d.spacing+"px;":"")+"}",
      "#root :is(.btn,.field,.theme-choice,.card){"+(d.radius>=0?"border-radius:"+d.radius+"px!important;":"")+(d.border!==1?"border-width:"+d.border+"px!important;":"")+(d.bevel?"border-style:outset!important;":"")+(d.shadow?"box-shadow:0 2px "+d.shadow+"px #0006!important;":"")+"}",
      layers.length?"#root :is(.studio-nav,.nav-rail,[data-player],.home,.preferences,.bg-panel){background-image:"+layers.join(",")+"}":"",
      d.motion!==100?"#root :is(button,.btn,.field){transition-duration:"+d.motion*1.6+"ms!important}":"",
      d.density!=="Default"?":root[data-theme]{--row-h:"+({Compact:25,Comfortable:30,Spacious:37} as Record<string,number>)[d.density]+"px!important}":"",
      d.wall||d.opacity<100?"#root :is(.bg-panel,.bg-bg,.home,.preferences,.studio-nav){background-color:color-mix(in srgb,var(--color-panel) "+Math.min(d.wall?85:100,d.opacity)+"%,transparent)!important;backdrop-filter:blur("+d.blur+"px)}":""
    ];
    return css.join("\n");
}
export function SkinEditor(){
  const settings=useStore(s=>s.settings),artists=useStore(s=>s.artists);
  const saved=useMemo(()=>savedSkins(settings["ui.skins"]||""),[settings["ui.skins"]]);
  const [draft,setDraft]=useState(()=>current(settings)),[message,setMessage]=useState("");
  const [group,setGroup]=useState<Group>("Colours");
  const [playerView,showPlayer]=useState(false);
  const [filter,setFilter]=useState("All"),[hover,setHover]=useState<Skin|null>(null);
  const preview=useStore(s=>s.appearancePreview);
  const ref=useRef<HTMLDetailsElement>(null);
  const song=useStore(s=>s.files.find(f=>f.id===s.currentId&&isReadableAudio(f))||s.files.find(isReadableAudio));
  const full=useStore(s=>s.fullscreenPlayer);
  const audition=useRef(false);
  useEffect(()=>{
    if(!full&&audition.current){audition.current=false;stop()}
  },[full]);
  const fav=readNames(settings["ui.skinFav"]),recent=readNames(settings["ui.skinRecent"]);
  const write=st().saveSetting;
  const d=draft.design;
  const cards=[...saved,...THEMES.map(t=>({...blank,base:t.id}))];
  const label=(item:Skin)=>item.name||THEMES.find(t=>t.id===item.base)!.label;
  const keyName=draft.name.trim(),existing=saved.some(s=>s.name===keyName);
  useEffect(()=>{
    if(!preview||full)return;
    const timeout=setTimeout(stop,20000);
    return ()=>clearTimeout(timeout);
  },[!!preview,full]);
  useEffect(()=>()=>{stop()},[]);
  useEffect(()=>{if(!ref.current?.open)setDraft(current(settings))},[settings]);
  function change(patch:Partial<Skin>){
    const next={...draft,...patch};
    setDraft(next);setMessage("");
    if(preview){try{if(next.css.trim())compileSkin(next.css);st().set({appearancePreview:next})}catch{stop()}}
  }
  function design(k:keyof Design,value:string|boolean|number){change({design:{...d,[k]:value}})}
  function apply(persist:boolean){
    try{
      if(draft.css.trim())compileSkin(draft.css);
      if(!persist){st().set({appearancePreview:draft});setMessage("");return}
      if(!keyName)throw Error("Name the skin to save it.");
      const item={...draft,name:keyName};
      write("ui.skins",JSON.stringify([...saved.filter(s=>s.name!==keyName),item]));
      install(item);write("player.skin","");setMessage("Saved and applied "+keyName);
    }catch(error){setMessage(String(error))}
  }
  function tryPlayer(){
    if(!song)return;
    try{
      if(draft.css.trim())compileSkin(draft.css);
      audition.current=true;
      st().set({appearancePreview:draft,fullscreenPlayer:true,...(song.id===st().currentId?{}:{currentId:song.id,queue:[song.id],playing:false})});
    }catch(error){setMessage(String(error))}
  }
  async function exportFile(){
    try{
      const content=pack({...draft,name:keyName||label(draft)});
      const destination=await save({defaultPath:"skin.soryskin",filters:[{name:"Soryphase skin",extensions:["soryskin"]}]});
      if(!destination)return;
      await invoke("export_skin",{destination,content});setMessage("Saved to "+destination);
    }catch(error){setMessage(String(error))}
  }
  async function importFile(file:File){
    try{
      if(file.size>8500000)throw Error("Choose a file under 8.5 MB.");
      const raw=await file.text();
      let item:Skin;
      if(file.name.toLowerCase().endsWith(".css")){
        compileSkin(raw);item={...draft,name:file.name.slice(0,-4).slice(0,48),css:raw};
      }else item=unpack(raw);
      stop();setDraft(item);setMessage("Imported for review.");
    }catch(error){setMessage(String(error))}
  }
  function media(k:"wall"|"backdrop"){
    return <div className="flex flex-wrap gap-2 items-center"><label className="btn cursor-pointer">{k==="wall"?"Background image":"Fullscreen image or video"}<input className="sr-only" type="file" accept={"image/jpeg,image/png,image/webp"+(k==="backdrop"?",video/mp4,video/webm":"")} onChange={e=>{
      const file=e.target.files?.[0];e.target.value="";
      if(!file)return;
      if(file.size>2999900||!["image/jpeg","image/png","image/webp",...(k==="backdrop"?["video/mp4","video/webm"]:[])].includes(file.type)){setMessage("Choose supported media below 3 MB.");return}
      const reader=new FileReader();reader.onload=()=>design(k,String(reader.result));reader.onerror=()=>setMessage("Could not read media.");reader.readAsDataURL(file);
    }}/></label>{d[k]&&<button className="btn" onClick={()=>design(k,"")}>Remove media</button>}<small>Under 3 MB · included in exports</small></div>
  }
  const theme=THEMES.find(t=>t.id===draft.base)??THEMES[0]!;
  return <details ref={ref} className="skin-editor" onToggle={e=>{if(!e.currentTarget.open){stop();setHover(null)}}}>
    <summary>Browse, edit & share skins · {settings["ui.skinName"]||THEMES.find(t=>t.id===settings["ui.theme"])?.label||"Soryphase"}</summary>
    <div className="skin-work">
      <div className="skin-stage">
        <div className="flex items-center gap-1 mb-2">
          <button className="btn view-toggle" aria-pressed={!playerView} onClick={()=>showPlayer(false)}>Interface preview</button>
          <button className="btn view-toggle" aria-pressed={playerView} onClick={()=>showPlayer(true)}>Player preview</button>
          <span className="text-dim ml-auto truncate">{playerView?draft.design.player:label(hover||draft)}</span>
        </div>
        <Preview skin={hover||draft} player={playerView&&!hover}/>
        <div className="flex flex-wrap items-center gap-1 my-2">
          <input className="field min-w-28 flex-1" aria-label="Skin name" placeholder="Skin name" maxLength={48} value={draft.name} onChange={e=>change({name:e.target.value})}/>
          {playerView&&<button className="btn" title={song?"Preview with "+(song.title||song.filename):"Add a playable song first"} disabled={!song} onClick={tryPlayer}>Try fullscreen</button>}
          <button className="btn" onClick={()=>preview?stop():apply(false)}>{preview?"Stop preview":"Preview for 20s"}</button>
          <button className="btn btn-primary" onClick={()=>apply(true)}>{existing?"Update & apply":"Save & apply"}</button>
          <button className="btn" onClick={()=>{try{if(draft.css.trim())compileSkin(draft.css);install(draft);write("player.skin","");setMessage("Applied "+label(draft))}catch(e){setMessage(String(e))}}}>Apply</button>
          <button className="btn" onClick={()=>change({name:label(draft).slice(0,41)+" copy"})}>Duplicate</button>
        </div>
        <div role="status" className="text-warn break-all">{message}</div>
      </div>
      <div className="flex gap-1 flex-wrap">{["All","Saved","Favourites","Recent"].map(f=><button key={f} className="btn view-toggle" aria-pressed={filter===f} onClick={()=>setFilter(f)}>{f}</button>)}</div>
      <div className="skin-cards" onMouseLeave={()=>setHover(null)}>
        {cards.filter(s=>filter==="All"||filter==="Saved"&&s.name||filter==="Favourites"&&fav.includes(label(s))||filter==="Recent"&&recent.includes(label(s))).sort((a,b)=>filter==="Recent"?recent.indexOf(label(a))-recent.indexOf(label(b)):0).map(item=>{
          const n=label(item),star=fav.includes(n);
          return <div key={item.name+"|"+item.base} style={colours(item)} onMouseEnter={()=>setHover(item)}>
            <button title={"Preview and edit "+n} aria-label={"Edit "+n} aria-pressed={item.base===draft.base&&item.name===draft.name} onClick={()=>{stop();setDraft(item);setHover(null);showPlayer(false);setMessage("Editing "+n)}}><i/>{n}</button>
            <button title={star?"Remove from favourites":"Add to favourites"} aria-label={"Favourite "+n} aria-pressed={star} onClick={()=>write("ui.skinFav",JSON.stringify(star?fav.filter(v=>v!==n):[...fav,n]))}>{star?"★":"☆"}</button>
          </div>
        })}
      </div>
      <div className="flex flex-wrap gap-1">{(Object.keys(groups) as Group[]).map(g=><button key={g} className="btn view-toggle" aria-pressed={group===g} onClick={()=>{setGroup(g);showPlayer(g==="Fullscreen")}}>{g}</button>)}</div>
      <div className="design-options">
        {group==="Colours"&&(["background","accent"] as const).map(k=><label key={k}>{k==="accent"?"Accent":"Background"}<input type="color" value={draft[k]||theme[k]} onChange={e=>change({[k]:e.target.value})}/></label>)}
        {Object.entries(groups[group]).map(([name,title])=>{
          const k=name as keyof Design,v=d[k],opts=choices[k],bounds=ranges[k];
          return <label key={k}>{title}
           {opts?<select className="field" aria-label={title} value={String(v)} onChange={e=>design(k,e.target.value)}>{opts.map(x=><option key={x}>{x}</option>)}</select>:
           bounds?<><Slider aria-label={title} aria-valuetext={(v===-1&&k==="radius"||v===0&&k==="weight")?"Auto":String(v)} min={bounds[0]} max={bounds[1]} step={k==="weight"?100:1} value={Number(v)} onChange={e=>design(k,Number(e.target.value))}/><small>{v===-1&&k==="radius"||v===0&&k==="weight"?"Auto":v}</small></>:
           typeof v==="boolean"?<input type="checkbox" checked={v} onChange={e=>design(k,e.target.checked)}/>:
           <><input type="color" aria-label={title} value={String(v)||theme.accent} onChange={e=>design(k,e.target.value)}/><button className="btn" disabled={!v} onClick={e=>{e.preventDefault();design(k,"")}}>Auto</button></>}
          </label>
        })}
      </div>
      {group==="Surface"&&media("wall")}
      {group==="Fullscreen"&&media("backdrop")}
      <details open={!!draft.css}><summary>CSS rules</summary>
        <textarea aria-label="Skin CSS" className="field font-mono" spellCheck={false} rows={7} maxLength={16000} placeholder={starterSkin} value={draft.css} onChange={e=>change({css:e.target.value})}/>
        <button className="btn" onClick={()=>void navigator.clipboard.writeText(draft.css).then(()=>setMessage("CSS copied."),()=>setMessage("Select the CSS to copy manually."))}>Copy CSS</button>
        <details><summary>Supported CSS</summary><p className="select-text">{skinTargets}</p>Local colours, borders, shadows, fonts and letter spacing only.</details>
      </details>
      <div className="flex gap-1 flex-wrap">
        <label className="btn cursor-pointer">Import skin or CSS<input type="file" className="sr-only" accept=".css,.soryskin" onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void importFile(file)}}/></label>
        <button className="btn" onClick={()=>void exportFile()}>Export .soryskin</button>
        <button className="btn" onClick={()=>{reset();setDraft(blank);setMessage("Default appearance restored. Saved skins kept.")}}>Restore default</button>
        {existing&&<button className="btn" onClick={()=>{write("ui.skins",JSON.stringify(saved.filter(s=>s.name!==keyName)));if(settings["ui.skinName"]===keyName)reset();setMessage("Removed. Save again to restore.")}}>Remove saved skin</button>}
      </div>
      {!!artists.length&&<details><summary>Artist presets</summary>
        <label><input type="checkbox" checked={settings["ui.artistSkins"]==="on"} onChange={e=>write("ui.artistSkins",e.target.checked?"on":"off")}/> Follow filtered artist, then current song</label>
        <div className="design-options">{artists.map(a=><label key={a.id}>{a.name}<select className="field" value={settings["skin.artist."+a.id]||""} onChange={e=>write("skin.artist."+a.id,e.target.value)}><option value="">Default</option>{saved.map(x=><option key={x.name}>{x.name}</option>)}</select></label>)}</div></details>}
      <small>Hover for a sample. Preview for 20s applies the full styling including CSS. Ctrl+Alt+Backspace restores defaults.</small>
    </div>
  </details>;
}

function Preview({skin,player}:{skin:Skin;player:boolean}){
  const frame=useRef<HTMLIFrameElement>(null);
  const [root,mount]=useState<HTMLElement|null>(null);
  const files=useStore(s=>s.files),id=useStore(s=>s.currentId);
  const rows=useMemo(()=>files.filter(isReadableAudio).slice(0,5),[files]);
  const file=files.find(f=>f.id===id)||rows[0],d=skin.design;
  useLayoutEffect(()=>{
    const host=frame.current!,doc=host.contentDocument;
    if(!doc)return;
    const sources=document.head.querySelectorAll('style:not(#visual-skin):not(#user-skin),link[rel="stylesheet"]');
    const nodes=Array.from(sources,node=>node.cloneNode(true) as HTMLElement);
    const target=doc.createElement("div");target.id="root";
    const style=doc.createElement("style");style.id="sample-style";
    doc.head.append(...nodes,style);doc.body.append(target);mount(target);
    const fit=()=>{
      const width=host.parentElement!.clientWidth;
      if(!width)return;
      const scale=Math.min(1,width/720);
      host.style.width=width/scale+"px";host.style.height=host.parentElement!.clientHeight/scale+"px";
      host.style.transform="scale("+scale+")";
    };
    const observer=new ResizeObserver(fit);observer.observe(host.parentElement!);fit();
    return ()=>{observer.disconnect();nodes.forEach(n=>n.remove());style.remove();target.remove()};
  },[]);
  useLayoutEffect(()=>{
    if(!root)return;
    const doc=root.ownerDocument,html=doc.documentElement;
    const preset=extra.find(t=>t.id===skin.base);
    html.dataset.theme=skin.base;
    const bg=skin.background||preset?.background;
    if(bg){html.dataset.background=isLightColour(bg)?"light":"dark";html.style.setProperty("--custom-background",bg)}
    else{delete html.dataset.background;html.style.removeProperty("--custom-background")}
    html.style.setProperty("--color-accent",skin.accent||preset?.accent||"");
    const accent=skin.accent||THEMES.find(t=>t.id===skin.base)?.accent||"#cccccc";
    html.style.setProperty("--color-on-accent",isLightColour(accent)?"black":"white");
    html.style.setProperty("--skin-wall",d.wall?"url("+d.wall+")":"none");
    let custom="";
    try{if(skin.css.trim())custom=compileSkin(skin.css)}catch{/* editor reports invalid CSS when applied */}
    doc.getElementById("sample-style")!.textContent=designCSS(d)+"\n"+custom;
  },[root,skin,d]);
  const art=file?<Sleeve file={file}/>:<i className="sample-cover"/>;
  const title=file?.title||file?.filename||"No song selected";
  const waveform=<div className="mini-bars">{Array.from({length:58},(_,i)=><i key={i} style={{height:3+16*Math.abs(Math.sin(i*.47)*Math.sin(i*.19)),background:i<24?d.wave||"var(--color-accent)":d.waveDim||"var(--color-faint)",width:d.waveWidth,borderRadius:d.waveShape==="Dots"?8:0}}/>)}</div>;
  return <div className="skin-frame"><iframe title="Skin preview" ref={frame} tabIndex={-1}/>
    {root&&createPortal(player?
      <dialog open data-listener="" data-look={d.player} className="sample-listener" style={{"--listen-accent":d.playerColour||"#a3eee0"} as CSSProperties}>
        {d.backdrop?.startsWith("data:image")?<img className="player-wall" src={d.backdrop} alt=""/>:<div className="listen-glow">{art}</div>}
        <header><b className="listen-brand">Soryphase</b><button>{d.player}</button><button>Lyrics</button><button>Queue</button></header>
        <main style={{display:"flex",justifyContent:"center",flexDirection:d.side==="Left"?"row":"row-reverse"}}>
          <div style={{width:d.coverSize*0.53+"vh",aspectRatio:"1",transform:"rotate("+d.rotate+"deg)"}}>
            {d.player==="CD"&&file?<SongDisc file={file} size={260}/>:<PlayerArt look={d.player} spin={d.spin} playing>{art}</PlayerArt>}
          </div>
          {!d.artOnly&&<div className="listen-info"><div className="listen-kicker">Now playing</div><h1>{title}</h1>{d.metadata&&<div className="listen-artist">{file?.artist||file?.tag_artist||file?.ext.toUpperCase()}</div>}</div>}
        </main>
        <footer className="flex gap-3 items-center"><button>◀</button><button>▶</button>{waveform}</footer>
      </dialog>:
      <div className="mini-shell">
        <aside className="studio-nav bg-panel"><div>Soryphase</div><span>Home</span><button className="btn view-toggle" aria-pressed="true">Library</button><span>Releases</span><span>Videos</span></aside>
        <main className="bg-bg"><h3 className="pref-title">Music library</h3><div className="flex gap-1"><input className="field" placeholder="Search songs" readOnly/><button className="btn">Filter</button><button className="btn btn-primary">Play</button></div>
          {rows.map((row,i)=><div key={row.id} className={"mini-row "+(i===0?"bg-accent-soft":"")}><span className="truncate">{row.title||row.filename}</span><small>{row.ext.toUpperCase()}</small></div>)}
          {!file&&<p>Add music to see tracks here.</p>}
        </main>
        <aside className="song-inspector bg-panel"><div>{art}</div><strong className="truncate">{title}</strong><button className="btn">Edit artwork</button></aside>
        <footer data-player="" className="bg-panel"><button className="btn">◀</button><button className="btn">▶</button><button className="btn">▶▶</button><span className="num">0:42</span>{waveform}</footer>
      </div>,root)}
  </div>;
}
