import { openReleaseFlow } from "./releaseFlowStore";
import { open } from "@tauri-apps/plugin-dialog";
import { api, type FileRow, type TrackField } from "./api";
import { plural, statusLabel } from "./format";
import { useStore, visibleFiles, type VideoContext } from "./store";
import type { MenuItem } from "./ui";

const st = () => useStore.getState();

const trackIds = (files: FileRow[]): string[] => [...new Set(files.map((f) => f.track_id).filter((t): t is string => !!t))];

export async function analyseAudioMetadata(files: FileRow[], field?: "bpm" | "key") {
  const ids = files.filter((file) => file.kind === "audio" && !file.missing && file.track_id).map((file) => file.id);
  if (st().audioAnalysis || !ids.length) return;
  st().set({ audioAnalysis: { done: 0, total: 0 } });
  try {
    const report = await api.analyseAudioMetadata(ids, field);
    await st().refresh();
    const parts = [
      field ? (report[field] ? `${field === "bpm" ? "BPM" : "Key"} estimate saved` : "No new estimate saved") : `Added ${report.bpm} BPM and ${report.key} key estimates`,
      report.uncertain > 0 && (field ? "The audio estimate was inconclusive" : `${plural(report.uncertain, "uncertain field")} left blank`),
      report.skipped > 0 && `${report.skipped} skipped`,
      report.failed > 0 && `${report.failed} failed. ${report.failures.join(" · ")}`,
    ];
    st().toast(parts.filter(Boolean).join(" · "), report.failed ? "error" : report.bpm || report.key ? "ok" : "info");
  } catch (error) {
    await st().refresh().catch(() => {});
    st().fail(error);
  } finally {
    st().set({ audioAnalysis: null });
  }
}

export async function fillBulkMetadata(files: FileRow[]) {
  const ids = files.filter((file) => file.kind === "audio" && !file.missing).map((file) => file.id);
  if (!ids.length) return;
  try {
    const result = await api.fillBulkMetadata(ids);
    await st().refresh();
    st().toast(result.tracks ? `Filled ${result.bpm} BPM and ${result.key} key values across ${plural(result.tracks, "track")}`
      : "No blank fields with matching tags or filename markers", result.tracks ? "ok" : "info");
  } catch (error) {
    st().fail(error);
  }
}

export function openVideos(context: VideoContext | null = null, projectId: string | null = null) {
  st().set({ videoContext: context, videoTarget: projectId, playing: false });
  st().setView("videos");
}

export function openUploads(projectId?: string, path?: string) {
  st().set({ uploadTarget: projectId && path ? { projectId, path } : null, playing: false });
  st().setView("uploads");
}

export function openRelease(id: string) {
  st().set({ releaseTarget: id });
  st().setView("releases");
}

export function openFileVideos(file: FileRow, intent?: VideoContext["intent"], clip?: { start: number; length: number }) {
  const source = { kind: "indexed", id: file.id } as const;
  openVideos({
    name: file.final_title ?? file.title ?? file.filename,
    intent,
    links: { file_id: file.id, track_id: file.track_id },
    audio: file.kind === "audio" ? source : undefined,
    visual: file.kind === "artwork" || file.kind === "video" ? source
      : file.cover_file_id ? { kind: "indexed", id: file.cover_file_id } : undefined,
    start: clip?.start,
    duration: clip?.length ?? (file.duration_ms ? (intent === "youtube" ? file.duration_ms / 1000 : Math.min(30, file.duration_ms / 1000)) : undefined),
  });
}

export async function addFolder() {
  const picked = await open({ directory: true, multiple: false, title: "Add a music folder to the library" });
  if (typeof picked !== "string") return;
  const isDrive = /^[A-Za-z]:\\?$/.test(picked);
  if (isDrive && !window.confirm(`${picked} is an entire drive.\n\nScanning it can take a long time and will index every audio file on it. Scan the whole drive?`)) return;
  try {
    const id = await api.addRoot(picked, true, isDrive);
    await st().refresh();
    openLibraryFolder(picked, true);
    await st().scan(id);
  } catch (e) {
    st().fail(e);
  }
}

