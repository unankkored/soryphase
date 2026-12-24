import { useLayoutEffect, useRef, useMemo, useState } from "react";
import { type FileRow } from "../api";
import { fmtDuration, fmtRelative, statusLabel } from "../format";
import { rotation } from "../studio";
import { matcher } from "../librarySearch";
import { useStore } from "../store";
import { isReadableAudio } from "../trackLibrary";
import { Sleeve } from "./RecordDeck";
import { Shortlist, shortlistKey } from "./Shortlist";

const tabs = ["Latest", "Rediscover", "Shortlist"] as const;
const titles = {
  Latest: "Most recent file per song",
  Rediscover: "Unfinished songs last modified 30+ days ago · oldest first",
  "Shortlist": "Kept songs",
};

export function HomeListening({ open, today }: { open: (file: FileRow) => void; today: string }) {
  const all = useStore(s => s.files);
  const settings=useStore(s=>s.settings);
  const artists=useStore(s=>s.artists);
  const artist=artists.some(a=>a.id===settings["home.listenArtist"])?settings["home.listenArtist"]:"";
  const files=useMemo(()=>artist?all.filter(f=>f.artist_id===artist):all,[artist,all]);
  const [mode,setMode]=useState("older");
  const list = useStore(s => s.collections.find(c => c.id === s.settings[shortlistKey]));
  const current = useStore(s => s.currentId);
  const playing = useStore(s => s.playing);
  const [tab, setTab] = useState<typeof tabs[number]>("Latest");
  const [review, setReview] = useState<FileRow[] | null>(null);

  const pools = useMemo(() => {
    const latest = new Map<string, FileRow>();
    const modified = new Map<string, number>();
    const preferred = new Map<string, FileRow>();
    for (const file of files) {
      const id = file.track_id;
      if (!id || file.kind !== "audio" || file.missing) continue;
      modified.set(id, Math.max(modified.get(id) ?? 0, file.mtime));
      if (!isReadableAudio(file)) continue;
      if (file.imported_at > (latest.get(id)?.imported_at ?? -1)) latest.set(id, file);
      if (!preferred.has(id) || file.preferred) preferred.set(id, file);
    }
    const unfinished = matcher("is:unfinished");
    const cutoff = Date.now() - 30 * 86400000;
    const songs = [...preferred.values()];
    const older=songs.filter(f => unfinished(f) && modified.get(f.track_id!)! <= cutoff)
      .sort((a, b) => modified.get(a.track_id!)! - modified.get(b.track_id!)!);
    const plays=new Map<string,{count:number;last:number}>();
    for(const [key,value] of Object.entries(settings)) {
      if(!key.startsWith("listen.")) continue;
      const id=key.slice(18);
      const [count=0,last=0]=value.split(",").map(Number);
      const before=plays.get(id);
      plays.set(id,{count:(before?.count??0)+count,last:Math.max(before?.last??0,last)});
    }
    const recent=songs.filter(f=>plays.has(f.id)).sort((a,b)=>plays.get(b.id)!.last-plays.get(a.id)!.last);
    const anniversaries=[6,12].map(n=>{
      const d=new Date(today+"T12:00");d.setMonth(d.getMonth()-n);
      return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
    });
    return {
      Latest: [...latest.values()].sort((a, b) => b.imported_at - a.imported_at),
      Rediscover: mode==="daily"?rotation(songs.filter(unfinished),today):
        mode==="past"?songs.filter(f=>!!f.made_on&&anniversaries.includes(f.made_on)):
        mode==="recent"?recent:mode==="most"?recent.sort((a,b)=>plays.get(b.id)!.count-plays.get(a.id)!.count):older,
      plays,
      "Shortlist": (list?.track_ids ?? []).flatMap(id => preferred.get(id) ?? []),
      modified,
    };
  }, [files, list, today,settings,mode]);
  const rows = pools[tab];
  const pool = tab === "Rediscover" ? rows : pools.Latest;
  const store = useStore.getState;
  const area = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState(1);
  const [start, setStart] = useState(0);
  useLayoutEffect(() => {
    const node = area.current;
    if (!node) return;
    const fit = () => setCapacity(Math.max(1, Math.floor(node.clientHeight / 42)));
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    fit();
    return () => observer.disconnect();
  }, []);
  const offset = Math.floor(Math.min(start, Math.max(0, rows.length - 1)) / capacity) * capacity;
  return <section className="card flex min-w-0 min-h-0 flex-col" aria-label="Listen on Home">
    <div className="home-tabs flex items-center gap-1 px-2 py-1.5">
      {tabs.map(name => <button className="btn view-toggle btn-ghost" key={name} aria-pressed={name === tab}
        onClick={() => { setTab(name); setStart(0); }}>{name}</button>)}
      {tab === "Shortlist" && list ? <button className="btn ml-auto" onClick={() => {
        store().set({ collectionId: list.id });
        store().setView("collections");
      }}>Open collection</button> : pool.length > 0 && <button className="btn ml-auto"
        title={`Listen to ${pool.length} songs and keep your picks in a collection`}
        onClick={() => setReview(pool)}>Start shortlist</button>}
    </div>
    <div className="flex h-6 items-center gap-1 px-3 text-xs text-dim">
      {tab==="Rediscover"?<select className="min-w-0 flex-1 bg-panel" aria-label="Rediscover mode" value={mode} onChange={e=>{setStart(0);setMode(e.target.value);}}><option value="older">Unfinished · 30+ days</option><option value="daily">Daily five</option><option value="past">Made 6 or 12 months ago</option><option value="recent">Recently played</option><option value="most">Most played</option></select>:<span className="flex-1 truncate" title={titles[tab]}>{tab === "Shortlist" && list ? list.name : titles[tab]}</span>}
      {artists.length>0&&<select className="max-w-28 truncate bg-panel" aria-label="Listening artist" value={artist} onChange={e=>{setStart(0);store().saveSetting("home.listenArtist",e.target.value);}}><option value="">All artists</option>{artists.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>}
      {rows.length > capacity && <button className="btn btn-ghost h-5 px-2" aria-label="Previous songs" disabled={!offset} onClick={() => setStart(offset - capacity)}>‹</button>}
      <span>{rows.length > capacity && `${offset + 1}–${Math.min(offset + capacity, rows.length)} of `}{rows.length}</span>
      {rows.length > capacity && <button className="btn btn-ghost h-5 px-2" aria-label="Next songs" disabled={offset + capacity >= rows.length} onClick={() => setStart(offset + capacity)}>›</button>}
    </div>
    <div ref={area} className="min-h-0 flex-1">
      {!rows.length && <p className="border-t border-line px-4 py-2 text-dim">{tab === "Rediscover"
        ? "No songs match this selection." : tab === "Latest" ? "Add audio to start listening." : "Keep songs in a shortlist to hear them here."}</p>}
      {rows.slice(offset, offset + capacity).map(file => {
        const name = file.final_title || file.title || file.filename;
        const active = file.id === current && playing;
        const detail = tab==="Rediscover" && mode==="most" ? pools.plays.get(file.id)?.count+" plays" : tab==="Rediscover" && mode==="recent" ? fmtRelative(pools.plays.get(file.id)!.last) : tab==="Rediscover"&&mode==="past"?file.made_on:fmtRelative(tab !== "Rediscover" ? file.imported_at : pools.modified.get(file.track_id!));
        return <div key={file.id} className="flex h-[42px] items-center gap-3 border-t border-line px-4 hover:bg-hover">
          <button className="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded border border-line-strong bg-raised"
            aria-label={`${active ? "Pause" : "Play"} ${name}`} onClick={() => {
              if (current === file.id) store().set({ playing: !playing });
              else store().play(file.id, rows.slice(offset, offset + capacity).map(f => f.id));
            }}>
            <Sleeve file={file}/>
            <span className={`absolute inset-0 grid size-full place-items-center text-[11px] bg-black/40 text-white ${active ? "" : "hover:bg-black/60"}`}>{active ? "❚❚" : "▶"}</span>
          </button>
          <button className="min-w-0 flex-1 text-left" onClick={() => open(file)} title={`Open ${file.filename} in the library`}>
            <span className="block truncate font-medium">{name}</span>
            <span className="block truncate text-xs text-dim">{[file.artist || file.tag_artist, statusLabel(file.status), file.ext.toUpperCase(), file.bpm && `${file.bpm} BPM`, file.key].filter(Boolean).join(" · ")}</span>
          </button>
          <span className="num shrink-0 text-dim">{detail}</span>
          <span className="num w-10 shrink-0 text-right">{fmtDuration(file.duration_ms)}</span>
        </div>;
      })}
    </div>
    {review && <Shortlist files={review} onClose={() => setReview(null)} />}
  </section>;
}
