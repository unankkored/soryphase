import {ActionMenu} from "./ActionMenu";
import {LibraryDrop} from "./FileDrag";
import { useEffect, useMemo, useState } from "react";
import { api, type FileRow } from "../api";
import { openReleaseFlow } from "../releaseFlowStore";
import { addFolder, chooseDestination, fillBulkMetadata, openLibraryFolder, removeFromLibrary, renameFiles, setField, toggleFileFavourites } from "../actions";
import { fmtDuration, fmtSize, plural, statusLabel } from "../format";
import { presetLabel, useStore, visibleFiles } from "../store";
import { isReadableAudio, showsTrackRows, trackGroups } from "../trackLibrary";
import { LibraryTabs, newTab } from "../workspaces";
import { Repair } from "./SafetyTools";
import { FileTable } from "./FileTable";
import { TrackTable } from "./TrackTable";
import { ArtworkGallery } from "./ArtworkGallery";
import { AddToCollection } from "./CollectionsView";
import { SearchBox, useVisibleSelection } from "./SearchBox";
import { AudioAnalysisButton } from "./AudioAnalysisButton";
import { SelectVisible } from "./SelectVisible";
import { RatingSelect } from "./RatingSelect";
import { FolderTools } from "./FoldersView";
import { Shortlist } from "./Shortlist";
import {Ico} from "../icons";
import {TrackStats} from "./TrackStats";
import { SidebarSimpleIcon, ChartBarIcon, ShuffleIcon, ListChecksIcon, ArrowsClockwiseIcon, PushPinIcon } from "@phosphor-icons/react";
import { RecordDeck } from "./RecordDeck";
import { StatusBoard } from "./StatusBoard";
import { CoverGrid } from "./CoverGrid";
import { Modal } from "../ui";
import { captureLibraryView, readLibraryViews, restoreLibraryView, savedLibraryViews } from "../libraryViews";

export { SearchBox } from "./SearchBox";

export function useVisible(): FileRow[] {
  const files = useStore((s) => s.files);
  const view = useStore((s) => s.view);
  const preset = useStore((s) => s.preset);
  const search = useStore((s) => s.search);
  const artistFilter = useStore((s) => s.artistFilter);
  const statusFilter = useStore((s) => s.statusFilter);
  const favouriteKind = useStore((s) => s.favouriteKind);
  const folder = useStore((s) => s.folder);
  const folderDeep = useStore((s) => s.folderDeep);
  const sort = useStore((s) => s.sort);
  return useMemo(
    () => visibleFiles({ files, view, preset, search, artistFilter, statusFilter, folder, folderDeep, sort, favouriteKind }),
    [files, view, preset, search, artistFilter, statusFilter, folder, folderDeep, sort, favouriteKind],
  );
}

