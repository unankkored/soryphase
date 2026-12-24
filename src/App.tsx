import {useAppearance} from "./components/Skins";
import {extra} from "./appearance";
import {SkinLayer} from "./components/Skins";
import {checkOnStart} from "./components/Updates";
import {SundayMix} from "./components/Companion";
import {restoreQueue} from "./renderQueue";
import {pendingCount,recipeKey} from "./recipes";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useMemo, useState } from "react";
import { api, type ScanFinished, type ScanProgress } from "./api";
import { chooseDestination, copyText, openLibraryFolder, renameFiles, reveal } from "./actions";
import { CommandPalette, RenameDialog, TransferDialog } from "./components/Dialogs";
import { PackBuilder } from "./components/PackBuilder";
import { SongDialog } from "./components/SongDialog";
import { Shortlist } from "./components/Shortlist";
import { CompareAudio } from "./components/CompareAudio";
import { DiscordShareDialog } from "./components/DiscordUpload";
import { AutopilotView } from "./components/AutopilotView";
import { ArtistsView } from "./components/ArtistsView";
import { ReleasesView } from "./components/ReleasesView";
import { CollectionsView } from "./components/CollectionsView";
import { VideosView } from "./components/VideosView";
import { HistoryView, RecoveryActions } from "./components/HistoryView";
import { playbackQueue } from "./store";
import { Inspector } from "./components/Inspector";
import { LibraryView } from "./components/LibraryView";
import { lastLibraryView, readLibrarySession, rememberLibrarySession, restoreLibraryView } from "./libraryViews";
import { Player } from "./components/Player";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { Dashboard } from "./components/Dashboard";
import { ReleaseFlowHost } from "./components/ReleaseFlow";
import { DriveDialog } from "./components/Drive";
import { IconProvider } from "./icons";
import { CalendarView } from "./components/CalendarView";
import { CollaboratorsView } from "./components/CollaboratorsView";
import { UploadsView } from "./components/UploadsView";
import { APP_NAME, baseName, plural } from "./format";
import { useStore, visibleFiles } from "./store";
import { shortcutFor, shortcutIds, shortcutKey } from "./shortcuts";
import { showsTrackRows, trackGroups } from "./trackLibrary";
import { ConfirmDialog, MenuHost, Modal, PromptDialog, Toasts, useResizable } from "./ui";

const st = () => useStore.getState();
const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

function onScanFinished(p: ScanFinished) {
  const s = st();
  const scans = { ...s.scans };
  delete scans[p.root_id];
  s.set({ scans });
  const rules=s.settings[recipeKey];
  const before=rules&&p.summary?.added?pendingCount(rules,s.files,s.collections):0;
  void s.refresh().then(()=>{
    if(!rules||!p.summary?.added||st().settings[recipeKey]!==rules)return;
    const after=pendingCount(rules,st().files,st().collections);
    if(after>before)st().toast("Autopilot · "+(after-before)+(after-before===1?" new recipe match":" new recipe matches")+" to review");
  });
  const name = baseName(s.roots.find((r) => r.id === p.root_id)?.path ?? "folder");
  if (p.error || !p.summary) return s.toast(`Could not scan ${name}: ${p.error ?? "unknown error"}`, "error");
  const m = p.summary;
  if (p.background && m.status === "done") return; // Routine watcher results are visible in Inbox and scan history.
  const parts = [
    m.added && `${m.added} new`,
    m.updated && `${m.updated} changed`,
    m.moved && `${m.moved} moved`,
    m.missing && `${m.missing} missing`,
    m.deferred && `${m.deferred} still exporting (will be picked up next scan)`,
    m.errors.length && `${m.errors.length} could not be read`,
  ].filter(Boolean);
  if (m.status === "cancelled") s.toast(`Scan of ${name} cancelled`);
  else if (parts.length) s.toast(`${name}: ${parts.join(" · ")}`, m.errors.length ? "error" : "ok");
  // A scan that found nothing new stays silent.
}

