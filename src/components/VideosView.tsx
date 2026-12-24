import {Slider} from "./Slider";
import {Ico} from "../icons";
import {PlusIcon as ActionPlus} from "@phosphor-icons/react";
import {ActionMenu} from "./ActionMenu";
import { enqueue,useQueue } from "../renderQueue";
import { BatchVideo,QueueButton } from "./BatchVideo";
import {DriveButton} from "./Drive";
import {SectionNav,ProjectTitle,ProjectToggle} from "./Workbench";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { openUploads, reveal } from "../actions";
import { api, type FileRow, type ReleaseSummary, type VideoDraft, type VideoLinks, type VideoProject, type VideoSource, type VideoSummary, type VideoTemplate } from "../api";
import { baseName, fmtDuration } from "../format";
import { useStore, type VideoContext } from "../store";
import { constrain, fitTimeline, newTimeline, trimRange } from "../videoTimeline";
import { DraftRecovery } from "./DraftRecovery";
import { PictureLayers } from "./PictureLayers";
import { VideoMix } from "./VideoMix";
import { useEdits } from "../useEdits";
import { VideoTimeline } from "./VideoTimeline";
import { TimelinePreview } from "./TimelinePreview";
import { VisualLab } from "./VisualLab";
import { CoverEditButton } from "./CoverDrop";
import { useUnsavedEditor } from "../ui";
import { FfmpegNotice } from "./Ffmpeg";

const st = useStore.getState;
const lastVideo = "ui.lastVideoId";
const emptySource: VideoSource = { kind: "none" };
const emptyLinks: VideoLinks = { track_id: null, file_id: null, release_id: null, collection_id: null };
const shapes = { landscape: "16:9", portrait: "9:16", square: "1:1" } as const;
const draftFor = (context: VideoContext | null): VideoDraft => ({
  title: context?.name ? `${context.name} clip` : "", visual: context?.visual ?? emptySource, audio: context?.audio ?? emptySource,
  aspect: "landscape", fill: false, audio_start: context?.start ?? 0, duration: Math.max(0.1, context?.duration ?? 30), mix_original: false,
  links: { ...emptyLinks, ...context?.links },
  timeline: newTimeline(),
});

