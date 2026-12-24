import {Board,AutomaticBadges,enabled} from "./Progression";
import {milestones} from "../milestones";
import {useEffect,useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {open} from "@tauri-apps/plugin-dialog";
import {api,type ReleaseSummary,type FileRow} from "../api";
import {useStore} from "../store";
import {Modal} from "../ui";
import {readList} from "../studio";
import {dateString,range,recap,paths,prompts,type EventRow} from "../companion";
import {reveal} from "../actions";
import "./companion.css";

const st=useStore.getState;
const weekly="studio.sunday";
const title=(f:FileRow)=>f.final_title||f.title||f.filename;
export function SundayMix(){
  const ready=useStore(s=>s.ready);
  const on=useStore(s=>s.settings[weekly]==="on");
  useEffect(()=>{
    if(!ready||!on)return;
    let alive=true,busy=false;
    async function collect(){
      const [start,end]=range(dateString(new Date()),"Sunday");
      const key="studio.mix."+end;
      if(busy||st().settings[key])return;
      busy=true;
      try{
        const records=await api.studioActivity();
        if(!alive)return;
        const clips=recap(st().files,records,st().settings,start,end).clips;
        if(clips.length)st().saveSetting(key,JSON.stringify(clips.map(f=>f.id)));
      }catch(e){st().fail(e);}finally{busy=false;}
    }
    void collect();
    const timer=setInterval(()=>void collect(),3600000);
    return ()=>{alive=false;clearInterval(timer);};
  },[ready,on]);
  return <AutomaticBadges/>;
}

export function Companion(){
  const [show,set]=useState(false);
  return <><button className="btn" onClick={()=>set(true)}>Companion</button>
    {show&&<Studio close={()=>set(false)}/>}</>;
}
function Studio({close}:{close:()=>void}){
  const files=useStore(s=>s.files),settings=useStore(s=>s.settings);
  const today=dateString(new Date());
  const [tab,go]=useState(st().settings[enabled]==="off"?"Ideas":"Challenges");
  const [data,setData]=useState<[EventRow[],ReleaseSummary[]]>();
  const [error,fail]=useState("");
  useEffect(()=>{Promise.all([api.studioActivity(),api.listReleases()]).then(setData).catch(e=>fail(String(e)));},[]);
  const [index,pick]=useState(Number(today.replaceAll("-",""))%prompts.length);
  const on=settings[enabled]!=="off";
  const [name,brief,skill]=prompts[index]!;
  const [period,choose]=useState("Week");
  const [date,setDate]=useState(today);
  const [start,end]=range(date,period);
  const stats=recap(files,data?.[0]??[],settings,start,end);
  const saved=period==="Sunday"?readList<string>(settings["studio.mix."+end]):[];
  const clips=saved.length?saved.flatMap(id=>files.filter(f=>f.id===id&&!f.missing)):stats.clips;
  const [job,setJob]=useState("");
  const [output,setOutput]=useState("");
  async function render(movie:boolean){
    const token=crypto.randomUUID();
    try{
      const destination=await open({directory:true,multiple:false});
      if(!destination)return;
      setJob(token);setOutput("");
      setOutput(await invoke<string>("studio_recap",{ids:clips.map(f=>f.id),destination,movie,jobId:token}));
    }catch(e){st().fail(e);}finally{setJob("");}
  }
  return <Modal title="Studio companion" width={810} onClose={()=>{if(!job)close();}}>
    <div className="studio-desk">
      <nav className="flex flex-wrap items-center gap-2">
        {[...(on?["Challenges","Progress"]:[]),"Ideas","Rewind"].map(t=><button key={t} disabled={!!job} className="btn view-toggle" aria-pressed={tab===t} onClick={()=>go(t)}>{t}</button>)}
        <label className="ml-auto flex items-center gap-2"><input type="checkbox" checked={on} onChange={e=>{st().saveSetting(enabled,e.target.checked?"on":"off");go(e.target.checked?"Challenges":"Ideas");}}/>Automatic badges</label>
      </nav>
      {error&&<p role="alert">{error}</p>}
      {on&&(tab==="Challenges"||tab==="Progress")&&data&&<Board key={tab} collection={tab==="Progress"} cards={milestones(files,data[0],data[1],settings)}/>}
      {tab==="Ideas"&&<>
        <section className="studio-focus">
          <div className="label">{paths[skill]}　/　{String(index+1).padStart(2,"0")} of {prompts.length}</div>
          <h2>{name}</h2><p>{brief}</p>
          <div className="flex flex-wrap gap-2 mt-4">
            <select aria-label="Creative challenge" className="field max-w-56" value={index} onChange={e=>pick(Number(e.target.value))}>{prompts.map(([n],i)=><option key={n} value={i}>{n}</option>)}</select>
            <button className="btn" onClick={()=>pick((index+1+Math.floor(Math.random()*(prompts.length-1)))%prompts.length)}>Surprise me</button>
          </div>
        </section>
        <p className="text-dim">Free creative prompts. Explore them in your own time. Only measurable activity earns badges.</p>
      </>}
      {tab==="Rewind"&&data&&<>
        <div className="flex flex-wrap items-center gap-2">{["Week","Month","Year","Sunday"].map(t=><button className="btn view-toggle" disabled={!!job} aria-pressed={period===t} onClick={()=>choose(t)} key={t}>{t}</button>)}
          <input className="field max-w-44 ml-auto" type="date" aria-label="Through date" disabled={!!job} value={date} max={today} onChange={e=>{if(e.target.value&&e.target.value<=today)setDate(e.target.value);}}/></div>
        <div className="studio-focus"><div className="label">{start} — {end}</div><h2>{stats.songs.length} songs in rotation</h2>
          <p>{stats.finished} finished · {data[1].filter(r=>r.distribution_status==="live"&&r.release_date&&r.release_date>=start&&r.release_date<=end).length} releases live</p></div>
        <div className="studio-grid">{[["Top key",stats.key],["Tempo · BPM",stats.tempo],["Most played",stats.most],["Busiest month",stats.busy]].map(([label,value])=><section key={label}><small>{label}</small><p>{value}</p></section>)}</div>
        <label className="flex gap-2"><input type="checkbox" checked={settings[weekly]==="on"} onChange={e=>st().saveSetting(weekly,e.target.checked?"on":"off")}/>Save a private Sunday playlist on launch or while open</label>
        <p className="text-dim">Uses Made on dates and recorded renders. Sunday keeps the first available selection for the week ending Sunday. Exports mix up to 12 distinct recordings into up to 60 seconds. Requires FFmpeg.</p>
        <div className="flex flex-wrap items-center gap-2"><b className="mr-auto">{saved.length?"Saved selection":"Highlights"} · {clips.length}</b>
          {job?<button className="btn" onClick={()=>void invoke("cancel_render",{jobId:job}).catch(st().fail)}>Cancel export</button>:<>
          <button disabled={!clips.length} className="btn" onClick={()=>void render(false)}>Export WAV</button>
          <button disabled={!clips.length} className="btn btn-primary" onClick={()=>void render(true)}>Waveform MP4</button></>}</div>
        {output&&<button className="btn truncate" onClick={()=>reveal(output)}>Reveal export · {output}</button>}
        {clips.map(f=><div className="studio-row" key={f.id}><span className="flex-1 truncate">{title(f)}</span><button className="btn" onClick={()=>st().play(f.id,[f.id])}>Play source</button></div>)}
      </>}
      {!data&&!error&&tab!=="Ideas"&&<p>Reading local activity…</p>}
    </div>
  </Modal>;
}
