import {useEffect,useState} from "react";
import {Badge,BadgeDetail,ranks,badgeKey as badges,tier} from "./Badge";
import {createPortal} from "react-dom";
import {api} from "../api";
import {useStore} from "../store";
import {useQueue} from "../renderQueue";
import {paths} from "../companion";
import {milestones,score,type Card} from "../milestones";

const st=useStore.getState;
export const enabled="studio.progress";
export function AutomaticBadges(){
  const [notice,notify]=useState<{card:Card;level:number;extra:number;upgrade:boolean}>();
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>notify(undefined),4800);
    return ()=>clearTimeout(timer);
  },[notice]);
  const active=useStore(s=>s.ready&&s.settings[enabled]!=="off");
  useEffect(()=>{
    if(!active){notify(undefined);return;}
    let timer:number,disposed=false,seq=0;
    async function run(){
      const attempt=++seq;
      try{
        const [events,releases]=await Promise.all([api.studioActivity(),api.listReleases()]);
        if(disposed||seq!==attempt)return;
        const {files,settings}=st();
        const raw=settings[badges];
        const before=ranks(raw);
        const cards=milestones(files,events,releases,settings);
        const {levels}=score(cards,before);
        const changes=cards.filter(c=>levels[c.name]!>(before[c.name]||0));
        if(!raw||changes.length)st().saveSetting(badges,JSON.stringify(levels));
        const first=changes[0];
        if(first)notify({card:first,level:levels[first.name]!,extra:changes.length-1,upgrade:!!before[first.name]});
      }catch(e){if(!disposed)st().fail(e);}
    }
    function schedule(){clearTimeout(timer);timer=window.setTimeout(()=>void run(),700);}
    schedule();
    const off=useStore.subscribe((s,old)=>{
      if(s.files!==old.files||s.view!==old.view||s.settings!==old.settings&&s.settings[badges]===old.settings[badges])schedule();
    });
    const stop=useQueue.subscribe((q,old)=>{if(q.finished!==old.finished)schedule();});
    return ()=>{disposed=true;clearTimeout(timer);off();stop();};
  },[active]);
  return active&&notice?createPortal(<aside className="pin-popup" role="status" aria-live="polite" key={notice.card.name+notice.level}>
    <Badge card={notice.card} level={notice.level} size={68}/>
    <div><small>Badge {notice.upgrade?"upgraded":"unlocked"} · {tier[notice.level]}</small>
      <strong>{notice.card.name}</strong><p>{notice.extra?"+"+notice.extra+" more · Home → Companion":notice.card.goal}</p></div>
    <button aria-label="Dismiss badge" onClick={()=>notify(undefined)}>×</button>
  </aside>,document.body):null;
}
export function Board({cards,collection}:{cards:Card[];collection:boolean}){
  const [detail,inspect]=useState<Card>();
  const [filter,choose]=useState(-1);
  const [mode,set]=useState("All");
  const saved=useStore(s=>s.settings[badges]);
  const {levels,earned,counts}=score(cards,ranks(saved));
  const selected=cards.filter(c=>filter===-1||filter===c.skill).filter(c=>mode==="All"||(mode==="Earned"?levels[c.name]!>0:levels[c.name]!<3));
  const next=selected.filter(c=>levels[c.name]!<3).sort((a,b)=>b.count/b.targets[levels[b.name]!]!-a.count/a.targets[levels[a.name]!]!)[0];
  return <>
    {collection?<><div className="studio-grid">{paths.map((path,i)=>{
      const n=counts[i]!;
      return <section key={path}><small className="float-right">Level {Math.floor(n/3)+1}</small><b>{path}</b>
        <progress max={3} value={n===18?3:n%3}/><small>{n} / 18 milestones · {n===18?"Complete":(3-n%3)+" to next level"}</small></section>;
    })}</div>
      <div className="studio-row"><b className="mr-auto">Studio palettes</b>{[["Sea glass",1,"#85e4cd","#10191b"],["Iris",6,"#ccadfc","#171323"],["Ember",12,"#f4ae87","#201612"],["Ice",20,"#96d7ff","#101823"]].map(([name,min,accent,bg])=>
        <button key={name} className="btn" title={"Apply accent and background · "+min+" badges"} disabled={earned<Number(min)} onClick={()=>{st().saveSetting("ui.accent",String(accent));st().saveSetting("ui.background",String(bg));}}>{name}{earned<Number(min)?" · "+min:""}</button>)}</div></>:
      next&&<section className="studio-focus"><div className="label">Within reach · {paths[next.skill]}</div><h2>{next.name}</h2><p>{next.goal} · {next.count} / {next.targets[levels[next.name]!]}</p></section>}
    {collection?<p className="text-dim">Every three badge tiers raise a level. Levels reflect activity in Soryphase. Open Challenges to inspect a badge or pin it to an artist.</p>:<>
    <div className="flex flex-wrap items-center gap-2"><b className="mr-auto">{earned} / {cards.length} badges</b>
      <select className="field max-w-44" aria-label="Challenge category" value={filter} onChange={e=>choose(Number(e.target.value))}><option value={-1}>All categories</option>{paths.map((p,i)=><option value={i} key={p}>{p}</option>)}</select>
      {["All","Earned","Open"].map(m=><button className="btn view-toggle" aria-pressed={mode===m} key={m} onClick={()=>set(m)}>{m}</button>)}</div>
    <p className="text-dim">Select a badge to see its tiers or pin it to an artist page.</p>
    {detail&&<BadgeDetail card={detail} level={levels[detail.name]!} close={()=>inspect(undefined)}/>}
    <div className="pin-case">{selected.map(c=>{
      const level=levels[c.name]!;
      const target=c.targets[level]??c.targets[2]!;
      return <button key={c.name} aria-label={"Inspect "+c.name} onClick={()=>inspect(c)}>
        <small>{tier[level]}</small>
        <Badge card={c} level={level} size={80}/>
        <b>{c.name}</b><span>{c.goal}</span>
        <progress max={target} value={level===3?target:Math.min(c.count,target)}/>
        <small>{level===3?"All tiers earned":c.count+" / "+target+" · "+tier[level+1]}</small>
      </button>;
    })}</div>
    {!selected.length&&<p>No matching challenges in this category.</p>}
    </>}
  </>;
}
