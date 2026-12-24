import {Ico} from "../icons";
import {TrayIcon as ActionTray} from "@phosphor-icons/react";
import { Recipes } from "./Recipes";
import { useEffect, useState } from "react";
import { api, type Suggestion } from "../api";
import { fmtDate, fmtDuration, plural, statusLabel } from "../format";
import { useStore } from "../store";

function SuggestionDetails({ suggestion: s, disabled, onPrefer }: {
  suggestion: Suggestion; disabled: boolean; onPrefer: (fileId: string | null) => void;
}) {
  if (s.kind === "group_versions") {
    const preferred = s.members.find((member) => member.file_id === (s.preferred_override ?? s.preferred_file_id));
    const latest = (field: "ctime" | "mtime") => [...s.members]
      .filter((member) => (member[field] ?? 0) > 0)
      .sort((a, b) => (b[field] ?? 0) - (a[field] ?? 0) || b.mtime - a.mtime)[0];
    const newestCreated = latest("ctime");
    const newestModified = latest("mtime");
    return <>
      <div className="flex flex-wrap items-center gap-2">
        <strong>{s.title}</strong>
        <span className="text-dim">· {s.members.length} versions</span>
        <span className={`pill ${s.confidence >= 0.8 ? "" : "text-warn"}`} title={`Match score ${Math.round(s.confidence * 100)}/100. ${s.reason}`}>
          {s.confidence >= 0.9 ? "Very likely" : s.confidence >= 0.8 ? "Likely" : "Check first"}
        </span>
      </div>
      {s.confidence < 0.8 && <p className="text-warn">{s.reason}</p>}
      <ul className="mt-1 text-dim">
        {s.members.map((m) => <li key={m.file_id} className="flex gap-2" title={`Created ${fmtDate(m.ctime) || "unknown"} · Modified ${fmtDate(m.mtime) || "unknown"}`}>
          <span className={m.file_id === preferred?.file_id ? "text-ink" : ""}>{m.file_id === preferred?.file_id ? "★ " : ""}{m.filename}</span>
          <span className="text-faint">{fmtDuration(m.duration_ms)}{m.label && ` · ${m.label}`}</span>
        </li>)}
      </ul>
      <p className="text-faint">Files stay where they are; ★ is the version used for releases.</p>
      <fieldset className="mt-2 flex flex-wrap items-end gap-2" disabled={disabled}>
        <label className="min-w-0 flex-1">Preferred version
          <select className="field mt-1" value={s.preferred_override ?? ""} onChange={(e) => onPrefer(e.target.value || null)}>
            <option value="">Suggested{ s.preferred_filename ? ` · ${s.preferred_filename}` : ""}</option>
            {s.members.map((m) => <option key={m.file_id} value={m.file_id}>{m.filename}</option>)}
          </select>
        </label>
        <button className="btn" disabled={!newestCreated} onClick={() => newestCreated && onPrefer(newestCreated.file_id)}>Newest created</button>
        <button className="btn" disabled={!newestModified} onClick={() => newestModified && onPrefer(newestModified.file_id)}>Last modified</button>
      </fieldset>
    </>;
  }
  if (s.kind === "clean_title") return <><strong>Change working title</strong><p>{s.from} → {s.to}</p></>;
  if (s.kind === "set_artist") return <><strong>Assign artist · {s.title}</strong><p>Unassigned → {s.artist}</p><p className="text-dim">{s.reason}</p></>;
  return <><strong>Set track status · {s.title}</strong><p>Unassigned → {statusLabel(s.status)}</p><p className="text-dim">{s.reason}</p></>;
}

