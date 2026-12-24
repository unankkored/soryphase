import { openReleaseFlow, selectedTrackIds } from "../releaseFlowStore";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, emptySpec, errText, type PlanItem, type RenameSpec } from "../api";
import { addFolder, chooseDestination, openLibraryFolder, renameFiles } from "../actions";
import { baseName, plural } from "../format";
import { presetLabel, useStore, type Preset } from "../store";
import { Modal } from "../ui";
import { formatShortcut, shortcutFor, type Shortcut } from "../shortcuts";

const close = () => useStore.getState().set({ dialog: null });

function PlanTable({ plan, showFolder }: { plan: PlanItem[]; showFolder?: boolean }) {
  return (
    <div className="max-h-[38vh] overflow-auto border-y border-line">
      {plan.map((p, i) => (
        <div key={i} className={`grid grid-cols-[1fr_16px_1fr] items-center gap-2 border-b border-line/50 px-3 py-[4px] ${p.problem ? "bg-accent-soft/50" : ""}`}>
          <span className="truncate text-dim" title={p.src}>
            {p.old_name}
          </span>
          <span className="text-center text-faint">→</span>
          <span className="min-w-0">
            <span className={`block truncate ${p.problem ? "text-[#d47878]" : p.changed ? "text-ink" : "text-faint"}`} title={p.dst}>
              {showFolder ? p.dst : p.new_name}
            </span>
            {p.problem && <span className="block truncate text-[11px] text-[#d47878]">Skipped: {p.problem}</span>}
            {!p.problem && !p.changed && <span className="block text-[11px] text-faint">unchanged</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

const TEMPLATES = ["{artist} - {title}", "{artist} - {title} [{status}]", "{n} - {title}", "{title} ({bpm}bpm {key})"];
const VARS = ["artist", "title", "filename", "status", "n", "bpm", "key", "genre", "date"];

export function RenameDialog({ fileIds }: { fileIds: string[] }) {
  const files = useStore((s) => s.files);
  const single = fileIds.length === 1 ? files.find((f) => f.id === fileIds[0]) : undefined;
  const saved = useStore((s) => s.settings["rename.template"]);
  const [spec, setSpec] = useState<RenameSpec>(() =>
    single ? { ...emptySpec, exact: single.filename.replace(/\.[^.]+$/, "") } : { ...emptySpec, template: saved ?? TEMPLATES[0]! },
  );
  const [preview, setPreview] = useState<{ spec: RenameSpec; items: PlanItem[] }>();
  const plan = preview?.spec === spec ? preview.items : [];
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const templateInput = useRef<HTMLInputElement>(null);
  const patch = (p: Partial<RenameSpec>) => setSpec((s) => ({ ...s, ...p }));

  // Live dry run. The backend recomputes the same plan when applying.
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => {
      api
        .renamePreview(fileIds, spec)
        .then((p) => alive && (setPreview({ spec, items: p }), setError("")))
        .catch((e) => alive && setError(errText(e)));
    }, 90);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [fileIds, spec]);

  const ready = plan.filter((p) => !p.problem && p.changed).length;
  const skipped = plan.filter((p) => p.problem).length;

  const apply = async () => {
    if (ready === 0 || busy || error) return;
    setBusy(true);
    try {
      const r = await api.renameApply(fileIds, spec);
      if (!single && spec.template) useStore.getState().saveSetting("rename.template", spec.template);
      close();
      await useStore.getState().reportBatch(r, "Renamed");
    } catch (e) {
      useStore.getState().fail(e);
      setBusy(false);
    }
  };

  const dismiss = () => { if (!busy) close(); };
  const footer = (
    <>
      <span className="mr-auto text-dim">
        {error ? <span className="text-[#d47878]">{error}</span> : `${plural(ready, "file")} will be renamed${skipped ? ` · ${skipped} skipped` : ""}. Undo with Ctrl+Z.`}
      </span>
      <button className="btn" disabled={busy} onClick={dismiss}>
        Cancel
      </button>
      <button className="btn btn-primary" disabled={ready === 0 || busy || !!error} onClick={apply}>
        Rename {ready > 0 ? ready : ""}
      </button>
    </>
  );

  if (single) {
    const p = plan[0];
    return (
      <Modal title="Rename file" width={480} onClose={dismiss} footer={footer}>
        <div className="p-3">
          <div className="label mb-1.5">New name</div>
          <div className="flex items-center gap-1.5">
            <input
              className="field"
              autoFocus
              spellCheck={false}
              value={spec.exact}
              onFocus={(e) => e.target.select()}
              onChange={(e) => patch({ exact: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && void apply()}
            />
            <span className="num shrink-0 text-dim">.{single.filename.split(".").pop()}</span>
          </div>
          <div className={`mt-2 min-h-[18px] ${p?.problem ? "text-[#d47878]" : "text-faint"}`}>
            {p?.problem ?? "The extension is kept. The track's title is separate and does not change."}
          </div>
        </div>
      </Modal>
    );
  }

  const insert = (v: string) => {
    const el = templateInput.current;
    const at = el?.selectionStart ?? spec.template.length;
    patch({ template: `${spec.template.slice(0, at)}{${v}}${spec.template.slice(el?.selectionEnd ?? at)}` });
    el?.focus();
  };

  return (
    <Modal title={`Rename ${fileIds.length} files`} width={760} onClose={dismiss} footer={footer}>
      <div className="grid grid-cols-[1fr_1fr] gap-x-4 gap-y-2.5 p-3">
        <div className="col-span-2">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="label">Name template</span>
            <span className="text-faint">Leave empty to keep each current name and only apply the changes below.</span>
          </div>
          <input ref={templateInput} className="field num" autoFocus spellCheck={false} value={spec.template} onChange={(e) => patch({ template: e.target.value })} />
          <div className="mt-1.5 flex flex-wrap gap-1">
            {VARS.map((v) => (
              <button key={v} className="chip hover:border-line-strong hover:text-ink" onClick={() => insert(v)} title={`Insert {${v}}`}>
                {`{${v}}`}
              </button>
            ))}
            <span className="mx-1 text-faint">|</span>
            {TEMPLATES.map((t) => (
              <button key={t} className="chip hover:border-line-strong hover:text-ink" onClick={() => patch({ template: t })}>
                {t}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="label mb-1.5">Find</div>
          <input className="field num" spellCheck={false} value={spec.find} onChange={(e) => patch({ find: e.target.value })} placeholder={spec.use_regex ? "regular expression" : "text to find"} />
        </div>
        <div>
          <div className="label mb-1.5">Replace with</div>
          <input className="field num" spellCheck={false} value={spec.replace} onChange={(e) => patch({ replace: e.target.value })} placeholder="(nothing: removes it)" />
        </div>
        <div className="col-span-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-dim">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" className="accent-[#c4c6cc]" checked={spec.use_regex} onChange={(e) => patch({ use_regex: e.target.checked })} /> Regex
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" className="accent-[#c4c6cc]" checked={spec.case_sensitive} onChange={(e) => patch({ case_sensitive: e.target.checked })} /> Match case
          </label>
          <label className="flex items-center gap-1.5" title="Replace characters Windows does not allow (\ / : * ? &quot; < > |) with a dash">
            <input type="checkbox" className="accent-[#c4c6cc]" checked={spec.clean} onChange={(e) => patch({ clean: e.target.checked })} /> Clean illegal characters
          </label>
          <span className="flex items-center gap-1.5">
            Case
            <select className="field w-[110px]" value={spec.case ?? ""} onChange={(e) => patch({ case: (e.target.value || null) as RenameSpec["case"] })}>
              <option value="">Keep</option>
              <option value="lower">lowercase</option>
              <option value="upper">UPPERCASE</option>
              <option value="title">Title Case</option>
            </select>
          </span>
          <span className="flex items-center gap-1.5">
            {"{n}"} starts at
            <input className="field num w-[52px]" type="number" min={0} value={spec.start_number} onChange={(e) => patch({ start_number: Math.max(0, Number(e.target.value) || 0) })} />
            digits
            <select className="field w-[64px]" value={spec.padding} onChange={(e) => patch({ padding: Number(e.target.value) })}>
              <option value={0}>Auto</option>
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
            </select>
          </span>
        </div>
      </div>
      <div className="label px-3 pb-1.5">Preview · numbering follows the current sort order</div>
      <PlanTable plan={plan} />
    </Modal>
  );
}

export function TransferDialog({ fileIds, destDir, copy }: { fileIds: string[]; destDir: string; copy: boolean }) {
  const [plan, setPlan] = useState<PlanItem[] | null>(null);
  const [asCopy, setAsCopy] = useState(copy);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.transferPreview(fileIds, destDir).then(setPlan).catch((e) => {
      useStore.getState().fail(e);
      close();
    });
  }, [fileIds, destDir]);

  const ready = plan?.filter((p) => !p.problem && p.changed).length ?? 0;
  const skipped = plan?.filter((p) => p.problem).length ?? 0;
  const verb = asCopy ? "Copy" : "Move";

  const apply = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const r = await api.transferApply(fileIds, destDir, asCopy);
      close();
      await useStore.getState().reportBatch(r, asCopy ? "Copied" : "Moved");
      if (asCopy) void useStore.getState().scanAll(); // new copies inside the library get indexed
    } catch (e) {
      useStore.getState().fail(e);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`${verb} ${plural(fileIds.length, "file")}`}
      width={720}
      onClose={() => { if (!busy) close(); }}
      footer={
        <>
          <span className="mr-auto text-dim">
            {plural(ready, "file")} will be {asCopy ? "copied" : "moved"}
            {skipped ? ` · ${skipped} skipped` : ""}. Nothing is overwritten. Undo with Ctrl+Z.
          </span>
          <button className="btn" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="btn btn-primary" autoFocus disabled={!ready || busy} onClick={apply}>
            {verb} {ready || ""}
          </button>
        </>
      }
    >
      <div className="flex items-center gap-3 p-3">
        <div className="min-w-0 flex-1">
          <div className="label mb-1">Destination</div>
          <div className="num select-text truncate text-ink" title={destDir}>
            {destDir}
          </div>
        </div>
        <div className="flex shrink-0 border border-line">
          {[false, true].map((c) => (
            <button key={String(c)} disabled={busy} className={`h-[26px] px-3 ${asCopy === c ? "bg-raised text-ink" : "text-dim hover:text-ink"}`} onClick={() => setAsCopy(c)}>
              {c ? "Copy" : "Move"}
            </button>
          ))}
        </div>
      </div>
      {plan ? <PlanTable plan={plan} /> : <div className="p-6 text-center text-dim">Checking destination…</div>}
    </Modal>
  );
}

// ---------------------------------------------------------------- command palette

interface Command {
  label: string;
  hint?: string;
  group: string;
  run: () => void;
}

export function CommandPalette() {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const files = useStore((s) => s.files);
  const list = useRef<HTMLDivElement>(null);

  const commands = useMemo<Command[]>(() => {
    const s = useStore.getState();
    const inLibrary = s.view === "library" || s.view === "collections";
    const selected = inLibrary ? [...s.selection] : [];
    const hint = (id: Shortcut) => formatShortcut(shortcutFor(s.settings, id));
    const go = (label: string, hint: string, run: () => void): Command => ({ label, hint, group: "Go to", run });
    const out: Command[] = [
      go("Home", "", () => s.setView("dashboard")),
      go("Library", hint("library"), () => s.setView("library")),
      go("Autopilot", hint("autopilot"), () => s.setView("autopilot")),
      go("Releases", hint("releases"), () => s.setView("releases")),
      go("Videos", hint("videos"), () => s.setView("videos")),
      go("Folders", hint("folders"), () => openLibraryFolder(undefined, true)),
      go("History", hint("history"), () => s.setView("history")),
      go("Collections", "", () => s.setView("collections")),
      go("Calendar", "", () => s.setView("calendar")),
      go("Collaborators", "", () => s.setView("collaborators")),
      go("YouTube uploads", "", () => s.setView("uploads")),
      go("Artist profiles", "", () => s.setView("artists")),
      go("Settings", "", () => s.setView("settings")),
      { group: "Action", label: "Release a track…", run: () => openReleaseFlow(inLibrary ? selectedTrackIds() : []) },
      { group: "Action", label: "Add a music folder…", run: () => void addFolder() },
      { group: "Action", label: "Rescan all folders", hint: hint("rescan"), run: () => void s.scanAll() },
      { group: "Action", label: "Undo last file operation", hint: hint("undo"), run: () => void s.undo() },
      { group: "Action", label: "Redo", hint: hint("redo"), run: () => void s.redo() },
      { group: "Action", label: s.inspectorOpen ? "Hide inspector" : "Show inspector", hint: hint("inspector"), run: () => s.set({ inspectorOpen: !s.inspectorOpen }) },
    ];
    if (selected.length) {
      out.push(
        { group: "Selection", label: `Rename ${plural(selected.length, "selected file")}…`, hint: hint("rename"), run: () => renameFiles(selected) },
        { group: "Selection", label: `Move ${plural(selected.length, "selected file")}…`, hint: hint("move"), run: () => void chooseDestination(selected, false) },
        { group: "Selection", label: `Copy ${plural(selected.length, "selected file")}…`, run: () => void chooseDestination(selected, true) },
      );
    }
    for (const p of Object.keys(presetLabel) as Preset[]) {
      out.push({ group: "Show", label: presetLabel[p], run: () => (s.set({ preset: p, folder: null, search: "", artistFilter: null, statusFilter: null, favouriteKind: "" }), s.select([]), s.setView("library")) });
    }
    return out;
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const cmds = q ? commands.filter((c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q)) : commands;
    if (!q) return cmds;
    const tracks: Command[] = files
      .filter((f) => f.kind === "audio" && !f.missing && ((f.title ?? "").toLowerCase().includes(q) || f.filename.toLowerCase().includes(q)))
      .slice(0, 12)
      .map((f) => ({
        group: "Play",
        label: f.title ?? f.filename,
        hint: f.artist ?? baseName(f.dir),
        run: () => {
          useStore.getState().play(f.id, [f.id]);
          useStore.getState().select([f.id]);
        },
      }));
    return [...cmds, ...tracks];
  }, [query, commands, files]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    close();
    c.run();
  };

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/60 pt-[12vh]" onMouseDown={close}>
      <div className="pop w-[560px] border border-line-strong bg-panel shadow-[0_20px_60px_rgba(0,0,0,0.7)]" onMouseDown={(e) => e.stopPropagation()}>
        <input
          className="h-10 w-full border-b border-line bg-transparent px-3 text-[14px] outline-none placeholder:text-faint"
          autoFocus
          spellCheck={false}
          placeholder="Type a command or a track name…"
          aria-label="Command palette"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setIndex((i) => Math.min(results.length - 1, i + 1)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setIndex((i) => Math.max(0, i - 1)));
            else if (e.key === "Enter") run(results[index]);
            else if (e.key === "Escape") close();
          }}
        />
        <div ref={list} className="max-h-[46vh] overflow-auto py-1">
          {results.length === 0 && <div className="px-3 py-4 text-center text-dim">No matching command or track.</div>}
          {results.map((c, i) => (
            <button
              key={`${c.group}${c.label}${i}`}
              data-i={i}
              className={`flex w-full items-center gap-3 px-3 py-[6px] text-left ${i === index ? "bg-raised" : ""}`}
              onMouseEnter={() => setIndex(i)}
              onClick={() => run(c)}
            >
              <span className="label w-[64px] shrink-0">{c.group}</span>
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              {c.hint && <span className="num shrink-0 text-[10.5px] text-faint">{c.hint}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
