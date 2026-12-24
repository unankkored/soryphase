import {Companion} from "./Companion";
import { calendarKey, personalEvents } from "../calendarEvents";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { addFolder, openRelease, openUploads } from "../actions";
import { api, type ReleaseOverview, type ReleaseSummary } from "../api";
import { openReleaseFlow } from "./ReleaseFlow";
import { ActivityCalendar } from "./ActivityCalendar";
import { Spotlight } from "./Spotlight";
import { SlidersHorizontalIcon, ImageSquareIcon } from "@phosphor-icons/react";
import { HomeListening } from "./HomeListening";
import { baseName } from "../format";
import { presetLabel, presetTest, useStore, type Preset } from "../store";
import { lastLibraryView, readLibrarySession, restoreLibraryView } from "../libraryViews";
import { collaboratorsKey, localDay, readCollaborators } from "../collaborators";
import { uploadActivity, uploadStatus } from "../uploadActivity";
import {
  CalendarBlankIcon, DownloadSimpleIcon, HourglassMediumIcon, RocketLaunchIcon, TrayIcon, UploadSimpleIcon, UsersThreeIcon,
} from "@phosphor-icons/react";
import { Ico } from "../icons";
import { Modal } from "../ui";
import { SetupChecklist } from "./SetupChecklist";

