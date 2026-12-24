import {Showcase} from "./Badge";
import {useEffect,useState} from "react";
import {api,type Artist,type ReleaseSummary} from "../api";
import {useStore} from "../store";
import {uniqueSongs} from "../studio";
import {dateString,type EventRow} from "../companion";
import {Modal} from "../ui";
import {CoverImage} from "./CoverDrop";
const st=useStore.getState;
const labels={bio:"Status",availability:"Collaboration availability",gear:"Equipment & plugins",friends:"Favourite collaborators",packs:"Sample packs",links:"Web links · one per line"};
export function ArtistRoom({artist}:{artist:Artist}){
  const [show,set]=useState(false);
  return <><button className="btn" onClick={()=>set(true)}>Artist page</button>{show&&<Room artist={artist} close={()=>set(false)}/>}</>;
}
function Room({artist,close}:{artist:Artist;close:()=>void}){
  const key="artist.page."+artist.id;
  const raw=useStore(s=>s.settings[key]);
  const files=useStore(s=>s.files);
  const playing=useStore(s=>s.playing?s.currentId:null);
  const [edit,set]=useState(!raw);
  const [data,load]=useState<[EventRow[],ReleaseSummary[]]>();
  useEffect(()=>{Promise.all([api.studioActivity(),api.listReleases()]).then(load).catch(st().fail);},[]);
  let page:Record<string,string>;
  try{page=JSON.parse(raw||"{}");}catch{return <Modal title="Profile unavailable" onClose={close}>Restore a backup to read this profile.</Modal>;}
  const change=(field:string,value:string)=>st().saveSetting(key,JSON.stringify({...page,[field]:value}));
  const tracks=files.filter(f=>f.artist_id===artist.id&&f.kind==="audio").sort((a,b)=>Number(b.preferred)-Number(a.preferred));
  const songs=uniqueSongs(tracks);
  const featured=songs.find(f=>f.track_id===page.song);
  const releases=data?.[1].filter(r=>r.artist_id===artist.id&&r.distribution_status==="live")??[];
  const days=new Set(tracks.map(f=>f.made_on));
  const ids=new Set(tracks.map(f=>f.id));
  for(const [type,id,day] of data?.[0]??[])if(type==="renders"&&ids.has(id))days.add(day);
  const accent=page.accent||"#bfadff",background=page.background||"#191720";
  const lum=[1,3,5].reduce((n,i,j)=>n+parseInt(background.slice(i,i+2),16)*[.299,.587,.114][j]!,0);
  const entries=Object.entries(labels);
  return <Modal title={artist.name+" · Private artist page"} width={760} onClose={close}>
    <div className="studio-desk">
      <section className="studio-focus" style={{background,color:lum>145?"#09090c":"#fff",borderTop:"4px solid "+accent}}>
        <h2>{artist.name}</h2><p>{page.bio}</p><p>{page.availability}</p>
        {featured&&<div className="flex gap-3 items-center mt-4">
          {featured.cover_path&&<CoverImage className="size-14 rounded object-cover" path={featured.cover_path}/>}
          <div className="flex-1 truncate">{featured.final_title||featured.title||featured.filename}</div>
          <button style={{border:"1px solid currentColor",padding:"5px 12px",borderRadius:6}} onClick={()=>playing===featured.id?st().set({playing:false}):st().play(featured.id,[featured.id])}>{playing===featured.id?"Pause":"Play featured"}</button>
        </div>}
      </section>
      <div className="flex items-center gap-3"><p className="mr-auto text-dim">Only on this device · changes save automatically</p><button className="btn" onClick={()=>set(!edit)}>{edit?"Preview page":"Edit page"}</button></div>
      <Showcase artist={artist.id} edit={edit}/>
      {edit?<><div className="flex flex-wrap gap-4">{["background","accent"].map(c=><label key={c} className="flex gap-2 items-center capitalize">{c}<input type="color" value={c==="accent"?accent:background} onChange={e=>change(c,e.target.value)}/></label>)}</div>
        <label>Featured song<select className="field" aria-label="Featured song" value={page.song||""} onChange={e=>change("song",e.target.value)}><option value="">None</option>{songs.map(f=><option key={f.id} value={f.track_id!}>{f.title||f.filename}</option>)}</select></label>
        <div className="studio-grid">{entries.map(([k,label])=><label key={k}>{label}<textarea className="field" aria-label={label} maxLength={1200} rows={2} value={page[k]||""} onChange={e=>change(k,e.target.value)}/></label>)}</div>
        <div className="flex flex-wrap gap-4">{["Music","Discography","Activity"].map(k=><label key={k}><input type="checkbox" checked={page[k]!=="hide"} onChange={e=>change(k,e.target.checked?"show":"hide")}/> {k}</label>)}</div>
      </>:<>
        {page.Activity!=="hide"&&<div><div className="label">Last 28 days · Made on & recorded exports</div><div className="profile-days">{Array.from({length:28},(_,i)=>{const d=new Date();d.setDate(d.getDate()-27+i);const day=dateString(d);return <i key={day} title={day} data-active={days.has(day)}/>;})}</div></div>}
        <div className="studio-grid">{entries.slice(2).map(([k,label])=>page[k]&&<section key={k}><small>{label}</small>
          {k==="links"?page[k].split("\n").map((url,i)=>/^https?:\/\//i.test(url.trim())?<button key={i} className="block text-accent truncate max-w-full" onClick={()=>void api.openWebLink(url.trim()).catch(st().fail)}>{url}</button>:<p key={i}>{url}</p>):<p className="whitespace-pre-wrap">{page[k]}</p>}</section>)}</div>
        {page.Discography!=="hide"&&!!releases.length&&<><h3 className="label">Discography</h3>{releases.map(r=><p key={r.id}>{r.title} · {r.kind} · {r.release_date}</p>)}</>}
        {page.Music!=="hide"&&!!songs.length&&<><h3 className="label">Music · {songs.length}</h3>{songs.map(f=><div key={f.id} className="studio-row"><span className="flex-1 truncate">{f.title||f.filename}</span><small>{f.status}</small><button className="btn" onClick={()=>playing===f.id?st().set({playing:false}):st().play(f.id,songs.map(t=>t.id))}>{playing===f.id?"Pause":"Play"}</button></div>)}</>}
      </>}
    </div>
  </Modal>;
}
