import { useState,useEffect } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import { useStore } from "../store";
import { Modal } from "../ui";

const st=useStore.getState;
export function Backups(){
  const [list,update]=useState<string[]>([]);
  const [busy,wait]=useState(false);
  const [scheduled,mark]=useState(false);
  const settings=useStore(s=>s.settings);
  useEffect(()=>{void api.snapshots().then(update).catch(st().fail);},[]);
  return <div className="space-y-2 border-t border-line pt-3">
    <h3 className="font-semibold">Database backups</h3>
    <p className="text-dim">Local snapshots include metadata, history and settings. Back up music, artwork and projects separately. Older snapshots remain in the backups folder until you remove them.</p>
    <div className="flex flex-wrap items-center gap-3">
      <label>While running <select aria-label="Automatic backups" className="field w-auto" value={settings["backup.every"]||"day"} onChange={e=>st().saveSetting("backup.every",e.target.value)}>
        <option value="day">Daily</option><option value="week">Weekly</option><option value="off">Manual only</option></select></label>
      <button className="btn" disabled={busy} onClick={async()=>{wait(true);try{await api.backupNow(); update(await api.snapshots());st().toast("Snapshot verified","ok");}catch(e){st().fail(e);}finally{wait(false);}}}>{busy?"Checking…":"Back up now"}</button>
    </div>
    {settings["backup.notice"] && <button className="text-warn" onClick={()=>st().saveSetting("backup.notice","")}>{settings["backup.notice"]} ×</button>}
    {scheduled && <p className="text-accent">Restore queued. Quit Soryphase completely, including the tray, then reopen it.</p>}
    <div className="max-h-40 overflow-auto">{list.map(name=><div className="flex items-center justify-between border-b border-line py-1" key={name}>
      <span>{new Date(Number(name.split(".")[0])).toLocaleString()}</span>
      <button className="btn" disabled={scheduled||busy} onClick={()=>st().set({dialog:{type:"confirm",title:"Restore on next start?",message:"This replaces the database, including settings and operation history. A safety snapshot is taken first. Audio and files on disk stay where they are. Monitoring and automatic Discord sharing will pause.",confirm:"Schedule restore",onSubmit:async()=>{await api.restoreBackup(name);mark(true);}}})}>Restore…</button>
    </div>)}</div>
  </div>;
}
export function Repair(){
  const [preview,show]=useState<[string,string,string][]>([]);
  const [dir,setDir]=useState("");
  const [busy,wait]=useState(false);
  async function run(apply:boolean){
    wait(true);
    try{
      const directory=apply?dir:await open({directory:true,title:"Search inside an indexed folder for the missing files"});
      if(typeof directory!=="string")return;
      const rows=await api.repairFiles(directory,apply?preview:null);
      if(apply){await st().refresh();show([]);st().toast("Reconnected "+rows.length+" files","ok");}
      else if(!rows.length)st().toast("No unique, unindexed exact matches. Try another library folder.");
      else {setDir(directory);show(rows);}
    }catch(e){st().fail(e);}finally{wait(false);}
  }
  return <><button className="btn" disabled={busy} onClick={()=>void run(false)}>{busy?"Checking files…":"Find originals…"}</button>
    {!!preview.length&&<Modal title="Repair missing links" width={700} onClose={()=>{if(!busy)show([]);}} footer={<>
      <button className="btn" disabled={busy} onClick={()=>show([])}>Cancel</button>
      <button className="btn btn-primary" disabled={busy} onClick={()=>void run(true)}>Reconnect {preview.length}</button></>}>
      <div className="space-y-3 p-4"><p>Only unique matches with identical contents are listed. This changes library paths only.</p>
        {preview.map(([id,from,to])=><div key={id} className="break-all border-t border-line pt-2"><p className="text-dim">{from}</p><p>{to}</p></div>)}</div>
    </Modal>}</>;
}
