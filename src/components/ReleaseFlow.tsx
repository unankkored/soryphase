import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { copyText, openRelease, openVideos, reveal } from "../actions";
import { closeReleaseFlow, openReleaseFlow, useReleaseFlow } from "../releaseFlowStore";
import {
  api,
  errText,
  SPLIT_ROLES,
  type Archived,
  type CheckAction,
  type DistributorProfile,
  type DistributorReport,
  type DraftTrack,
  type Packaged,
  type Release,
  type ReleaseDraft,
  type Split,
} from "../api";
import { collaboratorsKey, readCollaborators } from "../collaborators";
import { fmtDuration, plural } from "../format";
import { addDays, daysUntil, PITCH_DAYS, shortDate, suggestedDate } from "../releaseDates";
import { useStore } from "../store";
import { Modal } from "../ui";
import {ReleaseIssue} from "./ReleaseIssue";
import { CoverDrop } from "./CoverDrop";
import { FfmpegNotice } from "./Ffmpeg";
import { MetadataClipboard } from "./ReleaseDistribution";

// ---------------------------------------------------------------- opening the flow from anywhere

export { openReleaseFlow, selectedTrackIds } from "../releaseFlowStore";

/** Mount once near the app root. */
export function ReleaseFlowHost() {
  const trackIds = useReleaseFlow((s) => s.trackIds);
  if (!trackIds) return null;
  const close = closeReleaseFlow;
  if (trackIds.length === 0) return <SongPicker onClose={close} onPick={(ids) => openReleaseFlow(ids)} />;
  return <ReleaseFlow key={trackIds.join(",")} trackIds={trackIds} onClose={close} />;
}

// ---------------------------------------------------------------- choosing songs

const STATUS_ORDER = ["release_ready", "final", "master", "mix", "arrangement", "wip", "demo", "sketch", "idea"];

