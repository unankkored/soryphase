import type { VideoDraft, VideoTimeline } from "./api";

export const newTimeline = (): VideoTimeline => ({ visual_start: 0, music_at: 0, music_out: null, text: [] });
export const canvasSizes: Record<VideoDraft["aspect"], readonly [number, number]> = {
  landscape: [1280, 720], portrait: [720, 1280], square: [720, 720],
};
export const constrain = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const snapTime = (value: number) => Math.round(value * 100) / 100;

export function trimRange(start: number, end: number, duration: number): [number, number] {
  const right = constrain(end, 0.1, duration);
  return [constrain(start, 0, right - 0.1), right];
}

export function fitTimeline(timeline: VideoTimeline, duration: number): VideoTimeline {
  const [music_at, music_out] = trimRange(timeline.music_at, timeline.music_out ?? duration, duration);
  return {
    ...timeline, music_at, music_out: timeline.music_out == null ? null : music_out,
    layers:timeline.layers?.map(l=>{const [start,end]=trimRange(l.start,l.end,duration);return {...l,start,end};}),
    text: timeline.text.map((layer) => {
      const [start, end] = trimRange(layer.start, layer.end, duration);
      return { ...layer, start, end };
    }),
  };
}

// Conservative Arial advances in em. Keep in sync with fitted_size in video_timeline.rs.
export function fitOverlay(text:string, width:number, height:number, requested:number, x:number, y:number) {
  const lines=text.split(/\r\n?|\n/);
  const units=Math.max(1,...lines.map(line=>Array.from(line).reduce((sum,c)=>{
    if (c==="\t") return sum+2;
    if ("ilI .,:;!'|".includes(c)) return sum+0.32;
    if ("MWmw@%".includes(c) || c.charCodeAt(0)>127) return sum+1.05;
    return sum+(/[a-z0-9]/.test(c)?0.61:0.81);
  },0)));
  const size=Math.max(1,Math.floor(Math.min(requested,(width-40)/units,(height-40)/(lines.length*1.2))));
  const dx=Math.min(0.5,(size*units/2+10)/width),dy=Math.min(0.5,(size*lines.length*0.6+10)/height);
  return {fontSize:size*100/width+"cqw",left:100*constrain(x,dx,1-dx)+"%",top:100*constrain(y,dy,1-dy)+"%"};
}

export function replaceTitleTokens(text: string, values: { song: string; artist: string; title: string }) {
  return text.replace(/\{\{(song|artist|title)\}\}/g, (_, token: keyof typeof values) => values[token]);
}