function useShortcuts() {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const s = st();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      // Keep browser-only actions inside the desktop app from navigating away or reloading.
      if (e.key === "F5" || (mod && ["r", "p", "g", "u", "j"].includes(k)) || e.key === "F3" || e.key === "F7") e.preventDefault();
      if (!s.dialog && document.querySelector("[data-app-dialog]")) return;
      if (document.querySelector(".studio-actions:popover-open")) return;
      const chord = shortcutKey(e);
      const action = chord && shortcutIds.find((id) => shortcutFor(s.settings, id) === chord);
      if (action === "palette") {
        if (s.dialog && s.dialog.type !== "palette") return;
        e.preventDefault();
        if (!e.repeat) s.set({ dialog: s.dialog ? null : { type: "palette" } });
        return;
      }
      if (s.dialog) return;
      if (action === "search") return (e.preventDefault(), document.getElementById("search")?.focus());
      if (typing(e.target)) return;
      if (e.key === "Escape") return s.select([]);
      if (!action && !(mod && k === "y" && shortcutFor(s.settings, "redo") === "Ctrl+Shift+Z")) return;
      e.preventDefault();
      const selected = s.view === "library" || s.view === "collections" ? [...s.selection] : [];
      switch (action) {
        case "library": return s.setView("library");
        case "autopilot": return s.setView("autopilot");
        case "releases": return s.setView("releases");
        case "videos": return s.setView("videos");
        case "history": return s.setView("history");
        case "folders": return openLibraryFolder(undefined, true);
        case "fullscreen": {
          if(e.repeat)return;
          const target=s.files.find(f=>f.id===s.currentId&&!f.missing)??s.files.find(f=>f.id===s.anchor&&f.kind==="audio"&&!f.missing);
          if(!target)return s.toast("Select a song or start playback first");
          if(target.id!==s.currentId)s.set({currentId:target.id,queue:playbackQueue(target.id),playing:false});
          return s.set({fullscreenPlayer:true});
        }
        case "play": {
          if(e.repeat)return;
          const f=s.files.find(f=>f.id===s.anchor && f.kind==="audio" && !f.missing);
          if(s.view==="library" && f && (!s.currentId || (!s.playing && f.id!==s.currentId))) {
            return s.play(f.id,playbackQueue(f.id));
          }
          return s.currentId && s.set({ playing: !s.playing });
        }
        case "rename": return renameFiles(selected);
        case "rescan": return void s.scanAll();
        case "undo": return void s.undo();
        case "redo": return void s.redo();
        case "move": return void chooseDestination(selected, false);
        case "inspector":
          s.set({ inspectorOpen: !s.inspectorOpen });
          return s.saveSetting("ui.inspector", s.inspectorOpen ? "closed" : "open");
        case "reveal": {
          const file = s.files.find((item) => item.id === selected[0]);
          if (file) reveal(file.path);
          return;
        }
        case "copyPath": {
          const paths = s.files.filter((file) => selected.length && s.selection.has(file.id)).map((file) => file.path);
          if (paths.length) void copyText(paths.join("\n"), paths.length > 1 ? "paths" : "path");
          return;
        }
        case "previous": return s.step(-1);
        case "next": return s.step(1);
        case "selectAll": {
          if (s.view === "collections") {
            const collection = s.collections.find((item) => item.id === s.collectionId) ?? s.collections[0];
            const members = new Set(collection?.track_ids);
            const files = s.files.filter((file) => file.track_id && members.has(file.track_id));
            const visible = visibleFiles({ ...s, view: "library", preset: "audio", files, folder: null, artistFilter: null, statusFilter: null });
            return s.select(trackGroups(visible, visible).map((track) => track.file.id));
          }
          if (s.view !== "library") return;
          const files = visibleFiles(s);
          const ids = showsTrackRows(s.preset, s.settings["ui.libraryLayout"])
            ? trackGroups(files, files).map((track) => track.file.id)
            : files.map((file) => file.id);
          return s.select(ids, s.anchor);
        }
        default: return void s.redo(); // Legacy Ctrl+Y when Redo keeps its default shortcut.
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
}

function Recovery() {
  const batches = useStore((s) => s.batches);
  const interrupted = useMemo(() => batches.filter((b) => b.status === "interrupted"), [batches]);
  const [dismissed, setDismissed] = useState(false);
  if (dismissed || interrupted.length === 0) return null;
  return (
    <Modal title="Unfinished work from last session" width={600} onClose={() => setDismissed(true)}>
      <div className="p-4">
        <div className="mb-3 text-dim">
          {APP_NAME} was closed while {interrupted.length === 1 ? "a file operation was" : "file operations were"} still running. Review the recorded steps before deciding how to continue.
        </div>
        {interrupted.map((b) => (
          <div key={b.id} className="mb-3 border border-line bg-raised p-3 last:mb-0">
            <div className="mb-0.5 font-semibold">{b.label}</div>
            <div className="num mb-2.5 text-dim">
              {b.done} of {plural(b.items, "step")} completed · {b.pending} not started
            </div>
            <RecoveryActions batch={b} />
          </div>
        ))}
        <div className="mt-3 text-faint">You can also decide later under History.</div>
      </div>
    </Modal>
  );
}

import {useNavigation} from "./workspaces";
import {isLightColour} from "./appearance";
export function App() {
  const ready = useStore((s) => s.ready);
  useNavigation(ready);
  const view = useStore((s) => s.view);
  const density = useStore((s) => s.density);
  const appearance=useAppearance();
  const theme=appearance.base;
  const palette=extra.find(p=>p.id===theme);
  const accent=appearance.accent||palette?.accent||"";
  const background=appearance.background||palette?.background||"";
  const dialog = useStore((s) => s.dialog);
  const corners = useStore(s=>s.settings["ui.corners"] || "studio");
  const typeface = useStore(s=>s.settings["ui.typeface"] || "default");
  const rail = useStore(s=>s.settings["ui.nav"]==="rail");
  const inspectorOpen = useStore((s) => s.inspectorOpen);
  const hasSelection = useStore((s) => s.selection.size > 0);
  const [fatal, setFatal] = useState("");
  const left = useResizable("vestige.sidebar", 212, 170, 340, "left");
  const right = useResizable("vestige.inspector", 310, 250, 520, "right");
  useShortcuts();

  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    if (/^#[a-f0-9]{6}$/i.test(accent)) root.style.setProperty("--color-accent", accent);
    else root.style.removeProperty("--color-accent");
    const active = getComputedStyle(root).getPropertyValue("--color-accent").trim();
    root.style.setProperty("--color-on-accent", isLightColour(active) ? "#000000" : "#ffffff");
  }, [theme, accent]);

  useEffect(() => {
    const root = document.documentElement;
    if (!/^#[a-f0-9]{6}$/i.test(background)) {
      delete root.dataset.background;
      root.style.removeProperty("--custom-background");
      return;
    }
    root.dataset.background = isLightColour(background) ? "light" : "dark";
    root.style.setProperty("--custom-background", background);
  }, [background]);

  useEffect(() => {
    const preventNavigation = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    window.addEventListener("dragover", preventNavigation);
    window.addEventListener("drop", preventNavigation);
    return () => {
      window.removeEventListener("dragover", preventNavigation);
      window.removeEventListener("drop", preventNavigation);
    };
  }, []);

  useEffect(() => {
    const unlisten = [
      listen<ScanProgress>("scan-progress", (e) => st().set({ scans: { ...st().scans, [e.payload.root_id]: e.payload } })),
      listen<ScanFinished>("scan-finished", (e) => onScanFinished(e.payload)),
      listen<boolean>("monitor-paused", (e) => st().set({
        settings: { ...st().settings, "monitor.paused": e.payload ? "on" : "off" },
      })),
      listen<{ done: number; total: number }>("audio-analysis-progress", (e) => {
        if (st().audioAnalysis) st().set({ audioAnalysis: e.payload });
      }),
      listen<string>("watch-error", (e) => { st().toast(e.payload, "error"); void st().refresh(); }),
    ];
    st()
      .init()
      .then(() => api.cacheLibraryArtwork().then(() => st().refresh()).catch((error) => st().fail(error)))
      .catch((e) => setFatal(String(e)));
    return () => unlisten.forEach((u) => void u.then((f) => f()));
  }, []);

  // Every hook runs before any early return: returning first changes the hook order and crashes React.
  useEffect(() => {
    if (!ready) return;
    restoreQueue();checkOnStart();
    const state = useStore.getState();
    const saved = readLibrarySession(state.settings[lastLibraryView]);
    if (state.view === "library" && saved) restoreLibraryView(saved.view, saved.fileId);
    return rememberLibrarySession();
  }, [ready]);

  if (fatal) return <div className="flex h-full items-center justify-center p-10 text-center text-[#d47878]">{APP_NAME} could not start: {fatal}</div>;
  if (!ready) return <div className="flex h-full items-center justify-center text-faint">Opening library…</div>;

  // The details panel appears once something is selected, instead of taking a quarter of the screen while empty.
  const showInspector = inspectorOpen && hasSelection && (view === "library" || view === "collections");

  return (
    <IconProvider>
    <div data-corners={corners} data-typeface={typeface} className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        <div className="shrink-0 border-r border-line" style={{ width: rail?56:left.width, maxWidth: showInspector ? "23vw" : "34vw" }}>
          <SundayMix/><Sidebar />
        </div>
        {!rail && left.handle}
        <div className="min-w-0 flex-1">
          {view === "dashboard" && <Dashboard />}
          {view === "library" && <LibraryView />}
          {view === "history" && <HistoryView />}
          {view === "settings" && <SettingsView />}
          {view === "autopilot" && <AutopilotView />}
          {view === "artists" && <ArtistsView />}
          {view === "releases" && <ReleasesView />}
          {view === "collections" && <CollectionsView />}
          {view === "videos" && <VideosView />}
          {view === "uploads" && <UploadsView />}
          {view === "calendar" && <CalendarView />}
          {view === "collaborators" && <CollaboratorsView />}
        </div>
        {showInspector && (
          <>
            {right.handle}
            <div className="shrink-0 border-l border-line" style={{ width: right.width, maxWidth: "34vw" }}>
              <Inspector />
            </div>
          </>
        )}
      </div>
      <SkinLayer />
      <Player />

      {dialog?.type === "rename" && <RenameDialog fileIds={dialog.fileIds} />}
      {dialog?.type === "transfer" && <TransferDialog fileIds={dialog.fileIds} destDir={dialog.destDir} copy={dialog.copy} />}
      {dialog?.type === "prompt" && <PromptDialog {...dialog} />}
      {dialog?.type === "confirm" && <ConfirmDialog {...dialog} />}
      {dialog?.type === "palette" && <CommandPalette />}
      {dialog?.type === "pack" && <PackBuilder files={dialog.files} clip={dialog.clip} />}
      {dialog?.type === "song" && <SongDialog file={dialog.file} page={dialog.page} />}
      {dialog?.type === "compare" && <CompareAudio files={dialog.files} onClose={() => useStore.getState().set({dialog:null})} />}
      {dialog?.type === "shortlist" && <Shortlist files={dialog.files} onClose={() => useStore.getState().set({dialog:null})} />}
      {dialog?.type === "discord" && <DiscordShareDialog file={dialog.file} />}
      <ReleaseFlowHost />
      <Recovery />
      <MenuHost />
      <DriveDialog/>
      <Toasts />
    </div>
    </IconProvider>
  );
}