export function openLibraryFolder(path?: string, showAll = false) {
  const state = st();
  const folder = path ?? state.folder ?? state.roots[0]?.path;
  if (!folder) {
    void addFolder();
    return;
  }
  if (showAll || state.view !== "library") {
    state.set({ preset: "all", artistFilter: null, statusFilter: null, search: "", favouriteKind: "" });
  }
  state.set({ folder });
  state.select([]);
  if (state.view !== "library") state.setView("library");
}

export async function chooseDestination(fileIds: string[], copy: boolean) {
  if (fileIds.length === 0) return;
  const picked = await open({ directory: true, multiple: false, title: copy ? "Copy to folder" : "Move to folder" });
  if (typeof picked === "string") st().set({ dialog: { type: "transfer", fileIds, destDir: picked, copy } });
}

export function renameFiles(fileIds: string[]) {
  if (fileIds.length === 0) return;
  // Numbering in a batch rename follows what the user sees: the current sort order.
  const order = new Map(visibleFiles(st()).map((f, i) => [f.id, i]));
  const sorted = [...fileIds].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9));
  st().set({ dialog: { type: "rename", fileIds: sorted } });
}

export async function setField(files: FileRow[], field: TrackField, value: string | number | null) {
  const ids = trackIds(files);
  if (ids.length === 0) return;
  try {
    await api.updateTracks(ids, field, value);
    await st().refresh();
  } catch (e) {
    st().fail(e);
  }
}

export async function addTag(files: FileRow[], name: string) {
  const ids = trackIds(files);
  if (ids.length === 0 || !name.trim()) return;
  try {
    await api.addTag(ids, name);
    await st().refresh();
  } catch (e) {
    st().fail(e);
  }
}

export async function removeTag(files: FileRow[], name: string) {
  try {
    await api.removeTag(trackIds(files), name);
    await st().refresh();
  } catch (e) {
    st().fail(e);
  }
}

export async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    st().toast(`Copied ${what}`);
  } catch (e) {
    st().fail(e);
  }
}

export function removeFromLibrary(files: FileRow[]) {
  if (files.length === 0) return;
  st().set({ dialog: {
    type: "confirm",
    title: "Remove from library",
    message: `Remove ${plural(files.length, "file")} from the library? Files stay on disk and can be indexed again on a rescan.`,
    confirm: "Remove entries",
    onSubmit: async () => {
      await api.removeFromLibrary(files.map((f) => f.id));
      await st().refresh();
      st().toast(`Removed ${plural(files.length, "file")} from the library`);
    },
  } });
}

export function newArtist(then?: (id: string) => void) {
  st().set({
    dialog: {
      type: "prompt",
      title: "New artist",
      label: "Artist name",
      initial: "",
      confirm: "Create",
      onSubmit: async (name) => {
        const id = await api.createArtist(name);
        await st().refresh();
        then?.(id);
      },
    },
  });
}

export function reveal(path: string) {
  api.reveal(path).catch((e) => st().fail(e));
}

/** Right-click menu for a selection of files. `queue` is the visible order, used for playback. */
export async function toggleFileFavourites(files: FileRow[]) {
  try {
    await api.favouriteFiles(files.map((file) => file.id), files.some((file) => !file.favourite));
    await st().refresh();
  } catch (error) {
    st().fail(error);
  }
}

