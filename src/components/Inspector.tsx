import {CustomFields} from "./CustomFields";
import {MasterAnalysis} from "./MasterAnalysis";
import {DriveButton} from "./Drive";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type FileRow } from "../api";
import { addTag, chooseDestination, copyText, newArtist, removeFromLibrary, removeTag, renameFiles, reveal, setField } from "../actions";
import { fmtDate, fmtDuration, fmtSize, plural, statusLabel } from "../format";
import { useStore } from "../store";
import { CoverEditButton, CoverImage } from "./CoverDrop";
import { TrackCovers } from "./TrackCovers";
import { AddToCollection } from "./CollectionsView";
import { LabelColour } from "./LabelColour";
import { openFileVideos, toggleFileFavourites } from "../actions";
import { AudioAnalysisButton } from "./AudioAnalysisButton";
import { localDay } from "../collaborators";
import { isReadableAudio } from "../trackLibrary";
import { CompareAudio } from "./CompareAudio";
import { RatingSelect } from "./RatingSelect";
import { TrackProduction } from "./TrackProduction";
import { openReleaseFlow } from "../releaseFlowStore";

function EditField(props: { value: string; label?: string; placeholder?: string; multiline?: boolean; numeric?: boolean; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  const commit = () => draft.trim() !== props.value && props.onCommit(draft.trim());
  const common = {
    className: "field",
    value: draft,
    placeholder: props.placeholder,
    "aria-label": props.label,
    spellCheck: false,
    onBlur: commit,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
  };
  if (props.multiline) return <textarea {...common} rows={4} onKeyDown={(e) => e.key === "Escape" && (setDraft(props.value), requestAnimationFrame(() => (e.target as HTMLTextAreaElement).blur()))} />;
  return (
    <input
      {...common}
      inputMode={props.numeric ? "decimal" : undefined}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(props.value);
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
      }}
    />
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid grid-cols-[64px_1fr] items-center gap-2">
    <span className="text-dim">{label}</span>
    {children}
  </div>
);

const Prop = ({ label, value, note }: { label: string; value: ReactNode; note?: string }) =>
  value === "" || value == null ? null : (
    <div className="grid grid-cols-[92px_1fr] gap-2 py-[2px]">
      <span className="text-dim">{label}</span>
      <span className="num min-w-0 select-text break-words text-ink" title={note}>
        {value}
      </span>
    </div>
  );

function Versions({ file, siblings }: { file: FileRow; siblings: FileRow[] }) {
  const st = useStore.getState;
  const [comparing, setComparing] = useState(false);
  const playable = [file, ...siblings.filter(s => s.id !== file.id)].filter(isReadableAudio);
  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await st().refresh();
    } catch (e) {
      st().fail(e);
    }
  };
  return (
    <Section title="Versions">
      {playable.length > 1 && <button className="btn mb-3" onClick={() => setComparing(true)}>Compare versions</button>}
      {comparing && <CompareAudio files={playable} onClose={() => setComparing(false)} />}
      {siblings.map((version) => <div key={version.id} className="mb-2 border-b border-line pb-2">
        <div className="break-all">{version.filename}{version.preferred ? " · Preferred" : ""}</div>
        <div className="mb-1 text-dim">{fmtDuration(version.duration_ms)} · {version.ext.toUpperCase()}{version.missing ? " · Missing" : ""}</div>
        <EditField label={`Version label for ${version.filename}`} placeholder="Version label" value={version.version_label ?? ""}
          onCommit={(label) => void run(() => api.labelVersion(version.id, label))} />
        <div className="mt-1 flex gap-1.5">
          <button className="btn" disabled={version.missing} onClick={() => st().compare(version.id)}>Listen</button>
          <button className="btn" title={version.master_hash?"Unlock the master in Song workspace first":"Prefer this version"} disabled={!!version.master_hash || version.missing || version.preferred} onClick={() => void run(() => api.preferVersion(version.id))}>Set preferred</button>
        </div>
      </div>)}
      <button className="btn" onClick={() => st().set({ dialog: {
        type: "confirm", title: "Split version",
        message: `Give ${file.filename} its own library track?`, confirm: "Split version",
        onSubmit: async () => { await api.splitVersion(file.id); await st().refresh(); },
      } })}>Split selected version</button>
    </Section>
  );
}

