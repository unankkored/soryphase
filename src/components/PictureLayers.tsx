import {Slider} from "./Slider";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect,useRef } from "react";
import type { PictureLayer,FileRow } from "../api";
import { useStore } from "../store";
import { constrain,trimRange } from "../videoTimeline";

export function Picture({layer:l,at,playing}:{layer:PictureLayer;at:number;playing:boolean}){
  const file=useStore(s=>s.files.find(f=>f.id===l.id&&!f.missing));
  const video=useRef<HTMLVideoElement>(null);
  const active=at>=l.start&&at<l.end;
  function sync(){
    const v=video.current;
    if(!v||!v.duration)return;
    if(!active){v.pause();return;}
    const t=(at-l.start)%v.duration;
    if(Math.abs(v.currentTime-t)>(playing?0.16:0.01))v.currentTime=t;
    if(playing&&v.paused)void v.play().catch(()=>{});
    else if(!playing&&!v.paused)v.pause();
  }
  useEffect(sync,[playing,at,l.start,l.end]);
  if(!file||!active)return null;
  const p=(at-l.start)/(l.end-l.start);
  const x=100*(l.x+(l.to_x-l.x)*p),y=100*(l.y+(l.to_y-l.y)*p);
  const style={left:x+"%",top:y+"%",maxWidth:l.size*100+"%",maxHeight:l.size*100+"%",width:l.size*100+"%",height:l.size*100+"%",
    transform:"translate(-"+x+"%,-"+y+"%)",objectPosition:x+"% "+y+"%",opacity:l.opacity};
  const src=convertFileSrc(file.path);
  return file.kind==="video"?<video data-picture ref={video} style={style} className="absolute object-contain" muted playsInline src={src} onLoadedMetadata={sync}/>:
    <img data-picture style={style} className="absolute object-contain" src={src} alt={file.filename}/>;
}

export function PictureLayers({files,layers=[],change,at,duration,seek}:{
  files:FileRow[];layers?:PictureLayer[];change:(layers:PictureLayer[])=>void;at:number;duration:number;seek:(time:number)=>void;
}){
  const add=(id:string)=>{
    if(!id||layers.length>=6||!files.some(f=>f.id===id))return;
    const [start,end]=trimRange(at,duration,duration);
    change([...layers,{id,start,end,size:0.4,opacity:1,x:0.5,y:0.5,to_x:0.5,to_y:0.5}]);
    seek(start);
  };
  return <section className="space-y-2 border-t border-line pt-3">
    <h3 className="label">Picture layers · {layers.length} / 6</h3>
    <select aria-label="Add picture layer" className="field" value="" disabled={layers.length>=6} onChange={e=>add(e.target.value)}>
      <option value="">Add image or silent video at playhead…</option>
      {files.map(f=><option key={f.id} value={f.id}>{f.filename}</option>)}
    </select>
    {!!layers.length&&<p className="text-dim">Drag clip edges in the timeline. Position moves from start to end. Last layer is on top. Templates omit these media files.</p>}
    {layers.map((layer,i)=>{
      const file=files.find(f=>f.id===layer.id);
      const patch=(values:Partial<PictureLayer>)=>change(layers.map((l,j)=>i===j?{...l,...values}:l));
      return <details key={layer.id+i} open className="border border-line p-2">
        <summary className={"truncate "+(!file?"text-warn":"")}>{i+1} · {file?.filename||"Missing layer"}</summary>
        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
          {([["size","Scale"],["opacity","Opacity"],["x","Start X"],["y","Start Y"],["to_x","End X"],["to_y","End Y"]] as const).map(([key,label])=>
            <label key={key} className="text-xs text-dim">{label} · {Math.round(layer[key]*100)}%
              <Slider aria-label={label+" layer "+(i+1)} className="block w-full" min={key==="size"?5:0} max={100} value={layer[key]*100} onChange={e=>{
                patch({[key]:constrain(+e.target.value/100,0,1)});
                if(key.startsWith("to_"))seek(Math.max(layer.start,layer.end-0.034));
                if(key==="x"||key==="y")seek(layer.start);
              }}/>
            </label>)}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="btn" onClick={()=>patch({to_x:layer.x,to_y:layer.y})}>Hold position</button>
          <button className="btn" disabled={i===layers.length-1} onClick={()=>change([...layers.filter((_,j)=>j!==i),layer])}>Bring to front</button>
          <button className="btn" onClick={()=>change(layers.filter((_,j)=>j!==i))}>Remove layer</button>
        </div>
      </details>;
    })}
  </section>;
}
