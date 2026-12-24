import {JobsButton} from "./BatchVideo";
import {internalFiles} from "./FileDrag";
import { readLibraryViews, restoreLibraryView, savedLibraryViews } from "../libraryViews";
import { newTab } from "../workspaces";
import { useMemo, useState } from "react";
import {createPortal} from "react-dom";
import { api } from "../api";
import { addFolder, newArtist, openLibraryFolder, openVideos } from "../actions";
import { APP_NAME } from "../format";
import { presetLabel, presetTest, useStore, type Preset, type View } from "../store";
import { showsTrackRows } from "../trackLibrary";
import appIcon from "../../src-tauri/icons/32x32.png";
import { LibraryFolderTree } from "./FoldersView";
import { formatShortcut, shortcutFor, type Shortcut } from "../shortcuts";
import {
  MagnifyingGlassIcon, SidebarSimpleIcon, CalendarBlankIcon, ClockCounterClockwiseIcon, ClockIcon, CopyIcon, DotsThreeIcon, FileIcon, FilmStripIcon, FolderOpenIcon, GearSixIcon,
  HouseIcon, ImageIcon, MagicWandIcon, MicrophoneStageIcon, MusicNotesIcon, QuestionIcon, RocketLaunchIcon, StackIcon, StarIcon, TagIcon,
  TrayIcon, UploadSimpleIcon, UserIcon, UsersThreeIcon, VinylRecordIcon, WarningCircleIcon, type Icon,
} from "@phosphor-icons/react";
import { Ico } from "../icons";

type Entry = { view: View; label: string; icon: Icon; shortcut?: Shortcut } | { preset: Preset };

// The four places people go every day. Everything else is one fold away.
const MAIN: Entry[] = [
  { view: "dashboard", label: "Home", icon: HouseIcon },
  { view: "library", label: "Library", icon: MusicNotesIcon, shortcut: "library" },
  { view: "releases", label: "Releases", icon: VinylRecordIcon, shortcut: "releases" },
  { view: "videos", label: "Videos", icon: FilmStripIcon, shortcut: "videos" },
];
const PLAN: Entry[] = [
  { preset: "release_ready" },
  { view: "calendar", label: "Calendar", icon: CalendarBlankIcon },
  { view: "uploads", label: "YouTube uploads", icon: UploadSimpleIcon },
  { view: "collaborators", label: "Collaborators", icon: UsersThreeIcon },
];
const ORGANISE: Entry[] = [
  { view: "autopilot", label: "Autopilot", icon: MagicWandIcon, shortcut: "autopilot" },
  { view: "collections", label: "Collections", icon: StackIcon },
  { preset: "artwork" },
  { view: "artists", label: "Artist profiles", icon: MicrophoneStageIcon },
];
// Housekeeping lives at the bottom, always visible but out of the way.
const FOOTER: Entry[] = [
  { view: "history", label: "History", icon: ClockCounterClockwiseIcon, shortcut: "history" },
  { view: "settings", label: "Settings", icon: GearSixIcon },
];
const PRESET_ICONS: Partial<Record<Preset, Icon>> = {
  songs:MusicNotesIcon, samples:VinylRecordIcon, release_ready: RocketLaunchIcon, artwork: ImageIcon, inbox: TrayIcon, favourites: StarIcon, recent: ClockIcon, unorganised: QuestionIcon,
  missing_meta: TagIcon, duplicates: CopyIcon, missing_files: WarningCircleIcon, projects: FileIcon, other: DotsThreeIcon, all: FolderOpenIcon,
};
const FILTERS: Preset[] = ["inbox", "favourites", "recent", "unorganised", "missing_meta", "duplicates", "missing_files", "songs", "samples", "projects", "other", "all"];
const PRESETS: Preset[] = ["inbox", "release_ready", "artwork", "audio", ...FILTERS];

