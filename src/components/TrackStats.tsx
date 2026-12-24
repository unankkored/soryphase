import {useMemo,useState} from "react";
import {useStore} from "../store";
import {Sleeve} from "./Sleeve";
import {fmtDuration} from "../format";
import {PlayIcon,MetronomeIcon, PianoKeysIcon, WaveformIcon} from "@phosphor-icons/react";
import {Ico} from "../icons";
import type {FileRow} from "../api";
import {Modal} from "../ui";
import {median,trackStats,listeningCounts,tempoBin,loudnessBin,measured} from "../trackStats";


export function TrackStats({files,selected,close}:{files:FileRow[];selected:boolean;close:()=>void}){
  const settings=useStore(s=>s.settings);
  const stats=useMemo(()=>trackStats(files),[files]);
  const plays=useMemo(()=>listeningCounts(files,settings),[files,settings]);
  const [filter,setFilter]=useState<{name:string;label:string}|null>(null);
  const playCount=(file:FileRow)=>plays.get(file.id)??0;
  const list=!filter?[]:files.filter(f=>filter.name==="Key"?f.key?.trim()===filter.label:
    filter.name==="Tempo"?measured(f.bpm)&&tempoBin(f.bpm)===filter.label:
    measured(f.lufs)&&loudnessBin(f.lufs)===filter.label);
  const totalPlays=[...plays.values()].reduce((sum,n)=>sum+n,0);
  const released=files.filter(f=>f.release_count>0).length;
  const runtime=files.reduce((sum,f)=>sum+(f.duration_ms??0),0);
  const top=stats.tempoGroups[0];
  const lead=top&&top[1]>1&&top[1]>(stats.tempoGroups[1]?.[1]??0)
    ?top[1]+" of "+stats.tempos.length+" tempos fall in the "+top[0]+" BPM range."
    :stats.keys.length>1?stats.keyGroups.length+" distinct "+(stats.keyGroups.length===1?"key":"keys")+" across "+stats.keys.length+" tagged songs.":"";
  function play(f:FileRow){
    useStore.getState().play(f.id,list.map(x=>x.id));
    close();
  }
  const groups=[
    {name:"Tempo",icon:MetronomeIcon,unit:"BPM",rows:stats.tempoGroups,count:stats.tempos.length,
      summary:stats.tempos.length?"Median "+Number(median(stats.tempos)!.toFixed(1))+" BPM":"No tempo values"},
    {name:"Key",icon:PianoKeysIcon,unit:"key",rows:stats.keyGroups,count:stats.keys.length,
      summary:stats.keyGroups.length?stats.keyGroups.length+" distinct "+(stats.keyGroups.length===1?"key":"keys"):"No key values"},
    {name:"Loudness",icon:WaveformIcon,unit:"LUFS",rows:stats.loudnessGroups,count:stats.loudness.length,
      summary:stats.loudness.length?"Median "+median(stats.loudness)!.toFixed(1)+" LUFS":"No loudness readings"}
  ];
  return <Modal title={"Track stats · "+(selected?"Selection":"Current results")} width={810} onClose={close}>
    <div className="space-y-3 p-4">
      <div className="stats-lead">
        <div className="stats-sleeves">{files.slice(0,3).map(f=><div key={f.id}><Sleeve file={f}/></div>)}</div>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{files.length} {files.length===1?"song":"songs"} · {fmtDuration(runtime)}</h2>
          <p>{lead}</p>
          <p className="text-dim" title="Play starts for these versions in Soryphase, with repeated starts within 30 seconds counted once">
            {totalPlays?totalPlays+" local "+(totalPlays===1?"play":"plays")+" · "+Math.round(100*plays.size/files.length)+"% of songs played":"One playable version per song"}
            {released>0&&" · "+released+" linked to releases"}
          </p>
        </div>
      </div>
      {groups.some(g=>g.count>0)&&<p className="text-dim">Choose a bar to explore songs. Each chart counts known values for one version per song.</p>}
      {groups.some(g=>g.count>0)&&<div className="stats-charts">
      {groups.filter(g=>g.count>0).map(g=><section className="min-w-0 rounded border border-line p-3" key={g.name}>
        <h3 className="flex items-center gap-2 font-semibold"><Ico icon={g.icon}/>{g.name}<span className="num ml-auto text-dim">{g.count}/{files.length}</span></h3>
        <p className="mt-1 mb-3 text-dim">{g.summary}</p>
        {g.rows.slice(0,5).map(([label,n])=><button type="button" className="stats-bar" key={label} aria-pressed={filter?.name===g.name&&filter.label===label}
          onClick={()=>setFilter(filter?.name===g.name&&filter.label===label?null:{name:g.name,label})}
          title={"Show songs · "+n+" of "+g.count+" songs · "+Math.round(100*n/g.count)+"%"}>
          <div className="flex justify-between gap-1"><span className="truncate">{label}{g.unit==="key"?"":" "+g.unit}</span><span className="num">{n}</span></div>
          <div className="mt-1 h-1 rounded bg-raised"><div className="h-full rounded bg-accent" style={{width:100*n/g.count+"%"}}/></div>
        </button>)}
        {g.rows.length>5&&<p className="text-dim">Five most common groups</p>}
      </section>)}
      </div>}
      {filter&&<>
      <div className="flex items-center justify-between">
        <strong>{filter.name} · {filter.label} ({list.length})</strong>
        <button className="btn" onClick={()=>setFilter(null)}>Clear filter</button>
      </div>
      <div className="stats-list">
        {list.map(f=><button className="flex w-full items-center gap-2 rounded p-1 text-left hover:bg-hover" key={f.id} onClick={()=>play(f)}
          title={"Play from here and replace the queue · "+f.filename}>
          <Ico icon={PlayIcon}/><span className="flex-1 truncate">{f.final_title||f.title||f.filename}</span>
          <span className="text-dim">{[f.bpm&&f.bpm+" BPM",f.key,measured(f.lufs)?f.lufs.toFixed(1)+" LUFS":"",playCount(f)?playCount(f)+"×":""].filter(Boolean).join(" · ")}</span>
        </button>)}
      </div></>}
      {stats.peaks.length>0&&<p className={stats.atLimit?"text-warn":"text-dim"}>{stats.atLimit} of {stats.peaks.length} measured true peaks reach 0 dBTP or above.{stats.atLimit>0&&" Check those masters for distortion before encoding."}</p>}
      {!stats.loudness.length&&<p className="text-dim">Open Master analysis on a song to include its loudness and true peak.</p>}
      {!stats.tempos.length&&!stats.keys.length&&<p className="text-dim">Use Analyse audio in the Library to fill in missing tempo and key values.</p>}
    </div>
  </Modal>;
}
