import {Slider} from "./Slider";
import {SectionNav} from "./Workbench";
import { useEdits } from "../useEdits";
import { encodeCover, finishPixels } from "../coverEffects";
import { useEffect, useRef, useState } from "react";
import { save as chooseSavePath } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import { imagePlacement } from "../coverGeometry";
import { Modal } from "../ui";
import { useStore } from "../store";

const FORMATS = { "image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WebP" } as const;
const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
const FILTERS = { Original: "none", "Black & white": "grayscale(1)", Sepia: "sepia(0.9)", Cool: "saturate(0.77) hue-rotate(15deg)", Vivid: "saturate(1.45) contrast(1.12)" } as const;
type Format = keyof typeof FORMATS;

type ArtText={title:string;font:string;ink:string;size:number;x:number;y:number};
type ArtImage={image:ImageBitmap;name:string;size:number;x:number;y:number;opacity:number};
export function CoverEditor({ image, onClose, onSave, saveLabel = "Save copy as cover" }: {
  image: ImageBitmap;
  onClose: () => void;
  onSave: (bytes: ArrayBuffer) => Promise<void>;
  saveLabel?: string;
}) {
  const history = useEdits({
    width: String(image.width),
    height: String(image.height),
    lock: image.width / image.height as number | null,
    mode: "crop" as "crop" | "fit",
    format: "image/jpeg" as Format,
    matte: "#000000",
    horizontal: 50,
    vertical: 50,
    zoom: 100,
    filter: "Original" as keyof typeof FILTERS,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    turn:0, flipX:false, flipY:false, transparent:false, grain:0, levels:0, pixel:1, blur:0, quality:94,
    images:[] as ArtImage[], lettering:[] as ArtText[],
    title:"", font:"Arial", ink:"#ffffff", size:8, x:50, y:80,
  });
  const state=history.value;
  const {width, height, lock, mode, format, matte, horizontal, vertical, zoom, filter, brightness, contrast, saturation, turn,flipX,flipY,transparent,grain,levels,pixel,blur,quality,title,font,ink,size,x,y}=state;
  const change=(patch:Partial<typeof state>,group="")=>history.edit(old=>({...old,...patch}),group);
  const setLock=(lock:typeof state.lock)=>change({lock},"lock");
  const setMode=(mode:typeof state.mode)=>change({mode},"mode");
  const setFormat=(format:typeof state.format)=>change({format},"format");
  const setMatte=(matte:typeof state.matte)=>change({matte},"matte");
  const setHorizontal=(horizontal:typeof state.horizontal)=>change({horizontal},"horizontal");
  const setVertical=(vertical:typeof state.vertical)=>change({vertical},"vertical");
  const setZoom=(zoom:typeof state.zoom)=>change({zoom},"zoom");
  const setFilter=(filter:typeof state.filter)=>change({filter},"filter");
  const setBrightness=(brightness:typeof state.brightness)=>change({brightness},"brightness");
  const setContrast=(contrast:typeof state.contrast)=>change({contrast},"contrast");
  const setSaturation=(saturation:typeof state.saturation)=>change({saturation},"saturation");
  const [before,compare]=useState(false);
  const [limit,setLimit]=useState("16");
  const preset=useStore(s=>s.settings["art.look"]);
  const swapped=turn%180!==0;
  const sw=swapped?image.height:image.width, sh=swapped?image.width:image.height;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const preview = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; horizontal: number; vertical: number } | null>(null);
  useEffect(()=>compare(false),[state]);
  const w = Number(width);
  const h = Number(height);
  const valid = Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 8192 && h <= 8192 && w * h <= 32_000_000;
  const targetRatio = valid ? w / h : 1;
  const sourceRatio = image.width / image.height;
  const box = imagePlacement(sw, sh, w, h, mode, horizontal / 100, vertical / 100, zoom / 100);
  const cropHorizontally = valid && box.width - w > 0.01;
  const cropVertically = valid && box.height - h > 0.01;

  function draw(canvas: HTMLCanvasElement, outputWidth: number, outputHeight: number, original=false) {
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not draw this image.");
    context.imageSmoothingQuality = "high";
    if (format === "image/jpeg" || (mode === "fit" && !transparent)) {
      context.fillStyle = matte;
      context.fillRect(0, 0, outputWidth, outputHeight);
    }
    const box = imagePlacement(sw, sh, outputWidth, outputHeight, mode, horizontal / 100, vertical / 100, zoom / 100);
    context.save();
    context.filter = original?"none":[FILTERS[filter], `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%) blur(${blur*outputWidth/1000}px)`].filter((value) => value !== "none").join(" ");
    context.translate(box.x+box.width/2,box.y+box.height/2);
    context.scale(flipX?-1:1,flipY?-1:1);
    context.rotate(turn*Math.PI/180);
    const dw=swapped?box.height:box.width, dh=swapped?box.width:box.height;
    context.drawImage(image,-dw/2,-dh/2,dw,dh);
    context.restore();
    if (original) return;
    finishPixels(context,grain,levels,pixel);
    for(const layer of state.images){
      const ratio=Math.min(outputWidth/layer.image.width,outputHeight/layer.image.height)*layer.size/100;
      const lw=layer.image.width*ratio,lh=layer.image.height*ratio;
      context.save();
      context.globalAlpha=layer.opacity/100;
      context.imageSmoothingEnabled=true;
      context.drawImage(layer.image,(outputWidth-lw)*layer.x/100,(outputHeight-lh)*layer.y/100,lw,lh);
      context.restore();
    }
    for(const {title,font,ink,size,x,y} of [...state.lettering,state]){
      if(!title.trim())continue;
      const px=outputWidth*size/100;
      context.font="bold "+px+"px "+font;
      context.fillStyle=ink;
      context.textAlign="center";
      context.textBaseline="middle";
      const lines=title.split("\n");
      lines.forEach((line,i)=>context.fillText(line,outputWidth*x/100,outputHeight*y/100+(i-(lines.length-1)/2)*px*1.12));
    }
  }

  useEffect(() => {
    const canvas = preview.current;
    if (!canvas || !valid) return;
    const scale = Math.min(1280 / w, 1000 / h);
    draw(canvas, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)),before);
  }, [state,valid,image,before]);

  async function save(exportCopy = false) {
    if (!valid) return;
    setSaving(true);
    setError("");
    try {
      const ext = EXTENSIONS[format];
      const destination = exportCopy ? await chooseSavePath({
        title: "Export edited artwork",
        defaultPath: `cover-${w}x${h}.${ext}`,
        filters: [{ name: FORMATS[format], extensions: ext === "jpg" ? ["jpg", "jpeg"] : [ext] }],
      }) : null;
      if (exportCopy && !destination) return;
      const canvas = document.createElement("canvas");
      draw(canvas, w, h);
      if (!(+limit>0 && +limit<=16)) throw Error("Set a file limit between 0 and 16 MiB.");
      const blob = await encodeCover(canvas,format,quality/100,+limit*1024*1024);
      const bytes = await blob.arrayBuffer();
      if (destination) {
        await api.exportCover(destination, bytes);
        useStore.getState().toast("Edited image exported", "ok");
      } else {
        await onSave(bytes);
        onClose();
      }
    } catch (error) {
      setError(typeof error === "string" ? error : error instanceof Error ? error.message : "Could not save the new cover");
    } finally {
      setSaving(false);
    }
  }

  return <Modal title="Artwork editor" workspace onClose={() => { if (!saving) onClose(); }} footer={<>
    <span className="num mr-auto text-dim">{before?"Show edits to export":valid ? `${w} × ${h} px · ${FORMATS[format]}` : "Enter valid output dimensions"}</span>
    <button className="btn" disabled={saving} onClick={onClose}>Back</button>
    <button className="btn" disabled={!valid || saving || before} onClick={() => void save(true)}>Export image…</button>
    <button className="btn btn-primary" disabled={!valid || saving || before} onClick={() => void save()}>{saving ? "Saving…" : saveLabel}</button>
  </>}>
    <div className="art-workbench">
      <div className="art-stage">
        <div className="flex flex-wrap gap-2">
          <button className="btn" disabled={!history.undo} onClick={history.undo}>Undo</button>
          <button className="btn" disabled={!history.redo} onClick={history.redo}>Redo</button>
          <button className="btn" aria-pressed={before} onClick={()=>compare(!before)}>{before?"Show edits":"Before effects"}</button>
        </div>
        <span className="text-dim">Source · {image.width} × {image.height} px{(cropHorizontally || cropVertically) && " · Drag preview to reframe"}</span>
        {valid && <canvas ref={preview} aria-label="Cover crop preview"
          className={`block h-auto max-h-full w-auto max-w-full object-contain ${cropHorizontally || cropVertically ? "cursor-grab touch-none active:cursor-grabbing" : ""}`}
          onPointerDown={(event) => {
            if (event.button !== 0 || (!cropHorizontally && !cropVertically)) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, y: event.clientY, horizontal, vertical };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const clamp = (value: number) => Math.min(100, Math.max(0, value));
            change({
              horizontal:cropHorizontally?clamp(start.horizontal - (event.clientX - start.x) * 100 * w / (rect.width * (box.width - w))):horizontal,
              vertical:cropVertically?clamp(start.vertical - (event.clientY - start.y) * 100 * h / (rect.height * (box.height - h))):vertical,
            },"pan");
          }}
          onLostPointerCapture={() => { drag.current = null; }} />}
      </div>
      <div className="work-tools" data-work-scroll>
        <SectionNav label="Artwork tools" items={["Crop","Effects","Images","Text","Output"]}/>
        <div className="work-fields">
        <h2 data-work-section="Crop">Crop and size</h2>
        <button className="btn" onClick={() => { change({width:"3000",height:"3000",lock:1,format:"image/jpeg"}); }}>3000 × 3000 JPEG</button>
        <div className="flex flex-wrap gap-2">
          {([["1:1", 1080, 1080], ["16:9", 1920, 1080], ["9:16", 1080, 1920]] as const).map(([label, x, y]) =>
            <button key={label} className="btn" onClick={() => {
              change({width:String(x),height:String(y),lock:x/y,mode:"crop"});
            }}>{label}</button>)}
          <button className="btn" onClick={() => {
            change({width:String(image.width),height:String(image.height),lock:sourceRatio,zoom:100,horizontal:50,vertical:50,turn:0,flipX:false,flipY:false});
          }}>Reset crop</button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label>Width (px)<input className="field" type="number" min="1" max="8192" value={width} onChange={(e) => {
            change({width:e.target.value, height:lock && +e.target.value>0?String(Math.max(1, Math.round(+e.target.value/lock))):height},"width");
          }} /></label>
          <label>Height (px)<input className="field" type="number" min="1" max="8192" value={height} onChange={(e) => {
            change({height:e.target.value, width:lock && +e.target.value>0?String(Math.max(1, Math.round(+e.target.value*lock))):width},"height");
          }} /></label>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={lock !== null} onChange={(e) => setLock(e.target.checked ? valid ? targetRatio : sourceRatio : null)} />Lock aspect ratio</label>
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={()=>change({turn:(turn+90)%360,width:height,height:width,lock:lock?1/lock:null})}>Rotate 90°</button>
          <button className="btn" aria-pressed={flipX} onClick={()=>change({flipX:!flipX})}>Flip X</button>
          <button className="btn" aria-pressed={flipY} onClick={()=>change({flipY:!flipY})}>Flip Y</button>
        </div>
        <label>Framing<select className="field" value={mode} onChange={(e) => setMode(e.target.value as "crop" | "fit")}>
          <option value="crop">Crop to fill</option><option value="fit">Fit inside with background</option>
        </select></label>
        {mode === "crop" && <label>Crop zoom · {zoom}%<Slider aria-label="Crop zoom" className="block w-full" min={100} max={300} value={zoom} onChange={(e) => setZoom(+e.target.value)} /></label>}
        {cropHorizontally && <label>Horizontal crop<Slider aria-label="Horizontal crop" className="w-full" min="0" max="100" value={horizontal} onChange={(e) => setHorizontal(Number(e.target.value))} /></label>}
        {cropVertically && <label>Vertical crop<Slider aria-label="Vertical crop" className="w-full" min="0" max="100" value={vertical} onChange={(e) => setVertical(Number(e.target.value))} /></label>}
        <h2 data-work-section="Effects">Filters and adjustments</h2>
        <label>Image filter<select className="field" value={filter} onChange={(e) => setFilter(e.target.value as keyof typeof FILTERS)}>
          {Object.keys(FILTERS).map((name) => <option key={name}>{name}</option>)}
        </select></label>
        {([{ label: "Brightness", value: brightness, change: setBrightness, min: 25 },
          { label: "Contrast", value: contrast, change: setContrast, min: 25 },
          { label: "Saturation", value: saturation, change: setSaturation, min: 0 }]).map(({ label, value, change, min }) =>
          <label key={label}>{label} · {value}%<Slider aria-label={label} className="block w-full" min={min} max={200}
            value={value} onChange={(e) => change(+e.target.value)} /></label>)}
        {([["Grain","grain",0,100],["Blur","blur",0,20],["Pixelation","pixel",1,16],["Posterise","levels",1,16]] as const).map(([label,key,min,max])=>
          <label key={key}>{label} · {state[key]<=min?"Off":state[key]}<Slider className="block w-full" aria-label={label} min={min} max={max} value={state[key]||min}
            onChange={e=>change({[key]:key==="levels"&&+e.target.value===1?0:+e.target.value},key)}/></label>)}
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={()=>change({filter:"Original",brightness:100,contrast:100,saturation:100,grain:0,levels:0,pixel:1,blur:0})}>Reset adjustments</button>
          <button className="btn" onClick={()=>useStore.getState().saveSetting("art.look",JSON.stringify({filter,brightness,contrast,saturation,grain,levels,pixel,blur}))}>{preset?"Replace look":"Save look"}</button>
          {preset && <button className="btn" onClick={()=>{try{change(JSON.parse(preset));}catch{setError("Save a new look to replace this unreadable preset.");}}}>Apply look</button>}
        </div>
        <h2 data-work-section="Images">Image layers</h2>
        {state.images.map((layer,index)=><details key={index} open className="border border-line p-2">
          <summary className="truncate">{layer.name}</summary>
          {(["size","opacity","x","y"] as const).map(k=><label key={k} className="text-xs">Image {k} · {layer[k]}%
            <Slider className="block w-full" min={k==="size"?1:0} value={layer[k]} aria-label={"Image "+k+" "+(index+1)}
              onChange={e=>change({images:state.images.map((l,i)=>i===index?{...l,[k]:+e.target.value}:l)},index+k)}/></label>)}
          <button className="btn" onClick={()=>change({images:state.images.filter((_,i)=>i!==index)})}>Remove image</button>
        </details>)}
        {state.images.length<5&&<label className="btn cursor-pointer">Add image layer…<input type="file" className="hidden" accept="image/png,image/jpeg,image/webp" onChange={async e=>{
          const file=e.target.files?.[0];e.target.value="";
          if(!file)return;
          try{
            if(file.size>16*1024*1024||!["image/png","image/jpeg","image/webp"].includes(file.type))throw Error("Choose a PNG, JPEG or WebP up to 16 MiB.");
            const image=await createImageBitmap(file);
            if(image.width*image.height>16000000){image.close();throw Error("Choose a layer under 16 megapixels.");}
            change({images:[...state.images,{image,name:file.name,size:50,x:50,y:50,opacity:100}]});setError("");
          }catch(e){setError(String(e));}
        }}/></label>}
        <h2 data-work-section="Text">Text layers</h2>
        {state.lettering.map((layer,index)=><div key={index} className="flex items-center gap-2">
          <button className="min-w-0 flex-1 truncate text-left text-dim hover:text-ink" title="Edit this layer on top" onClick={()=>change({...layer,lettering:[...state.lettering.filter((_,i)=>i!==index),...(title.trim()?[{title,font,ink,size,x,y}]:[])]})}>{layer.title}</button>
          <button className="btn" onClick={()=>change({lettering:state.lettering.filter((_,i)=>i!==index)})}>Remove</button>
        </div>)}
        <textarea aria-label="Cover text" className="field" placeholder="Title or artist" value={title} maxLength={500} onChange={e=>change({title:e.target.value},"title")}/>
        {title && <>
          <button className="btn" disabled={state.lettering.length>=11} onClick={()=>change({lettering:[...state.lettering,{title,font,ink,size,x,y}],title:"",y:y>70?20:y+10})}>Add another text layer</button>
          <div className="flex items-center gap-2">
            <select aria-label="Cover font" className="field" value={font} onChange={e=>change({font:e.target.value})}>
              {["Arial","Impact","Georgia","Consolas","Segoe UI","Times New Roman"].map(f=><option key={f}>{f}</option>)}
            </select>
            <input type="color" aria-label="Text ink" value={ink} onChange={e=>change({ink:e.target.value},"ink")}/>
          </div>
          {(["size","x","y"] as const).map(k=><label key={k}>Text {k} · {state[k]}%<Slider className="block w-full" aria-label={"Text "+k}
            min={k==="size"?1:0} max={k==="size"?35:100} value={state[k]} onChange={e=>change({[k]:+e.target.value},k)}/></label>)}
        </>}
        <h2 data-work-section="Output">Export settings</h2>
        <label>Format<select className="field" value={format} onChange={(e) => setFormat(e.target.value as Format)}>
          {Object.entries(FORMATS).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select></label>
        {format!=="image/png" && <label>Quality · {quality}%<Slider className="block w-full" aria-label="Quality" min={10} max={100} value={quality} onChange={e=>change({quality:+e.target.value},"quality")}/></label>}
        <label>Maximum MiB · up to 16<input className="field" type="number" min={0.01} max={16} step={0.01} value={limit} onChange={e=>setLimit(e.target.value)}/></label>
        {mode==="fit" && format!=="image/jpeg" && <label><input type="checkbox" checked={transparent} onChange={e=>change({transparent:e.target.checked})}/> Transparent background</label>}
        {(format === "image/jpeg" || (mode === "fit" && !transparent)) && <label className="flex items-center gap-2">Background<input type="color" value={matte} onChange={(e) => setMatte(e.target.value)} /></label>}
        {!valid && <p className="text-warn">Use 1–8192 px per side and up to 32 megapixels.</p>}
        {error && <p role="alert" className="text-warn">{error}</p>}
        </div>
      </div>
    </div>
  </Modal>;
}
