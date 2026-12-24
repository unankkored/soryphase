import type { FileRow } from "./api";
export type Cue = { at: number; note: string; hook: boolean };
export type Pack = { id: string; name: string; recipient: string; path: string; created: string; sent?: string;
  songs: { file: string; track: string; title: string; source: string; hash?: string | null; status?: string }[] };
export const packsKey = "studio.packs";
export function readList<T>(value?: string): T[] {
  try { const list = JSON.parse(value || "[]"); return Array.isArray(list) ? list : []; } catch { return []; }
}
export function shuffled<T>(items: T[], random = Math.random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}
export function uniqueSongs(files: FileRow[]) {
  const hashes = new Set<string>(), tracks = new Set<string>();
  return files.filter(f => {
    if (!f.track_id || f.missing || tracks.has(f.track_id) || (f.hash && hashes.has(f.hash))) return false;
    if (f.hash) hashes.add(f.hash);
    tracks.add(f.track_id);
    return true;
  });
}
export function rotation(files: FileRow[], today: string) {
  let state = Number(today.replaceAll("-", ""));
  return shuffled([...files].sort((a,b) => a.id.localeCompare(b.id)), () => {
    state = (Math.imul(state,1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }).slice(0,5);
}
export function playedBefore(packs: Pack[], recipient: string, file: FileRow) {
  return !!recipient && packs.some(p => p.recipient === recipient && p.sent &&
    p.songs.some(s => s.file === file.id || (!!file.track_id && file.track_id === s.track) || (!!file.hash && file.hash === s.hash)));
}
