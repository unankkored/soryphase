import {useEffect, useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {api} from "../api";
import {openLibraryFolder} from "../actions";
import {useStore} from "../store";
import {Modal} from "../ui";

const st=useStore.getState;

export const filesMime="application/x-vestige-files";
const boardMime="application/x-soryphase-board";
type Outgoing={ids:string[];boardId:string};
let outgoing:Outgoing|null=null;

// The Windows drag re-enters WebView2 as Files, without our custom MIME types.
// Keep the library IDs only while the native shell loop is running.
export function internalFiles(data:DataTransfer){
  return outgoing && data.types.includes("Files") ? outgoing : null;
}

function startDrag(event:DragEvent){
  const data=event.dataTransfer;
  if(!event.isTrusted || !data?.types.includes(filesMime) || event.defaultPrevented)return;
  const ids:string[]=JSON.parse(data.getData(filesMime));
  const group={ids,boardId:data.getData(boardMime)};
  // End the web drag before entering the native OLE loop. Windows destinations
  // receive a copy-only file list, never a request to move the source files.
  event.preventDefault();
  if(outgoing || !ids.length)return;
  outgoing=group;
  window.setTimeout(()=>{
    void invoke("drag_file_out",{fileIds:ids}).catch(st().fail).finally(()=>{
      if(outgoing===group)outgoing=null;
    });
  },0);
}

// Windows Explorer semantics: clicking a selected row collapses a multi-selection
// on release, so pressing down to drag doesn't discard the other files.
export function deferSelection(event:React.MouseEvent,id:string){
  const {selection}=st();
  if(event.ctrlKey||event.shiftKey||event.metaKey||!selection.has(id)||selection.size<2)return false;
  const row=event.currentTarget;
  const clear=()=>{
    window.removeEventListener("mouseup",release,true);
    window.removeEventListener("dragstart",clear,true);
    window.removeEventListener("blur",clear);
    window.removeEventListener("mousedown",clear,true);
  };
  const release=(e:MouseEvent)=>{
    clear();
    if(e.button===0&&row.contains(e.target as Node)&&selection===st().selection)st().select([id]);
  };
  window.addEventListener("mouseup",release,true);
  window.addEventListener("dragstart",clear,true);
  window.addEventListener("blur",clear);
  window.addEventListener("mousedown",clear,true);
  return true;
}

type Host={chrome?:{webview?:{postMessageWithAdditionalObjects?:(name:string,files:File[])=>void}}};
type Folder={path:string;recursive:boolean;include:boolean};

export function LibraryDrop(){
  const [folders,setFolders]=useState<Folder[]>([]);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    const fail=()=>st().toast("Couldn’t read that drop. Use Add folder instead.","error");
    let timer:number|undefined;
    const unlisten=listen<[string,boolean][]>("library-drop",e=>{
      clearTimeout(timer);
      if(!e.payload.length){fail();return;}
      setFolders(e.payload.map(([path,recursive])=>({path,recursive,include:true})));
    });
    const drop=(e:DragEvent)=>{
      if(outgoing || e.defaultPrevented || !e.dataTransfer?.files.length || document.querySelector("[data-app-dialog]"))return;
      if(!(e.target instanceof Element) || !e.target.closest("[data-library-drop]"))return;
      e.preventDefault();
      const host=(window as Window & Host).chrome?.webview;
      if(!host?.postMessageWithAdditionalObjects){fail();return;}
      if(e.dataTransfer.files.length>256){st().toast("Drop the folder instead of more than 256 files.");return;}
      try{
        timer=window.setTimeout(fail,6000);
        host.postMessageWithAdditionalObjects("soryphase.library.drop",Array.from(e.dataTransfer.files));
      }catch{clearTimeout(timer);fail();}
    };
    document.addEventListener("dragstart",startDrag);
    document.addEventListener("drop",drop);
    return ()=>{clearTimeout(timer);document.removeEventListener("drop",drop);void unlisten.then(f=>f());document.removeEventListener("dragstart",startDrag);};
  },[]);
  if(!folders.length)return null;
  const close=()=>{if(!busy)setFolders([]);};
  const selected=folders.filter(f=>f.include);
  async function scan(){
    setBusy(true);
    try{
      for(const {path,recursive} of selected){
        const drive=/^[a-z]:[\\/]?$/i.test(path);
        if(drive && !window.confirm("Index the entire drive "+path+"?"))continue;
        const root=st().roots.find(r=>r.path.toLowerCase()===path.toLowerCase());
        const id=root?.id ?? await api.addRoot(path,recursive,drive);
        await st().refresh();
        await st().scan(id);
        openLibraryFolder(path,true);
      }
      setFolders([]);
    }catch(error){st().fail(error);}
    finally{setBusy(false);}
  }
  return <Modal title="Review dropped folders" onClose={close} footer={<>
    <button className="btn" disabled={busy} onClick={close}>Cancel</button>
    <button className="btn btn-primary" disabled={busy||!selected.length} onClick={()=>void scan()}>Scan selected folders</button>
  </>}>
    <div className="space-y-3 p-4">
      <p>Dropping a file adds its containing folder. All supported files there will be indexed in place.</p>
      {folders.map((folder,i)=>{
        const known=st().roots.find(r=>r.path.toLowerCase()===folder.path.toLowerCase());
        const patch=(delta:Partial<Folder>)=>setFolders(rows=>rows.map((f,n)=>n===i?{...f,...delta}:f));
        return <div key={folder.path} className="border-t border-line pt-2">
          <label className="flex items-center gap-2 break-all"><input type="checkbox" checked={folder.include} disabled={busy} onChange={e=>patch({include:e.target.checked})}/>{folder.path}</label>
          <label className="mt-2 ml-5 flex items-center gap-2 text-dim"><input type="checkbox" disabled={!!known||!folder.include||busy} checked={known?.recursive??folder.recursive} onChange={e=>patch({recursive:e.target.checked})}/>Include subfolders {known&&"· already indexed, using existing settings"}</label>
        </div>;
      })}
    </div>
  </Modal>;
}
