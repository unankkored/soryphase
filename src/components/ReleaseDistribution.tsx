import { useMemo, useState } from "react";
import { copyText } from "../actions";
import type { DistributionStatus, DraftTrack, FileRow, ReleaseDraft } from "../api";
import { fmtDuration } from "../format";
import { useStore } from "../store";

const titleFor = (track: DraftTrack) => track.title_override?.trim() || track.default_title;

export const DISTRIBUTION_LABELS: Record<DistributionStatus, string> = {
  draft: "Draft",
  packaged: "Packaged",
  submitted: "Submitted",
  in_review: "In review",
  live: "Live",
  rejected: "Rejected",
};

// ---------------------------------------------------------------- metadata clipboard

interface ClipField {
  label: string;
  value: string;
  /** Required by the distributor form; an empty one is highlighted. Optional identifiers are not. */
  required: boolean;
}

type TracklistFormat = "numbered" | "plain" | "timed" | "inline";
const FORMATS: Record<TracklistFormat, string> = { numbered: "01. Title", timed: "01. Title (3:42)", plain: "Title per line", inline: "Title, Title, Title" };

function tracklist(draft: ReleaseDraft, files: FileRow[], format: TracklistFormat): string {
  const width = Math.max(2, String(draft.tracks.length).length);
  const lines = draft.tracks.map((track, i) => {
    const n = String(i + 1).padStart(width, "0");
    const title = titleFor(track);
    if (format === "plain" || format === "inline") return title;
    const length = files.find((f) => f.id === track.file_id)?.duration_ms;
    return format === "timed" && length ? `${n}. ${title} (${fmtDuration(length)})` : `${n}. ${title}`;
  });
  return lines.join(format === "inline" ? ", " : "\n");
}

/** One-click and step-through copying of everything a distributor form asks for, in the order it asks. */
export function MetadataClipboard({ draft, artist, required }: { draft: ReleaseDraft; artist: string | undefined; required?: string[] }) {
  // Without a distributor's list, every field the common forms ask for counts as required.
  const needs = (field: string) => !required || required.includes(field);
  const files = useStore((s) => s.files);
  const savedFormat = useStore((s) => s.settings["clipboard.tracklist"]) as TracklistFormat | undefined;
  const format: TracklistFormat = savedFormat && savedFormat in FORMATS ? savedFormat : "numbered";
  const [next, setNext] = useState(0);

  const fields = useMemo<ClipField[]>(() => {
    const out: ClipField[] = [
      { label: "Release title", value: draft.title.trim(), required: true },
      { label: "Artist", value: artist ?? "", required: true },
      { label: "Genre", value: draft.genre.trim(), required: true },
      { label: "Language", value: draft.language?.trim() ?? "", required: needs("language") },
      { label: "Release date", value: draft.release_date ?? "", required: needs("release_date") },
      { label: "Label", value: draft.label?.trim() ?? "", required: false },
      { label: "Copyright", value: draft.copyright.trim(), required: needs("copyright") },
      { label: "Credits", value: draft.credits.trim(), required: false },
      { label: "UPC / EAN", value: draft.upc?.trim() ?? "", required: false },
    ];
    draft.tracks.forEach((track, i) => {
      out.push({ label: `Track ${i + 1} title`, value: titleFor(track), required: true });
      if (track.isrc?.trim()) out.push({ label: `Track ${i + 1} ISRC`, value: track.isrc.trim(), required: false });
    });
    return out;
  }, [draft, artist, required]); // eslint-disable-line react-hooks/exhaustive-deps

  // Step-through skips blanks: there is nothing to paste for them.
  const filled = fields.map((f, i) => ({ ...f, i })).filter((f) => f.value);
  const upcoming = filled.find((f) => f.i >= next) ?? filled[0];
  const missing = fields.filter((f) => f.required && !f.value);
  const list = tracklist(draft, files, format);
  const summary = [
    `${draft.title.trim() || "(untitled)"} — ${artist ?? "(no artist)"}`,
    [draft.genre.trim(), draft.language?.trim(), draft.release_date].filter(Boolean).join(" · "),
    "",
    tracklist(draft, files, "timed"),
    "",
    draft.credits.trim(),
    draft.copyright.trim(),
    draft.upc?.trim() ? `UPC ${draft.upc.trim()}` : "",
  ].filter((line, i, all) => line || (all[i - 1] && all[i + 1])).join("\n");

  return (
    <section className="border-b border-line px-4 py-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">Metadata clipboard</h2>
        <button
          className="btn btn-primary"
          disabled={!upcoming}
          title="Copies one field at a time in form order. Press again (or Enter) for the next one."
          onClick={() => {
            if (!upcoming) return;
            void copyText(upcoming.value, upcoming.label.toLowerCase());
            const after = filled.find((f) => f.i > upcoming.i);
            setNext(after ? after.i : 0);
          }}
        >
          Copy next: {upcoming?.label ?? "nothing to copy"}
        </button>
        <button className="btn" disabled={next === 0} onClick={() => setNext(0)}>Start over</button>
        <button className="btn" disabled={!draft.title.trim()} onClick={() => void copyText(summary, "release summary")}>Copy summary</button>
      </div>
      {missing.length > 0 && (
        <p className="mb-2 text-warn">Still empty: {missing.map((f) => f.label).join(", ")}. Empty fields are skipped, never filled in for you.</p>
      )}
      {/* CSS columns, so the form order reads down the left column and then down the right. */}
      <div className="columns-2 gap-x-4">
        {fields.map((f, i) => (
          <div key={f.label} className={`flex break-inside-avoid items-center gap-2 border-b border-line/50 py-[3px] ${upcoming?.i === i ? "bg-raised" : ""}`}>
            <span className="w-[104px] shrink-0 text-dim">{f.label}</span>
            <span className={`min-w-0 flex-1 select-text truncate ${f.value ? "" : f.required ? "text-warn" : "text-faint"}`} title={f.value}>
              {f.value || (f.required ? "missing" : "not set")}
            </span>
            <button className="btn h-[20px] px-1.5 text-[11px]" disabled={!f.value} aria-label={`Copy ${f.label}`}
              onClick={() => { void copyText(f.value, f.label.toLowerCase()); setNext(i + 1); }}>Copy</button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-dim">Tracklist as</span>
        <select className="field w-[170px]" aria-label="Tracklist format" value={format}
          onChange={(e) => useStore.getState().saveSetting("clipboard.tracklist", e.target.value)}>
          {(Object.keys(FORMATS) as TracklistFormat[]).map((k) => <option key={k} value={k}>{FORMATS[k]}</option>)}
        </select>
        <button className="btn" disabled={!list} onClick={() => void copyText(list, "tracklist")}>Copy tracklist</button>
      </div>
    </section>
  );
}
