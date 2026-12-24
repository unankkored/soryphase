import type {FileRow,ReleaseSummary} from "./api";
import type {EventRow,Branch} from "./companion";
import type {Cue,Pack} from "./studio";
import type {Collaborator} from "./collaborators";

export type Card={name:string;goal:string;skill:number;count:number;targets:number[]};
function parse<T>(raw:string|undefined,fallback:T):T{
  try{return JSON.parse(raw||"null")??fallback;}catch{return fallback;}
}
function list<T>(raw?:string){
  const items=parse<T[]>(raw,[]);
  return Array.isArray(items)?items.filter(Boolean):[];
}
const age=(day:string,origin:string)=>Date.parse(day)-Date.parse(origin);
const year=365*86400000;
export function milestones(files:FileRow[],events:EventRow[],releases:ReleaseSummary[],settings:Record<string,string>){
  const audio=files.filter(f=>f.kind==="audio"&&f.track_id);
  const byId=new Map(audio.map(f=>[f.id,f]));
  const tracks=new Map(audio.map(f=>[f.track_id!,f]));
  const ids=new Map<string,string>();
  for(const f of audio)if(f.hash){
    const prior=ids.get(f.hash);
    if(!prior||f.track_id!<prior)ids.set(f.hash,f.track_id!);
  }
  const identity=(f:FileRow)=>ids.get(f.hash||"")||f.track_id!;
  const songs=(predicate:(f:FileRow)=>unknown)=>new Set(audio.filter(predicate).map(identity)).size;
  const earned=new Map<string,Set<string>>();
  function add(key:string,id:string){
    if(!earned.has(key))earned.set(key,new Set());
    earned.get(key)!.add(id);
  }
  const seen=(key:string)=>earned.get(key)?.size??0;
  const projectDates=new Map<string,Set<string>>();
  const days=new Set<string>();
  for(const [kind,id,day] of events){
    if(kind==="worked"){
      if(!projectDates.has(id))projectDates.set(id,new Set());
      projectDates.get(id)!.add(day);days.add(day);
    }
    if(kind==="videos")add("videos",id);
    if(kind==="finished"){
      const f=tracks.get(id);
      if(f){add("final",identity(f));if(f.made_on&&age(day,f.made_on)>=year)add("circle",identity(f));}
      days.add(day);
    }
    if(kind==="renders"){
      const f=byId.get(id);
      if(!f)continue;
      if(f.made_on&&age(day,f.made_on)>=year)add("old",identity(f));
      add("render",identity(f));days.add(day);
    }
  }
  for(const [id,dates] of projectDates)if(dates.size>1)add("back",id);
  const ordered=[...days].sort();
  const gaps=ordered.filter((d,i)=>i&&age(d,ordered[i-1]!)>=30*86400000).length;
  for(const [key,value] of Object.entries(settings)){
    if(key.startsWith("listen.")&&Number(value.split(",")[0])>0){
      const f=byId.get(key.slice(18));
      if(f?.made_on&&age(key.slice(7,17),f.made_on)>=year)add("time",identity(f));
    }
    if(key.startsWith("cues.")){
      const f=byId.get(key.slice(5));
      if(!f)continue;
      for(const cue of list<Cue>(value)){
        if(cue.hook)add("hooks",identity(f));
        if(cue.note?.trim())add("notes",identity(f));
      }
    }
    if(key.startsWith("studio.branches.")){
      const tree=parse<Record<string,Branch>>(value,{});
      for(const [id,b] of Object.entries(tree)){
        const f=byId.get(id);
        if(!f||!b)continue;
        if(b.parent&&byId.get(b.parent)?.track_id===f.track_id&&byId.get(b.parent)?.hash!==f.hash)add("branch",identity(f));
        if(b.credit?.trim())add("credit",identity(f));
        if(b.copies?.length)add("saved",identity(f));
        if(b.notes?.some(n=>n.accepted))add("accepted",identity(f));
      }
    }
  }
  for(const f of audio){
    if(f.status==="final")add("final",identity(f));
    if(f.made_on&&f.bpm&&f.bpm>0)add("tempo",String(Math.floor(f.bpm/10)));
    if(f.made_on&&f.key)add("key",f.key.toLowerCase().trim());
    if(f.made_on&&f.genre)add("genre",f.genre.toLowerCase().trim());
    if(f.project_file_id)add("project."+f.project_file_id,identity(f));
    if(f.hash)add("takes."+f.track_id,f.hash);
  }
  const projects=new Set(audio.map(f=>f.project_file_id).filter(Boolean));
  const contacts=list<Collaborator>(settings["collaborators.entries"]);
  const packs=list<Pack>(settings["studio.packs"]);
  for(const p of packs)if(p.recipient&&Array.isArray(p.songs))for(const s of p.songs){
    add("pack",p.recipient+"."+(s.hash||s.track||s.file));
    if(p.sent)add("sent",p.recipient);
  }
  const live=releases.filter(r=>r.distribution_status==="live");
  const cards:Card[]=[];
  function card(skill:number,name:string,goal:string,count:number,targets=[1,3,10]){
    cards.push({skill,name,goal,count,targets});
  }
  card(0,"Origins","Songs with a Made on date",songs(f=>f.made_on));
  card(0,"Topline","Songs with saved lyrics",songs(f=>f.lyrics?.trim()));
  card(0,"Hook finder","Songs with a marked hook",seen("hooks"));
  card(0,"Side B","Projects linked to two distinct songs",[...projects].filter(id=>seen("project."+id)>=2).length);
  card(0,"Session return","FLPs edited on separate days",seen("back"));
  card(0,"New direction","Songs with a branch between distinct files",seen("branch"));
  card(1,"Source material","Songs linked to a production project",songs(f=>f.project_file_id));
  card(1,"Another take","Songs with different file hashes in one stack",[...tracks.keys()].filter(id=>seen("takes."+id)>1).length);
  card(1,"Meter bridge","Songs measured for loudness",songs(f=>f.lufs!=null));
  card(1,"Listening notes","Songs with timestamped comments",seen("notes"));
  card(1,"Print to disk","Distinct songs with a watched export or revision",seen("render"));
  card(1,"Safety copy","Songs with a verified branch snapshot",seen("saved"));
  card(2,"Final cut","Songs marked Final",seen("final"));
  card(2,"Full circle","Songs marked Final a year after Made on",seen("circle"));
  card(2,"Master key","Songs with a locked master",songs(f=>f.master_hash));
  card(2,"Decision made","Songs with an accepted version suggestion",seen("accepted"));
  card(2,"Sleeve notes","Songs with lyrics and a selected cover",songs(f=>f.lyrics?.trim()&&f.cover_is_selected));
  card(2,"Archivist","Songs with a tag, artist or linked project",songs(f=>f.tags.length||f.artist_id||f.project_file_id),[100,250,500]);
  card(3,"In the credits","Songs with contributor notes on a version",seen("credit"));
  card(3,"Care package","Distinct recordings packed per recipient",seen("pack"));
  card(3,"Outbox","Recipients with a pack recorded as sent",seen("sent"));
  card(3,"In session","Contacts working together or previously worked with",contacts.filter(c=>["Working together","Worked together"].includes(c.stage)).length);
  card(3,"Collective","Contacts at Worked together",contacts.filter(c=>c.stage==="Worked together").length);
  card(3,"Stay in touch","Collaborators with follow-up dates",contacts.filter(c=>c.followUp).length);
  card(4,"First pressing","Live releases",live.length);
  card(4,"Discography","Live albums",live.filter(r=>r.kind==="album").length);
  card(4,"Short form","Live EPs",live.filter(r=>r.kind==="ep").length);
  card(4,"Director","Different video projects exported",seen("videos"));
  card(4,"On the sleeve","Songs with a selected cover",songs(f=>f.cover_is_selected));
  card(4,"Catalogue","Songs with an ISRC",songs(f=>f.isrc));
  card(5,"Archaeologist","Songs rendered a year after Made on",seen("old"));
  card(5,"Time capsule","Songs played a year after Made on",seen("time"));
  card(5,"Second wind","Returns after 30 days without recorded edits, renders or finishes",gaps);
  card(5,"Off tempo","Different 10 BPM ranges on dated songs",seen("tempo"),[2,4,8]);
  card(5,"Key changes","Different key labels on dated songs",seen("key"),[2,6,12]);
  card(5,"Crossing over","Genres on dated songs",seen("genre"),[2,4,8]);
  return cards;
}
export function score(cards:Card[],previous:Record<string,number>){
  const levels:Record<string,number>={};
  const counts=[0,0,0,0,0,0];
  let earned=0;
  for(const card of cards){
    const level=Math.max(previous[card.name]||0,card.targets.filter(t=>card.count>=t).length);
    levels[card.name]=level;
    earned+=Number(level>0);
    counts[card.skill]!+=level;
  }
  return {counts,levels,earned};
}