function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <div id={id} className="border-b border-line px-3 py-3">
      <div className="label mb-2">{title}</div>
      {children}
    </div>
  );
}

export function TrackFields({ files }: { files: FileRow[] }) {
  const statuses = useStore((s) => s.statuses);
  const artists = useStore((s) => s.artists);
  const first = files[0]!;
  const many = files.length > 1;
  // For several files, show a value only where they all agree.
  const shared = <K extends keyof FileRow>(k: K): FileRow[K] | null => (files.every((f) => f[k] === first[k]) ? first[k] : null);
  const mixed = many ? "(several values)" : undefined;
  const sourceLabel = { filename: "filename", tag: "embedded tag", manual: "entered manually", audio: "audio estimate" } as const;
  const metadataSources = [
    first.bpm_source && `BPM · ${sourceLabel[first.bpm_source]}`,
    first.key_source && `Key · ${sourceLabel[first.key_source]}`,
  ].filter(Boolean);
  const tags = useMemo(() => [...new Set(files.flatMap((f) => f.tags))].sort(), [files]);
  const [multiTag,setMultiTag]=useState("");
  const draftKey="pending.tag."+first.track_id;
  const singleTag=useStore(s=>s.settings[draftKey]??"");
  const tagDraft=many?multiTag:singleTag;
  const setTagDraft=many?setMultiTag:(v:string)=>useStore.getState().saveSetting(draftKey,v);

  return (
    <div className="flex flex-col gap-1.5">
      {!many && (
        <>
          <Field label="Working title">
            <EditField key={first.track_id} label="Working title" value={first.title ?? ""} onCommit={(v) => void setField(files, "title", v)} />
          </Field>
          <Field label="Made on">
            <input type="date" aria-label="Date made" className="field min-w-0" key={first.track_id} max={localDay()}
              title="Optional date you made the song. Shown on Home."
              defaultValue={first.made_on ?? ""} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} onBlur={e => {
                if (!e.currentTarget.reportValidity()) return;
                if ((e.target.value || null) !== first.made_on) void setField(files, "made_on", e.target.value || null);
              }} />
          </Field>
          <Field label="Final title">
            <EditField key={first.track_id} label="Final title" value={first.final_title ?? ""} placeholder={first.title ?? "Optional"} onCommit={(v) => void setField(files, "final_title", v || null)} />
          </Field>
        </>
      )}
      <Field label="Artist">
        <select
          className="field"
          value={shared("artist_id") ?? ""}
          onChange={(e) => {
            if (e.target.value === "__new") newArtist((id) => void setField(files, "artist_id", id));
            else void setField(files, "artist_id", e.target.value || null);
          }}
        >
          <option value="">{many && shared("artist_id") === null && files.some((f) => f.artist_id) ? "(several)" : "None"}</option>
          {artists.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
          <option value="__new">New artist…</option>
        </select>
      </Field>
      <Field label="Status">
        <select className="field" value={shared("status") ?? ""} onChange={(e) => void setField(files, "status", e.target.value || null)}>
          <option value="">{many && shared("status") === null && files.some((f) => f.status) ? "(several)" : "None"}</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Genre">
        <EditField value={shared("genre") ?? ""} placeholder={mixed} onCommit={(v) => void setField(files, "genre", v || null)} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="BPM">
          <EditField
            numeric
            label="BPM"
            value={shared("bpm")?.toString() ?? ""}
            placeholder={mixed}
            onCommit={(v) => {
              const n = Number(v.replace(",", "."));
              if (v === "") void setField(files, "bpm", null);
              else if (Number.isFinite(n)) void setField(files, "bpm", n);
              else useStore.getState().toast("BPM must be a number", "error");
            }}
          />
        </Field>
        <div className="grid grid-cols-[28px_1fr] items-center gap-2">
          <span className="text-dim">Key</span>
          <EditField label="Key" value={shared("key") ?? ""} placeholder={mixed} onCommit={(v) => void setField(files, "key", v || null)} />
        </div>
      </div>
      {!many && <div className="flex flex-wrap items-center gap-1.5 text-faint">
        {metadataSources.length > 0 && <span>{metadataSources.join(" / ")}</span>}
        <button className="btn" onClick={() => void api.fillFilenameMetadata(first.id).then(async (changed) => {
          await useStore.getState().refresh();
          useStore.getState().toast(changed ? "Filled missing BPM or key" : "No missing values found in this filename");
        }).catch((error) => useStore.getState().fail(error))}>Read BPM/key from filename</button>
        <AudioAnalysisButton files={files} />
        <details className="basis-full">
          <summary className="cursor-pointer text-dim">Recheck one field</summary>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <AudioAnalysisButton files={files} field="bpm" label="Recheck BPM" />
            <AudioAnalysisButton files={files} field="key" label="Recheck key" />
          </div>
        </details>
      </div>}
      <Field label="Tags">
        <div className="flex flex-wrap items-center gap-1">
          {tags.map((t) => (
            <span key={t} className="chip">
              <LabelColour kind="tag" value={t} />
              <button className="text-faint hover:text-ink" title="Remove tag" onClick={() => void removeTag(files, t)}>
                ✕
              </button>
            </span>
          ))}
          <input
            className="field h-[20px] w-[84px] px-1.5 text-[11px]"
            placeholder="add tag"
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && tagDraft.trim()) {
                void addTag(files, tagDraft);
                setTagDraft("");
              }
            }}
          />
        </div>
      </Field>
      {!many && (
        <div className="mt-1">
          {first.track_id&&<CustomFields id={first.track_id}/>}
          <div className="mb-1 text-dim">Notes</div>
          <EditField multiline value={first.notes ?? ""} onCommit={(v) => void setField(files, "notes", v || null)} />
        </div>
      )}
    </div>
  );
}

