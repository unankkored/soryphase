import type {FileRow} from "./api";

export function median(values:number[]){
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b);
  return (sorted[Math.floor((values.length-1)/2)]!+sorted[Math.floor(values.length/2)]!)/2;
}

function distribution(values:string[]){
  const counts=new Map<string,number>();
  for(const value of values) counts.set(value,(counts.get(value)??0)+1);
  return [...counts].sort(([a,x],[b,y])=>y-x||a.localeCompare(b,undefined,{numeric:true}));
}

export function measured(value:number|null):value is number{
  return value!=null&&Number.isFinite(value)&&value>-199;
}

export function trackStats(rows:FileRow[]){
  // Library supplies one playable take per song, respecting active filters.
  const tempos=rows.map(f=>f.bpm).filter((v):v is number=>measured(v)&&v>0);
  const keys=rows.flatMap(f=>f.key?.trim()?[f.key.trim()]:[]);
  const loudness=rows.map(f=>f.lufs).filter(measured);
  const peaks=rows.map(f=>f.true_peak_db).filter(measured);
  return {
    tempos,keys,loudness,peaks,
    tempoGroups:distribution(tempos.map(tempoBin)),
    keyGroups:distribution(keys),
    loudnessGroups:distribution(loudness.map(loudnessBin)),
    atLimit:peaks.filter(p=>p>=0).length
  };
}

export function listeningCounts(files:FileRow[],settings:Record<string,string>){
  const counts=new Map<string,number>();
  const included=new Set(files.map(f=>f.id));
  for(const [key,raw] of Object.entries(settings)){
    if(!key.startsWith("listen."))continue;
    const id=key.slice(18);
    const n=Number(raw.split(",")[0]);
    if(included.has(id)&&Number.isSafeInteger(n)&&n>0)counts.set(id,(counts.get(id)??0)+n);
  }
  return counts;
}
export const tempoBin=(t:number)=>Math.floor(t/10)*10+"–"+(Math.floor(t/10)*10+9);
export const loudnessBin=(v:number)=>2*Math.floor(v/2)+" to <"+(2*Math.floor(v/2)+2);