export function AutopilotView() {
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof api.analyseLibrary>>>();
  const [last, setLast] = useState<Awaited<ReturnType<typeof api.lastAutopilotRun>>>();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const st = useStore.getState;

  async function refresh() {
    const [current, run] = await Promise.all([api.analyseLibrary(), api.lastAutopilotRun()]);
    setPlan(current);
    setFilter("all");
    setLast(run);
    setSelected([]);
  }
  async function act(task: () => Promise<void>) {
    setBusy(true);
    try {
      await task();
      await refresh();
    } catch (e) {
      st().fail(e);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { void act(async () => {}); }, []);

  async function apply(suggestions: Suggestion[]) {
    const result = await api.applySuggestions(suggestions);
    await st().refresh();
    const skipped = result.skipped.length;
    st().toast(`Applied ${result.summary}.${skipped ? ` ${skipped} changed since review.` : ""}`, "ok");
  }

  const [filter,setFilter]=useState("all");
  const reviewTargets = {
    unorganised: ["Unorganised","without an artist"],
    duplicates: ["Exact duplicates","in duplicate sets"],
    missing_files: ["Missing files","missing from disk"],
  } as const;
  const categories = [["all","All"],["group_versions","Versions"],["set_status","Status"],["set_artist","Artist"],["clean_title","Titles"]] as const;
  const visible = plan?.suggestions.filter(s=>filter==="all"||filter===s.kind)??[];
  const chosen = visible.filter(s=>selected.includes(s.id));
  const actions = [
    ["group_versions", "version group"], ["set_status", "status change"], ["set_artist", "artist assignment"], ["clean_title", "working-title edit"],
  ].flatMap(([kind, label]) => {
    const count = chosen.filter((s) => s.kind === kind).length;
    return count && label ? [plural(count, label)] : [];
  });
  return (
    <div className="review-page h-full overflow-auto">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-3">
        <h1 className="mr-auto text-[15px] font-semibold">Autopilot</h1>
        <button className="btn btn-ghost" disabled={busy} onClick={() => void act(async () => {})} title="Look at the library again">Refresh</button>
        {!!visible.length && <><button className="btn" disabled={busy} onClick={() => setSelected(chosen.length===visible.length?[]:visible.map(s=>s.id))}>{chosen.length&&chosen.length===visible.length?"Clear selection":"Select all"}</button>
        <button className="btn" disabled={busy || !chosen.length} onClick={() => void act(() => apply(chosen))}>Apply selected ({chosen.length})</button>
        {(() => {
          // Everything except version groups that Autopilot itself is unsure about. Undo is one click afterwards.
          const likely = visible.filter((s) => s.kind !== "group_versions" || s.confidence >= 0.8);
          return <button className="btn btn-primary" disabled={busy || !likely.length} onClick={() => void act(() => apply(likely))}
            title="Applies visible suggestions except version groups marked Check first">Apply all likely ({likely.length})</button>;
        })()}</>}
      </header>
      <Recipes/>
      {busy&&!plan&&<p className="p-4 text-dim" role="status">Checking your library…</p>}
      {last && <div className="flex items-center gap-3 border-b border-line px-4 py-2">
        <span className="mr-auto">Last run · {last.summary} · {fmtDate(last.created_at)}{last.undone_at ? " · Undone" : ""}</span>
        {!last.undone_at && <button className="btn" disabled={busy} onClick={() => void act(async () => {
          await api.undoAutopilot(last.id);
          await st().refresh();
          st().toast("Autopilot run undone", "ok");
        })}>Undo run</button>}
      </div>}
      {plan && <>
        <div className="border-b border-line px-4 py-3 text-dim">
          <p className="mb-2">Applying suggestions edits the library. Audio files stay at their current paths.</p>
          <details className="mb-2">
            <summary className="cursor-pointer">How version matching works</summary>
            <p className="mt-1">Suggestions compare names after removing version markers such as “demo” or “master.” Similar lengths strengthen the match, and different assigned artists block a match. The score is a heuristic based on names and lengths. Review or listen to uncertain matches before grouping.</p>
          </details>
          {actions.length > 0 && <p className="mb-2 text-ink">Selected changes · {actions.join(" · ")}</p>}
          <button className="btn" onClick={() => {
            st().set({ preset: "inbox", folder: null, artistFilter: null, statusFilter: null, search: "" });
            st().setView("library");
          }}><Ico icon={ActionTray} size={14}/>Open inbox ({plan.inbox})</button>
          {plan.notes.length > 0 && <ul className="review-notes">{plan.notes.map(note=>{
            const id=note.code;
            if(id!=="unorganised"&&id!=="duplicates"&&id!=="missing_files")
              return <li key={id}>{id==="unreadable"?plural(note.count,"unreadable audio file")+" · Check for incomplete exports.":note.text}</li>;
            const [label,description]=reviewTargets[id];
            return <li key={id}>
              <span>{plural(note.count,id==="unorganised"?"track":"file")} {description}</span>
              <button className="btn btn-ghost" onClick={()=>{
                st().set({preset:id,folder:null,artistFilter:null,statusFilter:null,search:""});
                st().setView("library");
              }}>View {label} →</button>
            </li>;
          })}</ul>}
        </div>
        {plan.suggestions.length === 0 && <p className="px-4 py-5 text-dim">No organisation suggestions found.</p>}
        {plan.suggestions.length>0&&<div className="review-kinds" aria-label="Suggestion types">
          {categories.map(([id,label])=><button key={id} disabled={busy} aria-pressed={id===filter}
            onClick={()=>{setFilter(id);setSelected([]);}}>{label} <span className="num">{plan.suggestions.filter(s=>id==="all"||s.kind===id).length}</span></button>)}
        </div>}
        {!!plan.suggestions.length&&!visible.length&&<p className="p-4 text-dim">No suggestions in this category.</p>}
        {visible.map((s) => <div data-selected={selected.includes(s.id)} key={s.id} className="flex items-start gap-3 border-b border-line px-4 py-3">
          <input type="checkbox" className="mt-1" aria-label={`Select ${s.kind === "clean_title" ? s.from : s.title}`} disabled={busy}
            checked={selected.includes(s.id)} onChange={(e) => setSelected((current) => e.target.checked ? [...current, s.id] : current.filter((id) => id !== s.id))} />
          <div className="min-w-0 flex-1"><SuggestionDetails suggestion={s} disabled={busy} onPrefer={(fileId) => setPlan((current) => current && ({
            ...current,
            suggestions: current.suggestions.map((item) => item.kind === "group_versions" && item.id === s.id
              ? { ...item, preferred_override: fileId ?? undefined }
              : item),
          }))} /></div>
          <button className="btn" disabled={busy} onClick={() => void act(() => apply([s]))}>Apply</button>
          <button className="btn" disabled={busy} onClick={() => void act(() => api.dismissSuggestion(s.id))}>Dismiss</button>
        </div>)}
      </>}
    </div>
  );
}