function SourcePicker({ label, value, files, onChange, audio }: {
  label: string; value: VideoSource; files: FileRow[]; onChange: (source: VideoSource) => void; audio?: boolean;
}) {
  const indexed = value.kind === "indexed" ? value.id : "";
  return <div className="flex min-w-0 flex-wrap items-end gap-2">
    <label className="min-w-0 flex-1">{label}
      <select className="field mt-1" value={indexed} onChange={(e) => onChange(e.target.value ? { kind: "indexed", id: e.target.value } : emptySource)}>
        <option value="">{value.kind === "external" ? baseName(value.path) : "Choose from library"}</option>
        {indexed && !files.some((file) => file.id === indexed) && <option value={indexed}>Source is missing</option>}
        {files.map((file) => <option key={file.id} value={file.id}>{file.filename}</option>)}
      </select>
    </label>
    <button className="btn" onClick={() => void open({
      title: audio ? "Choose music" : "Choose an image or video",
      multiple: false,
      filters: audio ? [{ name: "Audio", extensions: ["wav", "mp3", "flac", "ogg", "aiff", "m4a", "aac", "opus"] }]
        : [{ name: "Images and videos", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif", "mp4", "mov", "mkv", "webm", "avi"] }],
    }).then((path) => { if (typeof path === "string") onChange({ kind: "external", path }); }).catch((error) => st().fail(error))}>Browse…</button>
  </div>;
}

export function VideosView() {
  const context = useStore((s) => s.videoContext);
  const files = useStore((s) => s.files);
  const collections = useStore((s) => s.collections);
  const [projects, setProjects] = useState<VideoSummary[]>([]);
  const [releases, setReleases] = useState<ReleaseSummary[]>([]);
  const [project, setProject] = useState<VideoProject | null>(null);
  const history = useEdits<VideoDraft | null>(null);
  const {value:draft, reset:setDraft} = history;
  const hideList=useStore(s=>s.settings["video.hideList"]==="on");
  const [query,setQuery]=useState("");
  const [focusPreview,setFocusPreview] = useState(false);
  useEffect(()=>{
    if (!focusPreview) return;
    const leave=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();setFocusPreview(false);}};
    window.addEventListener("keydown",leave,true);
    return ()=>window.removeEventListener("keydown",leave,true);
  },[focusPreview]);
  const [dirty, setDirty] = useState(false);
  useUnsavedEditor("videos", dirty);
  const [busy, setBusy] = useState(false);
  const [batch,setBatch]=useState(false);
  const hasJobs=useQueue(s=>s.batches.some(b=>b.projectId===project?.id&&b.jobs.some(j=>j.status==="Rendering"||j.status==="Queued")));
  const finished=useQueue(s=>s.finished);
  const previous=useRef(finished);
  useEffect(()=>{
    if(previous.current===finished)return;
    previous.current=finished;
    if(!finished||project?.id!==finished.id)return;
    let active=true;
    void api.getVideo(finished.id).then(item=>{
      if(active)setProject(old=>old?.id===item.id?{...old,exports:item.exports}:old);
    }).catch(e=>st().fail(e));
    return ()=>{active=false;};
  },[finished,project?.id]);
  const [playPath, setPlayPath] = useState<string | null>(null);
  const [audioMetadata, setAudioMetadata] = useState<{ path: string; duration: number | null }>();
  const [templates, setTemplates] = useState<VideoTemplate[]>([]);
  const [fromTemplate, setFromTemplate] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selectedText, setSelectedText] = useState<number | null>(null);
  const [labOpen, setLabOpen] = useState(false);
  const [youtubeIntent, setYoutubeIntent] = useState(context?.intent === "youtube");
  const playheadRef = useRef(0);

  const fileById = useMemo(() => new Map(files.map((file) => [file.id, file])), [files]);
  const usable = useMemo(() => files.filter((file) => !file.missing && ["audio", "video", "artwork"].includes(file.kind)), [files]);
  const visualFiles = usable.filter((file) => file.kind !== "audio");
  const audioFiles = usable.filter((file) => file.kind === "audio");
  const tracks = useMemo(() => [...new Map(files.flatMap((file) => file.track_id ? [[file.track_id, file.final_title ?? file.title ?? file.filename] as const] : [])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1])), [files]);
  const current = context?.links;
  const visible = current ? projects.filter((item) =>
    Object.entries(current).some(([key, id]) => id && item.links[key as keyof VideoLinks] === id)
    || (current.track_id && item.links.file_id && fileById.get(item.links.file_id)?.track_id === current.track_id),
  ) : projects;

  useEffect(() => {
    let active = true;
    const resumeId = context ? null : st().videoTarget ?? st().settings[lastVideo];
    if (st().videoTarget) st().set({ videoTarget: null });
    if (resumeId) setBusy(true);
    void Promise.all([api.listVideos(), api.listReleases(), api.listVideoTemplates()])
      .then(async ([videos, drafts, savedTemplates]) => {
        if (!active) return;
        setProjects(videos); setReleases(drafts); setTemplates(savedTemplates);
        if (resumeId && videos.some((item) => item.id === resumeId)) {
          const item = await api.getVideo(resumeId);
          if (active && !st().videoContext) reset(item);
        }
      }).catch((error) => { if (active) st().fail(error); })
      .finally(() => { if (active && resumeId && !st().videoContext?.intent) setBusy(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!context?.intent) return;
    let active = true;
    reset(null);
    setLabOpen(context.intent === "visual" || context.visual == null);
    setYoutubeIntent(context.intent === "youtube");
    if (context.intent === "youtube") {
      setBusy(true);
      void (async () => {
        const videos = await api.listVideos();
        for (const video of videos) {
          if (!((context.links.file_id && video.links.file_id === context.links.file_id)
            || (context.links.track_id && video.links.track_id === context.links.track_id))) continue;
          const item = await api.getVideo(video.id);
          if (!active) return;
          const exported = item.exports[0];
          if (exported) {
            openUploads(item.id, exported.path);
            break;
          }
        }
      })().catch((error) => { if (active) st().fail(error); }).finally(() => { if (active) setBusy(false); });
    }
    return () => { active = false; };
  }, [context]);

  function reset(item: VideoProject | null) {
    setProject(item);
    setDraft(item?.draft ?? draftFor(context));
    setPlayPath(null);
    setAudioMetadata(undefined);
    setLabOpen(false);
    setDirty(false);
    setFromTemplate(false);
    setSelectedText(null);
    setPlaying(false);
    seek(0);
    if (item && st().settings[lastVideo] !== item.id) st().saveSetting(lastVideo, item.id);
  }

  function seek(value: number) {
    playheadRef.current = value;
    setPlayhead(value);
  }

  const duration = Math.max(0.1, draft?.duration ?? 0.1);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const next = Math.min(duration, playheadRef.current + (now - last) / 1000);
      last = now;
      seek(next);
      if (next >= duration) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); }
    catch (error) { st().fail(error); }
    finally { setBusy(false); }
  }

  function openQueuedProject(id:string) {
    if(project?.id!==id) choose(async()=>reset(await api.getVideo(id)));
  }

  function choose(action: () => Promise<void>) {
    if (!dirty) { void run(action); return; }
    st().set({ dialog: {
      type: "confirm", title: "Discard video edits", message: "Discard your unsaved edits and switch video projects?",
      confirm: "Discard edits", onSubmit: action,
    } });
  }

  function patch(changes: Partial<VideoDraft>) {
    const key=Object.keys(changes).join(",");
    const t=changes.timeline;
    const group = !t ? key : t.text.length!==draft?.timeline.text.length ? "" :
      t.studio !== draft?.timeline.studio ? "mix" : t.text!==draft?.timeline.text ? "text"+selectedText : "trim";
    history.edit(previous => previous && { ...previous, ...changes },group);
    setPlayPath(null);
    setDirty(true);
  }

  function saveTemplate() {
    if (!draft) return;
    st().set({ dialog: {
      type: "prompt", title: "Save video template", label: "Template name", initial: draft.title.trim(), confirm: "Save template",
      onSubmit: async (name) => {
        await api.saveVideoTemplate(name, draft);
        setTemplates(await api.listVideoTemplates());
        st().toast("Video template saved", "ok");
      },
    } });
  }

  function useTemplate(template: VideoTemplate) {
    const next = draftFor(context);
    reset(null);
    setDraft({ ...next, ...template.draft, title: next.title || template.name, visual: next.visual, audio: next.audio, links: next.links });
    setFromTemplate(true);
    setDirty(true);
  }

  function sourcePath(kind: "visual" | "audio") {
    const source = draft?.[kind];
    if (!source) return null;
    if (source.kind === "indexed") {
      const file = fileById.get(source.id);
      return file && !file.missing ? file.path : null;
    }
    if (source.kind === "external") return source.path;
    return null;
  }

  async function save(): Promise<VideoProject> {
    if (!draft) throw new Error("Create a video project first.");
    const item = await api.saveVideo(project?.id ?? null, draft);
    if (st().settings[lastVideo] !== item.id) st().saveSetting(lastVideo, item.id);
    setProject(item);
    setDraft(item.draft);
    setDirty(false);
    setProjects(await api.listVideos());
    return item;
  }

  async function render() {
    const folder = await open({ directory: true, multiple: false, title: "Choose a folder for the MP4 export" });
    if (typeof folder !== "string") return;
    const item = await save();
    setPlaying(false);
    await enqueue(item,folder,[null]);
    st().toast("MP4 queued · See Render queue");
  }

  const visualPath = sourcePath("visual");
  const audioPath = sourcePath("audio");
  const audioFile = draft?.audio.kind === "indexed" ? fileById.get(draft.audio.id) : undefined;
  const matchedMetadata = audioMetadata?.path === audioPath ? audioMetadata : undefined;
  const sourceDuration = matchedMetadata?.duration ?? (audioFile?.duration_ms ? audioFile.duration_ms / 1000 : null);
  const editableArtwork = visualPath && /\.(png|jpe?g|webp|bmp|gif)$/i.test(visualPath);
  function useArtwork(id: string) {
    setPlaying(false);
    setPlayPath(null);
    patch({ visual: { kind: "indexed", id } });
    setLabOpen(false);
  }

  async function saveVideoArtwork(bytes: ArrayBuffer) {
    const id = await api.importCover(bytes);
    await st().refresh();
    useArtwork(id);
    patch({ fill: false });
    st().toast("Edited artwork added to video", "ok");
  }

  function useFullAudio() {
    if (!draft || !sourceDuration || sourceDuration < 0.1 || sourceDuration > 3600) return;
    setPlaying(false);
    setPlayPath(null);
    seek(0);
    patch({ duration: sourceDuration, audio_start: 0,
      timeline: fitTimeline({ ...draft.timeline, music_at: 0, music_out: null }, sourceDuration) });
  }
  const labels = {
    song: audioFile?.final_title ?? audioFile?.title ?? audioFile?.filename ?? (audioPath ? baseName(audioPath).replace(/\.[^.]+$/, "") : ""),
    artist: audioFile?.artist ?? audioFile?.tag_artist ?? "",
    title: draft?.title ?? "",
  };
  const good = !!draft?.title.trim() && (draft?.duration ?? 0) >= 0.1 && (draft?.duration ?? 0) <= 3600 && (draft?.audio_start ?? -1) >= 0;

  function linkField(key: keyof VideoLinks, label: string, options: [string, string][]) {
    if (!draft) return null;
    return <label className="min-w-0">{label}<select className="field mt-1" value={draft.links[key] ?? ""}
      onChange={(e) => patch({ links: { ...draft.links, [key]: e.target.value || null } })}>
      <option value="">None</option>
      {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select></label>;
  }

  const firstVideo = !draft && !context && !projects.length && !templates.length;
  return <div className="work-shell flex h-full min-w-0" data-start={firstVideo}>
    <aside hidden={!!draft&&hideList} className="w-48 min-w-36 max-w-[40%] resize-x shrink-0 overflow-auto border-r border-line bg-panel">
      <div className="project-heading space-y-2 border-b border-line p-2">
        <h1 className="font-semibold">Videos</h1>
        {!draft&&<QueueButton busy={busy} openProject={openQueuedProject}/>}
        {(visible.length>1 || query) && <input type="search" aria-label="Search videos" className="field" placeholder="Find a project" value={query} onChange={e=>setQuery(e.target.value)}/>}
        {context && <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-dim" title={context.name}>{context.name}</span>
          <button className="btn" onClick={() => st().set({ videoContext: null })}>Show all</button>
        </div>}
        {!firstVideo && <button className="btn w-full" disabled={busy} onClick={() => choose(async () => reset(null))}><Ico icon={ActionPlus} size={14}/>New video</button>}
      </div>
      <DraftRecovery kind="video" draft={draft} busy={busy} dirty={dirty} recover={d=>{reset(null);setDraft(d);setDirty(true);}}/>
      {query && !visible.some(v=>v.title.toLowerCase().includes(query.trim().toLowerCase())) && <p className="p-3 text-dim">No matching projects</p>}
      {visible.filter(v=>v.title.toLowerCase().includes(query.trim().toLowerCase())).map((item) => <button key={item.id} aria-current={project?.id===item.id?"page":undefined} className={`block w-full truncate border-b border-line p-2 text-left hover:bg-hover ${project?.id === item.id ? "bg-raised" : ""}`}
        disabled={busy} onClick={() => choose(async () => reset(await api.getVideo(item.id)))}>{item.title}</button>)}
      {templates.length > 0 && <section className="mt-2 border-t border-line">
        <h2 className="label px-2 py-2">Templates</h2>
        {templates.map((template) => <div className="flex items-center gap-1 border-b border-line px-2 py-1" key={template.id}>
          <button className="min-w-0 flex-1 truncate text-left hover:text-ink" disabled={busy} title={`New video from ${template.name}`}
            onClick={() => choose(async () => useTemplate(template))}>{template.name}</button>
          <button className="btn h-6 px-1.5" disabled={busy} aria-label={`Delete template ${template.name}`} onClick={() => st().set({ dialog: {
            type: "confirm", title: "Delete template", message: `Delete “${template.name}”? Saved video projects keep their edits.`,
            confirm: "Delete template", onSubmit: async () => {
              await api.removeVideoTemplate(template.id);
              setTemplates(await api.listVideoTemplates());
            },
          } })}>×</button>
        </div>)}
      </section>}
    </aside>
    {!draft ? <div className="flex flex-1 items-center justify-center p-4 text-dim">
      {busy ? "Opening project…" : visible.length ? "Select a project to see its timeline and exports." :
        <div className="studio-empty">
          <h2>Create a video</h2>
          <p>Pair a track with an image or clip, then add text and export an MP4.</p>
          <button className="btn btn-primary mt-3" onClick={() => reset(null)}><Ico icon={ActionPlus} size={14}/>{firstVideo ? "New video" : "Start a project"}</button>
        </div>}
    </div> :
      <div className="video-workbench min-w-0 flex-1">
        <header className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-2">
          <ProjectToggle kind="video"/>
          <ProjectTitle name={draft.title} dirty={dirty} fallback="New video"/>
          {(["undo","redo"] as const).map(action=><button key={action} className="btn" disabled={busy || !history[action]} onClick={()=>{
            history[action]?.(); setDirty(true); setPlaying(false); setPlayPath(null); setSelectedText(null); seek(0);
          }}>{action==="undo"?"Undo":"Redo"}</button>)}
          <button className="btn" disabled={busy || !good} onClick={() => void run(async () => { await save(); st().toast("Video project saved", "ok"); })}>Save project</button>
          <ActionMenu label="Project">
          <button className="btn" disabled={busy || draft.duration < 0.1 || draft.duration > 3600} onClick={saveTemplate}>Save as template…</button>
          {project && <button className="btn" disabled={busy||hasJobs} title={hasJobs?"Cancel or finish this project’s queued exports first":"Remove video project"} onClick={() => st().set({ dialog: {
            type: "confirm", title: "Remove video project", message: "Remove this project from Videos? Its exports stay on disk.",
            confirm: "Remove project", onSubmit: async () => {
              await api.removeVideo(project.id);
              if (st().settings[lastVideo] === project.id) st().saveSetting(lastVideo, "");
              setProjects(await api.listVideos());
              setProject(null); setDraft(null); setDirty(false); setPlayPath(null);
            },
          } })}>Remove project</button>}
          </ActionMenu>
          <button className="btn" disabled={busy} aria-expanded={labOpen} onClick={() => { setPlaying(false); setLabOpen(true); }}>Visual Lab</button>
          <button className="btn" disabled={busy || !good || !visualPath || !audioPath}
            title="Export several canvas sizes from this edit" onClick={()=>{setPlaying(false);setBatch(true);}}>Batch export</button>
          <QueueButton busy={busy} openProject={openQueuedProject}/>
          {batch&&<BatchVideo draft={draft} save={save} close={()=>setBatch(false)}/>}

          <button className="btn btn-primary" disabled={busy || !good || !visualPath || !audioPath}
            onClick={() => void run(render)}>Export MP4</button>
        </header>
        {(!good || !visualPath || !audioPath || youtubeIntent) && <p className="border-b border-line px-4 py-2 text-dim">
          {!visualPath ? "Choose a visual source to export an MP4." : !audioPath ? "Choose music to export an MP4."
            : !good ? "Set a title and a valid video length to export."
              : "After exporting, preview your MP4 here or continue to YouTube uploads."}
        </p>}
        <div className="video-grid">
          <div className="video-cut">
          <section className="video-stage">
            <div className={focusPreview?"fixed inset-0 z-50 flex flex-col justify-center gap-3 bg-bg p-5":"stage-view"}>
            {playPath ? <video key={playPath} controls src={convertFileSrc(playPath)} className={focusPreview?"max-h-[calc(100dvh-110px)] w-full bg-black object-contain":"max-h-[400px] w-full bg-black object-contain"} aria-label="Exported video" />
              : <TimelinePreview expanded={focusPreview} draft={draft} visualPath={visualPath} audioPath={audioPath} at={playhead} playing={playing} labels={labels}
                onAudioDuration={(path, duration) => setAudioMetadata({ path, duration })} />}
            <div className="mt-2 flex items-center justify-center gap-2">
              <button className="btn" onClick={()=>setFocusPreview(!focusPreview)}>{focusPreview?"Back to editor":"Expand preview"}</button>
              {!focusPreview && playPath && <button className="btn" onClick={() => setPlayPath(null)}>Show timeline preview</button>}
              {focusPreview && !playPath && <>
                <button className="btn" onClick={()=>{if(playhead>=duration) seek(0);setPlaying(!playing);}}>{playing?"Pause":"Play"}</button>
                <Slider aria-label="Expanded playhead" className="w-1/2" value={playhead} min={0} max={duration} step={0.01} onChange={e=>seek(+e.target.value)}/>
                <span className="num">{playhead.toFixed(2)} / {duration.toFixed(2)} s</span>
              </>}
            </div>
            </div>

          </section>
          <div className="timeline-scroll">
        <VideoTimeline file={audioFile} offset={draft.audio_start} timeline={draft.timeline} duration={duration} at={playhead} selected={selectedText} disabled={busy}
          hasVisual={draft.visual.kind !== "none"} hasMusic={draft.audio.kind !== "none"} playing={playing}
          onSeek={(value) => { setPlayPath(null); seek(value); }} onSelect={setSelectedText}
          onPlay={() => {
            setPlayPath(null);
            if (playhead >= duration) seek(0);
            setPlaying(!playing);
          }}
          onChange={(timeline) => { setPlayPath(null); patch({ timeline }); }} />
            </div>
          </div>
          <div className="work-tools" data-work-scroll>
          <SectionNav label="Video tools" items={["Media","Timing","Layers","Mix","Links",...(project?.exports.length?["Exports"]:[])]}/>
          <fieldset className="work-fields" disabled={busy}>
            <h2 data-work-section="Media">Project media</h2>
            <label>Video title<input className="field mt-1" value={draft.title} onChange={(e) => patch({ title: e.target.value })} /></label>
            <SourcePicker label="Image or video" value={draft.visual} files={visualFiles} onChange={(visual) => { setPlaying(false); setPlayPath(null); patch({ visual }); }} />
            {editableArtwork && visualPath && <CoverEditButton key={visualPath} {...(draft.visual.kind === "indexed"
              ? { fileId: draft.visual.id } : { assetPath: visualPath })}
              saveLabel="Use edited artwork in video" onSave={saveVideoArtwork} />}
            <SourcePicker label="Music" value={draft.audio} files={audioFiles} audio onChange={(audio) => {
              setPlaying(false);
              setPlayPath(null);
              setAudioMetadata(undefined);
              const duration = audio.kind === "indexed" ? fileById.get(audio.id)?.duration_ms : null;
              const initial = !fromTemplate && !project && draft.audio.kind === "none" && duration ? Math.max(0.1, Math.min(30, duration / 1000)) : draft.duration;
              // "Find this video under" follows the music: a link still pointing at the previous music (or empty,
              // or set before any music was chosen) moves to the new song. A link the user changed by hand stays.
              const previous = draft.audio.kind === "indexed" ? fileById.get(draft.audio.id) : undefined;
              const next = audio.kind === "indexed" ? fileById.get(audio.id) : undefined;
              const noMusicYet = draft.audio.kind === "none";
              const followsFile = noMusicYet || !draft.links.file_id || draft.links.file_id === previous?.id;
              const followsTrack = noMusicYet || !draft.links.track_id || draft.links.track_id === previous?.track_id;
              const links = {
                ...draft.links,
                ...(followsFile ? { file_id: next?.id ?? null } : {}),
                ...(followsTrack ? { track_id: next?.track_id ?? null } : {}),
              };
              patch({ audio, links, duration: initial, timeline: fitTimeline({...draft.timeline, studio:draft.timeline.studio && {...draft.timeline.studio,captions:[]}}, Math.max(0.1, initial)) });
            }} />
            {audioPath && <div className="flex flex-wrap items-center gap-2">
              <button className="btn" disabled={!sourceDuration || sourceDuration < 0.1 || sourceDuration > 3600} onClick={useFullAudio}>Use full audio</button>
              <span className="text-dim">{!sourceDuration ? (matchedMetadata ? "Audio duration is unavailable. Set the length in seconds." : "Reading audio duration…")
                : sourceDuration > 3600 ? "Tracks over one hour need a shorter selection." : fmtDuration(sourceDuration * 1000)}</span>
            </div>}
            <h2 data-work-section="Timing">Canvas and timing</h2>
            <div className="grid grid-cols-2 gap-2">
              <label>Canvas<select className="field mt-1" value={draft.aspect} onChange={(e) => patch({ aspect: e.target.value as VideoDraft["aspect"] })}>
                {Object.entries(shapes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
              <label>Framing<select className="field mt-1" value={draft.fill ? "fill" : "fit"} onChange={(e) => patch({ fill: e.target.value === "fill" })}>
                <option value="fit">Fit inside</option><option value="fill">Crop to fill</option>
              </select></label>
              <label>Music start (s)<input className="field mt-1" type="number" min="0" step="0.1" value={draft.audio_start} onChange={(e) => patch({ audio_start: Number(e.target.value) })} /></label>
              <label>Length (s)<input className="field mt-1" type="number" min="0.1" max="3600" step="0.1" value={draft.duration} onChange={(e) => {
                const duration = Number(e.target.value);
                seek(Math.min(playhead, Math.max(0.1, duration)));
                patch({ duration, timeline: duration >= 0.1 && duration <= 3600 ? fitTimeline(draft.timeline, duration) : draft.timeline });
              }} /></label>
              <label>Visual start (s)<input className="field mt-1" type="number" min={0} step="0.1" value={draft.timeline.visual_start}
                onChange={(e) => patch({ timeline: { ...draft.timeline, visual_start: constrain(Number(e.target.value), 0, 86400) } })} /></label>
              <label>Place music at (s)<input className="field mt-1" type="number" min={0} step="0.1" value={draft.timeline.music_at}
                onChange={(e) => {
                  const [music_at] = trimRange(Number(e.target.value), draft.timeline.music_out ?? duration, duration);
                  patch({ timeline: { ...draft.timeline, music_at } });
                }} /></label>
              <label>End music at (s)<input className="field mt-1" type="number" min={0.1} max={duration} step="0.1"
                value={draft.timeline.music_out ?? ""} placeholder={`End of video (${duration} s)`} onChange={(e) => {
                  const music_out = e.target.value ? constrain(Number(e.target.value), draft.timeline.music_at + 0.1, duration) : null;
                  patch({ timeline: { ...draft.timeline, music_out } });
                }} /></label>
            </div>
            <label className="flex items-center gap-2"><input type="checkbox" checked={draft.mix_original} onChange={(e) => patch({ mix_original: e.target.checked })} />Mix source video audio</label>
            <h2 data-work-section="Layers">Visual layers</h2>
            <PictureLayers files={visualFiles} at={playhead} duration={duration} layers={draft.timeline.layers}
              seek={t=>{setPlaying(false);seek(t);}} change={layers=>patch({timeline:{...draft.timeline,layers}})}/>
            <h2 data-work-section="Mix">Audio and captions</h2>
            <VideoMix file={audioFile} duration={sourceDuration} draft={draft} pause={()=>setPlaying(false)}
              change={studio=>patch({timeline:{...draft.timeline,studio}})}/>
            <section data-work-section="Links" className="grid grid-cols-2 gap-2 border-t border-line pt-3">
              <div className="col-span-2 flex flex-wrap items-center gap-2">
                <h2 className="label mr-auto">Find this video under</h2>
                {(() => {
                  const music = draft.audio.kind === "indexed" ? fileById.get(draft.audio.id) : undefined;
                  if (!music || (draft.links.file_id === music.id && draft.links.track_id === (music.track_id ?? null))) return null;
                  return <button className="btn" title="Point Track and File at the music this video uses"
                    onClick={() => patch({ links: { ...draft.links, file_id: music.id, track_id: music.track_id ?? null } })}>Match the music</button>;
                })()}
              </div>
              <p className="col-span-2 -mt-1 text-faint">Track and File follow the music you pick, unless you change them here.</p>
              {linkField("track_id", "Track", tracks)}
              {linkField("file_id", "File", usable.map((file) => [file.id, file.filename]))}
              {linkField("release_id", "Release", releases.map((release) => [release.id, release.title]))}
              {linkField("collection_id", "Collection", collections.map((collection) => [collection.id, collection.name]))}
            </section>
            {project?.exports.length ? <div className="space-y-2 border-t border-line pt-3" data-work-section="Exports">
              <h2 className="label">Exported MP4s</h2>
              {project.exports.map((output) => <div key={output.path} className="flex flex-wrap items-center gap-2 border-b border-line pb-2">
                <span className="w-full truncate" title={output.path}>{baseName(output.path)}</span>
                <button className="btn" onClick={() => { setPlaying(false); setPlayPath(output.path); }}>Preview export</button>
                <button className="btn" onClick={() => reveal(output.path)}>Reveal</button>
                <button className="btn" disabled={busy} onClick={() => openUploads(project.id, output.path)}>Upload to YouTube…</button>
                <DriveButton projectId={project.id} exportPath={output.path} name={baseName(output.path)}/>
              </div>)}
            </div> : null}
            <FfmpegNotice why="export videos as MP4" />
          </fieldset>
          </div>
        </div>
        {labOpen && <VisualLab title={draft.title} disabled={busy} onUse={useArtwork} onClose={() => setLabOpen(false)} />}
      </div>}
  </div>;
}
