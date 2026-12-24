import { Picture } from "./PictureLayers";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef } from "react";
import { defaultStudio, type VideoDraft } from "../api";
import { canvasSizes, fitOverlay, replaceTitleTokens } from "../videoTimeline";

export function TimelinePreview({ expanded, draft, visualPath, audioPath, at, playing, labels, onAudioDuration }: {
  expanded: boolean; draft: VideoDraft; visualPath: string | null; audioPath: string | null; at: number; playing: boolean;
  labels: { song: string; artist: string; title: string };
  onAudioDuration: (path: string, duration: number | null) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const still = visualPath && /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(visualPath);
  const [width, height] = canvasSizes[draft.aspect];
  const musicEnd = draft.timeline.music_out ?? draft.duration;

  const studio = draft.timeline.studio ?? defaultStudio;
  const opacity = (start:number,end:number) => studio.fade ? Math.max(0,Math.min(1,Math.min(at-start,end-at)/Math.min(studio.fade,(end-start)/2))) : 1;
  const time = at - draft.timeline.music_at + draft.audio_start;
  const caption = at >= draft.timeline.music_at && at < musicEnd && studio.captions.find(c=>time>=c.start && time<c.end);
  const effect = {filter: ({original:"none", mono:"grayscale(1)", negative:"invert(1)", mirror:"none", blur:"blur(0.5cqw)"})[studio.look], transform: studio.look==="mirror"?"scaleX(-1)":undefined};

  function syncMedia() {
    const sync = (element: HTMLMediaElement, time: number, active: boolean) => {
      if (element.readyState < 1) return;
      if (Math.abs(element.currentTime - time) > (playing ? 0.18 : 0.01)) element.currentTime = time;
      if (active && element.paused) void element.play().catch(() => {});
      else if (!active && !element.paused) element.pause();
    };
    const visual = video.current;
    if (visual && Number.isFinite(visual.duration) && visual.duration > 0) {
      visual.playbackRate = studio.speed;
      visual.volume = draft.mix_original ? studio.background : 0;
      sync(visual, (draft.timeline.visual_start + at * studio.speed) % visual.duration, playing && at < draft.duration);
    }
    const music = audio.current;
    if (music && Number.isFinite(music.duration)) {
      music.volume = studio.music * opacity(draft.timeline.music_at,musicEnd);
      const time = draft.audio_start + Math.max(0, at - draft.timeline.music_at);
      sync(music, Math.min(music.duration, time), playing && at >= draft.timeline.music_at && at < musicEnd && time < music.duration);
    }
  }

  useEffect(syncMedia, [studio, at, playing, visualPath, audioPath, draft.timeline.visual_start, draft.timeline.music_at, musicEnd, draft.audio_start, draft.mix_original, draft.duration]);

  return <div className="flex min-h-40 items-center justify-center border border-line bg-bg">
    <div className="relative w-full overflow-hidden bg-black" style={{ aspectRatio: width / height, maxWidth: expanded ? 'calc((100dvh - 110px) * '+width/height+')' : 'calc(100cqh * '+width/height+')', containerType: "inline-size" }}
      aria-label="Timeline preview">
      <div className="absolute inset-0" style={{opacity:opacity(0,draft.duration)}}>
      {visualPath ? still
        ? <img style={effect} src={convertFileSrc(visualPath)} alt="Video visual preview" className={`absolute inset-0 h-full w-full ${draft.fill ? "object-cover" : "object-contain"}`} />
        : <video style={effect} key={visualPath} ref={video} muted={!draft.mix_original} playsInline onLoadedMetadata={syncMedia} src={convertFileSrc(visualPath)}
          className={`absolute inset-0 h-full w-full ${draft.fill ? "object-cover" : "object-contain"}`} aria-label="Source video preview" />
        : <div className="absolute inset-0 flex items-center justify-center p-3 text-center text-dim">
          {draft.visual.kind === "none" ? "Choose an image or video." : "The visual source is unavailable."}
        </div>}
      {draft.timeline.layers?.map((layer,i)=><Picture key={layer.id+i} layer={layer} at={at} playing={playing}/>)}
      {audioPath && <audio key={audioPath} ref={audio} src={convertFileSrc(audioPath)} preload="metadata"
        onError={() => onAudioDuration(audioPath, null)} onLoadedMetadata={(event) => {
        const seconds = event.currentTarget.duration;
        onAudioDuration(audioPath, Number.isFinite(seconds) && seconds > 0 ? seconds : null);
        syncMedia();
      }} />}
      {draft.timeline.text.map((layer, index) => {
        if (at < layer.start || at >= layer.end) return null;
        const text = replaceTitleTokens(layer.text, labels);
        if (!text.trim()) return null;
        return <span key={index} data-preview-overlay className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-pre text-center"
          style={{ ...fitOverlay(text,width,height,layer.size,layer.x,layer.y), fontFamily: "Arial, sans-serif",
            lineHeight: 1, color: layer.colour,
            background: layer.background ? "rgb(0 0 0 / 68%)" : undefined, padding: layer.background ? `${800 / width}cqw` : undefined }}>{text}</span>;
      })}
      {caption && <span data-caption className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-pre bg-black/70 text-center text-white"
        style={{...fitOverlay(caption.text,width,height,studio.caption_size,0.5,studio.caption_y),fontFamily:"Arial",lineHeight:1,padding:800/width+"cqw"}}>{caption.text}</span>}
      </div>
    </div>
  </div>;
}