/** Appears when files are selected: the common bulk actions, one click away. */
export function BulkBar({ rows }: { rows: FileRow[] }) {
  const selection = useStore((s) => s.selection);
  const statuses = useStore((s) => s.statuses);
  const artists = useStore((s) => s.artists);
  const chosen = useMemo(() => rows.filter((r) => selection.has(r.id)), [rows, selection]);
  if (chosen.length < 2) return null;
  const ids = chosen.map((f) => f.id);
  const size = chosen.reduce((n, f) => n + f.size, 0);
  const length = chosen.reduce((n, f) => n + (f.duration_ms ?? 0), 0);
  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b border-line bg-accent-soft px-3 py-1">
      <span className="mr-2 text-ink">
        {plural(chosen.length, "file")} selected
        <span className="num ml-2 text-dim">
          {fmtSize(size)}
          {length > 0 && ` · ${fmtDuration(length)}`}
        </span>
      </span>
      <button className="btn" onClick={() => renameFiles(ids)}>
        Rename…
      </button>
      <button className="btn" onClick={() => void chooseDestination(ids, false)}>
        Move…
      </button>
      <button className="btn" onClick={() => void chooseDestination(ids, true)}>
        Copy…
      </button>
      {chosen.some((file) => file.kind === "audio" && !file.missing) && <button className="btn"
        title="Fill blank BPM and key values from embedded tags or explicit filename markers"
        onClick={() => void fillBulkMetadata(chosen)}>Fill BPM/key</button>}
      {chosen.some(isReadableAudio) && <button className="btn" onClick={()=>useStore.getState().set({dialog:{type:"pack",files:chosen.filter(isReadableAudio)}})}>Create pack</button>}
      {chosen.some(isReadableAudio) && <AudioAnalysisButton files={chosen} />}
      <button className="btn" onClick={() => void toggleFileFavourites(chosen)}>
        {chosen.every((file) => file.favourite) ? "Remove from favourites" : "Add to favourites"}
      </button>
      <RatingSelect files={chosen} bulk />
      <select className="field w-[130px]" value="" onChange={(e) => e.target.value && void setField(chosen, "status", e.target.value)}>
        <option value="">Set status…</option>
        {statuses.map((s) => (
          <option key={s} value={s}>
            {statusLabel(s)}
          </option>
        ))}
      </select>
      <select className="field w-[130px]" value="" onChange={(e) => e.target.value && void setField(chosen, "artist_id", e.target.value)}>
        <option value="">Set artist…</option>
        {artists.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
      <div className="flex-1" />
      <button className="btn btn-ghost" onClick={() => void removeFromLibrary(chosen)}>
        Remove from library
      </button>
      <button className="btn btn-ghost" onClick={() => useStore.getState().select([])}>
        Clear
      </button>
    </div>
  );
}

