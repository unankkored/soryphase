import {internalFiles} from "./FileDrag";
import { useMemo, useState, type ReactNode } from "react";
import { PauseIcon, PlayIcon } from "@phosphor-icons/react";
import { useStore } from "../store";
import { fileMenu, setField } from "../actions";
import { openMenu } from "../ui";
import { type TrackGroup, isReadableAudio } from "../trackLibrary";
import { Sleeve } from "./RecordDeck";
import { LabelColour } from "./LabelColour";
import { fmtDuration, statusLabel } from "../format";

const boardDrag = "application/x-soryphase-board";

export function StatusBoard({ tracks, empty }: { tracks: TrackGroup[]; empty: ReactNode }) {
  const st = useStore.getState;
  const statuses = useStore(s => s.statuses);
  const selection = useStore(s => s.selection);
  const playing = useStore(s => s.playing ? s.currentId : null);
  const all = useStore(s => s.settings["board.empty"] === "show");
  const compact = useStore(s => s.settings["board.compact"] === "on");
  const [target, setTarget] = useState<string | null>(null);
  const lanes = useMemo(() => {
    const map = new Map(["", ...statuses].map(status => [status, [] as TrackGroup[]]));
    for (const t of tracks) {
      const key = t.file.status || "";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(t);
    }
    // Give new libraries drop targets before any songs have been categorised.
    const stages = new Set([...map].filter(([, list]) => list.length).map(([name]) => name));
    for (const name of ["demo", "mix", "master", "release_ready"]) {
      if (stages.size >= 4) break;
      if (map.has(name)) stages.add(name);
    }
    return [...map].filter(([name]) => all || stages.has(name));
  }, [tracks, statuses, all]);
  const ordered = lanes.flatMap(([, list]) => list.map(t => t.file));
  const queue = ordered.filter(isReadableAudio).map(f => f.id);
  const selected = ordered.filter(f => selection.has(f.id));
  if (!tracks.length) return <>{empty}</>;
  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-1">
      <span className="mr-auto text-xs text-dim">Drag songs between stages or choose a status on a card.</span>
      <button className="btn view-toggle" aria-pressed={all} onClick={() => st().saveSetting("board.empty", all ? "hide" : "show")}>All stages</button>
      <button className="btn view-toggle" aria-pressed={compact} onClick={() => st().saveSetting("board.compact", compact ? "off" : "on")}>Compact</button>
    </div>
    <div className="status-board" data-compact={compact}>
      {lanes.map(([status, list]) => <section key={status} data-stage={status} data-target={target === status}
        onDragOver={e => {
          if (!internalFiles(e.dataTransfer)?.boardId && !e.dataTransfer.types.includes(boardDrag)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = internalFiles(e.dataTransfer)?"copy":"move";
          setTarget(status);
        }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setTarget(null); }}
        onDrop={e => {
          setTarget(null);
          const id = internalFiles(e.dataTransfer)?.boardId || e.dataTransfer.getData(boardDrag);
          const source = ordered.find(f => f.id === id);
          if (!source) return;
          e.preventDefault();
          const changed = (selection.has(id) ? selected : [source]).filter(f => (f.status || "") !== status);
          if (changed.length) void setField(changed, "status", status || null);
        }}>
        <h3>{status ? <LabelColour kind="status" value={status}/> : "Unassigned"}<span className="num text-dim">{list.length}</span></h3>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {!list.length && <p className="border border-dashed border-line p-4 text-center text-xs text-dim">Drop songs here</p>}
          {list.map(({file:f}) => {
            const picked = selection.has(f.id);
            const title = f.final_title || f.title || f.filename;
            const active = playing === f.id;
            const Icon = active ? PauseIcon : PlayIcon;
            return <article key={f.id} className="card" data-selected={picked} draggable
              onDragStart={e => {
                e.dataTransfer.setData(boardDrag, f.id);
                e.dataTransfer.setData("application/x-vestige-files", JSON.stringify(picked ? selected.map(x => x.id) : [f.id]));
              }} onDragEnd={() => setTarget(null)}
              onContextMenu={e => openMenu(e, fileMenu(picked ? selected : [f], queue))}
              onClick={e => {
                const a = ordered.findIndex(x => x.id === st().anchor), b = ordered.indexOf(f);
                if (e.shiftKey && a >= 0) st().select(ordered.slice(Math.min(a,b), Math.max(a,b)+1).map(x => x.id), st().anchor);
                else if (e.ctrlKey) st().select(picked ? [...selection].filter(id => id !== f.id) : [...selection, f.id], f.id);
                else st().select([f.id]);
              }}>
              <button className="stage-play" disabled={!isReadableAudio(f)} aria-label={active ? "Pause " + title : "Play " + title}
                title={isReadableAudio(f) ? title : "Audio unavailable"} onClick={e => {
                  e.stopPropagation();
                  if (st().currentId === f.id) st().set({playing: !active});
                  else st().play(f.id, queue);
                }}><Sleeve file={f}/><Icon weight="fill" size={16}/></button>
              <button className="min-w-0 text-left" title={title + " · Double-click to open song"}
                onDoubleClick={() => st().set({dialog:{type:"song",file:f,page:"history"}})}>
                <strong className="block truncate">{title}</strong>
                <span className="block truncate text-xs text-dim">{[f.artist || f.tag_artist, f.bpm && f.bpm+" BPM", f.key, fmtDuration(f.duration_ms)].filter(Boolean).join(" · ")}</span>
              </button>
              <select className="bg-panel text-xs text-dim" aria-label={"Status for " + title} value={f.status || ""}
                onClick={e => e.stopPropagation()} onChange={e => void setField([f], "status", e.target.value || null)}>
                <option value="">Unassigned</option>
                {statuses.map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
              </select>
            </article>;
          })}
        </div>
      </section>)}
    </div>
  </div>;
}