export function fileMenu(files: FileRow[], queue: string[]): MenuItem[] {
  const s = st();
  const first = files[0];
  if (!first) return [];
  const ids = files.map((f) => f.id);
  const many = files.length > 1;
  const hasTracks = files.some((f) => f.track_id);
  const items: MenuItem[] = [];
  if (first.kind === "audio") items.push({ label: "Play", hint: "Enter", disabled: first.missing, run: () => s.play(first.id, queue) });
  const audio = files.filter(f => f.kind === "audio" && !f.missing && f.track_id);
  const next=audio.filter(f=>!f.probe_error && f.id!==s.currentId).map(f=>f.id);
  if(next.length) items.push({label:"Play next",run:()=>{
    const {currentId,queue}=st();
    const chosen=new Set(next);
    const rest=queue.filter(id=>!chosen.has(id));
    rest.splice(currentId?rest.indexOf(currentId)+1:0,0,...chosen);
    s.set({currentId:currentId??rest[0],queue:rest});
  }});
  if (!many && first.kind === "audio" && first.track_id) {
    const project = s.files.find(f => f.id === first.project_file_id && !f.missing);
    const versions = [first,...s.files.filter(f=>f.track_id===first.track_id && f.id!==first.id)].filter(f=>!f.missing && f.kind==="audio");
    items.push(
      { label: "Open fullscreen player", disabled:first.missing, run:()=>{
        if(st().currentId!==first.id)s.set({currentId:first.id,queue:queue.includes(first.id)?queue:[first.id],playing:false});
        s.set({fullscreenPlayer:true});
      }},
      { label: "Player & timestamp notes…", disabled: first.missing, run: () => {
        if (st().currentId !== first.id) s.set({currentId:first.id,queue:queue.includes(first.id)?queue:[first.id],playing:false});
        s.set({playerOpen:true});
      }},
      { label: s.settings["pin."+first.track_id] === "1" ? "Unpin song" : "Pin song", run: () => s.saveSetting("pin."+first.track_id, s.settings["pin."+first.track_id] === "1" ? "" : "1") },
      { label: "Lyrics & FL Studio…", run: () => s.set({dialog:{type:"song",file:first,page:"lyrics"}}) },
      { label: "Manage artwork…", run: () => s.set({dialog:{type:"song",file:first,page:"art"}}) },
      { label: "Song workspace…", run: () => s.set({dialog:{type:"song",file:first,page:"history"}}) },
    );
    if (project) items.push({label:"Open FL Studio project",run:()=>void api.openFlProject(project.id).catch(s.fail)});
    if (versions.length>1) items.push({label:"Compare versions…",run:()=>s.set({dialog:{type:"compare",files:versions}})});
    if (!first.missing) items.push(
      {label:"Create visualiser…",run:()=>openFileVideos(first,"visual")},
      {label:"Prepare YouTube upload…",run:()=>openFileVideos(first,"youtube")},
      {label:"Share to Discord…",run:()=>s.set({dialog:{type:"discord",file:first}})}
    );
  }
  if (audio.length) items.push(
    {label:"Beat pack & audio export…",run:()=>s.set({dialog:{type:"pack",files:audio}})},
    {label:"Review in shortlist…",run:()=>s.set({dialog:{type:"shortlist",files:audio}})}
  );
  if (!many && first.kind==="video" && !first.missing) items.push({label:"Extract audio…",run:()=>s.set({dialog:{type:"pack",files:[first]}})});
  if (hasTracks) {
    const trackIds = [...new Set(files.flatMap((file) => (file.kind === "audio" && file.track_id ? [file.track_id] : [])))];
    if (trackIds.length) items.push({ label: trackIds.length > 1 ? `Release ${trackIds.length} songs…` : "Release…", run: () => openReleaseFlow(trackIds) });
  }
  items.push(
    { label: files.every((file) => file.favourite) ? "Remove from favourites" : "Add to favourites", run: () => void toggleFileFavourites(files) },
    { label: many ? `Rename ${files.length} files…` : "Rename…", hint: "F2", run: () => renameFiles(ids) },
    { label: "Move to folder…", hint: "Ctrl+M", run: () => void chooseDestination(ids, false) },
    { label: "Copy to folder…", run: () => void chooseDestination(ids, true) },
    "sep",
  );
  if (hasTracks) {
    items.push({ heading: "Set status" });
    for (const status of ["demo", "wip", "mix", "master", "final", "release_ready", "archived"]) {
      items.push({ label: statusLabel(status), run: () => void setField(files, "status", status) });
    }
    items.push({ heading: "Set artist" });
    for (const a of s.artists) items.push({ label: a.name, run: () => void setField(files, "artist_id", a.id) });
    items.push({ label: "New artist…", run: () => newArtist((id) => void setField(files, "artist_id", id)) }, "sep");
  }
  items.push(
    { label: "Reveal in Explorer", hint: "Ctrl+E", disabled: first.missing, run: () => reveal(first.path) },
    { label: many ? "Copy paths" : "Copy path", hint: "Ctrl+Shift+C", run: () => void copyText(files.map((f) => f.path).join("\n"), many ? "paths" : "path") },
    { label: many ? "Copy file names" : "Copy file name", run: () => void copyText(files.map((f) => f.filename).join("\n"), many ? "file names" : "file name") },
    "sep",
    { label: "Remove from library (keeps files)", danger: true, run: () => void removeFromLibrary(files) },
  );
  return items;
}
