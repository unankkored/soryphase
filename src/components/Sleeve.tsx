import {useStore} from "../store";
import {palette} from "../palettes";
import {CoverImage} from "./CoverDrop";
import type {FileRow} from "../api";
// Abstract record sleeves stay stable across renames. No generated files are saved.
export function Sleeve({file}:{file:FileRow}){
  const scheme=useStore(s=>s.settings["cover.palette"]);
  if(file.cover_path)return <CoverImage path={file.cover_path} className="size-full"/>;
  const seed=Array.from(file.track_id||file.id).reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,7);
  return <GeneratedSleeve seed={seed} scheme={scheme}/>;
}
export function GeneratedSleeve({seed,scheme}:{seed:number;scheme?:string}){
  const pair=palette(scheme);
  const hue=[163,205,251,273,330,14,39,92][seed%8];
  return <svg viewBox="0 0 200 200" className="size-full" aria-label="Generated sleeve · no cover attached">
    <rect width="200" height="200" fill={pair?.[0]??`hsl(${hue} 29% 14%)`}/>
    <g transform={`rotate(${seed%180} 100 100)`} stroke={pair?.[1]??`hsl(${hue} 74% 79%)`} fill="none" strokeWidth=".85">
      {Array.from({length:26},(_,i)=><ellipse key={i} cx={74+i*2} cy={100+16*Math.sin((i+seed%20)/7)} rx={36+i} ry={58+seed%20}
        transform={`rotate(${i*(2+seed%5)} 100 100)`} opacity={.36+i/43}/>)}
    </g>
    <circle cx="100" cy="100" r="4" fill="white"/>
  </svg>;
}