function openLibrary(preset: Preset, fileId?: string, search = "") {
  const store = useStore.getState();
  store.set({ preset, folder: null, artistFilter: null, statusFilter: null, favouriteKind: "", search,
    ...(fileId ? { inspectorOpen: true } : {}) });
  store.select(fileId ? [fileId] : []);
  store.setView("library");
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function Dashboard() {
  const files = useStore((state) => state.files);
  const roots = useStore((state) => state.roots);
  const scans = useStore((state) => state.scans);
  const paused = useStore((state) => state.settings["monitor.paused"] === "on");
  const librarySession = useStore((state) => state.settings[lastLibraryView]);
  const settings = useStore((state) => state.settings);
  const [today, setToday] = useState(() => localDay());
  useEffect(() => {
    const timer = window.setInterval(() => setToday(localDay()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [releases, setReleases] = useState<ReleaseSummary[]>();
  const [releaseError, setReleaseError] = useState(false);
  const [overview, setOverview] = useState<ReleaseOverview>();
  const [overviewError, setOverviewError] = useState(false);
  const store = useStore.getState;

  useEffect(() => {
    let active = true;
    void api.listReleases().then((result) => {
      if (active) { setReleases(result); setReleaseError(false); }
    })
      .catch(() => { if (active) setReleaseError(true); });
    return () => { active = false; };
  }, [files]);

  // Re-read when the library changes, so a song marked ready or packaged elsewhere updates here.
  useEffect(() => {
    let active = true;
    void api.releaseOverview().then(result => { if (active) { setOverview(result); setOverviewError(false); } })
      .catch(() => { if (active) { setOverview(undefined); setOverviewError(true); } });
    return () => { active = false; };
  }, [files, today]);

  const { counts, thisMonth, unknown, missing, covers, versions } = useMemo(() => {
    const presets = ["audio", "inbox"] as const;
    const tracks = presets.map(() => new Set<string>());
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const audio = files.filter((file) => file.kind === "audio" && !file.missing);
    for (const file of audio) {
      presets.forEach((preset, index) => {
        if (presetTest[preset](file)) tracks[index]!.add(file.track_id ?? file.id);
      });
    }
    const monthStart = +new Date(today.getFullYear(), today.getMonth(), 1);
    return { counts: tracks.map((ids) => ids.size), unknown: new Set(audio.filter(f => !f.key).map(f => f.track_id)).size,
      thisMonth: audio.filter((file) => file.imported_at >= monthStart).length,
      missing: files.filter(f => f.missing).length,
      covers: new Set(audio.filter(f => !f.cover_path).map(f => f.track_id)).size,
      versions: new Set(audio.filter(f => f.versions > 1).map(f => f.track_id)).size };
  }, [files, today]);
  const resume = readLibrarySession(librarySession);
  const resumeFile = files.find((file) => file.id === resume?.fileId);

  const upcoming = (releases ?? []).filter((release) => release.distribution_status !== "live" && release.release_date && release.release_date >= today)
    .sort((a, b) => (a.release_date ?? "").localeCompare(b.release_date ?? "")).slice(0, 4);
  const undated = (releases ?? []).filter((release) => !release.release_date && release.distribution_status !== "live").length;
  const uploads = uploadActivity(settings);
  const pending = uploads.filter((entry) => entry.state !== "accepted");
  const followUps = readCollaborators(settings[collaboratorsKey]).filter((entry) => entry.followUp)
    .sort((a, b) => a.followUp.localeCompare(b.followUp));

  const ready = overview?.ready ?? [];
  const sinceRelease = overview?.last_release_date
    ? Math.round((+new Date(`${today}T00:00`) - +new Date(`${overview.last_release_date}T00:00`)) / 86_400_000) : null;
  const stats = [
    `${plural(thisMonth, "audio import")} this month`,
    ...(overview ? [`${overview.out_this_year} submitted or live this year`] : []),
    ...(sinceRelease === null ? [] : [sinceRelease === 0 ? "last release today" : `${plural(sinceRelease, "day")} since your last release`]),
  ].join(" · ");
  const waiting = (releases ?? []).filter((r) => r.distribution_status === "packaged");
  const drafts = (releases ?? []).filter((r) => r.distribution_status === "draft");

  const failed = pending.filter(entry => entry.state === "failed");
  const nextSession=personalEvents(settings[calendarKey])?.find(item=>item.date>=today);
  const due = followUps.filter(entry => entry.followUp <= today).length;
  const watched = roots.filter((root) => root.watch);
  const watching = watched.filter((root) => root.reachable).length;
  const scanning = Object.keys(scans).length > 0;
  const offline = watched.filter((root) => !root.reachable).length;
  const attention = waiting.length + drafts.length;
  const [custom,setCustom]=useState(false);
  const save=store().saveSetting;
  const collections=useStore(s=>s.collections);
  const shortcut=collections.find(c=>c.id===settings["home.pin"]);
  const [details, setDetails] = useState(false);
  const upload = failed[0] ?? pending[0] ?? uploads[0];
  return <main className="home h-full">
    <div className="home-layout mx-auto flex h-full w-full flex-col" style={{maxWidth:settings["home.span"]==="full"?"none":1280}}>
      <header className="flex items-center gap-2">
        <div className="min-w-[145px] flex-1">
          <h1 className="flex items-center gap-2 text-[22px] font-semibold leading-tight">What's next
            <button className="text-sm text-dim hover:text-ink" aria-label="Customise Home" title="Customise Home" onClick={()=>setCustom(true)}><SlidersHorizontalIcon size={20}/></button></h1>
          {roots.length > 0 && <p className="truncate text-xs text-dim" title={stats} aria-label="Your numbers">{stats}</p>}
        </div>
        {roots.length > 0 && <button className="pill max-w-[230px] overflow-hidden text-ellipsis whitespace-nowrap hover:text-ink" title="Watched folders" onClick={() => {
          openLibrary("all");
          store().set({ folder: (watched.find(r => !r.reachable) ?? watched[0] ?? roots[0])!.path });
        }}>
          <span className="mr-1.5 inline-block size-1.5 rounded-full" style={{ background: paused || offline ? "var(--color-warn)" : watched.length ? "var(--color-ok)" : "var(--color-faint)" }} />
          {scanning ? "Scanning…" : !watched.length ? "No watched folders" : paused ? "Monitoring paused" : offline ? `${plural(offline, "folder")} offline` : `Watching ${watching === 1 ? baseName(watched[0]!.path) : `${watching} folders`}`}
        </button>}
        <Companion/>{shortcut?<button className="btn max-w-32" title={shortcut.name} onClick={()=>{store().set({collectionId:shortcut.id});store().setView("collections");}}><span className="truncate">{shortcut.name}</span></button>:resume && <button className="pill max-w-40 hover:text-ink" aria-label="Resume library" title="Reopen the library where you left it" onClick={() => restoreLibraryView(resume.view, resume.fileId)}>
          Resume · <span className="ml-1 max-w-[160px] truncate">{resumeFile?.final_title || resumeFile?.title || resumeFile?.filename || (resume.view.folder ? baseName(resume.view.folder) : presetLabel[resume.view.preset])}</span>
        </button>}
        {roots.length > 0 && <button className="btn" onClick={() => void addFolder()}>Add folder</button>}
        <button className="btn btn-primary" onClick={() => openLibrary("audio")}>Open library</button>
      </header>


      {roots.length === 0 ? <section className="card flex flex-wrap items-center gap-5 p-6">
        <div className="min-w-0 flex-1">
          <h2 className="mb-1 text-[17px] font-semibold">Start with your export folder</h2>
          <p className="text-dim">Choose the folder where you save your finished records or works in progress. Soryphase indexes the files in place.</p>
        </div>
        <button className="btn btn-primary btn-lg" onClick={() => void addFolder()}>Choose export folder</button>
      </section> : <>
      {settings["home.actions"]!=="off" && <section aria-label="Needs you" className="grid shrink-0 gap-3 grid-cols-3">
        <article className="card flex flex-col gap-1.5 p-4">
          <span className="label flex items-center gap-1.5 text-ink"><Ico icon={TrayIcon} className="text-ok" size={14} />New exports · {counts[0]} in library</span>
          <strong className="text-[17px]">{counts[1] ? `${counts[1]} ${counts[1] === 1 ? "song" : "songs"} to review` : "All reviewed"}</strong>
          <div className="mt-1 flex flex-wrap gap-2">
            <button className="btn" disabled={!counts[1]} onClick={() => openLibrary("inbox")}>Review</button>
            <button className="btn btn-ghost" onClick={() => store().setView("autopilot")}>Autopilot</button>
          </div>
        </article>
        <article className="card flex min-w-0 flex-col gap-1.5 p-4">
          <span className="label flex items-center gap-1.5"><Ico icon={RocketLaunchIcon} className="text-accent" size={14}/>Releases{attention>0?" · "+attention+" open":""}</span>
          <strong className="truncate">{releaseError||overviewError?"Check releases":waiting[0]?.title||drafts[0]?.title||ready[0]?.title||"Start a release"}</strong>
          <div className="mt-1 flex gap-1">
            {(waiting[0]||drafts[0])&&<button className="btn" onClick={()=>openRelease((waiting[0]??drafts[0])!.id)}>Continue</button>}
            <button className={attention?"btn btn-ghost":"btn"} onClick={()=>openReleaseFlow(ready[0]?[ready[0].track_id]:[])}>{ready[0]?"Start release":"Release a track"}</button>
          </div>
        </article>
        <article className="card flex min-w-0 flex-col gap-1.5 p-4">
          <span className="label flex items-center gap-1.5"><Ico icon={missing?HourglassMediumIcon:ImageSquareIcon} className={missing?"text-warn":"text-silver"} size={14}/>Library checks</span>
          <strong className="truncate">{missing?plural(missing,"missing file"):covers?plural(covers,"song")+" without artwork":unknown?plural(unknown,"song")+" missing key":"Library up to date"}</strong>
          <div className="mt-1 flex gap-2">
            {missing?<button className="btn" onClick={()=>openLibrary("missing_files")}>Repair links</button>:covers?<button className="btn" onClick={()=>openLibrary("audio",undefined,"missing:cover")}>View songs</button>:unknown?<button className="btn" onClick={()=>openLibrary("audio",undefined,"missing:key")}>Check keys</button>:null}
            <button className="btn btn-ghost" onClick={()=>setDetails(true)}>Details</button>
          </div>
        </article>
      </section>}

      <div className="home-work grid min-h-0 flex-1 gap-3" style={{order:settings["home.order"]==="activity"?1:0,
        gridTemplateColumns:settings["home.plans"]==="off"?"1fr":settings["home.width"]==="wide"?"minmax(374px,2fr) minmax(245px,1fr)":settings["home.width"]==="even"?"minmax(374px,1fr) minmax(0,1fr)":undefined}}>
        <HomeListening today={today} open={file => openLibrary("audio", file.id)} />
        {settings["home.plans"]!=="off" && <section className="agenda card flex min-w-0 flex-col px-3">
          {settings["home.spotlight"]!=="off" && <Spotlight/>}
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold"><Ico icon={CalendarBlankIcon} className="text-accent" />Upcoming</h2>
            <button className="btn btn-ghost h-6 px-1" onClick={() => store().setView("calendar")}>Calendar →</button>
          </div>
          {nextSession&&(!upcoming[0]?.release_date||nextSession.date<upcoming[0].release_date)?
            <Row label={nextSession.title} detail={[nextSession.date,nextSession.time].filter(Boolean).join(" · ")}
              onClick={()=>{store().set({calendarDay:nextSession.date});store().setView("calendar");}}/> :
            upcoming[0] ? <Row label={upcoming[0].title} detail={upcoming[0].release_date ?? ""} onClick={() => openRelease(upcoming[0]!.id)} />
            : <Row label={releaseError ? "Couldn’t load releases" : undated ? plural(undated, "undated release") : "No upcoming dates"} detail="Releases →" onClick={() => store().setView("releases")} />}
          {followUps[0] && <Row icon={<Ico icon={UsersThreeIcon} />} label={followUps[0].name} warn={!!due}
            detail={due ? due + " due" : followUps[0].followUp} onClick={() => store().setView("collaborators")} />}
          {upload && <Row icon={<Ico icon={UploadSimpleIcon} />} label={upload.request.title || baseName(upload.request.exportPath)}
            detail={failed.length ? failed.length + " failed" : uploadStatus(upload)} warn={!!failed.length}
            onClick={() => openUploads(upload.request.projectId, upload.request.exportPath)} />}
          {settings["home.actions"]==="off"&&<button className="btn w-full justify-between" onClick={() => setDetails(true)}>
            Library checks <span className="truncate text-dim">{missing ? plural(missing, "missing file") : covers ? covers + " without covers" : "Details"} →</span>
          </button>}
        </section>}
      </div>
      {details && <Modal title="Library checks & setup" onClose={() => setDetails(false)}>
        <div className="space-y-3 p-3">
          <section className="card min-w-0 p-3">
            <div className="mb-2 flex items-center gap-2">
              <Ico icon={DownloadSimpleIcon} className="text-accent" />
              <h2 className="font-semibold">Library checks</h2>
              <button className="btn btn-ghost ml-auto h-6 px-1.5" onClick={() => openLibrary("recent")}>Recent →</button>
            </div>
            <div className="flex flex-wrap gap-1.5 border-t border-line pt-2">
              {missing > 0 && <button className="pill text-warn" onClick={() => openLibrary("missing_files")}>{plural(missing, "missing file")}</button>}
              {covers > 0 && <button className="pill hover:text-ink" onClick={() => openLibrary("audio", undefined, "missing:cover")}>{covers} without covers</button>}
              {versions > 0 && <button className="pill hover:text-ink" onClick={() => openLibrary("audio", undefined, "versions:2+")}>{plural(versions, "song")} with versions</button>}
              {unknown > 0 && <button className="pill hover:text-ink" onClick={() => openLibrary("audio", undefined, "missing:key")}>{unknown} missing key</button>}
              {!covers && !versions && !missing && !unknown && <span className="text-dim">No missing files, covers or keys.</span>}
            </div>
          </section>
          <SetupChecklist />
        </div>
      </Modal>}
      {settings["home.calendar"]!=="off" && <ActivityCalendar today={today} releases={releases ?? []} openFile={id => openLibrary("all", id)} />}

      </>}
      {!roots.length && (uploads.length > 0 || !!releases?.length) && <ActivityCalendar today={today} releases={releases ?? []} openFile={id => openLibrary("all", id)} />}
      {!roots.length && <SetupChecklist />}
      {custom&&<Modal title="Customise Home" onClose={()=>setCustom(false)}>
        <div className="space-y-4 p-4">
          <div>
            <div className="label mb-2">Starting layouts</div>
            <div className="flex gap-2">
              {([["Balanced","standard","listen","on","on","on"],["Listening focus","even","listen","off","on","off"],["Planning","even","activity","on","on","on"],["Wide library","wide","listen","off","off","on"]] as const).map(([name,width,order,actions,plans,calendar])=>
                <button className="btn" key={name} onClick={()=>{
                  for (const [key,value] of Object.entries({width,order,actions,plans,calendar,spotlight:"on"})) save("home."+key,value);
                }}>{name}</button>)}
            </div>
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={settings["home.span"]==="full"} onChange={e=>save("home.span",e.target.checked?"full":"center")}/>Use full window width</label>
          {([["actions","Review and release cards"],["plans","Release plans and reminders"],["calendar","Activity calendar"]] as const).map(([id,label])=>
            <label key={id} className="flex items-center gap-2"><input type="checkbox" checked={settings["home."+id]!=="off"} onChange={e=>save("home."+id,e.target.checked?"on":"off")}/>{label}</label>)}
          {settings["home.plans"]!=="off" && <label className="flex items-center gap-2"><input type="checkbox" checked={settings["home.spotlight"]!=="off"} onChange={e=>save("home.spotlight",e.target.checked?"on":"off")}/>Featured song when space allows</label>}
          <label className="block">Show first<select className="field" value={settings["home.order"]||"listen"} onChange={e=>save("home.order",e.target.value)}>
            <option value="listen">Listening</option><option value="activity">Activity</option></select></label>
          <label className="block">Listening width<select className="field" value={settings["home.width"]||"standard"} onChange={e=>save("home.width",e.target.value)}>
            <option value="even">Half</option><option value="standard">Standard</option><option value="wide">Wide</option></select></label>
          <label className="block">Header shortcut<select className="field" value={shortcut?.id||""} onChange={e=>save("home.pin",e.target.value)}>
            <option value="">Resume library</option>{collections.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          {roots.length>0&&<button className="btn" onClick={()=>{setCustom(false);setDetails(true);}}>Library checks & setup</button>}
          <button className="btn btn-primary float-right" onClick={()=>setCustom(false)}>Done</button>
        </div>
      </Modal>}
    </div>
  </main>;
}

function Row(props: { icon?: ReactNode; label: string; detail: string; warn?: boolean; onClick: () => void }) {
  return <button className="flex w-full items-center gap-2 border-t border-line py-1 text-left hover:text-silver" onClick={props.onClick}>
    {props.icon}<span className="min-w-0 flex-1 truncate" title={props.label}>{props.label}</span>
    <span className={`max-w-[50%] truncate ${props.warn ? "text-warn" : "text-dim"}`}>{props.detail}</span>
  </button>;
}
