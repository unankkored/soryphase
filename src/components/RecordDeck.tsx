import {useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {useVirtualizer} from "@tanstack/react-virtual";
import {PlayIcon,PauseIcon,StarIcon,ArrowSquareOutIcon} from "@phosphor-icons/react";
import {useStore} from "../store";
import {fileMenu,toggleFileFavourites} from "../actions";
import {openMenu} from "../ui";
import {fmtDuration} from "../format";
import {isReadableAudio,type TrackGroup} from "../trackLibrary";
import {Sleeve} from "./Sleeve";
import {DeckArt} from "./DiscDesigner";
export {Sleeve} from "./Sleeve";
import type {FileRow} from "../api";

export function RecordDeck({tracks,empty}:{tracks:TrackGroup[];empty:ReactNode}){
  const current=useStore(s=>s.currentId), playing=useStore(s=>s.playing);
  const anchor=useStore(s=>s.anchor), selection=useStore(s=>s.selection);
  const state=useStore.getState;
  const [preview,pick]=useState<string|null>(anchor);
  const [follow,setFollow]=useState(!anchor);
  const list=useRef<HTMLDivElement>(null);
  const ids=useMemo(()=>tracks.map(t=>t.file.id),[tracks]);
  const queue=useMemo(()=>tracks.map(t=>t.file).filter(isReadableAudio).map(f=>f.id),[tracks]);
  const idx=Math.max(0,ids.indexOf(preview||current||""));
  const virtual=useVirtualizer({count:tracks.length,getScrollElement:()=>list.current,estimateSize:()=>62,overscan:6});
  useEffect(()=>{if(current&&follow&&ids.includes(current))pick(current);},[current,follow,ids]);
  useEffect(()=>{if(tracks.length)virtual.scrollToIndex(idx,{align:"auto"});},[idx,virtual,tracks.length]);
  if(!tracks.length)return <div className="flex-1 overflow-auto">{empty}</div>;
  const {file,versions}=tracks[idx]!;
  const active=current===file.id&&playing;
  function play(f:FileRow){
    if(!isReadableAudio(f))return;
    pick(f.id);setFollow(true);
    if(f.id===current)state().set({playing:!playing});
    else state().play(f.id,state().queue.includes(f.id)?state().queue:queue);
  }
  function choose(i:number){pick(ids[i]??null);setFollow(false);}
  const workspace=(f:FileRow)=>state().set({dialog:{type:"song",file:f,page:"history"}});
  return <div className="deck-wrap min-h-0 flex-1">
    <div className="deck h-full">
      <section className="deck-stage" data-deck-stage onContextMenu={e=>openMenu(e,fileMenu([file],queue))}>
        <div className="flex items-center justify-between gap-2">
          <span className="label">{active?"Now playing":"Preview"} · {String(idx+1).padStart(2,"0")} / {tracks.length}</span>
          <button className="btn btn-ghost" title={file.favourite?"Remove from favourites":"Add to favourites"} aria-pressed={file.favourite} onClick={()=>void toggleFileFavourites([file])}><StarIcon weight={file.favourite?"fill":"regular"}/></button>
        </div>
        <DeckArt key={file.track_id||file.id} file={file} playing={active}/>
        <div>
          <h2 className="truncate text-xl font-semibold" title={file.filename}>{file.final_title||file.title||file.filename}</h2>
          <p className="truncate text-dim">{file.artist||file.tag_artist||"No artist"} · {versions.length===1?"1 version":versions.length+" versions"}</p>
          <p className="num mt-2 text-xs text-dim">{[file.ext.toUpperCase(),fmtDuration(file.duration_ms),file.bpm&&file.bpm+" BPM",file.key].filter(Boolean).join("   /   ")}</p>
        </div>
        <div className="flex gap-2">
          <button className="btn btn-primary flex-1" aria-label="Deck playback" disabled={!isReadableAudio(file)} onClick={()=>play(file)}>
            {active?<PauseIcon weight="fill"/>:<PlayIcon weight="fill"/>}{!isReadableAudio(file)?"Unavailable":active?"Pause":"Play"}
          </button>
          <button className="btn" onClick={()=>workspace(file)}>Workspace <ArrowSquareOutIcon/></button>
        </div>
      </section>
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="flex items-center justify-between border-b border-line px-3 py-2">
          <span className="label">Tracklist</span>
          <label className="flex items-center gap-2 text-xs text-dim"><input type="checkbox" checked={follow} onChange={e=>setFollow(e.target.checked)}/>Follow playback</label>
        </div>
        <div ref={list} tabIndex={0} title="Up and down to browse · Space to play · Ctrl-click to select" aria-label="Browse deck" className="min-h-0 flex-1 overflow-auto" onKeyDown={e=>{
          if(e.target!==e.currentTarget||!["ArrowDown","ArrowUp","Enter"," "].includes(e.key))return;
          e.stopPropagation();e.preventDefault();
          if(e.key==="Enter"||e.key===" ")play(file);else choose(Math.max(0,Math.min(tracks.length-1,idx+(e.key==="ArrowDown"?1:-1))));
        }}>
          <div className="relative" style={{height:virtual.getTotalSize()}}>
            {virtual.getVirtualItems().map(({index:i,start})=>{
              const f=tracks[i]!.file,selected=selection.has(f.id),live=current===f.id&&playing;
              return <div key={f.id} data-deck-row className={"deck-row "+(i===idx?"is-current ":"")+(selected?"bg-accent-soft":"")} style={{top:start}}
                draggable onDragStart={e=>e.dataTransfer.setData("application/x-vestige-files",JSON.stringify(selected?ids.filter(id=>selection.has(id)):[f.id]))}
                onContextMenu={e=>openMenu(e,fileMenu(selected?tracks.map(t=>t.file).filter(t=>selection.has(t.id)):[f],queue))}>
                <button className="btn btn-ghost" aria-label={live?"Pause "+f.filename:"Play "+f.filename} disabled={!isReadableAudio(f)} onClick={()=>play(f)}>{live?<PauseIcon weight="fill"/>:<PlayIcon weight="fill"/>}</button>
                <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onDoubleClick={()=>workspace(f)} onClick={e=>{
                  choose(i);list.current?.focus({preventScroll:true});
                  const a=ids.indexOf(anchor||"");
                  if(e.shiftKey&&a>=0)state().select(ids.slice(Math.min(a,i),Math.max(a,i)+1),anchor);
                  else if(e.ctrlKey)state().select(selected?[...selection].filter(id=>id!==f.id):[...selection,f.id],f.id);
                  else if(selection.size)state().select([]);
                }}>
                  <span className="size-10 shrink-0 overflow-hidden rounded"><Sleeve file={f}/></span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{f.final_title||f.title||f.filename}</span>
                    <span className="block truncate text-xs text-dim">{[f.artist||f.tag_artist,f.ext.toUpperCase(),f.bpm&&f.bpm+" BPM",f.key].filter(Boolean).join(" · ")}</span></span>
                  <span className="num text-xs text-dim">{fmtDuration(f.duration_ms)}</span>
                </button>
              </div>;
            })}
          </div>
        </div>
      </div>
    </div>
  </div>;
}
