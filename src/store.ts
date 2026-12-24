import { matcher } from "./librarySearch";
import { create } from "zustand";
import { api, errText, type Artist, type BatchInfo, type BatchReport, type Collection, type FileRow, type Root, type ScanProgress, type VideoLinks, type VideoSource } from "./api";
import { plural } from "./format";

export type View = "dashboard" | "library" | "history" | "settings" | "autopilot" | "artists" | "releases" | "collections" | "videos" | "uploads" | "calendar" | "collaborators";
export interface VideoContext {
  name: string;
  links: Partial<VideoLinks>;
  audio?: VideoSource;
  visual?: VideoSource;
  duration?: number;
  start?: number;
  intent?: "visual" | "youtube";
}
export type Preset = "all" | "audio" | "inbox" | "release_ready" | "recent" | "unorganised" | "missing_meta" | "duplicates" | "missing_files" | "projects" | "artwork" | "other" | "favourites" | "samples" | "songs";
export type SortKey = "title" | "artist" | "status" | "filename" | "format" | "duration" | "bpm" | "key" | "size" | "mtime" | "imported" | "folder";
export type Density = "compact" | "comfortable" | "spacious";

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "ok" | "error";
  undoBatch?: string;
}

export type Dialog =
  | { type: "rename"; fileIds: string[] }
  | { type: "transfer"; fileIds: string[]; destDir: string; copy: boolean }
  | { type: "prompt"; title: string; label: string; initial: string; confirm: string; onSubmit: (value: string) => Promise<void> | void }
  | { type: "confirm"; title: string; message: string; confirm: string; option?: string; onSubmit: (checked: boolean) => Promise<void> }
  | { type: "palette" }
  | { type: "pack"; files: FileRow[]; clip?: { start: number; length: number } }
  | { type: "song"; file: FileRow; page: "details" | "lyrics" | "art" | "history" }
  | { type: "compare" | "shortlist"; files: FileRow[] }
  | { type: "discord"; file: FileRow }
  | null;

interface State {
  skinPreview?: string;
  appearancePreview?: import('./appearance').Skin;
  activeDesign?: import('./appearance').Design;
  ready: boolean;
  version: string;
  dataDir: string;
  statuses: string[];
  settings: Record<string, string>;
  files: FileRow[];
  roots: Root[];
  artists: Artist[];
  collections: Collection[];
  batches: BatchInfo[];
  scans: Record<string, ScanProgress>;
  audioAnalysis: { done: number; total: number } | null;

  view: View;
  preset: Preset;
  search: string;
  artistFilter: string | null;
  statusFilter: string | null;
  favouriteKind: FileRow["kind"] | "";
  folder: string | null; // optional folder filter for the library
  folderDeep: boolean;
  treeVersion: number; // bumped when the folder tree on disk may have changed
  sort: { key: SortKey; dir: 1 | -1 };
  selection: Set<string>;
  anchor: string | null;
  inspectorOpen: boolean;
  density: Density;
  releaseTarget: string | null;
  calendarDay?: string;
  uploadTarget: { projectId: string; path: string } | null;
  collectionId: string | null;
  videoContext: VideoContext | null;
  videoTarget: string | null;
  unsavedEditor: "videos" | "releases" | null;

  playerOpen?: boolean;
  fullscreenPlayer?: boolean;
  currentId: string | null;
  queue: string[];
  playing: boolean;
  compareAtCurrentTime: boolean;

  toasts: Toast[];
  dialog: Dialog;

  init: () => Promise<void>;
  refresh: () => Promise<void>;
  setView: (v: View) => void;
  set: (patch: Partial<State>) => void;
  saveSetting: (key: string, value: string) => void;
  select: (ids: string[], anchor?: string | null) => void;
  toast: (text: string, tone?: Toast["tone"], undoBatch?: string) => void;
  dismissToast: (id: number) => void;
  fail: (e: unknown) => void;
  play: (id: string, queue: string[]) => void;
  compare: (id: string) => void;
  step: (delta: 1 | -1) => void;
  reportBatch: (r: BatchReport, verb: string) => Promise<void>;
  undo: (batchId?: string) => Promise<void>;
  redo: () => Promise<void>;
  scan: (rootId: string) => Promise<void>;
  scanAll: () => Promise<void>;
}

