import {Ico} from "../icons";
import {ArrowSquareOutIcon as ActionArrowSquareOut} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { openVideos } from "../actions";
import { api, type VideoProject, type VideoSummary } from "../api";
import { artistPreset } from "../artistPresets";
import { baseName, fmtDate, plural } from "../format";
import { useStore } from "../store";
import { uploadActivity, uploadKey, uploadStatus } from "../uploadActivity";
import { YouTubeConnectionFields, useYouTubeConnection } from "./YouTubeSettings";
import { YouTubeUpload } from "./YouTubeUpload";

export function UploadsView() {
  const target = useStore((state) => state.uploadTarget);
  const settings = useStore((state) => state.settings);
  const files = useStore((state) => state.files);
  const [projects, setProjects] = useState<VideoSummary[]>();
  const [project, setProject] = useState<VideoProject>();
  const [projectId, setProjectId] = useState(target?.projectId ?? "");
  const [path, setPath] = useState(target?.path ?? "");
  const [releaseArtist, setReleaseArtist] = useState<{ id: string | null; name: string | null }>();
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState("all");
  const connection = useYouTubeConnection();
  const [search,setSearch]=useState("");
  const activity = uploadActivity(settings);
  const visible = activity.filter((entry) => (filter === "all" || entry.state === filter) && [entry.request.title,baseName(entry.request.exportPath)].join(" ").toLowerCase().includes(search.trim().toLowerCase()));

  useEffect(() => {
    let current = true;
    void api.listVideos().then((list) => { if (current) setProjects(list); })
      .catch((failure) => { if (current) setLoadError(String(failure)); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (!target) return;
    setProjectId(target.projectId);
    setPath(target.path);
    useStore.getState().set({ uploadTarget: null });
  }, [target]);

  useEffect(() => {
    if (!projectId) return;
    let current = true;
    setLoadError("");
    void api.getVideo(projectId).then(async (item) => {
      const release = item.draft.links.release_id ? await api.getRelease(item.draft.links.release_id).catch(() => null) : null;
      if (!current) return;
      setReleaseArtist(release ? { id: release.draft.artist_id, name: release.artist } : undefined);
      setProject(item);
      const latest=item.exports.reduce<(typeof item.exports)[number]|undefined>((best,row)=>!best||row.created_at>best.created_at?row:best,undefined);
      if(latest)setPath(previous=>previous||latest.path);
    }).catch((failure) => { if (current) setLoadError(String(failure)); });
    return () => { current = false; };
  }, [projectId]);

  function choose(id: string, output = "") {
    setProjectId(id);
    setPath(output);
  }

  const current = project?.id === projectId ? project : undefined;
  const file = current && files.find((row) => row.id === current.draft.links.file_id ||
    Boolean(current.draft.links.track_id && row.track_id === current.draft.links.track_id && row.preferred));
  const selected = path && activity.find((item) => item.request.projectId === projectId && item.request.exportPath === path);
  const artist = releaseArtist?.name ?? file?.artist ?? undefined;
  const preset = artistPreset(settings, releaseArtist?.id ?? file?.artist_id);

  return <main className="studio-page publishing">
    <div className="mx-auto max-w-6xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div><h1 className="text-xl font-semibold">YouTube uploads</h1>
          <p className="text-dim">{connection.channel?.title || "No channel connected"} · {plural(activity.filter(a=>a.state==="draft").length,"draft")} · {activity.filter(a=>a.state==="failed").length} failed</p></div>
        {!(path&&(current||selected))&&<button className="btn" onClick={() => void api.openYouTubeStudio().catch((error) => useStore.getState().fail(error))}><Ico icon={ActionArrowSquareOut} size={14}/>Open YouTube Studio</button>}
      </header>
      <div className="publish-split">
        <section className="min-w-0 space-y-3 border border-line bg-panel p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Upload activity</h2>
            <select aria-label="Filter uploads" className="field w-36" value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="all">All statuses</option><option value="draft">Drafts</option>
              <option value="uploading">In progress</option><option value="failed">Failed</option><option value="accepted">Accepted</option>
            </select>
          </div>
          <input className="field" type="search" aria-label="Search uploads" placeholder="Find a title or video…" value={search} onChange={e=>setSearch(e.target.value)}/>
          {visible.length ? <ul>{visible.map((item) => <li key={uploadKey(item.request.projectId, item.request.exportPath)} className="border-t border-line">
            <button data-state={item.state} className="block w-full px-1 py-2 text-left hover:bg-hover"
              aria-pressed={item.request.projectId === projectId && item.request.exportPath === path}
              onClick={() => choose(item.request.projectId, item.request.exportPath)}>
              <span className="block truncate">{item.request.title || baseName(item.request.exportPath)}</span>
              <span className="block text-dim">{uploadStatus(item)} · {fmtDate(item.updatedAt)}</span>
            </button>
            {item.state==="failed" && projects && (projects.some(p=>p.id===item.request.projectId)
              ? <button className="btn mb-2" onClick={()=>openVideos(null,item.request.projectId)}>Open video project</button>
              : <span className="block pb-2 text-dim">Source project unavailable</span>)}
          </li>)}</ul> : <p className="text-dim">{search?"No uploads match your search.":filter === "all" ? "Saved drafts and upload results appear here." : "No uploads have this status."}</p>}
        </section>
        <div className="min-w-0 space-y-4">
          <section className="space-y-2 border border-line bg-panel p-3">
            <h2 className="font-semibold">Video source</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <label>Video project<select className="field" value={projectId} onChange={(event) => choose(event.target.value)}>
                <option value="">{projects ? "Choose project" : "Loading projects…"}</option>
                {projects?.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select></label>
              <label>Exported MP4<select className="field" value={path} disabled={!current?.exports.length && !selected} onChange={(event) => setPath(event.target.value)}>
                <option value="">Choose export</option>
                {current?.exports.map((output) => <option key={output.path} value={output.path}>{baseName(output.path)} · {fmtDate(output.created_at)}</option>)}
                {path && !current?.exports.some((output) => output.path === path) && <option value={path}>{baseName(path)}</option>}
              </select></label>
            </div>
            {!projects&&!loadError&&<p role="status">Loading video projects…</p>}
            {projects&&(!projects.length || (current && !current.exports.length)) &&
              <button className="btn" onClick={() => openVideos()}>Go to Videos to export</button>}
            {current?.exports.length ? <button className="btn" onClick={() => openVideos(null, current.id)}>Back to video project</button> : null}
            {loadError && <p className="text-warn" role="alert">{loadError}</p>}
          </section>
          {path && (current || selected) ? <YouTubeUpload key={uploadKey(projectId, path)} projectId={projectId} exportPath={path}
            title={current?.draft.title ?? (selected ? selected.request.title : baseName(path))}
            artist={artist} preset={preset} close={() => setPath("")} />
            : <section className="space-y-2 border border-line bg-panel p-3">
              <h2 className="font-semibold">YouTube account</h2><YouTubeConnectionFields {...connection} />
            </section>}
        </div>
      </div>
    </div>
  </main>;
}
