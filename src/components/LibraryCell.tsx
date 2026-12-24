import {useRef,useState,type ReactNode} from "react";
import type {FileRow} from "../api";
import {useStore,type SortKey} from "../store";
import {setField} from "../actions";
import {statusLabel} from "../format";
import {PencilSimpleIcon} from "@phosphor-icons/react";

export function LibraryCell({file,field,children,editable=true,right}:{
  file:FileRow; field:SortKey; children:ReactNode; editable?:boolean; right:boolean;
}){
  const [editing,start]=useState(false);
  const cancel=useRef(false);
  const allowed=editable&&file.track_id&&["title","artist","status","bpm","key"].includes(field);
  const column=field==="artist"?"artist_id":field;
  const old=String(file[column as keyof FileRow]??"");
  const st=useStore.getState;
  const props={
    "aria-label":"Edit "+field,
    autoFocus:true,defaultValue:old,className:"field h-6 min-w-0 flex-1 py-0",
    onKeyDown:(e:React.KeyboardEvent<HTMLInputElement|HTMLSelectElement>)=>{
      e.stopPropagation();
      if(e.key==="Escape"){cancel.current=true;e.currentTarget.blur();}
      if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur();}
    },
    onBlur:(e:React.FocusEvent<HTMLInputElement|HTMLSelectElement>)=>{
      start(false);
      const value=e.target.value.trim();
      if(!cancel.current&&old!==value&&allowed) void setField([file],column as "title"|"artist_id"|"status"|"key"|"bpm",!value?null:field==="bpm"?Number(value):value);
    }
  };
  return <div data-column={field} className={"group/cell relative flex h-full min-w-0 items-center px-2 "+(field==="title"?"pinned-title ":"")+(right?"justify-end text-right":"")}
    onMouseDown={e=>{if(editing)e.stopPropagation();}} onDoubleClick={e=>{if(editing)e.stopPropagation();}}>
    {editing?field==="status"||field==="artist"?<select {...props} onChange={e=>e.currentTarget.blur()}>
      <option value="">None</option>
      {field==="status"?st().statuses.map(s=><option key={s} value={s}>{statusLabel(s)}</option>):st().artists.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
    </select>:<input {...props} type={field==="bpm"?"number":"text"} onFocus={e=>e.target.select()}/>:
    <><div className="min-w-0 truncate">{children}</div>
      {allowed&&<button className="absolute right-1 hidden rounded border border-line bg-raised p-1 text-dim hover:text-ink group-hover/cell:block" title={"Edit "+field}
        onMouseDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();cancel.current=false;start(true);}}><PencilSimpleIcon size={13}/></button>}
    </>}
  </div>;
}
