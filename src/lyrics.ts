export type Cue = { text: string; start: number; end: number };
export type Line = { text: string; start: number | null; end?: number };
export const lyricKey = (id: string) => "lyrics.sync." + id;
export const plainLines = (text: string): Line[] => text.split(/\r?\n/).map(text => ({ text, start: null }));
// Retain timing on unchanged lines and on single-line corrections.
export function reviseLyrics(lines: Line[], text:string):Line[] {
  const next=plainLines(text);
  let start=0,tail=0;
  while(start<Math.min(lines.length,next.length)&&lines[start]!.text===next[start]!.text)start++;
  while(tail<Math.min(lines.length,next.length)-start&&lines[lines.length-1-tail]!.text===next[next.length-1-tail]!.text)tail++;
  return next.map((line,i)=>{
    if(i<start)return lines[i]!;
    if(i>=next.length-tail)return lines[lines.length-next.length+i]!;
    if(lines.length===next.length && next.length-tail-start===1 && line.text.trim())return {...lines[i]!,text:line.text};
    return line;
  });
}
export function readLines(raw?: string): Line[] {
  try {
    const lines = JSON.parse(raw || "null");
    if (Array.isArray(lines) && lines.every(l => typeof l?.text === "string" &&
      (l.start === null || Number.isFinite(l.start)) && (l.end == null || Number.isFinite(l.end)))) return lines;
  } catch { /* No usable draft */ }
  return [];
}
export function cues(lines: Line[], duration: number): Cue[] {
  const timed = lines.filter(l => l.text.trim() && l.start != null);
  return timed.map(({text, start, end}, i) => {
    const next = timed[i + 1]?.start ?? duration;
    const stop = Math.min(end ?? next, next);
    if (start == null || start < 0 || start >= stop || next > duration || !Number.isFinite(stop))
      throw Error("Check timing at “" + text.slice(0, 30) + "”. Use increasing times within the song.");
    return { text: text.trim(), start, end: stop };
  });
}
const pad = (n: number, len = 2) => String(n).padStart(len, "0");
export function stamp(t: number, srt = false) {
  const ms = Math.round(t * 1000);
  const mins = Math.floor(ms / 60000);
  return (srt ? pad(Math.floor(mins / 60)) + ":" + pad(mins % 60) : pad(mins)) + ":" +
    pad(Math.floor(ms / 1000) % 60) + (srt ? "," : ".") + pad(ms % 1000, 3);
}
export function lyricText(lines: Line[], duration: number, format: "txt" | "lrc" | "srt") {
  if (format === "txt") return lines.map(l => l.text).join("\n").trim();
  return cues(lines, duration).map(({text,start,end}, i) => format === "lrc"
    ? "[" + stamp(start) + "]" + text.replace(/\n/g, " ")
    : [i+1, stamp(start,true) + " --> " + stamp(end,true), text + "\n"].join("\n")).join("\n");
}
export function parseLyrics(input: string, ext: string) {
  const source = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!source || source.includes("\0")) throw Error("Choose a non-empty UTF-8 lyrics file.");
  if (ext === "txt") return plainLines(source);
  if (ext === "srt") {
    const time = (s: string) => s.replace(",", ".").split(":").reduce((n,v) => n*60+Number(v), 0);
    return source.split(/\n\s*\n/).map(block => {
      const parts = block.match(/^(?:\d+\n)?(\d+:\d{2}:\d{2}[,.]\d{3})\s+-->\s+(\d+:\d{2}:\d{2}[,.]\d{3})\n([\s\S]+)$/);
      if (!parts) throw Error("Unsupported subtitle block. Check SRT numbering and times.");
      return {start: time(parts[1]!), end: time(parts[2]!), text: parts[3]!};
    });
  }
  if (ext !== "lrc") throw Error("Choose TXT, LRC or SRT.");
  const lines: Line[] = [];
  const offset = Number(source.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0)/1000;
  for (const row of source.split("\n")) {
    const tags = /\[(\d+):([0-5]\d(?:\.\d{1,3})?)\]/g;
    const text = row.replace(tags,"").trim();
    for (const [,m,s] of row.matchAll(tags)) if (text) lines.push({text, start: Math.max(0, Number(m)*60 + Number(s) + offset)});
  }
  if (!lines.length) throw Error("No timestamped LRC lines found.");
  return lines.sort((a,b) => a.start! - b.start!);
}
