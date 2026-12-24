import { create } from "zustand";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import { baseName } from "../format";
import { useStore } from "../store";
import { Modal } from "../ui";

type Source = {fileId:string; name:string} | {projectId:string; exportPath:string; name:string};
type Receipt = {url:string; shared:boolean};
type Job = {source?:Source; visible:boolean; busy:boolean; share:boolean; receipt?:Receipt; error?:string};
const initial:Job={visible:false,busy:false,share:false};
const drive=create<Job>(()=>initial);
const st=useStore.getState;

async function send(source:Source,share:boolean){
  if(drive.getState().busy)return;
  drive.setState({source,busy:true,share,error:undefined,receipt:undefined});
  try{
    const settings=st().settings;
    const credentials=settings["drive.credentials"]||"";
    if(!credentials && !await api.youtubeOAuthBundled())throw Error("Choose an OAuth Desktop JSON in Settings → Drive first.");
    const receipt=await invoke<Receipt>("upload_drive",{
      credentials, share, fileId:"fileId" in source?source.fileId:null,
      projectId:"projectId" in source?source.projectId:null,
      exportPath:"exportPath" in source?source.exportPath:null,
    });
    drive.setState({receipt,visible:true});
    if(settings["drive.copy"]==="on" && share===receipt.shared){
      try {await navigator.clipboard.writeText(receipt.url);st().toast("Drive link copied","ok");}
      catch {st().toast("Copy the link from the upload result.");}
    }
  }catch(error){drive.setState({error:String(error),visible:true});}
  finally{drive.setState({busy:false});}
}

export function DriveButton(props:Source){
  const quick=useStore(s=>s.settings["drive.quick"]==="on");
  const busy=drive(s=>s.busy);
  return <button className="btn" title={quick?"Upload this original privately to My Drive":"Review Google Drive sharing options"} onClick={()=>{
    if(busy){drive.setState({visible:true});return;}
    drive.setState({...initial,source:props,visible:true,receipt:undefined,error:undefined});
    if(quick)void send(props,false);
  }}>{busy?"Drive upload…":quick?"Upload privately to Drive":"Google Drive…"}</button>;
}

export function DriveDialog(){
  const {source,busy,share,receipt,error,visible}=drive();
  if(!visible || !source)return null;
  const close=()=>drive.setState({visible:false});
  return <Modal title="Google Drive" width={480} onClose={close} footer={<>
    <button className="btn" onClick={close}>{busy?"Hide":receipt?"Done":"Cancel"}</button>
    {!receipt&&!busy&&<button className="btn btn-primary" onClick={()=>void send(source,share)}>{share?"Upload and share":"Upload privately"}</button>}
  </>}>
    <div className="space-y-3 p-4">
      <h2 className="break-all font-semibold">{source.name}</h2>
      {receipt?<><p className={share&&!receipt.shared?"text-warn":""}>{receipt.shared?"Anyone with this link can view the file.":share?"Uploaded. Link access could not be confirmed. Check permissions in Google Drive before sharing.":"Uploaded privately to My Drive. Copying the link does not grant access."}</p>
        <input className="field" readOnly aria-label="Google Drive link" value={receipt.url} onFocus={e=>e.target.select()}/>
        <button className="btn" onClick={()=>void navigator.clipboard.writeText(receipt.url).then(()=>st().toast("Drive link copied","ok")).catch(st().fail)}>Copy link</button></>
        :busy?<p role="status">Finish Google sign-in if prompted. Keep Soryphase open until the upload finishes.</p>
        :<><p className="text-dim">Uploads the complete original with its filename and embedded metadata. Each upload creates a new file in My Drive.</p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={share} onChange={e=>drive.setState({share:e.target.checked})}/>Anyone with the link can view and download</label>
        {error&&<p className="text-warn" role="alert">{error}</p>}</>}
    </div>
  </Modal>;
}

export function DriveSettings(){
  const settings=useStore(s=>s.settings);
  const path=settings["drive.credentials"];
  const busy=drive(s=>s.busy);
  const hasResult=drive(s=>!!s.receipt);
  const [notice,setNotice]=useState("");
  async function disconnect(){
    await invoke("disconnect_drive");
    drive.setState({...initial,source:undefined,error:undefined,receipt:undefined});
    setNotice("Choose a Google account on your next upload.");
  }
  return <div className="space-y-3">
    <div className="label">Google Drive</div>
    <p>Upload from a song, artwork or video inspector, or from a finished MP4 in Videos. Google sign-in opens on the first upload. Drive uses its own session until it expires or the app closes.</p>
    <p className="text-dim">Enable Google Drive API in your Google Cloud project and choose a Desktop OAuth JSON. Only the file path is saved. Your YouTube connection stays separate.</p>
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn" disabled={busy} onClick={()=>void open({multiple:false,filters:[{name:"Google Desktop OAuth",extensions:["json"]}]}).then(async file=>{
        if(typeof file==="string"){await disconnect();st().saveSetting("drive.credentials",file);}
      }).catch(st().fail)}>Choose Drive JSON…</button>
      {path&&<span className="text-dim">{baseName(path)}</span>}
      {path&&<button className="btn" disabled={busy} onClick={()=>void disconnect().then(()=>st().saveSetting("drive.credentials","")).catch(st().fail)}>Clear path</button>}
      <button className="btn" disabled={busy} onClick={()=>void disconnect().catch(st().fail)}>Switch Drive account</button>
      {(busy||hasResult)&&<button className="btn" onClick={()=>drive.setState({visible:true})}>{busy?"View upload":"Last link"}</button>}
    </div>
    {notice&&<p className="text-dim">{notice}</p>}
    {([["quick","One-click private uploads · skip sharing options"],["copy","Copy link automatically after a successful upload"]] as const).map(([key,label])=>
      <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={settings["drive."+key]==="on"} onChange={e=>st().saveSetting("drive."+key,e.target.checked?"on":"off")}/>{label}</label>)}
  </div>;
}
