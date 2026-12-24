import {useState} from "react";
import {VinylRecordIcon,MicrophoneStageIcon,MagnetIcon,CassetteTapeIcon,ClockCounterClockwiseIcon,GitBranchIcon,
  PlugsConnectedIcon,StackIcon,EqualizerIcon,HeadphonesIcon,FloppyDiskIcon,ShieldCheckIcon,
  ScissorsIcon,ArrowsClockwiseIcon,KeyIcon,SealCheckIcon,BookOpenIcon,ArchiveIcon,
  SignatureIcon,PackageIcon,PaperPlaneTiltIcon,UsersIcon,UsersThreeIcon,CalendarStarIcon,
  RecordIcon,DiscIcon,MusicNotesIcon,FilmSlateIcon,ImageSquareIcon,BarcodeIcon,
  ShovelIcon,HourglassIcon,WindIcon,MetronomeIcon,PianoKeysIcon,IntersectIcon,StarIcon} from "@phosphor-icons/react";
import {useStore} from "../store";
import {milestones,type Card} from "../milestones";
import {paths} from "../companion";
import {readList} from "../studio";
import {Modal} from "../ui";
import "./badges.css";

const catalog=milestones([],[],[],{});
const icons=[
  VinylRecordIcon,MicrophoneStageIcon,MagnetIcon,CassetteTapeIcon,ClockCounterClockwiseIcon,GitBranchIcon,
  PlugsConnectedIcon,StackIcon,EqualizerIcon,HeadphonesIcon,FloppyDiskIcon,ShieldCheckIcon,
  ScissorsIcon,ArrowsClockwiseIcon,KeyIcon,SealCheckIcon,BookOpenIcon,ArchiveIcon,
  SignatureIcon,PackageIcon,PaperPlaneTiltIcon,UsersIcon,UsersThreeIcon,CalendarStarIcon,
  RecordIcon,DiscIcon,MusicNotesIcon,FilmSlateIcon,ImageSquareIcon,BarcodeIcon,
  ShovelIcon,HourglassIcon,WindIcon,MetronomeIcon,PianoKeysIcon,IntersectIcon
];
const ink=["#f7ac6d","#91cdc5","#c0b0ea","#e99b9b","#9cbfe6","#c2cf85"];
const rankInk=["#87898e","#d79763","#ced8df","#f3ce65"];
export const tier=["Locked","Bronze","Silver","Gold"];
export const badgeKey="studio.badges.v1";
export function ranks(raw?:string):Record<string,number>{
  try{return JSON.parse(raw||"{}")??{};}catch{return {};}
}
export function Badge({card,level,size=72}:{card:Card;level:number;size?:number}){
  const index=catalog.findIndex(c=>c.name===card.name);
  const Icon=icons[index]??StarIcon;
  const colour=level?ink[card.skill]:"#999da4";
  const paper="#191a1d";
  return <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true" className={"pin-art"+(level?"":" dormant")}>
    <circle cx="50" cy="50" r="48" fill={paper} stroke={colour} strokeWidth="2"/>
    {[39,42,45].map(r=><circle key={r} cx="50" cy="50" r={r} fill="none" stroke={colour} opacity=".32"/>)}
    <circle cx="50" cy="50" r="36" fill={colour}/>
    <path d="M21 30H79M21 70H79" stroke={paper} strokeWidth="1.5"/>
    {size>=58&&<text x="50" y="27" textAnchor="middle" fill={paper} fontFamily="monospace" fontWeight="bold" fontSize="10">SP–{String(index+1).padStart(2,"0")}</text>}
    <svg x="32" y="32" width="36" height="36" viewBox="0 0 256 256"><Icon size={256} color={paper} weight="bold"/></svg>
    <path d="M8 50H20M80 50H92" stroke={colour} strokeWidth="3"/>
    {[0,1,2].map(i=><rect key={i} x={35+i*11} y="74" width="8" height="6" stroke={paper} strokeWidth="1.5" fill={i<level?rankInk[level]:paper}/>)}
  </svg>;
}
const limit=5;
function usePins(artist:string){
  const key="artist.pins."+artist;
  const raw=useStore(s=>s.settings[key]);
  const levels=ranks(useStore(s=>s.settings[badgeKey]));
  const names=[...new Set(readList<string>(raw))].filter(n=>catalog.some(c=>c.name===n)&&levels[n]!>0).slice(0,limit);
  function toggle(name:string){
    if(!artist||!levels[name])return;
    const next=names.includes(name)?names.filter(n=>n!==name):[...names,name];
    if(next.length<=limit)useStore.getState().saveSetting(key,JSON.stringify(next));
  }
  return {names,levels,toggle};
}
export function Showcase({artist,edit}:{artist:string;edit:boolean}){
  const {names,levels,toggle}=usePins(artist);
  const active=useStore(s=>s.settings["studio.progress"]!=="off");
  if(!active||(!edit&&!names.length))return null;
  const earned=catalog.filter(c=>levels[c.name]!>0);
  return <div className="pin-showcase">
    <h3 className="label">Badge showcase {edit&&" · "+names.length+" / "+limit}</h3>
    <div className="pin-strip">{names.map(name=>{
      const card=catalog.find(c=>c.name===name)!;
      return <figure key={name} title={tier[levels[name]!] +" · "+card.goal}><Badge card={card} level={levels[name]!}/><figcaption>{name}</figcaption></figure>;
    })}</div>
    {edit&&<details><summary className="cursor-pointer text-dim">Choose favourites · {earned.length} earned</summary>
      <p className="text-dim my-2">Choose up to five studio badges in display order. Select again to unpin. Higher tiers update automatically.</p>
      <div className="pin-picker">{earned.map(c=><button key={c.name} aria-label={"Showcase "+c.name} className="btn" aria-pressed={names.includes(c.name)} disabled={names.length===limit&&!names.includes(c.name)} onClick={()=>toggle(c.name)}>
        <Badge card={c} level={levels[c.name]!} size={38}/>{c.name}{names.includes(c.name)?" ✓":""}</button>)}</div></details>}
  </div>;
}
export function BadgeDetail({card,level,close}:{card:Card;level:number;close:()=>void}){
  const artists=useStore(s=>s.artists);
  const [artist,select]=useState(artists[0]?.id||"");
  const {names,toggle,levels}=usePins(artist);
  const pinned=names.includes(card.name);
  return <Modal title={card.name} width={420} onClose={close}><div className="studio-desk text-center">
    <div className="label">{paths[card.skill]} · {tier[level]}</div>
    <div className="mx-auto"><Badge card={card} level={level} size={152}/></div>
    <p>{card.goal} · {card.count}</p>
    <div className="flex justify-around">{card.targets.map((goal,i)=><span key={goal} className={level>i?"text-accent":"text-dim"}>{level>i?"✓ ":""}{tier[i+1]} · {goal}</span>)}</div>
    {level>0&&(artists.length?<><select className="field" aria-label="Showcase artist" value={artist} onChange={e=>select(e.target.value)}>{artists.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
      <button className="btn" disabled={!levels[card.name]||!pinned&&names.length>=limit} onClick={()=>toggle(card.name)}>{pinned?"Remove from showcase":names.length>=limit?"Showcase full · remove a pin first":"Pin to artist page"}</button></>:<p>Create an artist profile to showcase this badge.</p>)}
  </div></Modal>;
}