export function LibraryView() {
  const folder = useStore((s) => s.folder);
  const favouriteKind = useStore((s) => s.favouriteKind);
  const rows = useVisible();
  const preset = useStore((s) => s.preset);
  const artistFilter = useStore((s) => s.artistFilter);
  const statusFilter = useStore((s) => s.statusFilter);
  const statuses = useStore((s) => s.statuses);
  const artists = useStore((s) => s.artists);
  const roots = useStore((s) => s.roots);
  const allFiles=useStore(s=>s.files);
  const total = allFiles.length;
  const search = useStore((s) => s.search);
  useVisibleSelection(rows);
  const [statsOpen,setStatsOpen]=useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [shortlist, setShortlist] = useState<FileRow[] | null>(null);
  const selected = useStore((s) => s.selection);
  const inspector=useStore(s=>s.inspectorOpen);
  const minimalTools = useStore(s=>s.settings["ui.minimalTools"]!=="off");
  const layout = useStore((s) => s.settings["ui.libraryLayout"]);
  const artworkLayout = useStore((s) => s.settings["ui.artworkLayout"]);
  const savedViewsSetting = useStore((s) => s.settings[savedLibraryViews]);
  const savedViews = useMemo(() => readLibraryViews(savedViewsSetting), [savedViewsSetting]);
  const st = useStore.getState;
  const trackLayout = showsTrackRows(preset, layout);
  const trackPreset = showsTrackRows(preset);
  const pins=useStore(s=>Object.keys(s.settings).filter(k=>k.startsWith("pin.")&&s.settings[k]).join(","));
  const tracks = useMemo(() => {
    const pinned=new Set(pins.split(","));
    return trackGroups(rows,rows).sort((a,b)=>Number(pinned.has("pin."+b.id))-Number(pinned.has("pin."+a.id)));
  },[rows,pins]);
  const shown = rows;
  const selection = shown.filter((file) => selected.has(file.id));
  const selectedTrackIds = new Set(selection.flatMap((f) => f.track_id ?? []));
  const selectedTakes=new Map<string,FileRow>();
  for(const f of selection)if(f.track_id && (f.preferred||!selectedTakes.has(f.track_id)))selectedTakes.set(f.track_id,f);
  const releaseTracks = tracks.filter(t=>selectedTakes.has(t.id)).map(t=>selectedTakes.get(t.id)!);
  const reviewFiles = (selection.length ? trackGroups(selection, selection) : tracks).map(track => track.file).filter(isReadableAudio);
  const ready = preset === "release_ready";
  const artist = artists.find((a) => a.id === artistFilter);
  const duration = (trackLayout ? tracks.map((t) => t.file) : rows).reduce((n, f) => n + (f.duration_ms ?? 0), 0);
  const folderDeep=useStore(s=>s.folderDeep);
  const reviewCounts=useMemo(()=>{
    const count=(id:"inbox"|"release_ready"|"favourites")=>{
      const matches=visibleFiles({files:allFiles,view:"library",preset:id,folder,folderDeep,artistFilter,statusFilter,search,sort:st().sort,favouriteKind:""},false);
      return showsTrackRows(id,layout)?new Set(matches.map(f=>f.track_id??f.id)).size:matches.length;
    };
    return {inbox:count("inbox"),release_ready:count("release_ready"),favourites:count("favourites")};
  },[allFiles,folder,folderDeep,artistFilter,statusFilter,search,layout]);
  const hasFilters = Boolean(folder || search || artistFilter || statusFilter || favouriteKind);

  function clearFilters() {
    st().set({ folder: null, search: "", artistFilter: null, statusFilter: null, favouriteKind: "" });
    st().select([]);
  }

  function saveView() {
    const view = captureLibraryView();
    st().set({ dialog: {
      type: "prompt", title: "Save library view", label: "View name", initial: "", confirm: "Save view",
      onSubmit: async (value) => {
        const name = value.trim().slice(0, 80);
        if (!name) throw new Error("Enter a name for this view.");
        if (savedViews.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
          throw new Error("A view with that name already exists.");
        }
        st().saveSetting(savedLibraryViews, JSON.stringify([...savedViews, { name, view }]));
        st().toast(`Saved view “${name}”`, "ok");
      },
    } });
  }

  const empty =
    roots.length === 0 ? (
      <div>
        <div className="mb-1 text-[14px] text-ink">Your library is empty</div>
        <div className="mb-4 max-w-[360px]">Choose where you keep your exports, projects, or music. Soryphase indexes the files in place.</div>
        <button className="btn btn-primary" onClick={() => void addFolder()}>
          Add a music folder
        </button>
      </div>
    ) : hasFilters ? (
      <div>
        Nothing matches.{" "}
        <button className="text-silver underline" onClick={clearFilters}>
          Clear filters
        </button>
      </div>
    ) : total === 0 ? (
      "No supported files were found in your folders yet."
    ) : (
      preset === "artwork" ? <div className="studio-empty"><h2>Add cover art</h2><p>Drop an image onto a song or index a folder containing artwork.</p><button className="btn mt-3" onClick={() => void addFolder()}>Add folder</button></div> :
      ready ? "Mark a track Release ready to add it to this queue." : `Nothing under "${presetLabel[preset]}".`
    );

  const quickActions=<>
    {reviewFiles.length>0&&<>
      <button className="btn" title="Play a random selected or filtered song" onClick={()=>{
        const row=reviewFiles[Math.floor(Math.random()*reviewFiles.length)]!;
        st().play(row.id,reviewFiles.map(f=>f.id));
      }}><Ico icon={ShuffleIcon}/>Random</button>
      <button className="btn" title="Tempo, key and loudness for selected songs or current results" onClick={()=>setStatsOpen(true)}><Ico icon={ChartBarIcon}/>Track stats</button>
      <button className="btn" title="Keep picks from the selection or current results" onClick={()=>setShortlist(reviewFiles)}><Ico icon={ListChecksIcon}/>Start shortlist</button>
    </>}
    <SelectVisible ids={(trackLayout ? tracks.map(track=>track.file) : rows).map(file=>file.id)}/>
    {!folder&&<button className="btn" title="Rescan all folders (F5)" onClick={()=>void st().scanAll()} disabled={!roots.length}><Ico icon={ArrowsClockwiseIcon}/>Rescan</button>}
    <button className="btn btn-ghost" onClick={()=>st().saveSetting("ui.minimalTools",minimalTools?"off":"on")}><Ico icon={PushPinIcon}/>{minimalTools?"Pin actions":"Unpin actions"}</button>
  </>;
  return (
    <div className="flex h-full min-w-0 flex-col" data-library-drop>
      <LibraryDrop/>
      <LibraryTabs/>
      {statsOpen&&<TrackStats files={reviewFiles} selected={selection.length>0} close={()=>setStatsOpen(false)}/>}
      <div className="max-h-[54%] shrink-0 overflow-y-auto" data-library-tools>
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-line bg-panel px-3 py-2">
        {preset==="missing_files"&&<Repair/>}
        <div className="library-heading mr-1 min-w-0" title={artist?.name ?? presetLabel[preset]}>
          <span className="text-[13px] font-semibold text-ink">{artist ? artist.name : presetLabel[preset]}</span>
          <span className="num ml-2 text-dim">
            {trackLayout ? plural(tracks.length, "track") : plural(rows.length, "file")}
            {duration > 0 && ` · ${fmtDuration(duration)}`}
          </span>
        </div>
        <div className="flex-1" />
        <div className="flex gap-1" role="group" aria-label="Library review">
          {([["inbox","Inbox"],["release_ready","Ready"],["favourites","Favourites"]] as const).map(([id,label])=>
            <button key={id} className="btn view-toggle" data-count={preset===id?undefined:reviewCounts[id]} title={preset===id?"Show all tracks":presetLabel[id]} aria-pressed={preset===id}
              onClick={()=>{st().set({preset:preset===id?"audio":id,favouriteKind:""});st().select([]);}}>{preset===id?"All tracks":label}</button>)}
        </div>
        {trackPreset && <div className="layout-switch" role="group" aria-label="Library layout">
          <button className="btn view-toggle" aria-pressed={trackLayout&&layout!=="covers"&&layout!=="deck"&&layout!=="board"} onClick={() => st().saveSetting("ui.libraryLayout", "tracks")}>Tracks</button>
          <button className="btn view-toggle" aria-pressed={layout==="covers"} onClick={()=>st().saveSetting("ui.libraryLayout","covers")}>Covers</button>
          <button className="btn view-toggle" aria-pressed={layout==="deck"} title="Browse sleeves and audition the filtered tracklist" onClick={()=>st().saveSetting("ui.libraryLayout","deck")}>Deck</button>
          <button className="btn view-toggle" aria-pressed={layout==="board"} title="Organise songs by status" onClick={()=>st().saveSetting("ui.libraryLayout","board")}>Board</button>
          <button className="btn view-toggle" aria-pressed={!trackLayout} onClick={() => st().saveSetting("ui.libraryLayout", "files")}>Files</button>
        </div>}
        {preset === "artwork" && <div className="flex gap-1" role="group" aria-label="Artwork layout">
          <button className="btn" aria-pressed={artworkLayout !== "files"} onClick={() => st().saveSetting("ui.artworkLayout", "gallery")}>Gallery</button>
          <button className="btn" aria-pressed={artworkLayout === "files"} onClick={() => st().saveSetting("ui.artworkLayout", "files")}>Details</button>
        </div>}
        <button className="btn" title="Duplicate library tab (Ctrl+T)" aria-label="New library tab" onClick={()=>newTab()}>+</button>
        <button className="btn btn-ghost" title={inspector?"Hide details when selecting":"Show details when selecting"} aria-pressed={inspector} aria-label="Toggle inspector" onClick={()=>{
          st().set({inspectorOpen:!inspector});st().saveSetting("ui.inspector",inspector?"closed":"open");
        }}><SidebarSimpleIcon className={inspector?"rotate-180 text-accent":"rotate-180"} size={17}/></button>
        <button className="btn" aria-label="Saved library views" title="Save or reopen filters and layouts" onClick={() => setViewsOpen(true)}>Views</button>
        {viewsOpen && <Modal title="Smart views" width={565} onClose={() => setViewsOpen(false)}
          footer={<button className="btn btn-primary" onClick={() => { setViewsOpen(false); saveView(); }}>Save current view…</button>}>
          <div className="space-y-4 p-4">
            <p className="text-dim">Save a search with its folder, filters and layout. New matches appear automatically. Collections stay handpicked.</p>
            <div>
              <h2 className="label mb-2">Current view</h2>
              <div className="break-all">{[presetLabel[preset], folder, artist?.name, statusLabel(statusFilter), favouriteKind, search].filter(Boolean).join(" · ")}</div>
            </div>
            {savedViews.length > 0 && <div>
              <h2 className="label mb-1">Saved views</h2>
              {savedViews.map(({ name, view }) => <div key={name} className="flex items-center gap-1 border-b border-line py-1">
                <button className="btn min-w-0 flex-1 text-left" title={view.search || name} onClick={() => {
                  setViewsOpen(false);
                  restoreLibraryView(view);
                }}><span className="truncate">{name}</span></button>
                <button className="btn btn-ghost" aria-label={`Remove saved view ${name}`} onClick={() => {
                  setViewsOpen(false);
                  st().set({ dialog: { type: "confirm", title: "Remove saved view", confirm: "Remove view",
                    message: `Remove “${name}”? All files stay in the library.`,
                    onSubmit: async () => st().saveSetting(savedLibraryViews, JSON.stringify(savedViews.filter(entry => entry.name !== name))),
                  } });
                }}>Remove</button>
              </div>)}
            </div>}
            <div>
              <h2 className="label mb-2">Explore all tracks</h2>
              <div className="grid grid-cols-2 gap-2">
                {[
                  ["Unfinished · 30 days since edit", "is:unfinished age:30+"],
                  ["Favourites rated 4 or 5", "is:favourite rating:4+"],
                  ["Missing cover", "missing:cover"],
                  ["Multiple exports", "versions:2+"],
                  ["No linked project", "missing:project"],
                  ["Clips up to 30 seconds", "duration:0-30"],
                ].map(([name, query]) => <button key={query} className="btn h-auto flex-col items-start gap-0 py-2" onClick={() => {
                  st().select([]);
                  st().set({ preset: "audio", search: query, folder: null, artistFilter: null, statusFilter: null, favouriteKind: "" });
                  setViewsOpen(false);
                }}>{name}<span className="num text-dim">{query}</span></button>)}
              </div>
              <p className="mt-3 text-dim">Combine terms in search, for example <code className="select-text text-ink">bpm:120-140 key:F#m tag:"late night"</code>. Age uses the file’s last modification date. Duration is in seconds.</p>
            </div>
          </div>
        </Modal>}
        {minimalTools?<ActionMenu label="Actions">{quickActions}</ActionMenu>:<div className="library-quick">{quickActions}</div>}
        {shortlist && <Shortlist files={shortlist} onClose={() => setShortlist(null)} />}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-2" aria-label="Library filters" role="group">
        <SearchBox />
        <select className="field w-[156px]" aria-label="Library folder" value={folder ?? ""} onChange={(event) => {
          if (event.target.value) openLibraryFolder(event.target.value);
          else { st().set({ folder: null }); st().select([]); }
        }}>
          <option value="">All folders</option>
          {roots.map((root) => <option key={root.id} value={root.path}>{root.path.split(/[\\/]/).filter(Boolean).at(-1) ?? root.path}</option>)}
          {folder && !roots.some((root) => root.path === folder) && <option value={folder}>{folder.split(/[\\/]/).at(-1)}</option>}
        </select>
        <select className="field w-[130px]" aria-label="Filter by artist" value={artistFilter ?? ""} onChange={(e) => st().set({ artistFilter: e.target.value || null })}>
          <option value="">All artists</option>
          {artists.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select className="field w-[140px]" aria-label="Filter by status" value={statusFilter ?? ""} onChange={(e) => st().set({ statusFilter: e.target.value || null })}>
          <option value="">Any status</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </select>
        {preset === "favourites" && <select className="field w-[138px]" aria-label="Favourite file type"
          value={favouriteKind} onChange={(event) => {
            st().set({ favouriteKind: event.target.value as FileRow["kind"] | "" });
            st().select([]);
          }}>
          <option value="">All file types</option>
          <option value="audio">Audio</option><option value="artwork">Artwork</option>
          <option value="project">Projects</option><option value="archive">Archives</option>
          <option value="midi">MIDI</option><option value="video">Video</option><option value="text">Text</option>
        </select>}
        {hasFilters && <button className="btn" onClick={clearFilters}>Clear filters</button>}
      </div>
      <FolderTools />
      <VersionHint />
      </div>
      {preset === "artwork" && artworkLayout !== "files" ? <ArtworkGallery files={rows} empty={empty} /> :
        trackLayout && layout==="board" ? <StatusBoard tracks={tracks} empty={empty}/> :
        trackLayout && layout==="deck" ? <RecordDeck tracks={tracks} empty={empty}/> : trackLayout && layout==="covers" ? <CoverGrid tracks={tracks} empty={empty} /> : trackLayout ? <TrackTable tracks={tracks} empty={empty} ready={ready} /> : <FileTable rows={rows} empty={empty} />}
      <div className="max-h-[24%] shrink-0 overflow-y-auto empty:hidden border-t border-line">
      {releaseTracks.length > 0 && <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-1.5">
        <span className="mr-auto text-dim">{plural(releaseTracks.length, "track")} selected</span>
        {!ready && <button className="btn" onClick={() => void setField(releaseTracks, "status", "release_ready")}>Mark release ready</button>}
        <button className="btn btn-primary" disabled={!releaseTracks.every(isReadableAudio)}
          onClick={() => openReleaseFlow(releaseTracks.map(f=>f.track_id!),releaseTracks.map(f=>f.id))}>
          {releaseTracks.length > 1 ? `Release ${releaseTracks.length} songs` : "Release"}
        </button>
        <AddToCollection trackIds={[...selectedTrackIds]} />
      </div>}
      <BulkBar rows={shown} />
      </div>
    </div>
  );
}

/** One line when Autopilot sees files that look like versions of the same song. Read-only until the user acts. */
function VersionHint() {
  const files = useStore((s) => s.files);
  const [matches,setMatches]=useState<string[]>([]);
  const groups=matches.length;
  const signature=matches.join("|");
  const dismissed = useStore((s) => s.settings["ui.versionHint"] === signature);
  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      api.analyseLibrary()
        .then((plan) => { if (alive) setMatches(plan.suggestions.flatMap(s=>s.kind==="group_versions"?[s.id+":"+s.file_ids.join(",")]:[])); })
        .catch(() => undefined);
    }, 400);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [files]);
  if (!groups || dismissed) return null;
  return <div className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-2" style={{ background: "color-mix(in srgb, var(--color-ok) 9%, var(--color-panel))" }}>
    <span className="size-2 shrink-0 rounded-full" style={{ background: "var(--color-ok)" }} aria-hidden="true" />
    <span className="mr-auto">{groups === 1 ? "Some files look like versions of the same song." : `${groups} songs have files that look like versions of each other.`} Grouping keeps every file where it is.</span>
    <button className="btn btn-primary" onClick={() => useStore.getState().setView("autopilot")}>Review and group</button>
    <button className="btn btn-ghost" onClick={() => useStore.getState().saveSetting("ui.versionHint", signature)}>Not now</button>
  </div>;
}
