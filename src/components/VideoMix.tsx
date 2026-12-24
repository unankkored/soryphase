import {Slider} from "./Slider";
import { useMemo, useState } from "react";
import { defaultStudio, type FileRow, type VideoDraft, type VideoStudio } from "../api";
import { canvasSizes } from "../videoTimeline";
import { cues, lyricKey, readLines } from "../lyrics";
import { useStore } from "../store";
import { LyricsStudio } from "./LyricsStudio";

export function VideoMix({draft, file, duration, change, pause}:{
  draft: VideoDraft; file?: FileRow; duration:number | null; change:(s:VideoStudio)=>void; pause:()=>void;
}) {
  const [writing,setWriting] = useState(false);
  const raw = useStore(s=>file && s.settings[lyricKey(file.id)]);
  const studio = draft.timeline.studio ?? defaultStudio;
  const set = (patch: Partial<VideoStudio>) => change({...studio,...patch});
  const clip = draft.timeline;
  const end = clip.music_out ?? draft.duration;
  const lines = readLines(raw);
  let captions: VideoStudio["captions"] = [];
  let warning = "";
  try {
    captions = cues(lines,duration ?? 0);
    if (captions.length !== lines.filter(l=>l.text.trim()).length) warning="Time every line before adding lyrics.";
    if (captions.length>500 || captions.some(c=>c.text.length>500)) warning="Use up to 500 lines of 500 characters each.";
  } catch(e) { warning=String(e); }
  const tooWide=useMemo(()=>{
    const ctx=document.createElement("canvas").getContext("2d");
    if(!ctx) return false;
    ctx.font=studio.caption_size+"px Arial";
    return studio.captions.find(c=>c.text.split("\n").some(line=>ctx.measureText(line).width>canvasSizes[draft.aspect][0]-20));
  },[studio.captions,studio.caption_size,draft.aspect]);
  const visible = studio.captions.filter(c=>c.end>draft.audio_start && c.start<draft.audio_start+end-clip.music_at);
  return <div className="space-y-3 border-t border-line pt-3">
    <section className="space-y-2">
      <h2 className="label">Lyrics · {visible.length} lines in range</h2>
      <div className="flex flex-wrap gap-2">
        {file?.track_id && <button className="btn" onClick={()=>{pause();useStore.getState().set({playing:false});setWriting(true);}}>Time lyrics</button>}
        {writing && file && <LyricsStudio file={file} initial={file.lyrics??""} close={()=>setWriting(false)} />}
        {!!captions.length && <button className="btn" disabled={!!warning} onClick={()=>set({captions})}>
          {studio.captions.length?"Refresh lyrics":"Add lyrics"}</button>}
        {!!studio.captions.length && <button className="btn" onClick={()=>set({captions:[]})}>Remove captions</button>}
      </div>
      <p className="text-dim">{warning || (!file?.track_id?"Choose a library song to time lyrics.":studio.captions.length?
        "Captions follow the music trim. Refresh after editing lyrics. Templates omit words and timings.":"Sync a draft, then add it to the video.")}</p>
      {tooWide && <p className="text-warn">“{tooWide.text.slice(0,28)}…” will shrink to fit. For larger type, insert a line break and refresh.</p>}
      {!!studio.captions.length && <div className="grid grid-cols-2 gap-3">
        <label>Lyric size · {studio.caption_size}px<Slider aria-label="Lyric size" className="block w-full" min={12} max={100} value={studio.caption_size} onChange={e=>set({caption_size:+e.target.value})}/></label>
        <label>Vertical position<Slider aria-label="Lyric position" className="block w-full" min={5} max={95} value={studio.caption_y*100} onChange={e=>set({caption_y:+e.target.value/100})}/></label>
      </div>}
    </section>
    <h2 className="label">Picture & sound</h2>
    <div className="grid grid-cols-2 gap-3">
      <label>Visual effect<select className="field" value={studio.look} onChange={e=>set({look:e.target.value as VideoStudio["look"]})}>
        <option value="original">Original</option><option value="mono">Monochrome</option><option value="negative">Negative</option>
        <option value="mirror">Mirror</option><option value="blur">Soft focus</option></select></label>
      <label>Video speed<select className="field" value={studio.speed} onChange={e=>set({speed:+e.target.value})}>
        {[0.5,0.75,1,1.25,1.5,2].map(n=><option key={n} value={n}>{n}×</option>)}</select></label>
      <label>Picture & music fade · {studio.fade}s<Slider aria-label="Fade seconds" className="block w-full" min={0} max={5} step={0.1} value={studio.fade} onChange={e=>set({fade:+e.target.value})}/></label>
      {(["music","background"] as const).map(k=> (k==="music" || draft.mix_original) && <label key={k}>{k==="music"?"Music":"Source video"} · {Math.round(studio[k]*100)}%
        <Slider aria-label={k+" volume"} className="block w-full" value={studio[k]*100} onChange={e=>set({[k]:+e.target.value/100})}/></label>)}
    </div>
  </div>;
}