export function Inspector() {
  const files = useStore((s) => s.files);
  const selection = useStore((s) => s.selection);
  const chosen = useMemo(() => files.filter((f) => selection.has(f.id)), [files, selection]);
  const st = useStore.getState;
  const f = chosen[0];

  if (!f) {
    return (
      <div className="flex h-full items-center justify-center bg-panel p-6 text-center text-faint">
        Select a file to see its details.
        <br />
        Ctrl-click or Shift-click to select several.
      </div>
    );
  }
  const many = chosen.length > 1;
  const withTracks = chosen.filter((c) => c.track_id);
  const ids = chosen.map((c) => c.id);
  const siblings = !many && f.track_id ? files.filter((other) => other.track_id === f.track_id) : [];
  const groupable = many && new Set(chosen.map((c) => c.track_id)).size > 1 && chosen.every((c) => c.kind === "audio" && !c.missing && c.track_id);


  return (
    <div className="song-inspector h-full overflow-y-auto bg-panel">
      <div className="border-b border-line px-3 py-3">
        {many ? (
          <>
            <div className="text-[14px] font-semibold">{plural(chosen.length, "file")}</div>
            <div className="num mt-0.5 text-dim">
              {fmtSize(chosen.reduce((n, c) => n + c.size, 0))} · {fmtDuration(chosen.reduce((n, c) => n + (c.duration_ms ?? 0), 0))}
            </div>
          </>
        ) : (
          <>
            <div className="select-text break-words text-[14px] font-semibold leading-tight">{f.title ?? f.filename}</div>
            {f.title&&f.title!==f.filename&&<div className="mt-0.5 select-text break-all text-dim">{f.filename}</div>}
            {f.missing && <div className="mt-2 border border-accent bg-accent-soft px-2 py-1 text-[#e0a0a0]">This file is no longer at its indexed location. If it was moved, rescan and Soryphase will relink it.</div>}
            {f.probe_error && <div className="mt-2 border border-warn px-2 py-1 text-warn">Audio properties could not be read: {f.probe_error}</div>}
          </>
        )}
        {!many&&f.track_id&&<button className="btn mt-2 w-full justify-center" onClick={()=>st().set({dialog:{type:"song",file:f,page:"details"}})}>Open song workspace</button>}
        {withTracks.length>0&&st().view!=="library"&&<button className="btn mt-2" onClick={()=>openReleaseFlow([...new Set(withTracks.flatMap(item=>item.track_id??[]))])}>Release selection</button>}
        <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Review">
          {!many && f.kind === "audio" && (
            <button className="btn" disabled={f.missing} onClick={() => st().play(f.id, [f.id])}>▶ Play</button>
          )}
          {withTracks.length > 0 && <button className="btn" onClick={() => {
            const reviewed = withTracks.some((item) => !item.reviewed);
            void api.setReviewed([...new Set(withTracks.flatMap((item) => item.track_id ?? []))], reviewed)
              .then(() => st().refresh()).catch((error) => st().fail(error));
          }}>{withTracks.every((item) => item.reviewed) ? "Return to inbox" : "Mark reviewed"}</button>}
          {!many && <button className="btn" aria-pressed={f.favourite} onClick={() => void toggleFileFavourites(chosen)}>
            {f.favourite ? "★ Favourite" : "☆ Favourite"}
          </button>}
          <RatingSelect files={chosen} />
        </div>
        {withTracks.length > 0 && st().view !== "library" && <div className="mt-2">
          <AddToCollection trackIds={[...new Set(withTracks.flatMap((item) => item.track_id ?? []))]} />
        </div>}

      </div>
      {!many && ["audio", "artwork", "video"].includes(f.kind) && <details className="inspector-fold"><summary>Create & share</summary>
        <div className="flex flex-wrap gap-1.5">
          {!many && ["audio", "artwork", "video"].includes(f.kind) && <button className="btn" onClick={() => openFileVideos(f)}>Related videos</button>}
          {!many && f.kind === "audio" && !f.missing && <>
            <button className="btn" onClick={() => openFileVideos(f, "visual")}>Open Visual Lab</button>
            <button className="btn" onClick={() => openFileVideos(f, "youtube")}>Upload to YouTube…</button>
          </>}
          {!f.missing && <DriveButton fileId={f.id} name={f.filename}/>}
          {!many && !f.missing && !f.probe_error && (f.kind === "audio" || f.kind === "artwork") &&
            <button className="btn" onClick={() => st().set({ dialog: { type: "discord", file: f } })}>Share to Discord…</button>}
        </div>
      </details>}
      <details className="inspector-fold" key={many?"bulk":"single"} open={many}><summary>File actions</summary>
        <div className="flex flex-wrap gap-1.5">
          <button className="btn" onClick={() => renameFiles(ids)}>
            Rename
          </button>
          <button className="btn" onClick={() => void chooseDestination(ids, false)}>
            Move
          </button>
          {!many && (
            <button className="btn" disabled={f.missing} onClick={() => reveal(f.path)}>
              Reveal
            </button>
          )}
          {groupable && <button className="btn" onClick={() => st().set({ dialog: {
            type: "confirm", title: "Group versions",
            message: `Group ${chosen.length} selected files as versions of one track?`, confirm: "Group versions",
            onSubmit: async () => { await api.groupVersions(ids); st().select([f.id]); await st().refresh(); },
          } })}>Group versions</button>}
          {!many && <button className="btn" onClick={() => void removeFromLibrary(chosen)}>Remove from library</button>}
        </div>
      </details>

      {!many && f.track_id && <Section title="Track cover" id="inspector-track-cover">
        <TrackCovers key={f.track_id} file={{ ...f, track_id: f.track_id }} />
      </Section>}
      {!many && f.kind === "artwork" && <Section title="Artwork preview">
        <CoverImage path={f.missing ? null : f.path} className="aspect-square w-full" />
        {!f.missing && <div className="mt-2">
          <CoverEditButton key={f.id} fileId={f.id} saveLabel="Save artwork copy" onSave={async (bytes) => {
            const copy = await api.importCover(bytes);
            await st().refresh();
            st().select([copy]);
            st().toast("Artwork copy saved", "ok");
          }} />
        </div>}
      </Section>}
      {withTracks.length > 0 && (
        <Section title={many ? `Track details · applies to ${withTracks.length}` : "Track details"}>
          <TrackFields files={withTracks} />
        </Section>
      )}
      {siblings.length > 1 && <Versions file={f} siblings={siblings} />}
      {!many && f.track_id && <TrackProduction key={f.track_id} file={f} />}

      {!many && (
        <>
          {f.kind === "audio" && (
            <Section title="Audio">
              <MasterAnalysis file={f} key={f.id}/>
              <Prop label="Loudness" note="Integrated LUFS estimates perceived loudness across the whole recording. Less negative values sound louder." value={f.lufs==null?"":f.lufs+" LUFS"}/>
              <Prop label="True peak" note="Estimated peak between samples. At or above 0 dBTP, check for distortion when encoding." value={f.true_peak_db==null?"":f.true_peak_db+" dBTP"}/>
              <Prop label="Length" value={fmtDuration(f.duration_ms)} />
              <Prop label="Sample rate" value={f.sample_rate ? `${f.sample_rate} Hz` : ""} />
              <Prop label="Bit depth" value={f.bit_depth ? `${f.bit_depth}-bit` : ""} />
              <Prop label="Channels" value={f.channels === 1 ? "Mono" : f.channels === 2 ? "Stereo" : (f.channels ?? "")} />
              <Prop label="Bitrate" value={f.bitrate_kbps ? `${f.bitrate_kbps} kbps` : ""} />
              <Prop label="Container" value={f.codec ?? ""} />
              <Prop
                label="Sample peak"
                value={f.peak_db != null ? `${f.peak_db.toFixed(2)} dBFS${f.peak_db >= -0.01 ? "  · at full scale" : ""}` : ""}
                note="Measured from the decoded samples when the waveform was generated. This is a sample peak, not a true-peak (inter-sample) reading."
              />
              {f.peak_db == null && !f.missing && <div className="mt-1 text-faint">Peak level is measured the first time the track is played.</div>}
            </Section>
          )}
          {(f.tag_title || f.tag_artist || f.tag_album || f.has_embedded_art) && (
            <Section title="Embedded tags (read from the file)">
              <Prop label="Title" value={f.tag_title ?? ""} />
              <Prop label="Artist" value={f.tag_artist ?? ""} />
              <Prop label="Album" value={f.tag_album ?? ""} />
              <Prop label="Artwork" value={f.has_embedded_art ? "Embedded" : ""} />
            </Section>
          )}
          <Section title="File">
            <Prop label="Folder" value={f.dir} />
            <Prop label="Size" value={fmtSize(f.size)} />
            <Prop label="Modified" value={fmtDate(f.mtime)} />
            <Prop label="Created" value={fmtDate(f.ctime)} note="Filesystem timestamp. It does not necessarily reflect when the song was written." />
            <Prop label="Imported" value={fmtDate(f.imported_at)} />
            {f.original_filename !== f.filename && <Prop label="Imported as" value={f.original_filename} />}
            <Prop label="Copies" value={f.copies > 1 ? `${f.copies} identical files in library` : ""} />
            <Prop label="Hash" value={f.hash ? `${f.hash.slice(0, 16)}…` : ""} note={f.hash ?? undefined} />
            <div className="mt-2 flex gap-1.5">
              <button className="btn" onClick={() => void copyText(f.path, "path")}>
                Copy path
              </button>
              <button className="btn" onClick={() => void copyText(f.filename, "file name")}>
                Copy name
              </button>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
