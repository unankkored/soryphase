import {Slider} from "./Slider";
import {useEffect,useMemo,useRef,useState} from "react";
import {convertFileSrc} from "@tauri-apps/api/core";
import {save} from "@tauri-apps/plugin-dialog";
import {api,type FileRow} from "../api";
import {useStore} from "../store";
import {finishes,newSeed,paintDisc,seedFrom,shuffleDisc,type Disc} from "../disc";
import {palette,paletteNames} from "../palettes";
import {GeneratedSleeve,Sleeve} from "./Sleeve";
import "./disc.css";

const st=useStore.getState;
const name=(f:FileRow)=>f.final_title||f.title||f.filename;
const discKey=(f:FileRow)=>"cd.song."+(f.track_id||f.id);
export function useDisc(file:FileRow){
  const mode=useStore(s=>s.settings["cd.default"]||"Silver");
  const custom=useStore(s=>s.settings[discKey(file)]);
  const scheme=useStore(s=>s.settings["cd.palette"]||"Automatic");
  const seed=useStore(s=>s.settings["cd.seed"]||"0");
  return useMemo(()=>{
    const base:Disc={finish:"Silver",colour:"#303444",ink:"#ffffff",title:name(file),artist:file.artist||file.tag_artist||"",seed:seedFrom(seed+":"+discKey(file)),lettering:false};
    if(custom)try{
      const saved=JSON.parse(custom);
      if(finishes.includes(saved.finish))return {...base,...saved} as Disc;
    }catch{/* use the library default */}
    if(mode==="Generated")return shuffleDisc({...base,palette:scheme,lettering:true},base.seed);
    if(mode==="Plain")base.finish="Plain";
    if(mode==="Artwork"&&file.cover_path)base.finish="Artwork";
    if(mode==="Silver")base.imageId="";
    return base;
  },[mode,custom,seed,file,scheme]);
}
async function render(canvas:HTMLCanvasElement,d:Disc,file?:FileRow){
  if(d.finish!=="Silver"&&d.finish!=="Artwork"){paintDisc(canvas,d);return}
  const img=new Image();
  img.crossOrigin="anonymous";
  let url="";
  try{
    if(d.imageId){
      const data=await api.readCover(d.imageId);
      url=URL.createObjectURL(new Blob([Array.isArray(data)?new Uint8Array(data):data]));
      img.src=url;
    }else if(d.imageId===undefined&&file?.cover_path)img.src=convertFileSrc(file.cover_path);
    else {paintDisc(canvas,d);return}
    await img.decode();
    paintDisc(canvas,d,img);
  }finally{if(url)URL.revokeObjectURL(url)}
}
function Surface({disc,file,size}:{disc:Disc;file:FileRow;size:number}){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const target=ref.current!,buffer=document.createElement("canvas");buffer.width=buffer.height=size;
    let live=true;
    void render(buffer,disc,file).catch(()=>paintDisc(buffer,disc)).then(()=>{
      if(!live)return;
      const g=target.getContext("2d")!;g.clearRect(0,0,size,size);g.drawImage(buffer,0,0);
    });
    return ()=>{live=false};
  },[disc,file,size]);
  return <canvas ref={ref} width={size} height={size} className="cd-surface" aria-label={disc.finish+" CD"} data-seed={disc.seed}/>;
}
export function SongDisc({file,size=920}:{file:FileRow;size?:number}){
  const d=useDisc(file);
  return <Surface disc={d} file={file} size={size}/>;
}
function jacket(d:Disc){
  const reveal=d.reveal??40;
  return {width:"min("+(94/(1+reveal/100))+"cqw,94cqh)",transform:"translateX("+(d.left?1:-1)*reveal/2+"%)"};
}
function offset(d:Disc){
  return {left:(d.left?-(d.reveal??40):4+(d.reveal??40))+"%"};
}
export function DeckArt({file,playing}:{file:FileRow;playing:boolean}){
  const d=useDisc(file);
  const [editing,setEditing]=useState(false);
  return <div className="record-space">
    <div className="record-jacket" style={jacket(d)}>
      <button className="record-disc" aria-label="Edit CD" title="Edit CD" style={offset(d)} data-playing={playing} onClick={()=>setEditing(true)}>
        <Surface disc={d} file={file} size={720}/>
      </button>
      <button className="jacket-front" title="Edit cover art" aria-label="Edit cover art" onClick={()=>st().set({dialog:{type:"song",file,page:"art"}})}><Sleeve file={file}/></button>
    </div>
    {editing&&<DiscDesigner file={file} close={()=>setEditing(false)}/>}
  </div>;
}
function PalettePicker({label,value,onChange}:{label:string;value:string;onChange:(v:string)=>void}){
  const pair=palette(value);
  const custom=!!pair&&!paletteNames.includes(value);
  return <div className="art-palette">
    <label>{label}<select className="field" aria-label={label} value={custom?"Custom":pair?value:"Automatic"}
      onChange={e=>onChange(e.target.value==="Custom"?(pair||["#171717","#eeeeee"]).join(","):e.target.value)}>
      {paletteNames.map(n=><option key={n}>{n}</option>)}
    </select></label>
    {custom&&label!=="CD palette"&&pair.map((c,i)=><input key={i} type="color" aria-label={label+(i?" ink":" background")} title={i?"Ink":"Background"} value={c}
      onChange={e=>onChange(pair.map((v,j)=>j===i?e.target.value:v).join(","))}/>)}
  </div>;
}
function PalettePreview({scheme}:{scheme:string}){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{paintDisc(ref.current!,shuffleDisc({palette:scheme,seed:3,colour:"#232323",ink:"#ffffff",title:"",artist:"",finish:"Generated",lettering:false},729))},[scheme]);
  return <canvas width={160} height={160} ref={ref} aria-label="Generated CD preview"/>;
}
export function DiscDefaults(){
  const cd=useStore(s=>s.settings["cd.palette"]||"Automatic");
  const cover=useStore(s=>s.settings["cover.palette"]||"Automatic");
  const mode=useStore(s=>s.settings["cd.default"]||"Silver");
  const [confirm,set]=useState(false);
  return <div className="disc-default">
    <label>Default CD<select className="field" aria-label="Default CD" value={mode} onChange={e=>st().saveSetting("cd.default",e.target.value)}>
      <option>Silver</option><option>Plain</option><option value="Artwork">Cover artwork</option><option value="Generated">Automatic · unique per song</option>
    </select></label>
    <div className="palette-defaults">
      <div><GeneratedSleeve seed={729} scheme={cover}/><PalettePicker label="Generated covers" value={cover} onChange={v=>st().saveSetting("cover.palette",v)}/></div>
      <div><PalettePreview scheme={cd}/><PalettePicker label="Generated CDs" value={cd} onChange={v=>st().saveSetting("cd.palette",v)}/></div>
    </div>
    <span className="text-dim">Covers fill gaps where artwork is missing. CD colours apply to automatic designs and random exports. Saved discs and artwork stay intact.</span>
    {mode==="Generated"&&<div className="flex gap-1"><button className="btn" onClick={()=>{if(confirm)st().saveSetting("cd.seed",String(newSeed()));set(!confirm)}}>{confirm?"Confirm new designs":"Reshuffle automatic CDs"}</button>{confirm&&<button className="btn" onClick={()=>set(false)}>Cancel</button>}</div>}
  </div>
}

