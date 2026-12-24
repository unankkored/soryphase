import {invoke} from "@tauri-apps/api/core";
import {useState} from "react";
import {api} from "../api";
import {useStore} from "../store";

const store=useStore.getState;
const daily="updates.daily";
const latest="updates.release";
const checked="updates.checked";
let running=false;

function newer(tag:string){
  const parse=(v:string)=>v.replace(/^v/,"").split(".").map(Number);
  const local=parse(store().version);
  const difference=parse(tag).map((n,i)=>n-(local[i]??0)).find(n=>n!==0);
  return (difference??0)>0;
}
async function check(){
  if(running)return;
  running=true;
  try{
    const tag=await invoke<string>("latest_release");
    if(!/^v?\d+\.\d+\.\d+$/.test(tag))throw Error("Unrecognised release version.");
    store().saveSetting(latest,tag);
    store().saveSetting(checked,String(Date.now()));
    if(newer(tag))store().toast("Soryphase "+tag+" available · Settings → About");
  }finally{running=false;}
}
export function checkOnStart(){
  const settings=store().settings;
  if(settings[daily]==="on"&&Date.now()-Number(settings[checked]||0)>=86400000)
    void check().catch(()=>{/* Offline startup stays quiet. */});
}
export function Updates(){
  const settings=useStore(s=>s.settings);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const tag=settings[latest];
  return <div className="mt-4 space-y-2 border-t border-line pt-3">
    <h2 className="font-semibold">Updates</h2>
    <label className="flex items-center gap-2"><input type="checkbox" checked={settings[daily]==="on"}
      onChange={e=>store().saveSetting(daily,e.target.checked?"on":"off")}/>Check GitHub on startup, once a day</label>
    <p className="text-dim">Checks public releases, including betas. Download and install updates manually.</p>
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn" disabled={busy} onClick={async()=>{
        setBusy(true);setError("");try{await check();}catch(e){setError(String(e));}finally{setBusy(false);}
      }}>{busy?"Checking…":"Check now"}</button>
      <button className="btn" onClick={()=>void api.openWebLink("https://github.com/unankkored/soryphase/releases").catch(e=>store().fail(e))}>Open releases</button>
      {tag&&<span role="status">{newer(tag)?"Update available":"No newer version"} · {tag} · {new Date(Number(settings[checked])).toLocaleDateString()}</span>}
    </div>
    {error&&<p role="alert" className="text-warn">{error}</p>}
  </div>;
}
