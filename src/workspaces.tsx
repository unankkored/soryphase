import { useEffect,useLayoutEffect,type RefObject } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { create } from "zustand";
import { captureLibraryView,restoreLibraryView } from "./libraryViews";
import { presetLabel,useStore,type Preset,type View } from "./store";

const st=useStore.getState;

// Opening the inspector can reflow the toolbar between two presses.
// Keep the second press on the original song even if a different control moves underneath it.
export function protectSongClick(e:React.MouseEvent,file:import("./api").FileRow){
  if(!file.track_id || e.detail!==1 || e.ctrlKey || e.shiftKey || e.altKey)return;
  const {clientX:x,clientY:y,currentTarget:row}=e;
  const clear=()=>{window.removeEventListener("mousedown",second,true);window.clearTimeout(timer);};
  const second=(event:MouseEvent)=>{
    clear();
    if(event.button!==0 || event.detail!==2 || !row.isConnected || st().dialog ||
      Math.abs(event.clientX-x)>5 || Math.abs(event.clientY-y)>5 || row.contains(event.target as Node))return;
    event.preventDefault();
    event.stopPropagation();
    st().set({dialog:{type:"song",file,page:"history"}});
  };
  const timer=window.setTimeout(clear,900);
  window.addEventListener("mousedown",second,true);
}
function snapshot(){
  const state=st();
  return {view:captureLibraryView(),selection:[...state.selection],anchor:state.anchor};
}
type Tab=ReturnType<typeof snapshot>;
const tabs=create<{open:Tab[];active:number}>(()=>({open:[],active:0}));
function selectTab(open:Tab[],active:number){
  const tab=open[active];
  if(!tab)return;
  tabs.setState({open:open.length===1?[]:open,active});
  restoreLibraryView(tab.view);
  const live=new Set(st().files.map(f=>f.id));
  st().select(tab.selection.filter(id=>live.has(id)),tab.anchor&&live.has(tab.anchor)?tab.anchor:null);
}
export function newTab(preset?:Preset,folder:string|null=null){
  if(st().unsavedEditor){st().toast("Save the current edit before opening another tab.");return;}
  const {open,active}=tabs.getState();
  const all=open.slice();
  all[active]=snapshot();
  const next=snapshot();
  if(preset){
    Object.assign(next.view,{preset,folder,artistFilter:null,statusFilter:null,search:"",favouriteKind:""});
    next.selection=[];next.anchor=null;
  }
  selectTab([...all,next],all.length);
}
export function LibraryTabs(){
  const {open,active}=tabs();
  const preset=useStore(s=>s.preset),search=useStore(s=>s.search),folder=useStore(s=>s.folder);
  if(!open.length)return null;
  return <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-panel px-2 pt-1">
    {open.map(({view},i)=>{
      const v=i===active?{preset,search,folder}:view;
      const label=v.search||v.folder?.split(/[\\/]/).pop()||presetLabel[v.preset];
      const activate=(remove:boolean)=>{
        const all=open.slice(); all[active]=snapshot();
        if(remove)all.splice(i,1);
        selectTab(all,remove?Math.min(all.length-1,active-Number(i<active)):i);
      };
      return <div key={i} className={"flex max-w-48 shrink-0 items-center gap-2 rounded-md px-2 py-1 "+(i===active?"bg-accent-soft text-ink":"text-dim")}>
        <button className="truncate" title={label} onClick={()=>activate(false)} onAuxClick={e=>{if(e.button===1)activate(true);}}>{label}</button>
        <button title="Close library tab" onClick={()=>activate(true)}>×</button></div>;
    })}
    <button className="px-2 text-dim" title="Duplicate current tab" onClick={()=>newTab()}>+</button>
  </div>;
}
export function useTablePosition(ref:RefObject<HTMLDivElement|null>,mode:string){
  const preset=useStore(s=>s.preset),folder=useStore(s=>s.folder),search=useStore(s=>s.search);
  const artist=useStore(s=>s.artistFilter),status=useStore(s=>s.statusFilter);
  const active=tabs(s=>s.active);
  useLayoutEffect(()=>{
    const el=ref.current,outer=el?.closest<HTMLElement>("[data-file-columns]");
    if(!el||!outer)return;
    const key=JSON.stringify([st().dataDir,active,mode,preset,folder,artist,status,search]);
    let hash=0;
    for(let i=0;i<key.length;i++)hash=(Math.imul(31,hash)+key.charCodeAt(i))|0;
    const id="scroll."+hash;
    const [y,x]=(localStorage.getItem(id)||"0,0").split(",").map(Number);
    el.scrollTop=y||0;outer.scrollLeft=x||0;
    const pin=()=>{
      outer.toggleAttribute("data-scrolled",outer.scrollLeft>0);
      outer.style.setProperty("--scroll-x",outer.scrollLeft+"px");
    };
    pin();
    let timer=0;
    const save=()=>{if(el.isConnected)try{localStorage.setItem(id,el.scrollTop+","+outer.scrollLeft);}catch{/* Storage unavailable */}};
    const scroll=()=>{pin();clearTimeout(timer);timer=window.setTimeout(save,200);};
    outer.addEventListener("scroll",scroll); el.addEventListener("scroll",scroll);
    return ()=>{save();clearTimeout(timer);outer.removeEventListener("scroll",scroll);el.removeEventListener("scroll",scroll);};
  },[ref,active,mode,preset,folder,artist,status,search]);
}

export function useNavigation(ready:boolean){
  const scale=useStore(s=>s.settings["ui.scale"]);
  useEffect(()=>{
    if(ready)void getCurrentWebview().setZoom(Math.max(.85,Math.min(1.2,(Number(scale)||100)/100))).catch(st().fail);
  },[ready,scale]);
  useEffect(()=>{
    if(!ready)return;
    const back:View[]=[],forward:View[]=[];
    let moving=false;
    const off=useStore.subscribe((s,last)=>{
      if(s.view!==last.view && !moving){back.push(last.view);forward.length=0;}
      if(s.currentId!==last.currentId)s.saveSetting("player.last",s.currentId??"");
      if(s.queue!==last.queue)s.saveSetting("player.queue",JSON.stringify(s.queue));
    });
    function go(previous:boolean){
      if(st().dialog||st().unsavedEditor||document.querySelector("[data-app-dialog]"))return;
      const next=(previous?back:forward).pop();
      if(!next)return;
      (previous?forward:back).push(st().view);
      moving=true;
      try{st().setView(next);}finally{moving=false;}
    }
    const mouse=(e:MouseEvent)=>{if(e.button===3||e.button===4){e.preventDefault();go(e.button===3);}};
    const key=(e:KeyboardEvent)=>{
      if(e.altKey&&["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();go(e.key==="ArrowLeft");}
      if(e.ctrlKey&&e.key.toLowerCase()==="t"&&st().view==="library"&&!st().dialog&&!document.querySelector("[data-app-dialog]")){e.preventDefault();newTab();}
    };
    window.addEventListener("mouseup",mouse);window.addEventListener("keydown",key);
    return ()=>{off();window.removeEventListener("mouseup",mouse);window.removeEventListener("keydown",key);};
  },[ready]);
}