export function DiscButton({file,compact=false}:{file:FileRow;compact?:boolean}){
  const [open,setOpen]=useState(false);
  return <>
    <button className={compact?"":"btn w-full"} title="Design or export this song’s CD" onClick={()=>setOpen(true)}>{!compact&&<span className="cd-mini"><SongDisc file={file} size={96}/></span>}{compact?"Design":"Design CD"}</button>
    {open&&<DiscDesigner key={discKey(file)} file={file} close={()=>setOpen(false)}/>}
  </>;
}
export function DiscDesigner({file,close}:{file:FileRow;close:()=>void}){
  const scheme=useStore(s=>s.settings["cd.palette"]||"Automatic");
  const initial=useDisc(file),ref=useRef<HTMLDialogElement>(null);
  const [draft,set]=useState(initial),[size,setSize]=useState(1500);
  const [random,setRandom]=useState(false),[busy,setBusy]=useState(false),[status,say]=useState("");
  const custom=useStore(s=>s.settings[discKey(file)]);
  useEffect(()=>{
    const el=ref.current!;el.showModal();
    const guard=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();el.close()}};
    window.addEventListener("keydown",guard,true);
    return ()=>{window.removeEventListener("keydown",guard,true);el.close()};
  },[]);
  const update=(patch:Partial<Disc>)=>{set({...draft,...patch});say("")};
  async function importPrint(image:File){
    setBusy(true);
    try{
      if(!["image/png","image/jpeg","image/webp"].includes(image.type)||image.size>16*1024*1024)throw Error("Choose a PNG, JPEG or WebP under 16 MiB.");
      const imageId=await api.importCover(await image.arrayBuffer());
      update({imageId,finish:"Artwork",zoom:100,offsetX:0,offsetY:0,angle:0});
      say("Image added to Artwork. Save CD to use this print.");
    }catch(error){say(String(error))}finally{setBusy(false)}
  }
  async function output(cover:boolean){
    setBusy(true);say("");
    try{
      const disc=!cover&&random?shuffleDisc({...draft,palette:draft.palette??scheme}):draft;
      const to=cover?null:await save({defaultPath:"CD-"+disc.seed.toString(16)+".png",filters:[{name:"PNG",extensions:["png"]}]});
      if(!cover&&!to)return;
      if(disc.finish==="Artwork"&&!disc.imageId&&!file.cover_path)throw Error("Attach cover art first.");
      const canvas=document.createElement("canvas");canvas.width=canvas.height=size;
      await render(canvas,disc,file);
      const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("Cannot encode PNG")),"image/png"));
      const bytes=await blob.arrayBuffer();
      if(cover&&file.track_id){
        const id=await api.importCover(bytes);
        await api.setTrackCover(file.track_id,id);await st().refresh();
        say("New cover variant selected.");
      }else if(to){
        await api.exportCover(to,bytes);say("PNG exported. Saved playback design unchanged.");
      }
    }catch(e){say(String(e))}finally{setBusy(false)}
  }
  return <dialog data-disc-editor ref={ref} aria-label="CD designer" onCancel={e=>{e.preventDefault();close()}} onClose={e=>{if(!e.currentTarget.open)close()}}>
    <header><strong>CD designer · {name(file)}</strong><button className="btn" onClick={close}>Close</button></header>
    <div className="cd-work">
      <div><Surface disc={draft} size={640} file={file}/>
        <div className="record-space cd-pair" aria-label="Deck preview"><div className="record-jacket" style={jacket(draft)}>
          <div className="record-disc" style={offset(draft)}><Surface disc={draft} size={240} file={file}/></div>
          <div className="jacket-front"><Sleeve file={file}/></div>
        </div></div>
      </div>
      <div className="grid gap-2">
        <div className="flex gap-1 flex-wrap">{finishes.map(f=><button key={f} className="btn view-toggle" aria-pressed={f===draft.finish} disabled={f==="Artwork"&&!draft.imageId&&!file.cover_path} title={f==="Artwork"&&!draft.imageId&&!file.cover_path?"Attach cover art first":f} onClick={()=>update(f==="Generated"?shuffleDisc({...draft,palette:draft.palette??scheme},draft.seed):{finish:f,...(f==="Artwork"&&!draft.imageId?{imageId:file.cover_file_id||undefined}:{})})}>{f}</button>)}</div>
        <div className="flex flex-wrap gap-1">
          <label className="btn cursor-pointer">Choose CD image<input className="sr-only" aria-label="Choose CD image" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>{const image=e.target.files?.[0];e.target.value="";if(image)void importPrint(image)}}/></label>
          {file.cover_file_id&&<button className="btn" onClick={()=>update({imageId:file.cover_file_id!,finish:"Artwork",zoom:100,angle:0,offsetX:0,offsetY:0})}>Copy cover image</button>}
          {(draft.imageId||draft.finish==="Artwork")&&<button className="btn" onClick={()=>update({imageId:"",finish:"Silver"})}>Clear print</button>}
        </div>
        {(draft.finish==="Artwork"||draft.finish==="Silver"&&draft.imageId)&&<details className="cd-adjust"><summary>Position CD image</summary>
          {([["zoom","Zoom",100,350],["offsetX","Horizontal",-100,100],["offsetY","Vertical",-100,100],["angle","Rotation",-180,180]] as const).map(([k,title,min,max])=><label key={k}>{title}<Slider aria-label={"CD "+title} min={min} max={max} value={draft[k]??(k==="zoom"?100:0)} onChange={e=>update({[k]:Number(e.target.value)})}/></label>)}
        </details>}
        {draft.finish==="Generated"&&<PalettePicker label="CD palette" value={draft.palette??"Automatic"} onChange={v=>update(shuffleDisc({...draft,ink:"#ffffff",palette:v},draft.seed))}/>}
        <div className="flex flex-wrap gap-2 items-center"><button className="btn" onClick={()=>update(shuffleDisc({...draft,palette:draft.palette??scheme,lettering:true}))}>Random CD</button>
          <label>Disc <input type="color" value={draft.colour} onChange={e=>update({colour:e.target.value,palette:e.target.value+","+draft.ink,finish:draft.finish==="Generated"?"Generated":"Plain"})}/></label>
          <label>Ink <input type="color" value={draft.ink} onChange={e=>update({ink:e.target.value,palette:draft.colour+","+e.target.value,lettering:true})}/></label></div>
        <div className="cd-adjust">
          <label>Disc visible in Deck<Slider aria-label="Disc reveal" min="15" max="95" value={draft.reveal??40} onChange={e=>update({reveal:Number(e.target.value)})}/>{draft.reveal??40}%</label>
          <label><input type="checkbox" checked={!!draft.left} onChange={e=>update({left:e.target.checked})}/> Show disc on the left</label>
        </div>
        <label><input type="checkbox" checked={draft.lettering} onChange={e=>update({lettering:e.target.checked})}/> Print title and artist</label>
        {draft.lettering&&<><input className="field" aria-label="Disc title" maxLength={76} value={draft.title} onChange={e=>update({title:e.target.value})}/><input className="field" aria-label="Disc artist" maxLength={76} value={draft.artist} onChange={e=>update({artist:e.target.value})}/></>}
        <div className="flex flex-wrap gap-1">
          <button className="btn btn-primary" disabled={busy} onClick={()=>{st().saveSetting(discKey(file),JSON.stringify({...draft,imageId:draft.imageId??file.cover_file_id??""}));say("Saved for this song.")}}>Save CD</button>
          <button className="btn" disabled={!custom} onClick={()=>{st().saveSetting(discKey(file),"");close()}}>Use library default</button>
        </div>
        <hr className="border-line my-1"/>
        <label>Transparent PNG<select className="field" value={size} onChange={e=>setSize(+e.target.value)}>{[800,1500,3000].map(x=><option key={x} value={x}>{x} × {x} px</option>)}</select></label>
        <label><input type="checkbox" checked={random} onChange={e=>setRandom(e.target.checked)}/> Generate a different CD for each PNG export</label>
        <div className="flex flex-wrap gap-1">
          <button className="btn" disabled={busy} onClick={()=>void output(false)}>Export PNG</button>
          {file.track_id&&<details><summary>Copy to artwork</summary><button className="btn" disabled={busy} onClick={()=>void output(true)}>Add CD as new cover and select it</button></details>}
        </div>
        <span role="status">{busy?"Rendering…":status}</span>
      </div>
    </div>
  </dialog>;
}
