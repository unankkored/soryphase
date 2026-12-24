import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { reveal } from "../actions";
import {ReleaseIssue} from "./ReleaseIssue";
import { api, type CheckAction, type DistributionStatus, type DistributorProfile, type DistributorReport, type Packaged, type Release, type ReleaseDraft } from "../api";
import { plural } from "../format";
import { useStore } from "../store";
import { DISTRIBUTION_LABELS } from "./ReleaseDistribution";

const LEVEL = {
  blocker: { label: "Fix", tone: "text-[#d47878]" },
  warning: { label: "Check", tone: "text-warn" },
  info: { label: "Note", tone: "text-dim" },
} as const;

/** Loads the distributor profiles once per mount; `version` lets a caller force a reload after an edit. */
export function useDistributors(version = 0): DistributorProfile[] {
  const [profiles, setProfiles] = useState<DistributorProfile[]>([]);
  useEffect(() => {
    let alive = true;
    api.listDistributors().then((p) => alive && setProfiles(p)).catch((e) => useStore.getState().fail(e));
    return () => { alive = false; };
  }, [version]);
  return profiles;
}

/** Readiness against the release's chosen distributor, and packaging for it. */
export function DistributorPanel(props: {
  release: Release;
  draft: ReleaseDraft;
  dirty: boolean;
  onPackaged: (p: Packaged) => void;
  onChange: (changes: Partial<ReleaseDraft>) => void;
}) {
  const { release, draft, dirty } = props;
  const convert = useStore((s) => s.settings["package.convert"]) !== "off";
  const zip = useStore((s) => s.settings["package.zip"]) === "on";
  const profiles = useDistributors();
  const [report, setReport] = useState<DistributorReport | null>(null);
  const [busy, setBusy] = useState(false);
  const st = useStore.getState;

  useEffect(() => {
    if (dirty) return;
    let alive = true;
    api.checkRelease(release.id, convert).then((r) => alive && setReport(r)).catch((e) => st().fail(e));
    return () => { alive = false; };
  }, [release, dirty, convert]); // eslint-disable-line react-hooks/exhaustive-deps

  const profile = report?.profile;
  const basic = (draft.distributor ?? "") === "" || draft.distributor === "none";
  const canConvert = !!profile?.audio.convert;
  const blockers = report?.checks.filter((c) => c.level === "blocker").length ?? 0;
  const warnings = report?.checks.filter((c) => c.level === "warning").length ?? 0;

  async function apply(action: CheckAction) {
    if (action.kind === "set_date") props.onChange({ release_date: action.value });
    else if (action.kind === "set_track_title") props.onChange({ tracks: draft.tracks.map((t, i) => (i === action.position - 1 ? { ...t, title_override: action.value } : t)) });
    else if (action.kind === "set_title") props.onChange({ title: action.value,
      tracks: draft.tracks.map((t) => ((t.title_override ?? t.default_title) === action.from ? { ...t, title_override: action.value } : t)) });
    else {
      setBusy(true);
      try {
        await api.measureLoudness(draft.tracks.map((t) => t.file_id).filter((id): id is string => !!id));
        await st().refresh();
        setReport(await api.checkRelease(release.id, convert));
      } catch (e) {
        st().fail(e);
      } finally {
        setBusy(false);
      }
    }
  }

  async function pack() {
    const destination = await open({ directory: true, multiple: false, title: "Choose where to put the release package" });
    if (typeof destination !== "string") return;
    setBusy(true);
    try {
      const packed = await api.packageReleaseWith(release.id, destination, { convert: convert && canConvert, zip });
      props.onPackaged(packed);
      st().toast(`Package created${packed.converted ? ` · ${plural(packed.converted, "track")} written as converted copies` : ""}${packed.zip ? " · ZIP written" : ""}`, "ok");
    } catch (e) {
      st().fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    let destination = st().settings["release.archive_dir"] ?? "";
    if (!destination) {
      const picked = await open({ directory: true, multiple: false, title: "Where should release archives go?" });
      if (typeof picked !== "string") return;
      st().saveSetting("release.archive_dir", picked);
      destination = picked;
    }
    setBusy(true);
    try {
      const done = await api.archiveRelease(release.id, destination);
      st().toast(`Archived ${plural(done.files, "file")}${done.without_project.length ? ` · no FL project linked for track ${done.without_project.join(", ")}` : ""}`, "ok");
      reveal(done.zip);
    } catch (e) {
      st().fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="border-b border-line px-4 py-4">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">Distribution</h2>
        <select
          className="field w-[230px]"
          aria-label="Distributor"
          value={basic ? "none" : draft.distributor}
          onChange={(e) => {
            const id = e.target.value === "none" ? "" : e.target.value;
            props.onChange({ distributor: id });
            st().saveSetting("release.distributor", id); // new releases start with the last one you chose
          }}
        >
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}{p.builtin || p.id === "none" ? "" : " (edited)"}</option>)}
        </select>
        {report && !dirty && (
          <span className="num text-dim">
            <span className={report.ready ? "text-ok" : "text-[#d47878]"}>{report.score} / 100</span>
            {" · "}{blockers ? `${blockers} to fix` : "no blockers"}{warnings ? ` · ${warnings} to check` : ""}
          </span>
        )}
        <label className="ml-auto flex items-center gap-2 text-dim" title="Your own record of where this release stands. Soryphase cannot see any distributor, so it never sets Submitted or Live itself.">
          Status
          <select className="field w-[120px]" aria-label="Distribution status" value={draft.distribution_status ?? "draft"}
            onChange={(e) => props.onChange({ distribution_status: e.target.value as DistributionStatus })}>
            {(Object.keys(DISTRIBUTION_LABELS) as DistributionStatus[]).map((k) => <option key={k} value={k}>{DISTRIBUTION_LABELS[k]}</option>)}
          </select>
        </label>
      </div>

      {dirty ? <p className="text-dim">Save your edits to run the checks.</p> : !report ? <p className="text-dim">Checking…</p> : (
        <>
          {report.checks.length === 0 && <p className="text-ok">Nothing to fix.</p>}
          {(["blocker", "warning", "info"] as const).map((level) => report.checks.filter((c) => c.level === level).map((c, i) => (
            <div key={`${level}${i}`} className="grid grid-cols-[44px_70px_1fr_auto] items-start gap-2 border-b border-line/50 py-1">
              <span className={`label ${LEVEL[level].tone}`}>{LEVEL[level].label}</span>
              <span className="text-dim">{c.scope}</span>
              {level==="info"?<span>{c.message}</span>:<ReleaseIssue issue={c}/>}
              {c.action ? <button className="btn h-6 px-2" disabled={busy} onClick={() => void apply(c.action!)}>
                {c.action.kind === "set_date" ? `Use ${c.action.value}` : c.action.kind === "measure_loudness" ? "Measure" : `Use “${c.action.value}”`}
              </button> : <span />}
            </div>
          )))}
          {profile && profile.id !== "none" && (
            <p className="mt-2 select-text text-faint">
              Advisory. {profile.name} rules as of {profile.version}{profile.builtin ? "" : " (edited by you)"}; passing does not guarantee acceptance, and you upload the package yourself.
              Rules can be changed under Settings → Distributor profiles.
              {profile.sources.length > 0 && <span className="block">Sources: {profile.sources.join("  ·  ")}</span>}
            </p>
          )}
        </>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-4">
        <label className={`flex items-center gap-1.5 ${canConvert ? "" : "text-faint"}`}
          title={canConvert
            ? "Lossless masters that do not meet this distributor's format are written as converted copies in the package. Sample rate and bit depth are kept wherever the rules allow. Your originals are never changed."
            : "This distributor profile has no conversion target, so files are copied as they are."}>
          <input type="checkbox" className="accent-[#c4c6cc]" disabled={!canConvert} checked={convert && canConvert}
            onChange={(e) => st().saveSetting("package.convert", e.target.checked ? "on" : "off")} />
          Convert audio that does not fit (copies only, originals untouched)
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" className="accent-[#c4c6cc]" checked={zip} onChange={(e) => st().saveSetting("package.zip", e.target.checked ? "on" : "off")} />
          Also write a ZIP
        </label>
        <button className="btn ml-auto" disabled={busy || dirty}
          title="One ZIP with the masters, FL Studio projects, stems, lyrics, cover and metadata, so you can redo this release later"
          onClick={() => void archive()}>Archive</button>
        <button className="btn btn-primary" disabled={busy || dirty || (report ? !report.ready : true)}
          title={report && !report.ready ? "Resolve the items marked Fix first, or use Package as is" : "Writes numbered audio, cover, metadata, tracklist, credits and the check report"}
          onClick={() => void pack()}>
          {busy ? "Packaging…" : basic ? "Package release" : `Package for ${profile?.name ?? "distributor"}`}
        </button>
      </div>
    </section>
  );
}

export function PackageResult({ packed }: { packed: Packaged }) {
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 py-2">
      <span className="mr-auto select-text truncate" title={packed.folder}>{packed.folder}</span>
      {packed.zip && <button className="btn" onClick={() => reveal(packed.zip!)}>Reveal ZIP</button>}
      <button className="btn" onClick={() => reveal(packed.folder)}>Reveal package</button>
    </div>
  );
}

// ---------------------------------------------------------------- profile editor (Settings)

const REQUIRABLE: [string, string][] = [["release_date", "Release date"], ["language", "Language"], ["copyright", "Copyright"], ["label", "Label"], ["explicit", "Explicit flag"]];
const num = (v: string): number | null => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const toggle = <T,>(list: T[], item: T, on: boolean): T[] => (on ? [...new Set([...list, item])] : list.filter((x) => x !== item));

// Module-level on purpose: a component declared inside another is remounted on every render and drops focus while typing.
function Num(p: { label: string; value: number | null; onChange: (v: number | null) => void; width?: number }) {
  return (
    <label className="flex items-center gap-1.5">{p.label}
      <input className="field num" style={{ width: p.width ?? 84 }} inputMode="numeric" placeholder="any"
        value={p.value ?? ""} onChange={(e) => p.onChange(num(e.target.value))} />
    </label>
  );
}

export function DistributorSettings() {
  const [version, setVersion] = useState(0);
  const profiles = useDistributors(version);
  const [id, setId] = useState("routenote");
  const [draft, setDraft] = useState<DistributorProfile | null>(null);
  const st = useStore.getState;
  const stored = profiles.find((p) => p.id === id);

  useEffect(() => setDraft(stored ? structuredClone(stored) : null), [stored]);
  if (!draft) return <p className="mb-6 text-dim">Loading profiles…</p>;

  const locked = draft.id === "none";
  const audio = (changes: Partial<DistributorProfile["audio"]>) => setDraft({ ...draft, audio: { ...draft.audio, ...changes } });
  const cover = (changes: Partial<DistributorProfile["cover"]>) => setDraft({ ...draft, cover: { ...draft.cover, ...changes } });
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored);
  const shipped = ["routenote", "amuse", "ditto", "distrokid", "tunecore", "cdbaby", "unitedmasters", "landr"].includes(draft.id);

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      setVersion((v) => v + 1);
      st().toast(done, "ok");
    } catch (e) {
      st().fail(e);
    }
  };

  return (
    <div className="mb-6">
      <div className="mb-2 text-dim">
        What each distributor accepts. Release checks and packaging follow the profile chosen on the release. Requirements change, so every rule here can be edited; Soryphase's shipped rules are dated readings of the linked pages.
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select className="field w-[240px]" aria-label="Profile to edit" value={id} onChange={(e) => setId(e.target.value)}>
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}{p.builtin || p.id === "none" ? "" : " (edited)"}</option>)}
        </select>
        <button className="btn" onClick={() => st().set({ dialog: {
          type: "prompt", title: "New distributor profile", label: "Distributor name", initial: "", confirm: "Create",
          onSubmit: async (name) => {
            const newId = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "custom";
            await api.saveDistributor({ ...structuredClone(profiles.find((p) => p.id === "none")!), id: newId, name, builtin: false, version: new Date().toISOString().slice(0, 10), notes: [] });
            setVersion((v) => v + 1);
            setId(newId);
          },
        } })}>New profile</button>
        <button className="btn btn-primary" disabled={!dirty || locked}
          onClick={() => void run(() => api.saveDistributor({ ...draft, version: new Date().toISOString().slice(0, 10) }), `${draft.name} profile saved`)}>Save profile</button>
        {!locked && !draft.builtin && (
          <button className="btn" onClick={() => void run(async () => { await api.removeDistributor(draft.id); if (!shipped) setId("routenote"); }, shipped ? "Shipped rules restored" : "Profile removed")}>
            {shipped ? "Restore shipped rules" : "Delete profile"}
          </button>
        )}
        <span className="num text-faint">{draft.builtin ? `shipped · read ${draft.version}` : `edited ${draft.version}`}</span>
      </div>

      {locked ? <p className="text-dim">The basic profile applies no distributor rules and cannot be edited.</p> : (
        <div className="grid grid-cols-[110px_1fr] items-center gap-x-3 gap-y-2">
          <span className="text-dim">Name</span>
          <input className="field w-[260px]" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />

          <span className="text-dim">Audio formats</span>
          <input className="field num w-[260px]" placeholder="any (e.g. wav, flac, mp3)" value={draft.audio.formats.join(", ")}
            onChange={(e) => audio({ formats: e.target.value.split(",").map((f) => f.trim().toLowerCase()).filter((f, i, all) => f || i === all.length - 1) })} />

          <span className="text-dim">Sample rate</span>
          <div className="flex flex-wrap items-center gap-3">
            <Num label="min Hz" value={draft.audio.sample_rate_min} onChange={(v) => audio({ sample_rate_min: v })} />
            <Num label="max Hz" value={draft.audio.sample_rate_max} onChange={(v) => audio({ sample_rate_max: v })} />
            <span className="text-faint">Same value in both = exactly that rate.</span>
          </div>

          <span className="text-dim">Bit depth</span>
          <div className="flex flex-wrap items-center gap-3">
            {[16, 24, 32].map((b) => (
              <label key={b} className="flex items-center gap-1.5">
                <input type="checkbox" className="accent-[#c4c6cc]" checked={draft.audio.bit_depths.includes(b)}
                  onChange={(e) => audio({ bit_depths: toggle(draft.audio.bit_depths, b, e.target.checked).sort((x, y) => x - y) })} />{b}-bit
              </label>
            ))}
            <span className="text-faint">None ticked = any.</span>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" className="accent-[#c4c6cc]" checked={draft.audio.stereo_required} onChange={(e) => audio({ stereo_required: e.target.checked })} />Stereo required
            </label>
            <Num label="MP3 min kbps" value={draft.audio.mp3_min_kbps} onChange={(v) => audio({ mp3_min_kbps: v })} width={64} />
          </div>

          <span className="text-dim">Convert to</span>
          <div className="flex flex-wrap items-center gap-3">
            <select className="field w-[150px]" aria-label="Conversion format" value={draft.audio.convert?.format ?? ""}
              onChange={(e) => audio({ convert: e.target.value ? { format: e.target.value as "wav" | "flac", sample_rate: draft.audio.convert?.sample_rate ?? 44100, bit_depth: draft.audio.convert?.bit_depth ?? 16 } : null })}>
              <option value="">Never convert</option>
              <option value="wav">WAV</option>
              <option value="flac">FLAC</option>
            </select>
            {draft.audio.convert && (
              <>
                <Num label="Hz" value={draft.audio.convert.sample_rate} onChange={(v) => audio({ convert: { ...draft.audio.convert!, sample_rate: v ?? 44100 } })} />
                <select className="field w-[84px]" aria-label="Conversion bit depth" value={draft.audio.convert.bit_depth}
                  onChange={(e) => audio({ convert: { ...draft.audio.convert!, bit_depth: Number(e.target.value) } })}>
                  <option value={16}>16-bit</option>
                  <option value={24}>24-bit</option>
                </select>
                <span className="text-faint">Used only when a file's own rate or depth is not allowed.</span>
              </>
            )}
          </div>

          <span className="text-dim">Cover</span>
          <div className="flex flex-wrap items-center gap-3">
            {(["jpeg", "png"] as const).map((f) => (
              <label key={f} className="flex items-center gap-1.5">
                <input type="checkbox" className="accent-[#c4c6cc]" checked={draft.cover.formats.includes(f)} onChange={(e) => cover({ formats: toggle(draft.cover.formats, f, e.target.checked) })} />{f === "jpeg" ? "JPG" : "PNG"}
              </label>
            ))}
            <Num label="min px" value={draft.cover.min_side} onChange={(v) => cover({ min_side: v })} width={64} />
            <Num label="max px" value={draft.cover.max_side} onChange={(v) => cover({ max_side: v })} width={64} />
            <Num label="max MB" value={draft.cover.max_mb} onChange={(v) => cover({ max_mb: v })} width={54} />
            <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[#c4c6cc]" checked={draft.cover.square} onChange={(e) => cover({ square: e.target.checked })} />Must be square</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[#c4c6cc]" checked={draft.cover.rgb} onChange={(e) => cover({ rgb: e.target.checked })} />Must be RGB</label>
          </div>

          <span className="text-dim">Form asks for</span>
          <div className="flex flex-wrap items-center gap-3">
            {REQUIRABLE.map(([key, label]) => (
              <label key={key} className="flex items-center gap-1.5">
                <input type="checkbox" className="accent-[#c4c6cc]" checked={draft.required.includes(key)} onChange={(e) => setDraft({ ...draft, required: toggle(draft.required, key, e.target.checked) })} />{label}
              </label>
            ))}
          </div>

          <span className="self-start pt-1 text-dim">Reminders</span>
          <textarea className="field" rows={3} placeholder="One per line. Shown with every check." value={draft.notes.join("\n")} onChange={(e) => setDraft({ ...draft, notes: e.target.value.split("\n") })} />

          <span className="self-start pt-1 text-dim">Sources</span>
          <textarea className="field num" rows={2} placeholder="Links to the distributor's requirement pages, one per line" value={draft.sources.join("\n")} onChange={(e) => setDraft({ ...draft, sources: e.target.value.split("\n") })} />
        </div>
      )}
    </div>
  );
}
