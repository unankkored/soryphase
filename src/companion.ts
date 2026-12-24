import type {FileRow} from "./api";
export type EventRow=[string,string,string,string];
export const paths=["Composition","Sound design","Finishing","Collaboration","Releases","Exploration"] as const;
export const prompts=[
  ["One sound","Build a bass, kick and texture from one recording.",1],
  ["Side B","Write a second song from the same starting loop.",0],
  ["Graveyard shift","Revive a project you put away over a year ago.",5],
  ["Full circle","Finish a song you had abandoned.",2],
  ["Sample source","Use a sound from your own original sample pack.",1],
  ["Relay","Finish a piece with another producer.",3],
  ["New territory","Write outside your usual tempo range.",5],
  ["Revision","Resolve a listening note and check the new bounce.",2],
  ["Field kit","Make an original sample pack.",1],
  ["Study","Learn a technique and use it in a track.",5],
  ["Second wind","Return to making music after a long break.",5],
  ["Independent","Handle every stage of a completed release yourself.",4],
  ["Negative space","Arrange a transition by removing elements.",0],
  ["Time capsule","Revisit something you made at least a year ago.",5],
  ["First take","Build an arrangement around an unedited take.",0],
  ["Pass it on","Exchange stems and contribute to someone else’s song.",3],
] as const;
export function dateString(d:Date){
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}
export function range(today:string,period:string){
  if(period==="Year")return [today.slice(0,4)+"-01-01",today] as const;
  if(period==="Month")return [today.slice(0,7)+"-01",today] as const;
  const d=new Date(today+"T12:00");
  if(period==="Sunday")d.setDate(d.getDate()-d.getDay());
  const end=dateString(d);
  d.setDate(d.getDate()-6);
  return [dateString(d),end] as const;
}
export function recap(files:FileRow[],events:EventRow[],settings:Record<string,string>,start:string,end:string){
  const within=(day:string)=>day>=start&&day<=end;
  const renders=new Map<string,string>(),finished=new Set<string>(),plays=new Map<string,number>();
  const months=new Map<string,Set<string>>();
  function activity(day:string,id:string){
    const month=day.slice(0,7);
    if(!months.has(month))months.set(month,new Set());
    months.get(month)!.add(id);
  }
  for(const [kind,id,day] of events)if(within(day)){
    if(kind==="renders"&&day>(renders.get(id)??""))renders.set(id,day);
    if(kind==="finished")finished.add(id);
  }
  for(const [k,v] of Object.entries(settings))if(k.startsWith("listen.")&&within(k.slice(7,17))){
    plays.set(k.slice(18),(plays.get(k.slice(18))||0)+(Number(v.split(",")[0])||0));
  }
  const tracks=new Map<string,{f:FileRow;day:string}>(),listens=new Map<string,number>(),titles=new Map<string,string>();
  for(const f of files){
    if(f.kind!=="audio"||!f.track_id)continue;
    titles.set(f.track_id,f.final_title||f.title||f.filename);
    if(plays.has(f.id))listens.set(f.track_id,(listens.get(f.track_id)||0)+plays.get(f.id)!);
    if(f.missing)continue;
    const made=f.made_on&&within(f.made_on)?f.made_on:"";
    const day=renders.get(f.id)||made;
    if(!day)continue;
    activity(day,f.track_id);
    const current=tracks.get(f.track_id);
    if(!current||day>current.day||(day===current.day&&f.preferred))tracks.set(f.track_id,{f,day});
  }
  const songs=[...tracks.values()].sort((a,b)=>b.day.localeCompare(a.day)).map(x=>x.f);
  function top(values:string[]){
    const counts=new Map<string,number>();
    for(const s of values)if(s)counts.set(s,(counts.get(s)||0)+1);
    return [...counts].sort((a,b)=>b[1]-a[1])[0]?.[0]||"—";
  }
  const heard=[...listens].sort((a,b)=>b[1]-a[1])[0];
  const hashes=new Set<string>();
  const clips=songs.filter(f=>{
    if(!f.hash||hashes.has(f.hash)||(f.duration_ms??0)<500)return false;
    hashes.add(f.hash);return true;
  }).slice(0,12);
  return {songs,clips,finished:finished.size,most:heard?titles.get(heard[0])+" · "+heard[1]+" plays":"—",
    key:top(songs.map(f=>f.key||"")),tempo:top(songs.map(f=>f.bpm?Math.floor(f.bpm/10)*10+"–"+(Math.floor(f.bpm/10)*10+9):"")),
    busy:[...months].sort((a,b)=>b[1].size-a[1].size)[0]?.[0]||"—"};
}
export type Branch={parent?:string;label?:string;credit?:string;rights?:string;notes?:{text:string;accepted:boolean;at:string}[];copies?:string[]};
export function lineage(id:string,tree:Record<string,Branch>){
  const ancestors:string[]=[];
  let parent=tree[id]?.parent;
  while(parent&&parent!==id&&!ancestors.includes(parent)){ancestors.push(parent);parent=tree[parent]?.parent;}
  return ancestors;
}
