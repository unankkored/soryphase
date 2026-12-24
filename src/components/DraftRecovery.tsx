import {useEffect,useState} from "react";
import {useStore} from "../store";
import type {VideoDraft,ReleaseDraft} from "../api";

export function DraftRecovery<T extends VideoDraft|ReleaseDraft>({kind,draft,dirty,recover,busy}:{
  kind:"video"|"release"; draft:T|null; dirty:boolean; recover:(value:T)=>void;busy:boolean;
}){
  const key=useStore(s=>"soryphase.scratch."+kind+"."+s.dataDir);
  const [saved,setSaved]=useState<{value:T;at:number}|null>(()=>{
    try{
      const item=JSON.parse(localStorage.getItem(key)||"null");
      const d=item?.value;
      return typeof d?.title==="string" && (kind==="video"?Array.isArray(d.timeline?.text)&&d.visual&&d.audio&&d.links:Array.isArray(d.tracks)&&(!d.splits||Array.isArray(d.splits)))?item:null;
    }catch{return null;}
  });
  const [message,report]=useState("");
  const clear=()=>{localStorage.removeItem(key);setSaved(null);};
  useEffect(()=>{
    if(!dirty||!draft)return;
    report("Saving recovery copy…");
    const timer=setTimeout(()=>{
      try{
        const item={value:draft,at:Date.now()};
        localStorage.setItem(key,JSON.stringify(item));setSaved(item);report("Recovery copy saved");
      }catch{report("Recovery unavailable · save manually");}
    },400);
    return ()=>clearTimeout(timer);
  },[dirty,draft,key]);
  useEffect(()=>{
    if(!dirty&&draft&&saved&&JSON.stringify(draft)===JSON.stringify(saved.value))clear();
  },[dirty,draft,saved]);
  if(dirty)return <p role="status" className="p-2 text-xs text-dim">{message}</p>;
  if(!saved)return null;
  return <div className="space-y-1 border-y border-line p-2">
    <p className="label">Recovery copy</p>
    <div className="truncate">{saved.value.title||"Untitled"}</div>
    <div className="text-xs text-dim">{new Date(saved.at).toLocaleString()}</div>
    <button className="btn" disabled={busy} onClick={()=>recover(saved.value)}>Recover as new</button>
    <button className="btn btn-ghost" disabled={busy} onClick={clear}>Dismiss</button>
  </div>;
}