function Row(props: { tab?:Preset; active: boolean; label: string; icon?: Icon; count?: number; hint?: string; alert?: boolean; strong?: boolean; onClick: () => void }) {
  const rail=useStore(s=>s.settings["ui.nav"]==="rail");
  return (
    <button
      title={rail?undefined:props.label} aria-label={props.label} aria-current={props.active?"page":undefined}
      onAuxClick={e=>{if(e.button===1 && props.tab)newTab(props.tab);}}
      onClick={props.onClick}
      className={`mx-2 flex w-[calc(100%-16px)] items-center justify-between gap-2 rounded-md px-2.5 text-left ${props.strong ? "h-[32px] text-[13.5px]" : "h-[27px]"} ${
        props.active ? "bg-raised font-medium text-ink" : "text-dim hover:bg-hover hover:text-ink"
      }`}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        {props.icon && rail ? <props.icon size={19}/> : props.icon && <Ico icon={props.icon} size={props.strong ? 17 : 15} className={props.active ? "text-accent" : ""} />}
        <span className="truncate">{props.label}</span>
      </span>
      {props.count !== undefined ? (
        <span className={`num text-[10.5px] ${props.alert && props.count > 0 ? "rounded-full bg-accent px-1.5 text-[var(--color-on-accent)]" : "text-faint"}`}>{props.count}</span>
      ) : (
        props.hint && <span className="num text-[10px] text-faint">{props.hint}</span>
      )}
    </button>
  );
}

/** A sidebar section that can be folded away; the choice is remembered. */
function Fold(props: { id: string; title: string; open?: boolean; action?: React.ReactNode; children: React.ReactNode }) {
  const saved = useStore((s) => s.settings[`ui.sidebar.${props.id}`]);
  const open = saved ? saved === "open" : props.open ?? true;
  return <div className="mt-3">
    <div className="flex items-center justify-between pl-4 pr-3">
      <button className="label flex items-center gap-1.5 py-1 hover:text-ink" aria-expanded={open} data-fold={props.id}
        onClick={() => useStore.getState().saveSetting(`ui.sidebar.${props.id}`, open ? "closed" : "open")}>
        <span className="inline-block w-2 text-[8px]">{open ? "▼" : "▶"}</span>{props.title}
      </button>
      {props.action}
    </div>
    {open && props.children}
  </div>;
}

function CompactSidebar({children}:{children:React.ReactNode}){
  const [tip,setTip]=useState<{label:string;left:number;top:number}|null>(null);
  const clear=()=>setTip(null);
  function show(target:EventTarget){
    const button=target instanceof Element ? target.closest("button[aria-label]") : null;
    if(!button)return clear();
    const rect=button.getBoundingClientRect();
    setTip({label:button.getAttribute("aria-label")!,left:rect.right+12,top:rect.top+rect.height/2});
  }
  return <nav className="nav-rail flex h-full flex-col items-center overflow-auto bg-panel py-2" aria-label="Compact sidebar"
    onPointerOver={e=>show(e.target)} onPointerLeave={clear} onScroll={clear} onPointerDown={clear}
    onFocus={e=>{if(e.target.matches(":focus-visible"))show(e.target);}} onBlur={clear}>
    {children}
    {tip&&createPortal(<div role="tooltip" className="rail-label" style={{top:tip.top,left:tip.left}}>{tip.label}</div>,document.body)}
  </nav>;
}