let toastSeq = 1;
// Serialize writes to the same preference (e.g. dragging a slider). Keep the UI optimistic.
const pendingSettings = new Map<string, Promise<void>>();

export const useStore = create<State>((set, get) => ({
  ready: false,
  version: "",
  dataDir: "",
  statuses: [],
  settings: {},
  files: [],
  roots: [],
  artists: [],
  collections: [],
  batches: [],
  scans: {},
  audioAnalysis: null,

  view: "dashboard",
  preset: "audio",
  search: "",
  artistFilter: null,
  statusFilter: null,
  favouriteKind: "",
  folder: null,
  folderDeep: true,
  treeVersion: 0,
  sort: { key: "imported", dir: -1 },
  selection: new Set(),
  anchor: null,
  inspectorOpen: true,
  density: "comfortable",
  releaseTarget: null,
  uploadTarget: null,
  collectionId: null,
  videoContext: null,
  videoTarget: null,
  unsavedEditor: null,

  currentId: null,
  compareAtCurrentTime: false,
  queue: [],
  playing: false,

  toasts: [],
  dialog: null,

  init: async () => {
    const boot = await api.bootstrap();
    const s = boot.settings;
    set({
      version: boot.version,
      dataDir: boot.data_dir,
      statuses: boot.statuses,
      settings: s,
      density: (s["ui.density"] as Density) ?? "comfortable",
      inspectorOpen: s["ui.inspector"] !== "closed",
      view: s["ui.view"] === "folders" ? "library" : (s["ui.view"] as View) ?? "dashboard",
    });
    await get().refresh();
    const playable=new Set(get().files.filter(f=>!f.missing && !f.probe_error && f.kind==="audio").map(f=>f.id));
    let queue:string[]=[];
    try {
      const saved:unknown=JSON.parse(s["player.queue"]||"[]");
      if(Array.isArray(saved)) queue=[...new Set(saved.filter(id=>playable.has(id)))];
    } catch { /* Ignore invalid queues from imported settings. */ }
    const last=s["player.last"]??"";
    if(playable.has(last) && !queue.includes(last)) queue.unshift(last);
    if(queue.length)set({currentId:queue.includes(last)?last:queue[0],queue,playing:false});
    set({ ready: true });
  },

  refresh: async () => {
    try {
      const [files, roots, artists, batches, collections] = await Promise.all([api.listFiles(), api.listRoots(), api.listArtists(), api.listBatches(), api.listCollections()]);
      const live = new Set(files.map((f) => f.id));
      const selection = new Set([...get().selection].filter((id) => live.has(id)));
      const previous=get().queue;
      const playable=new Set(files.filter(f=>!f.missing && !f.probe_error && f.kind==="audio").map(f=>f.id));
      const remaining=previous.filter(id=>playable.has(id));
      const lost=get().currentId && !playable.has(get().currentId!);
      set({ files, roots, artists, batches, collections, selection,
        ...(remaining.length!==previous.length?{queue:remaining}:{}),
        ...(lost?{currentId:remaining[0]??null,playing:false}:{}),treeVersion: get().treeVersion + 1 });
    } catch (e) {
      get().fail(e);
    }
  },

  setView: (view) => {
    const current = get();
    if (current.view !== view && current.unsavedEditor === current.view) {
      const editor = current.unsavedEditor === "videos" ? "video" : "release";
      set({ dialog: {
        type: "confirm", title: `Discard unsaved ${editor} edits?`,
        message: `Save your ${editor} before leaving if you want to keep these edits.`,
        confirm: "Discard edits and leave",
        onSubmit: async () => {
          set({ unsavedEditor: null });
          get().setView(view);
        },
      } });
      return;
    }
    if (current.view !== view && view === "collections") {
      set({ selection: new Set(), anchor: null, search: "" });
    }
    set({ view });
    get().saveSetting("ui.view", view);
  },
  set: (patch) => set(patch),
  saveSetting: (key, value) => {
    set({ settings: { ...get().settings, [key]: value } });
    const write = (pendingSettings.get(key) ?? Promise.resolve())
      .then(() => api.setSetting(key, value))
      .catch((error) => get().fail(error))
      .finally(() => { if (pendingSettings.get(key) === write) pendingSettings.delete(key); });
    pendingSettings.set(key, write);
  },
  select: (ids, anchor) => set({ selection: new Set(ids), anchor: anchor === undefined ? (ids[ids.length - 1] ?? null) : anchor }),

  toast: (text, tone = "info", undoBatch) => {
    const id = toastSeq++;
    set({ toasts: [...get().toasts, { id, text, tone, undoBatch }] });
    window.setTimeout(() => get().dismissToast(id), tone === "error" ? 9000 : 6000);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  fail: (e) => get().toast(errText(e), "error"),

  play: (id, queue) => set({ currentId: id, queue, playing: true, compareAtCurrentTime: false }),
  compare: (id) => {
    const { currentId, files } = get();
    const previous = files.find((f) => f.id === currentId);
    const target = files.find((f) => f.id === id);
    set({ currentId: id, queue: [id], playing: true,
      compareAtCurrentTime: id !== currentId && !!previous?.track_id && previous.track_id === target?.track_id });
  },
  step: (delta) => {
    const { queue, currentId } = get();
    const i = currentId ? queue.indexOf(currentId) : -1;
    const next = queue[i + delta];
    if (next) set({ currentId: next, playing: true });
  },

  reportBatch: async (r, verb) => {
    await get().refresh();
    if (r.failed > 0) {
      const first = r.items.find((i) => i.status === "failed")?.error ?? "";
      get().toast(`${verb}: ${r.done} done, ${r.failed} not done. ${first}`, "error", r.done > 0 ? r.batch_id : undefined);
    } else {
      get().toast(`${verb}: ${plural(r.done, "item")}`, "ok", r.batch_id);
    }
  },

  undo: async (batchId) => {
    const target = batchId ?? get().batches.find((b) => b.status === "done" || b.status === "partial")?.id;
    if(!batchId)try{
      const field=await api.replayMetadata(false,get().batches.find(b=>b.id===target)?.created_at??0);
      if(field){await get().refresh();return get().toast("Undid "+field.replaceAll("_"," "),"ok");}
    }catch(e){get().fail(e);return;}
    if (!target) return get().toast("Nothing to undo");
    try {
      const r = await api.undoBatch(target);
      await get().refresh();
      const stuck = r.items.filter((i) => i.status === "done").length;
      get().toast(stuck ? `Undone, except ${plural(stuck, "item")} that could not be safely reverted (see History)` : "Undone", stuck ? "error" : "ok");
    } catch (e) {
      get().fail(e);
    }
  },

  redo: async () => {
    const target = [...get().batches].filter((b) => b.status === "undone").sort((a, b) => (b.undone_at ?? 0) - (a.undone_at ?? 0))[0];
    try {
      const field=await api.replayMetadata(true,target?.undone_at??0);
      if(field){await get().refresh();return get().toast("Redid "+field.replaceAll("_"," "),"ok");}
    }catch(e){get().fail(e);return;}
    if (!target) return get().toast("Nothing to redo");
    try {
      const r = await api.redoBatch(target.id);
      await get().reportBatch(r, "Redone");
    } catch (e) {
      get().fail(e);
    }
  },

  scan: async (rootId) => {
    try {
      await api.startScan(rootId);
      set({ scans: { ...get().scans, [rootId]: { root_id: rootId, phase: "walking", done: 0, total: 0, current: "" } } });
    } catch (e) {
      get().fail(e);
    }
  },
  scanAll: async () => {
    for (const r of get().roots) if (!get().scans[r.id]) await get().scan(r.id);
  },
}));

// ---------------------------------------------------------------- derived data

const recentCutoff = () => Date.now() - 7 * 86_400_000;

const sampleLike=(f:FileRow)=>f.kind==="audio" && !!f.duration_ms && f.duration_ms<30000 &&
  (f.duration_ms<2500 || /(?:^|[\\/_. -])(?:drum[- _]?kits?|samples?|one[- _]?shots?|kicks?|snares?|claps?|hats?|hi[- _]?hats?|loops?|percs?|808s?|fx|cymbals?)(?:$|[\\/_. -])/i.test(f.path));
export const presetTest: Record<Preset, (f: FileRow) => boolean> = {
  samples:sampleLike,
  songs:f=>f.kind==="audio"&&!sampleLike(f),
  all: () => true,
  favourites: (f) => f.favourite,
  audio: (f) => f.kind === "audio",
  inbox: (f) => f.kind === "audio" && !f.missing && !f.reviewed,
  release_ready: (f) => f.kind === "audio" && f.status === "release_ready",
  recent: (f) => f.kind === "audio" && f.imported_at >= recentCutoff(),
  unorganised: (f) => f.kind === "audio" && !f.missing && (!f.artist_id || !f.status),
  missing_meta: (f) => f.kind === "audio" && !f.missing && (!f.artist_id || !f.genre || f.bpm == null),
  duplicates: (f) => !f.missing && f.copies > 1,
  missing_files: (f) => f.missing,
  projects: (f) => f.kind === "project" || f.kind === "archive" || f.kind === "midi",
  artwork: (f) => f.kind === "artwork",
  other: (f) => f.kind === "video" || f.kind === "text",
};

export const presetLabel: Record<Preset, string> = {
  samples:"Likely samples", songs:"Songs without samples",
  all: "Everything",
  favourites: "Favourites",
  audio: "All tracks",
  inbox: "Inbox",
  release_ready: "Release ready",
  recent: "Imported this week",
  unorganised: "Unorganised",
  missing_meta: "Missing metadata",
  duplicates: "Exact duplicates",
  missing_files: "Missing files",
  projects: "Projects & MIDI",
  artwork: "Artwork",
  other: "Video & text",
};

const cmp = (a: string | number | null | undefined, b: string | number | null | undefined): number => {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // empty values always sort last
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
};

const sortValue: Record<SortKey, (f: FileRow) => string | number | null> = {
  title: (f) => f.title ?? f.filename,
  artist: (f) => f.artist ?? f.tag_artist,
  status: (f) => f.status,
  filename: (f) => f.filename,
  format: (f) => f.ext,
  duration: (f) => f.duration_ms,
  bpm: (f) => f.bpm,
  key: (f) => f.key,
  size: (f) => f.size,
  mtime: (f) => f.mtime,
  imported: (f) => f.imported_at,
  folder: (f) => f.dir,
};

export function playbackQueue(id:string) {
  const state=useStore.getState();
  if(state.view!=="library")return [id];
  const ids=visibleFiles(state).filter(f=>f.kind==="audio"&&!f.missing&&!f.probe_error).map(f=>f.id);
  return ids.includes(id)?ids:[id];
}

export function visibleFiles(s: Pick<State, "files" | "view" | "preset" | "search" | "artistFilter" | "statusFilter" | "folder" | "folderDeep" | "sort"> & Partial<Pick<State, "favouriteKind">>, sorted=true): FileRow[] {
  const match = matcher(s.search);
  const test = presetTest[s.preset];
  let rows = s.files.filter((f) => test(f) && (!s.artistFilter || f.artist_id === s.artistFilter) && (!s.statusFilter || f.status === s.statusFilter));
  if (s.preset === "favourites" && s.favouriteKind) rows = rows.filter((f) => f.kind === s.favouriteKind);
  const folder = s.view === "library" ? s.folder?.toLowerCase() : undefined;
  if (folder) {
    const prefix = folder.endsWith("\\") ? folder : `${folder}\\`;
    rows = rows.filter((file) => {
      const dir = file.dir.toLowerCase();
      return dir === folder || (s.folderDeep && dir.startsWith(prefix));
    });
  }
  rows = rows.filter(match);
  if(!sorted)return rows;
  const value = sortValue[s.sort.key];
  const dir = s.sort.dir;
  return rows.sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va == null || vb == null) return cmp(va, vb);
    return cmp(va, vb) * dir || cmp(a.filename, b.filename);
  });
}
