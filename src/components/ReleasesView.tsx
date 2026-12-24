import {Ico} from "../icons";
import {RocketLaunchIcon as ActionRocketLaunch} from "@phosphor-icons/react";
import {ActionMenu} from "./ActionMenu";
import {ProjectTitle,ProjectToggle,SectionNav} from "./Workbench";
import { openReleaseFlow } from "../releaseFlowStore";
import { open } from "@tauri-apps/plugin-dialog";
import { DraftRecovery } from "./DraftRecovery";
import { useEffect, useState } from "react";
import { openVideos } from "../actions";
import { api, type DraftTrack, type Packaged, type Release, type ReleaseDraft, type ReleaseKind, type ReleaseSummary } from "../api";
import {ReleaseIssue} from "./ReleaseIssue";
import { fmtDuration, plural } from "../format";
import { useStore } from "../store";
import { useUnsavedEditor } from "../ui";
import { CoverDrop, CoverImage } from "./CoverDrop";
import { DistributorPanel, PackageResult } from "./DistributorPanel";
import { MetadataClipboard } from "./ReleaseDistribution";
import { artistPreset } from "../artistPresets";

const KINDS: Record<ReleaseKind, string> = { single: "Single", ep: "EP", album: "Album", mixtape: "Mixtape", compilation: "Compilation" };
const lastRelease = "ui.lastReleaseId";
const newDraft = (): ReleaseDraft => ({
  title: "", kind: "single", artist_id: null, artwork_id: null, genre: "", release_date: null, notes: "", credits: "", copyright: "", language: "", label: "", upc: "", distribution_status: "draft", distributor: useStore.getState().settings["release.distributor"] ?? "", tracks: [],
});