export function Sidebar() {
  const [dropList,setDropList]=useState("");
  const collections=useStore(s=>s.collections);
  const settings = useStore((s) => s.settings);
  const view = useStore((s) => s.view);
  const preset = useStore((s) => s.preset);
  const artistFilter = useStore((s) => s.artistFilter);
  const files = useStore((s) => s.files);
  const artists = useStore((s) => s.artists);
  const interrupted = useStore((s) => s.batches.filter((b) => b.status === "interrupted").length);

  const st = useStore.getState;

  const counts = useMemo(() => {
    const out = {} as Record<Preset, number>;
    for (const p of PRESETS) {
      const matching = files.filter(presetTest[p]);
      out[p] = showsTrackRows(p) ? new Set(matching.map((f) => f.track_id ?? f.id)).size : matching.length;
    }
    return out;
  }, [files]);

  const presetRow = (p: Preset) => <Row
    key={p} tab={p}
    active={view === "library" && preset === p && !artistFilter}
    label={presetLabel[p]}
    icon={PRESET_ICONS[p]}
    count={counts[p]}
    alert={p === "missing_files"}
    onClick={() => {
      st().set(view==="library" && ["favourites","release_ready"].includes(p) ? {preset:p,favouriteKind:""} : { preset: p, folder: null, artistFilter: null, statusFilter: null, search: "", favouriteKind: "" });
      st().select([]);
      st().setView("library");
    }}
  />;
  const ordered=(group:string,items:Entry[],strong=false)=>{
    const key="ui.order."+group;
    const id=(e:Entry)=>"view" in e?e.view:e.preset;
    const saved=(settings[key]||"").split(",");
    const rank=(e:Entry)=>saved.includes(id(e))?saved.indexOf(id(e)):100;
    const order=items.slice().sort((a,b)=>rank(a)-rank(b));
    return order.map((item,i)=><div key={id(item)} draggable onDragStart={e=>e.dataTransfer.setData("application/x-nav-"+group,String(i))}
      onDragOver={e=>{if(e.dataTransfer.types.includes("application/x-nav-"+group))e.preventDefault();}}
      onDrop={e=>{
        const from=e.dataTransfer.getData("application/x-nav-"+group);
        if(!from||!order[+from])return;
        e.preventDefault();const next=order.map(id);next.splice(i,0,next.splice(+from,1)[0]!);st().saveSetting(key,next.join(","));
      }}>{entry(item,strong)}</div>);
  };
  const needsYou = counts.inbox + counts.release_ready;
  const entry = (e: Entry, strong = false) => "preset" in e ? presetRow(e.preset) : (
    <Row
      key={e.view} tab={e.view==="library"?"audio":undefined}
      strong={strong}
      // "Library" means all tracks; a filter or artist highlights its own row instead.
      active={view === e.view && (e.view !== "library" || (preset === "audio" && !artistFilter))}
      label={e.label}
      icon={e.icon}
      hint={e.shortcut ? formatShortcut(shortcutFor(settings, e.shortcut)) : undefined}
      count={e.view === "history" && interrupted > 0 ? interrupted : e.view === "dashboard" && needsYou > 0 ? needsYou : undefined}
      alert
      onClick={() => {
        if (e.view === "videos") return openVideos();
        if (e.view === "collections") { st().select([]); st().set({ search: "" }); }
        if (e.view === "library") st().set({ preset: "audio", folder: null, artistFilter: null, statusFilter: null, search: "", favouriteKind: "" });
        st().setView(e.view);
      }}
    />
  );

  const rail=settings["ui.nav"]==="rail";
  const toggle=<button className="btn btn-ghost ml-auto shrink-0 px-1" title={rail?undefined:"Collapse sidebar"} aria-label={rail?"Expand sidebar":"Collapse sidebar"} onClick={()=>st().saveSetting("ui.nav",rail?"full":"rail")}><SidebarSimpleIcon size={18}/></button>;
  if(rail)return <CompactSidebar>
    {toggle}<JobsButton rail/>
    {["main","plan","organise","footer"].map((name,i)=><div key={name} className="border-t border-line py-1">{ordered(name,[MAIN,PLAN,ORGANISE,FOOTER][i]!,true)}</div>)}
  </CompactSidebar>;
  return (
    <div className="studio-nav flex h-full flex-col bg-panel">
      <div className="flex h-12 shrink-0 items-center gap-2.5 px-4">
        <img className="size-6" src={appIcon} alt="" />
        <span className="text-[14px] font-semibold tracking-[0.06em] text-ink">{APP_NAME}</span>{toggle}
      </div>

      <button className="command-trigger" title="Find a command or jump to a page" onClick={()=>st().set({dialog:{type:"palette"}})}>
        <Ico icon={MagnifyingGlassIcon} size={15}/><span>Commands</span>
        <kbd>{formatShortcut(shortcutFor(settings,"palette"))}</kbd>
      </button>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {ordered("main",MAIN,true)}

        <Fold id="plan" title="Plan & share">{ordered("plan",PLAN)}</Fold>
        <Fold id="organise" title="Organise">{ordered("organise",ORGANISE)}</Fold>

        <Fold id="folders" title="Folders" action={
          <span className="flex gap-2">
            <button className="text-faint hover:text-ink" aria-label="Show all library folders" title={`Show all files in a library folder (${formatShortcut(shortcutFor(settings, "folders"))})`}
              onClick={() => openLibraryFolder(undefined, true)}>All</button>
            <button className="text-faint hover:text-ink" title="Add a folder to the library" onClick={() => void addFolder()}>+</button>
          </span>}>
          <LibraryFolderTree />
        </Fold>

        {collections.length>0 && <Fold id="drop-lists" title="My collections">
          {collections.map(c=><button key={c.id} className="block w-full truncate px-4 py-1 text-left text-dim hover:bg-hover hover:text-ink"
            title={"Add to "+c.name+" · originals stay in place"} onDragLeave={()=>setDropList("")} onClick={()=>{st().select([]);st().set({collectionId:c.id,search:""});st().setView("collections");}}
            onDragOver={e=>{if(internalFiles(e.dataTransfer)||e.dataTransfer.types.includes("application/x-vestige-files")){e.preventDefault();e.dataTransfer.dropEffect="copy";setDropList(c.id);}}}
            onDrop={async e=>{
              setDropList("");e.preventDefault();
              try {
                const ids=new Set<string>(internalFiles(e.dataTransfer)?.ids??JSON.parse(e.dataTransfer.getData("application/x-vestige-files")||"[]"));
                const tracks=[...new Set(files.flatMap(f=>ids.has(f.id)&&f.track_id?[f.track_id]:[]))].filter(id=>!c.track_ids.includes(id));
                if(!tracks.length)return st().toast("No new songs to add");
                await api.setCollectionMembers(c.id,tracks,true);
                st().set({collections:await api.listCollections()});
                st().toast("Added "+tracks.length+" to "+c.name,"ok");
              }catch(err){st().fail(err);}
            }}><StackIcon size={14} className="mr-2 inline"/>{dropList===c.id?"Add to "+c.name+" · no move":c.name} <span className="num float-right">{c.track_ids.length}</span></button>)}
        </Fold>}
        {readLibraryViews(settings[savedLibraryViews]).length>0 && <Fold id="smart" title="Smart collections">
          {readLibraryViews(settings[savedLibraryViews]).map(({name,view})=><button key={name} className="block w-full truncate px-4 py-1 text-left hover:bg-hover" onClick={()=>restoreLibraryView(view)}>{name}</button>)}
        </Fold>}
        <Fold id="find" title="Find" open={false}>{FILTERS.map(presetRow)}</Fold>

        <Fold id="artists" title="By artist" action={<button className="text-faint hover:text-ink" title="New artist" onClick={() => newArtist()}>+</button>}>
        {artists.map((a) => (
          <Row
            key={a.id}
            active={view === "library" && artistFilter === a.id}
            label={a.favourite ? `★ ${a.name}` : a.name}
            icon={UserIcon}
            count={a.track_count}
            onClick={() => {
              st().set({ preset: "audio", folder: null, artistFilter: a.id, statusFilter: null, search: "", favouriteKind: "" });
              st().setView("library");
            }}
          />
        ))}
        </Fold>
      </div>

      <div className="shrink-0 border-t border-line py-1.5"><JobsButton/>{FOOTER.map((e) => entry(e))}</div>


    </div>
  );
}
