import {Slider} from "./Slider";
import { useRef, useEffect, useState, useMemo, type PointerEvent, type ReactNode } from "react";
import { api, type FileRow, type VideoTextLayer, type VideoTimeline as Timeline } from "../api";
import { constrain, snapTime, trimRange } from "../videoTimeline";

type Drag = { pointer: number; x: number; pixels: number; start: number; end: number; mode: "move" | "start" | "end" };

function Clip({ snap = snapTime, name, start, end, duration, selected, onSelect, onMove }: {
  snap?: (n:number)=>number; name: string; start: number; end: number; duration: number; selected?: boolean;
  onSelect?: () => void; onMove?: (start: number, end: number) => void;
}) {
  const drag = useRef<Drag | null>(null);
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    onSelect?.();
    if (!onMove) return;
    const mode = (e.target as HTMLElement).dataset.trim === "start" ? "start"
      : (e.target as HTMLElement).dataset.trim === "end" ? "end" : "move";
    drag.current = {
      pointer: e.pointerId, x: e.clientX, pixels: e.currentTarget.parentElement?.clientWidth ?? 1,
      start, end, mode,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const original = drag.current;
    if (!original || !onMove || e.pointerId !== original.pointer) return;
    const change = snapTime((e.clientX - original.x) / Math.max(1, original.pixels) * duration);
    const length = original.end - original.start;
    if (original.mode === "start") {
      onMove(constrain(snap(original.start + change), 0, original.end - 0.1), original.end);
    } else if (original.mode === "end") {
      onMove(original.start, constrain(snap(original.end + change), original.start + 0.1, duration));
    } else {
      const left = constrain(snap(original.start + change), 0, Math.max(0, duration - length));
      onMove(left, Math.min(duration, snapTime(left + length)));
    }
  }
  return <div
    className={`absolute inset-y-0.5 flex touch-none items-center overflow-hidden border px-2 text-[11px] ${onMove ? "cursor-grab" : ""} ${selected ? "border-accent bg-accent-soft text-ink" : "border-line-strong bg-raised text-dim"}`}
    style={{ left: `${100 * start / duration}%`, width: `${100 * (end - start) / duration}%` }}
    data-timeline-clip={name} onPointerDown={down} onPointerMove={move}
    onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
    title={`${name} · ${start.toFixed(2)}–${end.toFixed(2)} s`}>
    {onMove && <span data-trim="start" className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize border-r border-line-strong" />}
    <span className="truncate">{name}</span>
    {onMove && <span data-trim="end" className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize border-l border-line-strong" />}
  </div>;
}

function Lane({ name, children }: { name: ReactNode; children?: ReactNode }) {
  return <div className="grid h-7 grid-cols-[84px_minmax(0,1fr)] items-center gap-2">
    <div className="truncate text-dim">{name}</div>
    <div className="relative h-7 border-b border-line bg-bg">{children}</div>
  </div>;
}

function MusicWave({file, offset, length}: {file: FileRow; offset:number; length:number}) {
  const [peaks,setPeaks]=useState<number[]>([]);
  useEffect(()=>{
    let live=true;
    setPeaks([]);
    api.getWaveform(file.id).then(w=>{if(live)setPeaks(w.peaks);}).catch(()=>{});
    return ()=>{live=false;};
  },[file.id]);
  const path=useMemo(()=>{
    if(!file.duration_ms || !peaks.length) return "";
    const ratio=peaks.length*1000/file.duration_ms;
    return Array.from({length:600},(_,i)=>{
      const a=Math.floor((offset+length*i/600)*ratio);
      const b=Math.ceil((offset+length*(i+1)/600)*ratio);
      const height=12*Math.max(0,...peaks.slice(a,b))/255;
      return "M"+i+" "+(12-height)+"v"+2*height;
    }).join("");
  },[peaks,file.duration_ms,length,offset]);
  return <svg aria-label="Music waveform" viewBox="0 0 600 24" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full text-accent opacity-50">
    <path d={path} stroke="currentColor" strokeWidth={0.7}/>
  </svg>;
}

export function VideoTimeline({ file, offset, timeline, duration, at, selected, disabled, hasVisual, hasMusic, playing,
  onSeek, onPlay, onSelect, onChange }: {
  file?: FileRow; offset:number; timeline: Timeline; duration: number; at: number; selected: number | null; disabled: boolean;
  hasVisual: boolean; hasMusic: boolean; playing: boolean; onSeek: (time: number) => void; onPlay: () => void;
  onSelect: (index: number | null) => void; onChange: (timeline: Timeline) => void;
}) {
  const [snapEnabled,setSnap] = useState(false);
  const beat = file?.bpm && snapEnabled ? 60/file.bpm : 0;
  const origin = timeline.music_at-offset;
  const snap = (time:number)=>beat?snapTime(origin+Math.round((time-origin)/beat)*beat):snapTime(time);
  const musicEnd=timeline.music_out??duration;
  const active = selected == null ? null : timeline.text[selected];
  const changeText = (index: number, patch: Partial<VideoTextLayer>) => onChange({
    ...timeline, text: timeline.text.map((layer, i) => i === index ? { ...layer, ...patch } : layer),
  });
  const add = () => {
    const [start, end] = trimRange(snap(at), Math.min(duration, snap(at) + 3), duration);
    onChange({ ...timeline, text: [...timeline.text, { text: "{{song}}", start, end, x: 0.5, y: 0.78, size: 52, colour: "#ffffff", background: true }] });
    onSelect(timeline.text.length);
    onSeek(start);
  };

  return <section className="border-b border-line bg-panel px-4 py-2" aria-label="Video timeline">
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <h2 className="mr-auto font-semibold">Timeline</h2>
      {!!file?.bpm && <label title="Grid starts at source time zero. Drag text edges or scrub to snap."><input type="checkbox" checked={snapEnabled} onChange={e=>setSnap(e.target.checked)}/> Snap · {file.bpm} BPM</label>}
      <span className="num text-dim">{at.toFixed(2)} / {duration.toFixed(2)} s</span>
      <button className="btn" disabled={disabled} onClick={onPlay}>{playing ? "Pause preview" : "Play timeline"}</button>
      <button className="btn" disabled={disabled || timeline.text.length >= 24} onClick={add}>Add text</button>
    </div>
    <fieldset disabled={disabled} className="space-y-0.5">
      <Lane name="Playhead">
        <Slider className="h-6 w-full accent-[#bb6f6f]" aria-label="Timeline playhead"
          min={0} max={duration} step={0.01} value={at} onChange={(e) => onSeek(constrain(snap(Number(e.target.value)),0,duration))} />
      </Lane>
      <Lane name="Visual">{hasVisual && <Clip name="Visual" start={0} end={duration} duration={duration} />}</Lane>
      {timeline.layers?.map((l,i)=><Lane key={i} name={"Layer "+(i+1)}>
        <Clip name={"Picture "+(i+1)} start={l.start} end={l.end} duration={duration} snap={snap}
          onSelect={()=>onSeek(l.start)} onMove={(start,end)=>onChange({...timeline,layers:timeline.layers?.map((v,j)=>j===i?{...v,start,end}:v)})}/>
      </Lane>)}
      <Lane name="Music">{hasMusic && <Clip name="Music" start={timeline.music_at} end={timeline.music_out ?? duration} duration={duration}
        onMove={(music_at, end) => onChange({ ...timeline, music_at, music_out: end === duration ? null : end })} />}</Lane>
      {file && <Lane name="Waveform"><div className="absolute inset-y-0" style={{left:100*timeline.music_at/duration+"%",width:100*(musicEnd-timeline.music_at)/duration+"%"}}>
        <MusicWave file={file} offset={offset} length={musicEnd-timeline.music_at}/>
      </div><div className="absolute inset-y-0 w-px bg-ink" style={{left:100*at/duration+"%"}}/></Lane>}
      {!!timeline.studio?.captions.length && <Lane name="Lyrics">{timeline.studio.captions.map((cue,i)=>{
        const start=Math.max(timeline.music_at,origin+cue.start),end=Math.min(musicEnd,origin+cue.end);
        return end>start && <button key={i} title={cue.text} onClick={()=>onSeek(start)}
          className={"absolute inset-y-1 truncate border-l border-bg px-1 text-left text-xs "+(at>=start&&at<end?"bg-accent-soft text-ink":"bg-raised text-dim")}
          style={{left:100*start/duration+"%",width:100*(end-start)/duration+"%"}}>{cue.text}</button>;
      })}</Lane>}
      {timeline.text.map((layer, i) => <Lane key={i} name={<button type="button" className="btn h-6" aria-pressed={selected === i}
        onClick={() => { onSelect(i); onSeek(layer.start); }}>Text {i + 1}</button>}>
        <Clip snap={snap} name={layer.text.split("\n")[0] || "Text"} start={layer.start} end={layer.end} duration={duration}
          selected={selected === i} onSelect={() => { onSelect(i); onSeek(layer.start); }}
          onMove={(start, end) => changeText(i, { start, end })} />
      </Lane>)}
      {active && selected != null && <div className="mt-2 grid gap-2 border-t border-line pt-2 md:grid-cols-2">
        <div>
          <label>Overlay text<textarea className="field mt-1" rows={2} maxLength={500} value={active.text}
            onChange={(e) => changeText(selected, { text: e.target.value })} /></label>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {(["song", "artist", "title"] as const).map((token) => <button key={token} className="btn h-6"
              disabled={active.text.length > 487} onClick={() => changeText(selected, { text: active.text + `{{${token}}}` })}>{`{{${token}}}`}</button>)}
            <button className="btn h-6" disabled={timeline.text.length>=24 || at-active.start<0.1 || active.end-at<0.1}
              onClick={()=>{
                const text=timeline.text.slice();
                text.splice(selected,1,{...active,end:at},{...active,start:at});
                onChange({...timeline,text});onSelect(selected+1);
              }}>Split at playhead</button>
            <button className="btn h-6" onClick={() => {
              onChange({ ...timeline, text: timeline.text.filter((_, i) => i !== selected) });
              onSelect(null);
            }}>Remove text</button>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <label>Text start (s)<input className="field" type="number" step="0.01" min={0} max={duration}
            value={snapTime(active.start)} onChange={(e) => changeText(selected, { start: constrain(Number(e.target.value), 0, active.end - 0.1) })} /></label>
          <label>Text end (s)<input className="field" type="number" step="0.01" min={0.1} max={duration}
            value={snapTime(active.end)} onChange={(e) => changeText(selected, { end: constrain(Number(e.target.value), active.start + 0.1, duration) })} /></label>
          <label title="Maximum size. Long lines shrink to fit the canvas.">Text size (px)<input className="field" type="number" min={12} max={200}
            value={active.size} onChange={(e) => changeText(selected, { size: constrain(Math.round(Number(e.target.value)), 12, 200) })} /></label>
          <label>Horizontal (%)<input className="field" type="number" min={0} max={100} value={Math.round(active.x * 100)}
            onChange={(e) => changeText(selected, { x: constrain(Number(e.target.value), 0, 100) / 100 })} /></label>
          <label>Vertical (%)<input className="field" type="number" min={0} max={100} value={Math.round(active.y * 100)}
            onChange={(e) => changeText(selected, { y: constrain(Number(e.target.value), 0, 100) / 100 })} /></label>
          <label>Text colour<input className="field" type="color" value={active.colour} onChange={(e) => changeText(selected, { colour: e.target.value })} /></label>
          <label className="col-span-3 flex items-center gap-2"><input type="checkbox" checked={active.background}
            onChange={(e) => changeText(selected, { background: e.target.checked })} />Text background</label>
        </div>
      </div>}
    </fieldset>
  </section>;
}