function SongPicker({ onClose, onPick }: { onClose: () => void; onPick: (trackIds: string[]) => void }) {
  const files = useStore((s) => s.files);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const songs = useMemo(() => {
    const byTrack = new Map<string, (typeof files)[number]>();
    for (const f of files) {
      if (f.kind !== "audio" || f.missing || !f.track_id) continue;
      const current = byTrack.get(f.track_id);
      if (!current || (f.preferred && !current.preferred) || (!current.preferred && f.mtime > current.mtime)) byTrack.set(f.track_id, f);
    }
    const rank = (s: string | null) => { const i = STATUS_ORDER.indexOf(s ?? ""); return i < 0 ? 99 : i; };
    const q = query.trim().toLowerCase();
    return [...byTrack.values()]
      .filter((f) => !q || `${f.final_title ?? ""} ${f.title ?? ""} ${f.filename} ${f.artist ?? ""}`.toLowerCase().includes(q))
      .filter((f) => f.status !== "live" && f.status !== "archived")
      .sort((a, b) => rank(a.status) - rank(b.status) || b.mtime - a.mtime);
  }, [files, query]);
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <Modal title="What are you releasing?" width={620} onClose={onClose} footer={<>
      <span className="mr-auto text-dim">{chosen.length ? `${plural(chosen.length, "song")} chosen` : "Choose songs in track order"}</span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" disabled={!chosen.length} onClick={() => onPick(chosen)}>
        {chosen.length > 1 ? `Release ${chosen.length} songs` : "Release"}
      </button>
    </>}>
        <div className="sticky top-0 z-10 border-b border-line bg-panel px-4 py-3">
          <input className="field" aria-label="Search songs to release" autoFocus placeholder="Search songs" value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && songs[0] && chosen.length === 0) onPick([songs[0].track_id!]); }} />
          <div className="mt-2 text-dim">Pick one song for a single, or several for an EP or album, in track order.</div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto py-1">
          {songs.length === 0 && <div className="p-8 text-center text-dim">No songs found. Add your export folder first.</div>}
          {songs.map((f) => {
            const n = chosen.indexOf(f.track_id!);
            return (
              <button key={f.track_id} aria-pressed={n >= 0} className={`flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-hover ${n >= 0 ? "bg-accent-soft" : ""}`} onClick={() => toggle(f.track_id!)}>
                <span className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-[11px] ${n >= 0 ? "border-accent bg-accent text-[var(--color-on-accent)]" : "border-line-strong text-transparent"}`}>{n >= 0 ? n + 1 : ""}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{f.final_title || f.title || f.filename}</span>
                {f.artist && <span className="shrink-0 text-dim">{f.artist}</span>}
                {f.status && <span className="shrink-0 rounded-full bg-raised px-2 py-0.5 text-[11px] text-dim">{f.status.replace("_", " ")}</span>}
              </button>
            );
          })}
        </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- the flow

interface Outputs {
  zip: boolean;
  convert: boolean;
  video: boolean;
  discord: boolean;
}

interface ArtistDefaults {
  genre: string;
  language: string;
  copyright_template: string;
  label: string;
  credits: string;
  explicit: string;
  distributor: string;
  cover_file_id: string | null;
  outputs: Outputs;
}

const REQUIRED_LABELS: Record<string, string> = {
  release_date: "Release date",
  language: "Language",
  copyright: "Copyright",
  label: "Label",
  explicit: "Explicit flags",
};

const SHOWN_NOTES = new Set(["date_tight", "loud", "quiet", "title_caps"]);

function actionLabel(action: CheckAction): string {
  if (action.kind === "set_date") return `Use ${shortDate(action.value)}`;
  if (action.kind === "measure_loudness") return "Measure";
  return `Use “${action.value}”`;
}

/** Suggests a Friday three weeks out, and once a date is set, when to pitch and upload. */
function DateHint({ date, onPick }: { date: string | null; onPick: (date: string) => void }) {
  const suggestion = suggestedDate();
  if (!date) {
    return <button className="mt-1 text-accent hover:underline" onClick={() => onPick(suggestion)}>Use {shortDate(suggestion)}, 3 weeks out</button>;
  }
  const away = daysUntil(date);
  if (away < 0) return <p className="mt-1 text-warn">This date has passed.</p>;
  const pitch = addDays(date, -PITCH_DAYS);
  return (
    <p className="mt-1 text-dim" title="Most distributors need 2–3 weeks to reach every store. Spotify editorial pitches close 7 days before release.">
      {away === 0 ? "Today" : `In ${plural(away, "day")}`}
      {away >= PITCH_DAYS ? ` · pitch to Spotify by ${shortDate(pitch)}` : " · too late to pitch to Spotify"}
    </p>
  );
}

function ReleaseFlow({ trackIds, onClose }: { trackIds: string[]; onClose: () => void }) {
  const files = useStore((s) => s.files);
  const artists = useStore((s) => s.artists);
  const settings = useStore((s) => s.settings);
  const st = useStore.getState;

  const [release, setRelease] = useState<Release | null>(null);
  const [draft, setDraft] = useState<ReleaseDraft | null>(null);
  const [profiles, setProfiles] = useState<DistributorProfile[]>([]);
  const [outputs, setOutputs] = useState<Outputs>({ zip: false, convert: true, video: false, discord: false });
  const [remember, setRemember] = useState(true);
  const [stage, setStage] = useState<"edit" | "working" | "done">("edit");
  const [closing, setClosing] = useState(false);
  const [checked, setChecked] = useState<{ draft: ReleaseDraft; convert: boolean; report: DistributorReport }>();
  const [measurementRevision, setMeasurementRevision] = useState(0);
  const [packed, setPacked] = useState<Packaged | null>(null);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [showSplits, setShowSplits] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const [archived, setArchived] = useState<Archived | null>(null);
  const [archiving, setArchiving] = useState(false);
  const touched = useRef(false);
  const measured = useRef(new Set<string>());
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const packageDir = settings["release.package_dir"] ?? "";

  // Create the draft straight away so every check runs on real data.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const list = await api.listDistributors();
        if (!alive) return;
        const made = await invoke<Release>("quick_release_start", { trackIds });
        if (!alive) return;
        const preferred=useReleaseFlow.getState().fileIds;
        if(preferred) {
          const files=st().files;
          made.draft.tracks.forEach((track,i)=>{
            const choice=files.find(f=>f.id===preferred[i] && f.track_id===trackIds[i] && f.kind==="audio"&&!f.missing);
            if(choice && !files.some(f=>f.track_id===choice.track_id && f.master_hash)) track.file_id=choice.id;
          });
        }
        setRelease(made);
        setDraft(made.draft);
        setProfiles(list);
        if (made.draft.artist_id) {
          const d = await invoke<ArtistDefaults>("artist_release_defaults", { artistId: made.draft.artist_id });
          if (alive) setOutputs(d.outputs);
        }
      } catch (e) {
        if (alive) setError(errText(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [trackIds]);

  // The debounce, Close and Package all write through the same queue.
  function persistDraft(id: string, snapshot: ReleaseDraft) {
    const pending = saveQueue.current.then(() => api.saveRelease(id, snapshot));
    saveQueue.current = pending.catch(() => undefined);
    return pending;
  }

  useEffect(() => {
    if (!release || !draft?.title.trim() || closing || stage !== "edit") return;
    let current = true;
    const timer = window.setTimeout(async () => {
      try {
        await persistDraft(release.id, draft);
        if (!current) return;
        const report = await api.checkRelease(release.id, outputs.convert);
        if (current) setChecked({ draft, convert: outputs.convert, report });
      } catch (e) {
        if (current) setError(errText(e));
      }
    }, touched.current ? 500 : 0);
    return () => { current = false; window.clearTimeout(timer); };
  }, [release?.id, draft, outputs.convert, closing, stage, measurementRevision]);

  // Measure loudness for the chosen versions in the background, once each, when FFmpeg is available.
  const measure = async (ids: string[]) => {
    const todo = ids.filter((id) => !measured.current.has(id));
    if (!todo.length || !release) return;
    todo.forEach((id) => measured.current.add(id));
    setMeasuring(true);
    try {
      await api.measureLoudness(todo);
      await st().refresh();
      setMeasurementRevision((revision) => revision + 1);
    } catch (e) {
      // FFmpeg missing is not an error worth interrupting the release for; the check says loudness is unmeasured.
      if (!/FFmpeg/i.test(errText(e))) st().fail(e);
    } finally {
      setMeasuring(false);
    }
  };
  useEffect(() => {
    if (!release || !draft) return;
    const ids = draft.tracks.map((t) => t.file_id).filter((id): id is string => !!id && files.find((f) => f.id === id)?.lufs == null);
    void measure(ids);
  }, [release?.id, draft?.tracks.map((t) => t.file_id).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (action: CheckAction) => {
    if (!draft) return;
    if (action.kind === "set_date") patch({ release_date: action.value });
    else if (action.kind === "set_track_title") patchTrack(action.position - 1, { title_override: action.value });
    else if (action.kind === "measure_loudness") {
      measured.current.clear();
      void measure(draft.tracks.map((t) => t.file_id).filter((id): id is string => !!id));
    } else {
      // Tracks that carry the release title follow it.
      patch({
        title: action.value,
        tracks: draft.tracks.map((t) => ((t.title_override ?? t.default_title) === action.from ? { ...t, title_override: action.value } : t)),
      });
    }
  };

  const patch = (changes: Partial<ReleaseDraft>) => {
    touched.current = true;
    setError("");
    setDraft((d) => (d ? { ...d, ...changes } : d));
  };
  const patchTrack = (i: number, changes: Partial<DraftTrack>) =>
    draft && patch({ tracks: draft.tracks.map((t, n) => (n === i ? { ...t, ...changes } : t)) });
  const move = (i: number, by: -1 | 1) => {
    if (!draft) return;
    const tracks = [...draft.tracks];
    const j = i + by;
    if (!tracks[i] || !tracks[j]) return;
    [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
    patch({ tracks });
  };

  const close = async (expand = false) => {
    if (closing || stage === "working" || archiving || (!draft && !error)) return;
    setClosing(true);
    try {
      if (release && draft && stage === "edit") {
        if (expand || touched.current) await persistDraft(release.id, draft);
        else {
          await saveQueue.current;
          await api.removeRelease(release.id);
        }
      }
      await st().refresh();
      onClose();
      if (expand && release) openRelease(release.id);
    } catch (e) {
      setError(errText(e));
      setClosing(false);
    }
  };

  const profile = profiles.find((p) => p.id === (draft?.distributor || "none"));
  const artistName = artists.find((a) => a.id === draft?.artist_id)?.name;
  const cover = files.find((f) => f.id === draft?.artwork_id);
  const report = checked && checked.draft === draft && checked.convert === outputs.convert ? checked.report : null;
  const blockers = report?.checks.filter((c) => c.level === "blocker") ?? [];
  const warnings = report?.checks.filter((c) => c.level === "warning") ?? [];
  // Notes worth reading here; reminders and identifier notes stay in the full report.
  const infos = report?.checks.filter((c) => c.level === "info" && SHOWN_NOTES.has(c.code)) ?? [];
  const missing = useMemo(() => {
    if (!draft || !profile) return [] as string[];
    const out: string[] = [];
    if (!draft.artist_id) out.push("Artist");
    if (!draft.genre.trim()) out.push("Genre");
    // The release date is not listed: its check below offers a date to use.
    for (const key of profile.required.filter((k) => k !== "release_date")) {
      const empty =
        key === "language" ? !draft.language?.trim() :
        key === "copyright" ? !draft.copyright.trim() :
        key === "label" ? !draft.label?.trim() :
        key === "explicit" ? draft.tracks.some((t) => !t.explicit) : false;
      if (empty) out.push(REQUIRED_LABELS[key] ?? key);
    }
    return out;
  }, [draft, profile]);
  const needs = (key: string) => profile?.required.includes(key) ?? false;
  const canFinish = !!draft && !!draft.title.trim() && blockers.length === 0 && !!report;

  async function chooseFolder(): Promise<string | null> {
    const picked = await open({ directory: true, multiple: false, title: "Where should release packages go?", defaultPath: packageDir || undefined });
    if (typeof picked !== "string") return null;
    st().saveSetting("release.package_dir", picked);
    return picked;
  }

  async function finish() {
    if (!release || !draft || closing || stage !== "edit" || !canFinish) return;
    setStage("working");
    setError("");
    try {
      const destination = packageDir || (await chooseFolder());
      if (!destination) { setStage("edit"); return; }
      const saved = await persistDraft(release.id, draft);
      setRelease(saved);
      if (remember && draft.artist_id) {
        await invoke("remember_release_defaults", { releaseId: saved.id });
        const d = await invoke<ArtistDefaults>("artist_release_defaults", { artistId: draft.artist_id });
        await invoke("save_artist_release_defaults", { artistId: draft.artist_id, defaults: { ...d, outputs } });
      }
      const result = await api.packageReleaseWith(saved.id, destination, { convert: outputs.convert, zip: outputs.zip });
      setPacked(result);
      if (outputs.discord) {
        await api.queueDiscord(saved.id).catch((e) => st().toast(`Package made, but Discord: ${errText(e)}`, "error"));
      }
      setRelease(await api.getRelease(saved.id));
      setStage("done");
      await st().refresh();
    } catch (e) {
      setError(errText(e));
      setStage("edit");
    }
  }

  async function markSubmitted() {
    if (!release || !draft) return;
    const next = { ...draft, distribution_status: "submitted" as const };
    try {
      setRelease(await persistDraft(release.id, next));
      setDraft(next);
      st().toast(`Marked as submitted to ${profile?.name ?? "your distributor"}`, "ok");
      await st().refresh();
      onClose();
    } catch (e) {
      st().fail(e);
    }
  }

  async function archive() {
    if (!release || !draft) return;
    const saved = settings["release.archive_dir"] ?? "";
    let destination = saved;
    if (!destination) {
      const picked = await open({ directory: true, multiple: false, title: "Where should release archives go?" });
      if (typeof picked !== "string") return;
      st().saveSetting("release.archive_dir", picked);
      destination = picked;
    }
    setArchiving(true);
    try {
      await persistDraft(release.id, draft);
      setArchived(await api.archiveRelease(release.id, destination));
    } catch (e) {
      st().fail(e);
    } finally {
      setArchiving(false);
    }
  }

  const splits = draft?.splits ?? [];
  const setSplit = (i: number, changes: Partial<Split>) => patch({ splits: splits.map((s, n) => (n === i ? { ...s, ...changes } : s)) });
  const people = useMemo(() => {
    const names = new Set<string>();
    if (artistName) names.add(artistName);
    for (const c of readCollaborators(settings[collaboratorsKey])) if (c.name) names.add(c.name);
    for (const s of splits) if (s.name) names.add(s.name);
    return [...names];
  }, [artistName, settings, splits]);
  const shareTotal = (position: number) => splits.filter((s) => s.track == null || s.track === position).reduce((sum, s) => sum + (s.share ?? 0), 0);
  const hasShares = splits.some((s) => s.share != null);

  // ---------------------------------------------------------------- render

  const shell = (body: React.ReactNode, footer?: React.ReactNode) => (
    <Modal title={stage === "done" ? "Ready to upload" : draft?.title.trim() ? `Release “${draft.title.trim()}”` : "Release"}
      width={920} onClose={() => void close()} footer={footer}>
      {draft && <p className="border-b border-line px-4 py-1 text-dim">{plural(draft.tracks.length, "track")}{artistName ? ` · ${artistName}` : ""}</p>}
      <fieldset className="min-w-0" disabled={stage === "working" || closing}>{body}</fieldset>
    </Modal>
  );

  if (error && !draft) return shell(<div className="p-6 text-[#d47878]">{error}</div>);
  if (!draft || !release) return shell(<div className="p-10 text-center text-dim">Preparing the release…</div>);

  if (stage === "done" && packed) {
    return shell(
      <div className="p-4">
        <div className="mb-4 rounded-lg border border-ok/50 bg-ok/10 px-3 py-2">
          Package written{packed.converted ? ` · ${plural(packed.converted, "track")} converted to fit ${profile?.name}` : ""}{packed.zip ? " · ZIP included" : ""}.
          <span className="block select-text text-dim">{packed.folder}</span>
        </div>
        <ol className="mb-4 space-y-3">
          <li className="flex flex-wrap items-center gap-2">
            <span className="w-5 text-dim">1.</span>
            <span className="mr-auto">Open {profile && profile.id !== "none" ? profile.name : "your distributor"} and start a new release.</span>
            {profile && profile.id !== "none" && (
              <button className="btn btn-primary" onClick={() => void invoke("open_distributor_page", { distributor: profile.id }).catch((e) => st().fail(e))}>
                Open {profile.name}
              </button>
            )}
          </li>
          <li className="flex flex-wrap items-center gap-2">
            <span className="w-5 text-dim">2.</span>
            <span className="mr-auto">Drag the audio and cover from the package folder into the upload page.</span>
            <button className="btn" onClick={() => reveal(packed.folder)}>Open package folder</button>
          </li>
          <li>
            <div className="flex items-center gap-2"><span className="w-5 text-dim">3.</span><span>Paste each field. Press <b>Copy next</b> and paste, in the order the form asks.</span></div>
          </li>
        </ol>
        <div className="-mx-4 border-t border-line">
          <MetadataClipboard draft={draft} artist={artistName} required={profile && profile.id !== "none" ? profile.required : undefined} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn" onClick={() => { onClose(); openVideos({ name: draft.title, links: { release_id: release.id },
            audio: draft.tracks[0]?.file_id ? { kind: "indexed", id: draft.tracks[0].file_id } : undefined,
            visual: draft.artwork_id ? { kind: "indexed", id: draft.artwork_id } : undefined }); }}>Make a video for it</button>
          <button className="btn" onClick={() => void copyText(packed.folder, "package path")}>Copy package path</button>
          <button className="btn" disabled={archiving} title="One ZIP with the masters, FL Studio projects, stems, lyrics, cover and metadata, so you can redo this release later"
            onClick={() => void archive()}>{archiving ? "Archiving…" : "Archive release"}</button>
          {(draft.splits?.length ?? 0) > 0 && <button className="btn" onClick={() => void api.splitsSheet(release.id).then((t) => copyText(t, "credits and splits")).catch((e) => st().fail(e))}>
            Copy credits and splits</button>}
        </div>
        {archived && <div className="mt-3 rounded-lg border border-line px-3 py-2">
          Archived {plural(archived.files, "file")} ({(archived.bytes / 1_048_576).toFixed(0)} MB before compression).
          <span className="block select-text text-dim">{archived.zip}</span>
          {archived.without_project.length > 0 && <span className="block text-warn">
            No FL Studio project is linked for track {archived.without_project.join(", ")}. Link it in the inspector to include it next time.</span>}
          <button className="btn btn-ghost mt-1 px-1.5" onClick={() => reveal(archived.zip)}>Show in folder</button>
        </div>}
      </div>,
      <>
        <span className="mr-auto text-dim">After you submit, mark it here so the status stays right.</span>
        <button className="btn" onClick={onClose}>Done for now</button>
        <button className="btn btn-primary" onClick={() => void markSubmitted()}>I've submitted it</button>
      </>,
    );
  }

  return shell(
    <div className="divide-y divide-line">
      {/* Tracks */}
      <section className="px-4 py-3">
        {draft.tracks.map((t, i) => {
          const file = files.find((f) => f.id === t.file_id);
          const versions = files.filter((f) => f.track_id && f.track_id === file?.track_id && f.kind === "audio" && !f.missing);
          return (
            <div key={`${t.file_id}-${i}`} className="grid grid-cols-[22px_minmax(0,1fr)_minmax(0,1fr)_110px_auto] items-center gap-2 py-1">
              <span className="num text-dim">{i + 1}</span>
              <input className="field" aria-label={`Title of track ${i + 1}`} placeholder={t.default_title} value={t.title_override ?? ""}
                onChange={(e) => patchTrack(i, { title_override: e.target.value || null })} title="Public title. Leave empty to use the track's title." />
              <select className="field" aria-label={`Audio for track ${i + 1}`} value={t.file_id ?? ""} onChange={(e) => patchTrack(i, { file_id: e.target.value })}
                title="Which version is released">
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.filename}{v.version_label ? ` · ${v.version_label}` : ""}{v.duration_ms ? ` · ${fmtDuration(v.duration_ms)}` : ""}{v.preferred ? " ★" : ""}
                  </option>
                ))}
              </select>
              <select className={`field ${t.explicit ? "" : needs("explicit") ? "border-warn text-warn" : ""}`} aria-label={`Explicit for track ${i + 1}`}
                value={t.explicit ?? ""} onChange={(e) => patchTrack(i, { explicit: (e.target.value || null) as DraftTrack["explicit"] })}>
                <option value="">Explicit?</option>
                <option value="clean">Clean</option>
                <option value="explicit">Explicit</option>
              </select>
              <span className="flex items-center gap-1">
                {file?.lufs != null && <span className={`num w-[74px] text-right ${file.true_peak_db != null && file.true_peak_db > -1 ? "text-warn" : "text-dim"}`}
                  title={`Loudness ${file.lufs.toFixed(1)} LUFS, true peak ${file.true_peak_db?.toFixed(1)} dBTP. Streaming services play at about -14 LUFS.`}>
                  {file.lufs.toFixed(1)} LUFS</span>}
                <button className="btn btn-ghost px-1.5" title="Play" disabled={!file} onClick={() => file && st().play(file.id, [file.id])}>▶</button>
                {draft.tracks.length > 1 && <>
                  <button className="btn btn-ghost px-1.5" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button className="btn btn-ghost px-1.5" aria-label="Move down" disabled={i === draft.tracks.length - 1} onClick={() => move(i, 1)}>↓</button>
                </>}
              </span>
            </div>
          );
        })}
      </section>

      {/* Details + cover */}
      <section className="grid grid-cols-[1fr_220px] gap-5 px-4 py-3">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          <label className="col-span-2">Release title
            <input className={`field mt-1 ${draft.title.trim() ? "" : "border-warn"}`} value={draft.title} onChange={(e) => patch({ title: e.target.value })} placeholder="Name of the single, EP or album" />
          </label>
          <label>Artist
            <select className={`field mt-1 ${draft.artist_id ? "" : "border-warn"}`} value={draft.artist_id ?? ""} onChange={(e) => patch({ artist_id: e.target.value || null })}>
              <option value="">Choose…</option>
              {artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label>Distributor
            <select className="field mt-1" value={draft.distributor || "none"} onChange={(e) => patch({ distributor: e.target.value === "none" ? "" : e.target.value })}>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>Genre
            <input className={`field mt-1 ${draft.genre.trim() ? "" : "border-warn"}`} value={draft.genre} onChange={(e) => patch({ genre: e.target.value })} />
          </label>
          <div>
            <label>Release date
              <input className={`field mt-1 ${draft.release_date || !needs("release_date") ? "" : "border-warn"}`} type="date" value={draft.release_date ?? ""}
                onChange={(e) => patch({ release_date: e.target.value || null })} />
            </label>
            <DateHint date={draft.release_date} onPick={(value) => patch({ release_date: value })} />
          </div>
          <label>Language
            <input className={`field mt-1 ${draft.language?.trim() || !needs("language") ? "" : "border-warn"}`} placeholder="e.g. English, Instrumental" value={draft.language ?? ""}
              onChange={(e) => patch({ language: e.target.value })} />
          </label>
          <label>Copyright
            <input className={`field mt-1 ${draft.copyright.trim() || !needs("copyright") ? "" : "border-warn"}`} value={draft.copyright} onChange={(e) => patch({ copyright: e.target.value })} />
          </label>
          {!showAll ? (
            <button className="col-span-2 justify-self-start text-dim underline-offset-2 hover:text-ink hover:underline" onClick={() => setShowAll(true)}>
              More: label, credits, UPC, ISRC{draft.tracks.some((t) => t.isrc) ? " (kept from last time)" : ""}
            </button>
          ) : (
            <>
              <label>Label (optional)<input className="field mt-1" value={draft.label ?? ""} onChange={(e) => patch({ label: e.target.value })} /></label>
              <label>UPC / EAN (only if you have one)<input className="field num mt-1" value={draft.upc ?? ""} onChange={(e) => patch({ upc: e.target.value })} /></label>
              <label className="col-span-2">Credits (optional)<input className="field mt-1" value={draft.credits} onChange={(e) => patch({ credits: e.target.value })} /></label>
              <div className="col-span-2">
                <div className="mb-1">ISRC <span className="text-dim">· one per song, from your distributor. Saved with the song, so a re-release or compilation reuses it.</span></div>
                <div className="grid grid-cols-2 gap-2">
                  {draft.tracks.map((t, i) => (
                    <label key={i} className="flex items-center gap-2">
                      <span className="w-[140px] shrink-0 truncate text-dim">{i + 1}. {t.title_override || t.default_title}</span>
                      <input className="field num" placeholder="CC-XXX-YY-NNNNN" aria-label={`ISRC for track ${i + 1}`} value={t.isrc ?? ""}
                        onChange={(e) => patchTrack(i, { isrc: e.target.value || null })} />
                    </label>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
        <div>
          <div className="mb-1">Cover</div>
          <CoverDrop key={release.id} path={cover?.path} fileId={cover?.id} label="Release cover" onChange={(id) => patch({ artwork_id: id })} />
        </div>
      </section>

      {/* Credits and splits */}
      <section className="px-4 py-3">
        <div className="flex items-center gap-3">
          <button className="font-semibold hover:text-silver" aria-expanded={showSplits} onClick={() => setShowSplits(!showSplits)}>
            {showSplits ? "▾" : "▸"} Credits and splits
          </button>
          <span className="text-dim">{splits.length ? `${splits.length} ${splits.length === 1 ? "person" : "people"}${hasShares ? "" : " · credits only"}` : "Who wrote, produced and played on it, and who gets what share"}</span>
          {splits.length > 0 && <button className="btn btn-ghost ml-auto px-1.5" onClick={() => void persistDraft(release.id, draft)
            .then(() => api.splitsSheet(release.id)).then((t) => copyText(t, "credits and splits")).catch((e) => st().fail(e))}>Copy sheet</button>}
        </div>
        {showSplits && <div className="mt-2">
          <datalist id="split-people">{people.map((p) => <option key={p} value={p} />)}</datalist>
          {splits.map((s, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_170px_90px_120px_auto] items-center gap-2 py-0.5">
              <input className="field" list="split-people" placeholder="Name" aria-label={`Name ${i + 1}`} value={s.name} onChange={(e) => setSplit(i, { name: e.target.value })} />
              <select className="field" aria-label={`Role ${i + 1}`} value={s.role} onChange={(e) => setSplit(i, { role: e.target.value })}>
                {SPLIT_ROLES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
              <label className="flex items-center gap-1">
                <input className="field num" type="number" min={0} max={100} step={0.5} placeholder="—" aria-label={`Share ${i + 1}`} value={s.share ?? ""}
                  onChange={(e) => setSplit(i, { share: e.target.value === "" ? null : Math.min(100, Math.max(0, Number(e.target.value))) })} />%
              </label>
              <select className="field" aria-label={`Track ${i + 1}`} value={s.track ?? ""} onChange={(e) => setSplit(i, { track: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{draft.tracks.length > 1 ? "Every track" : "The track"}</option>
                {draft.tracks.length > 1 && draft.tracks.map((t, n) => <option key={n} value={n + 1}>{n + 1}. {t.title_override || t.default_title}</option>)}
              </select>
              <button className="btn btn-ghost px-1.5" aria-label={`Remove ${s.name || "row"}`} onClick={() => patch({ splits: splits.filter((_, n) => n !== i) })}>✕</button>
            </div>
          ))}
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <button className="btn" onClick={() => patch({ splits: [...splits, { name: splits.length ? "" : artistName ?? "", role: "writer", share: null, track: null }] })}>Add person</button>
            {hasShares && draft.tracks.map((_, n) => {
              const total = shareTotal(n + 1);
              return <span key={n} className={Math.abs(total - 100) < 0.01 ? "text-ok" : "text-warn"}>{draft.tracks.length > 1 ? `Track ${n + 1}: ` : "Shares: "}{total}%</span>;
            })}
            <span className="ml-auto text-dim">Goes into credits.txt in the package. A record, not a contract.</span>
          </div>
        </div>}
      </section>

      {/* Check */}
      <section className="px-4 py-3">
        <div className="mb-1 flex items-center gap-3">
          <span className="font-semibold">{profile && profile.id !== "none" ? `Ready for ${profile.name}?` : "Ready?"}</span>
          {!report ? <span className="text-dim">Checking…</span> : blockers.length === 0 ? (
            <span className="text-ok">Yes{warnings.length ? `, with ${plural(warnings.length, "thing")} to check` : ""}</span>
          ) : (
            <span className="text-[#d47878]">{plural(blockers.length, "thing")} to fix first</span>
          )}
        </div>
        {missing.length > 0 && <div className="mb-1 text-warn">Missing · {missing.join(", ")}</div>}
        {measuring && <div className="mb-1 text-dim">Measuring loudness…</div>}
        <FfmpegNotice className="my-2" why="measure loudness and convert files your distributor won't take"
          onInstalled={() => { measured.current.clear(); void measure(draft.tracks.map((t) => t.file_id).filter((id): id is string => !!id)); }} />
        {[...blockers, ...warnings, ...infos].map((c, i) => (
          <div key={i} className="grid grid-cols-[50px_70px_1fr_auto] items-start gap-2 py-0.5">
            <span className={c.level === "blocker" ? "text-[#d47878]" : c.level === "warning" ? "text-warn" : "text-dim"}>{c.level === "blocker" ? "Blocker" : c.level === "warning" ? "Warn" : "Note"}</span>
            <span className="text-dim">{c.scope}</span>
            {c.level==="info"?<span>{c.message}</span>:<ReleaseIssue issue={c} expand={()=>setShowAll(true)}/>}
            {c.action ? <button className="btn h-6 px-2" disabled={c.action.kind === "measure_loudness" && measuring} onClick={() => apply(c.action!)}>{actionLabel(c.action)}</button> : <span />}
          </div>
        ))}
      </section>

      {/* Outputs */}
      <section className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
        <label className="flex items-center gap-1.5" title="Lossless files that don't fit the distributor are written as converted copies. Originals are never changed.">
          <input type="checkbox" className="accent-[var(--color-accent)]" disabled={!profile?.audio.convert} checked={outputs.convert && !!profile?.audio.convert}
            onChange={(e) => setOutputs({ ...outputs, convert: e.target.checked })} />
          Convert audio to fit
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" className="accent-[var(--color-accent)]" checked={outputs.zip} onChange={(e) => setOutputs({ ...outputs, zip: e.target.checked })} />
          Also make a ZIP
        </label>
        <label className="flex items-center gap-1.5" title="Posts the release summary to your Discord webhook (set it up under Settings → Discord)">
          <input type="checkbox" className="accent-[var(--color-accent)]" checked={outputs.discord} onChange={(e) => setOutputs({ ...outputs, discord: e.target.checked })} />
          Post to Discord
        </label>
        {draft.artist_id && (
          <label className="flex items-center gap-1.5" title="Genre, language, copyright, label, distributor and these options become the starting point next time">
            <input type="checkbox" className="accent-[var(--color-accent)]" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Remember for {artistName}
          </label>
        )}
        <span className="ml-auto flex min-w-0 items-center gap-2 text-dim">
          <span className="truncate" title={packageDir}>{packageDir ? `Saves to ${packageDir}` : "You'll choose a folder once"}</span>
          {packageDir && <button className="btn btn-ghost px-1.5" onClick={() => void chooseFolder()}>Change</button>}
        </span>
      </section>
    </div>,
    <>
      {error && <span className="mr-auto select-text text-[#d47878]">{error}</span>}
      {!error && <span className="mr-auto text-dim">{canFinish ? "Writes the numbered audio, cover and metadata into one folder. Your originals are not changed." : "Fix the items above to continue."}</span>}
      <button className="btn shrink-0" title={st().unsavedEditor ? "Save your open editor first" : "Save this draft and continue with track order, credits and distribution"} disabled={!!st().unsavedEditor || !draft.title.trim() || closing || stage !== "edit" || archiving} onClick={() => void close(true)}>Open full editor</button>
      <button className="btn" disabled={closing || stage === "working" || archiving} onClick={() => void close()}>{closing ? "Saving…" : touched.current ? "Save draft and close" : "Cancel"}</button>
      <button className="btn btn-primary" disabled={!canFinish || stage === "working" || closing || archiving} onClick={() => void finish()}>
        {stage === "working" ? "Packaging…" : "Package release"}
      </button>
    </>,
  );
}