export function ReleasesView() {
  const artists = useStore((s) => s.artists);
  const files = useStore((s) => s.files);
  const requestedRelease = useStore(s => s.releaseTarget);
  const st = useStore.getState;
  const hideList = useStore(s=>s.settings["release.hideList"]==="on");
  const [query,setQuery] = useState("");
  const [target,setTarget] = useState<number|null>(null);
  const [releases, setReleases] = useState<ReleaseSummary[]>([]);
  const [saved, setSaved] = useState<Release | null>(null);
  const [draft, setDraft] = useState<ReleaseDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  useUnsavedEditor("releases", dirty);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState("");
  const [packed, setPacked] = useState<Packaged | null>(null);
  const [discordConfigured, setDiscordConfigured] = useState(false);
  const audio = files.filter((f) => f.kind === "audio" && !f.missing)
    .sort((a, b) => Number(b.preferred) - Number(a.preferred) || a.filename.localeCompare(b.filename));
  const artwork = files.filter((f) => f.kind === "artwork" && !f.missing);

  useEffect(() => {
    let active = true;
    const target = requestedRelease;
    if (!target && draft) return;
    const resumeId = target ?? st().settings[lastRelease];
    if (resumeId) setBusy(true);
    void (async () => {
      try {
        const list = await api.listReleases();
        if (!active) return;
        setReleases(list);
        if (resumeId && list.some((release) => release.id === resumeId)) {
          const release = await api.getRelease(resumeId);
          if (active) reset(release);
        }
      } catch (error) {
        if (active) st().fail(error);
      } finally {
        if (active && resumeId) setBusy(false);
        if (active && target === st().releaseTarget && target) st().set({releaseTarget:null});
      }
    })();
    void api.discordStatus().then((status) => { if (active) setDiscordConfigured(status.configured); })
      .catch((error) => { if (active) st().fail(error); });
    return () => { active = false; };
  }, [requestedRelease]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      st().fail(error);
    } finally {
      setBusy(false);
    }
  }

  function patch(changes: Partial<ReleaseDraft>) {
    setDraft((current) => current && ({ ...current, ...changes }));
    setDirty(true);
  }

  function reset(release: Release | null) {
    setSaved(release);
    setDraft(release?.draft ?? newDraft());
    setSource("");
    setPacked(null);
    setDirty(false);
    const id = release?.id ?? "";
    if ((st().settings[lastRelease] ?? "") !== id) st().saveSetting(lastRelease, id);
  }

  function choose(action: () => Promise<void>) {
    if (!dirty) {
      void run(action);
      return;
    }
    st().set({ dialog: {
      type: "confirm", title: "Discard release edits",
      message: "Discard your unsaved edits and switch drafts?", confirm: "Discard edits", onSubmit: action,
    } });
  }

  function changeTrack(index: number, changes: Partial<DraftTrack>) {
    if (!draft) return;
    patch({ tracks: draft.tracks.map((track, i) => i === index ? { ...track, ...changes } : track) });
  }

  function reorder(index: number, direction: number) {
    if (!draft) return;
    const tracks = [...draft.tracks];
    const next = index + direction;
    if (!tracks[index] || !tracks[next]) return;
    tracks.splice(next,0,...tracks.splice(index,1));
    patch({ tracks });
  }

  function addTrack() {
    const file = audio.find((f) => f.id === source);
    if (!draft || !file || draft.tracks.some((track) => track.file_id === source)) return;
    patch({ tracks: [...draft.tracks, { file_id: source, default_title: file.final_title ?? file.title ?? file.filename, title_override: null }] });
    setSource("");
  }

  function removeRelease(release: Release) {
    st().set({ dialog: {
      type: "confirm", title: "Remove release draft",
      message: `Remove “${release.draft.title}” from Releases? Its audio and artwork stay in the library and on disk.`,
      confirm: "Remove draft", onSubmit: async () => {
        await api.removeRelease(release.id);
        if (st().settings[lastRelease] === release.id) st().saveSetting(lastRelease, "");
        await st().refresh();
        setReleases(await api.listReleases());
        setSaved(null);
        setDraft(null);
        setDirty(false);
      },
    } });
  }

  const cover = artwork.find((f) => f.id === draft?.artwork_id);
  const artist = artists.find((a) => a.id === draft?.artist_id)?.name;
  const preset = artistPreset(st().settings, draft?.artist_id);
  function applyArtistPreset() {
    if (!draft) return;
    patch({
      genre: draft.genre || preset.genre, credits: draft.credits || preset.credits,
      copyright: draft.copyright || preset.copyright,
      artwork_id: draft.artwork_id ?? artwork.find((image) => image.id === preset.artwork)?.id ?? null,
    });
  }
  const masters = new Map(audio.map((file) => [file.id, file]));
  const available = draft?.tracks.reduce((count, track) => count + Number(track.file_id !== null && masters.has(track.file_id)), 0) ?? 0;
  const visible = releases.filter(r=>[r.title,r.artist,r.distribution_status,r.release_date,KINDS[r.kind]].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const lengths = draft?.tracks.map(t=>masters.get(t.file_id??"")?.duration_ms) ?? [];
  const runtime = lengths.length && lengths.every(ms=>ms!=null)
    ? fmtDuration(lengths.reduce<number>((total,ms)=>total+(ms??0),0)) : null;
  function jumpTo(id: string) {
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  }

  const firstRelease = !draft && !releases.length;
  return (
    <div className="work-shell flex h-full min-w-0" data-start={firstRelease}>
      <aside hidden={!!draft&&hideList} className="w-52 min-w-36 max-w-[40%] resize-x shrink-0 overflow-auto border-r border-line bg-panel">
        <DraftRecovery kind="release" draft={draft} busy={busy} dirty={dirty} recover={d=>{reset(null);setDraft({...d,distribution_status:"draft"});setDirty(true);}}/>
        <div className="project-heading flex items-center justify-between gap-2 border-b border-line px-3 py-3">
          <h1 className="text-[15px] font-semibold">Releases</h1>
          {!firstRelease && <button className="btn" disabled={busy} onClick={() => choose(async () => reset(null))}>New release</button>}
        </div>
        {releases.length>0 && <div className="p-2"><input className="field" type="search" aria-label="Search releases" placeholder="Title, artist or status" value={query} onChange={e=>setQuery(e.target.value)}/></div>}
        {query && !visible.length && <p className="p-3 text-dim">No matching releases</p>}
        {visible.map((release) => <button key={release.id} aria-current={release.id===saved?.id?"page":undefined}
          className={`block w-full border-b border-line px-3 py-2 text-left hover:bg-hover ${release.id === saved?.id ? "bg-raised" : ""}`}
          disabled={busy} onClick={() => choose(async () => reset(await api.getRelease(release.id)))}>
          <span className="block truncate font-semibold">{release.title}</span>
          <span className="text-dim">{KINDS[release.kind]} · {plural(release.track_count, "track")}{release.artist && ` · ${release.artist}`}</span>
          <span className="mt-1 flex justify-between gap-1 text-xs"><span className="capitalize text-accent">{release.distribution_status}</span><span className="num text-dim">{release.release_date}</span></span>
        </button>)}
      </aside>
      {!draft ? <div className="flex flex-1 items-center justify-center px-4 text-dim">
        {busy ? "Opening last release…" :
          <div className="studio-empty space-y-3">
            <h2 className="text-[17px] font-semibold text-ink">{releases.length ? "Open a release, or start a new one" : "Prepare your first release"}</h2>
            <p>Start with a track from your library or create a blank draft for a single, EP or album.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button className="btn btn-primary btn-lg" onClick={() => openReleaseFlow()}><Ico icon={ActionRocketLaunch} size={14}/>Release a track</button>
              <button className="btn btn-lg" onClick={() => reset(null)} title="Open a blank draft in the release editor">{firstRelease ? "New release" : "Blank draft"}</button>
            </div>
          </div>}
      </div> : (
        <div className="release-workbench min-w-0 flex-1">
          <header className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-3">
            {saved&&!dirty&&!packed&&saved.issues.filter(i=>i.includes("packaging.")||i.includes("locked master")).map(i=><p key={i} className="w-full text-warn">{i}</p>)}
            <ProjectToggle kind="release"/>
            <ProjectTitle name={draft.title} dirty={dirty} fallback="New release"/>
            {saved&&<ActionMenu label="Release actions">
            {saved && <button className="btn" disabled={busy} onClick={() => {
              const audio = saved.draft.tracks[0]?.file_id;
              const artwork = saved.draft.artwork_id;
              openVideos({ name: saved.draft.title, links: { release_id: saved.id },
                audio: audio ? { kind: "indexed", id: audio } : undefined,
                visual: artwork ? { kind: "indexed", id: artwork } : undefined });
            }}>Release videos</button>}
            {saved && discordConfigured && <button className="btn" disabled={busy || dirty} onClick={() => st().set({ dialog: {
              type: "confirm",
              title: "Send release to Discord",
              message: `Post the title and track count for “${saved.draft.title}” to the configured channel?`,
              confirm: "Send to Discord",
              onSubmit: async () => {
                await api.queueDiscord(saved.id);
                st().toast("Release summary queued for Discord", "ok");
              },
            } })}>Send to Discord</button>}
            {saved && <button className="btn" disabled={busy} onClick={() => removeRelease(saved)}>Remove draft</button>}
            </ActionMenu>}
            {saved && <button className="btn" disabled={busy || dirty} onClick={() => void run(async () => {
              const destination = await open({ directory: true, multiple: false, title: "Choose a destination for the release package" });
              if (typeof destination !== "string") return;
              setPacked({ folder: await api.packageRelease(saved.id, destination), zip: null, converted: 0 });
              st().toast("Release package created", "ok");
            })} title="Copies the files exactly as they are, with no conversion">Package as is</button>}
            <button className="btn btn-primary" disabled={busy || !draft.title.trim()} onClick={() => void run(async () => {
              const release = await api.saveRelease(saved?.id ?? null, draft);
              reset(release);
              await st().refresh();
              setReleases(await api.listReleases());
              st().toast("Release draft saved", "ok");
            })}>Save draft</button>
          </header>
          <div data-work-scroll key={saved?.id??"new"} className="release-scroll">
          <SectionNav label="Release sections" items={["Overview","Details","Tracks","Clipboard",...(saved?["Distribution","Checks"]:[])]}/>
          {packed && <PackageResult packed={packed} />}
          <section data-work-section="Overview" className="release-summary flex flex-wrap items-start gap-4 border-b border-line bg-panel px-4 py-4">
            <CoverImage path={cover?.path} className="h-20 w-20 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-dim">{KINDS[draft.kind]}{artist && ` · ${artist}`}{draft.release_date && ` · ${draft.release_date}`}</div>
              <p className="mt-1 truncate text-xl font-semibold">{draft.title.trim() || "Untitled release"}</p>
              <div className="mt-1 flex gap-3 text-dim"><span className="capitalize">{draft.distribution_status}</span><span>{plural(lengths.length,"track")}</span>{runtime && <span className="num">{runtime}</span>}</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button className="btn" onClick={() => jumpTo("release-details")}>{artist && cover ? "Details and artwork" : !artist ? "Add artist details" : "Add artwork"}</button>
                <button className="btn" onClick={() => jumpTo("release-tracklist")}>{draft.tracks.length ? `${available}/${draft.tracks.length} masters available` : "Add tracks"}</button>
                {saved && <button className="btn" onClick={() => jumpTo("release-distribution")}>Distribution</button>}
                {saved && !dirty && <button className="btn" onClick={() => jumpTo("release-checks")}>{saved.issues.length ? plural(saved.issues.length, "draft issue") : "Draft checks passed"}</button>}
              </div>
            </div>
          </section>
          <section data-work-section="Details" id="release-details" className="grid scroll-mt-32 grid-cols-2 gap-3 border-b border-line px-4 py-4">
            <label className="col-span-2">Release title<input className="field mt-1" value={draft.title} onChange={(e) => patch({ title: e.target.value })} /></label>
            <label>Type<select className="field mt-1" value={draft.kind} onChange={(e) => patch({ kind: e.target.value as ReleaseKind })}>
              {Object.entries(KINDS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select></label>
            <label>Artist<select className="field mt-1" value={draft.artist_id ?? ""} onChange={(e) => patch({ artist_id: e.target.value || null })}>
              <option value="">Choose an artist</option>
              {artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select></label>
            {draft.artist_id && (preset.genre || preset.credits || preset.copyright || preset.artwork) &&
              <div className="col-span-2"><button className="btn" onClick={applyArtistPreset}>Fill blanks from artist preset</button></div>}
            <label>Genre<input className="field mt-1" value={draft.genre} onChange={(e) => patch({ genre: e.target.value })} /></label>
            <label>Release date<input className="field mt-1" type="date" value={draft.release_date ?? ""} onChange={(e) => patch({ release_date: e.target.value || null })} /></label>
            <label>Cover artwork<select className="field mt-1" value={draft.artwork_id ?? ""} onChange={(e) => patch({ artwork_id: e.target.value || null })}>
              <option value="">Choose indexed artwork</option>
              {draft.artwork_id && !cover && <option value={draft.artwork_id}>Artwork is missing</option>}
              {artwork.map((f) => <option key={f.id} value={f.id}>{f.filename} · {f.dir}</option>)}
            </select></label>
            <div className="col-span-2">
              <CoverDrop key={saved?.id ?? "new"} path={cover?.path} fileId={cover?.id} label="Release cover artwork"
                onChange={(id) => patch({ artwork_id: id })} />
            </div>
            <label>Language<input className="field mt-1" placeholder="e.g. English, Instrumental" value={draft.language ?? ""} onChange={(e) => patch({ language: e.target.value })} /></label>
            <label>Label (optional)<input className="field mt-1" value={draft.label ?? ""} onChange={(e) => patch({ label: e.target.value })} /></label>
            <label className="col-span-2">UPC / EAN (only if you already have one)<input className="field num mt-1" inputMode="numeric" placeholder="Leave blank if you do not own one" value={draft.upc ?? ""} onChange={(e) => patch({ upc: e.target.value })} /></label>
            <label>Credits<textarea className="field mt-1" rows={2} value={draft.credits} onChange={(e) => patch({ credits: e.target.value })} /></label>
            <label>Copyright<input className="field mt-1" value={draft.copyright} onChange={(e) => patch({ copyright: e.target.value })} /></label>
            <label className="col-span-2">Notes<textarea className="field mt-1" rows={2} value={draft.notes} onChange={(e) => patch({ notes: e.target.value })} /></label>
          </section>
          <section data-work-section="Tracks" id="release-tracklist" className="scroll-mt-32 border-b border-line px-4 py-4">
            <h2 className="mb-2 font-semibold">Tracklist <span className="num ml-2 text-dim">{plural(lengths.length,"track")}{runtime && " · "+runtime}</span></h2>
            <div className="flex gap-2">
              <select className="field min-w-0 flex-1" aria-label="Audio to add" value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">Choose an audio version</option>
                {audio.filter((f) => !draft.tracks.some((track) => track.file_id === f.id)).map((f) =>
                  <option key={f.id} value={f.id}>{f.final_title ?? f.title ?? f.filename} · {f.filename}{f.preferred ? " (preferred)" : ""}</option>)}
              </select>
              <button className="btn" disabled={!source} onClick={addTrack}>Add track</button>
            </div>
            {draft.tracks.map((track, i) => {
              const file = files.find((f) => f.id === track.file_id);
              return <div data-release-track={i} data-drop={target===i}
                onDragOver={e=>{if(e.dataTransfer.types.includes("application/x-soryphase-release")){e.preventDefault();setTarget(i);}}}
                onDrop={e=>{
                  const value=e.dataTransfer.getData("application/x-soryphase-release");
                  setTarget(null);
                  if(!/^\d+$/.test(value))return;
                  e.preventDefault();
                  if(+value!==i)reorder(+value,i-Number(value));
                }} key={`${track.file_id ?? "missing"}-${i}`} className="mt-2 grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-2 border-t border-line pt-2">
                <span className="num cursor-grab text-center text-dim" draggable title="Drag to reorder"
                  onDragStart={e=>e.dataTransfer.setData("application/x-soryphase-release",String(i))}
                  onDragEnd={()=>setTarget(null)}>⠿<br/>{String(i+1).padStart(2,"0")}</span>
                <div className="min-w-0">
                  <input className="field" aria-label={`Public title for track ${i + 1}`} placeholder={track.default_title}
                    value={track.title_override ?? ""} onChange={(e) => changeTrack(i, { title_override: e.target.value || null })} />
                  <div className="mt-1 flex items-center gap-2">
                    <select className="field min-w-0 flex-1" aria-label={`Audio for track ${i+1}`} value={track.file_id??""} onChange={e=>changeTrack(i,{file_id:e.target.value})}>
                      {(!file||file.missing)&&<option value={track.file_id??""}>Audio source missing</option>}
                      {files.filter(f=>f.kind==="audio"&&!f.missing&&(!file?.track_id||f.track_id===file.track_id||file.missing)).map(f=><option key={f.id} value={f.id}>{f.filename}</option>)}
                    </select>
                    <input className="field num h-[22px] w-[150px]" aria-label={`ISRC for track ${i + 1}`} placeholder="ISRC (if issued)"
                      value={track.isrc ?? ""} onChange={(e) => changeTrack(i, { isrc: e.target.value || null })} />
                    <select className={`field h-[22px] w-[120px] ${track.explicit ? "" : "text-warn"}`} aria-label={`Explicit content for track ${i + 1}`}
                      value={track.explicit ?? ""} onChange={(e) => changeTrack(i, { explicit: (e.target.value || null) as DraftTrack["explicit"] })}>
                      <option value="">Explicit?</option>
                      <option value="clean">Clean</option>
                      <option value="explicit">Explicit</option>
                    </select>
                  </div>
                </div>
                <div className="flex gap-1">
                  <button className="btn" aria-label={`Move track ${i + 1} up`} disabled={i === 0} onClick={() => reorder(i, -1)}>↑</button>
                  <button className="btn" aria-label={`Move track ${i + 1} down`} disabled={i === draft.tracks.length - 1} onClick={() => reorder(i, 1)}>↓</button>
                  <button className="btn" aria-label={`Remove track ${i + 1}`} onClick={() => patch({ tracks: draft.tracks.filter((_, index) => index !== i) })}>Remove</button>
                </div>
              </div>;
            })}
          </section>
          <div data-work-section="Clipboard"><MetadataClipboard draft={draft} artist={artist} /></div>
          {saved && <div data-work-section="Distribution" id="release-distribution" className="scroll-mt-32"><DistributorPanel release={saved} draft={draft} dirty={dirty} onPackaged={p=>{setPacked(p);void api.getRelease(saved.id).then(setSaved).catch(st().fail);}} onChange={patch} /></div>}
          {saved && <section data-work-section="Checks" id="release-checks" className="scroll-mt-32 px-4 py-4">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="font-semibold">Draft checks</h2>
              <button className="btn" disabled={busy || dirty} onClick={() => void run(async () => reset(await api.getRelease(saved.id)))}>Recheck</button>
            </div>
            {saved.packaged_at&&<p className="mb-2 text-dim">Last packaged {new Date(saved.packaged_at).toLocaleString()} · {saved.changed_fields?.length?"Changed "+saved.changed_fields.join(", "):"No saved changes"}</p>}
            {dirty ? <p className="text-dim">Save your edits to refresh checks.</p> : saved.issues.length
              ? <ul className="list-disc space-y-1 pl-5 text-dim">{saved.issues.map((issue) => <li key={issue}>{issue.startsWith("Changed since")?issue:<ReleaseIssue issue={{code:"",scope:"",message:issue}}/>}</li>)}</ul>
              : <p className="text-dim">Basic draft checks passed.</p>}
          </section>}
          </div>
        </div>
      )}
    </div>
  );
}
