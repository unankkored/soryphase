import {deferSelection} from "./FileDrag";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { FileRow } from "../api";
import { LibraryCell } from "./LibraryCell";
import { protectSongClick, useTablePosition } from "../workspaces";
import { fileMenu } from "../actions";
import { fmtDate, fmtDuration, fmtFormat, fmtSize } from "../format";
import { LabelColour } from "./LabelColour";
import { useStore, type SortKey } from "../store";
import { openMenu, type MenuItem } from "../ui";

interface Column {
  key: SortKey;
  label: string;
  width: string;
  align?: "right";
  render: (f: FileRow) => ReactNode;
}

const dim = (v: ReactNode) => <span className="text-dim">{v}</span>;

const COLUMNS: Column[] = [
  {
    key: "title",
    label: "Working title",
    width: "minmax(230px, 2.2fr)",
    render: (f) => (
      <span className="flex min-w-0 items-center gap-2">
        {f.favourite && <span className="shrink-0 text-warn" title="Favourite">★</span>}
        <span className="truncate">{f.title ?? f.filename}</span>
        {f.missing && <span className="chip h-[16px] shrink-0 border-accent px-1 text-[10px] text-[#d47878]">MISSING</span>}
        {!f.missing && f.copies > 1 && <span className="chip h-[16px] shrink-0 px-1 text-[10px]" title="Byte-identical copies in the library">×{f.copies}</span>}
        {f.probe_error && <span className="chip h-[16px] shrink-0 border-warn px-1 text-[10px] text-warn" title={f.probe_error}>UNREADABLE</span>}
      </span>
    ),
  },
  { key: "artist", label: "Artist", width: "minmax(90px, 1fr)", render: (f) => f.artist ?? (f.tag_artist ? <span className="text-faint" title="From the file's embedded tag; not assigned to an artist profile">{f.tag_artist}</span> : "") },
  { key: "status", label: "Status", width: "112px", render: (f) => f.status ? <LabelColour kind="status" value={f.status} /> : "" },
  { key: "filename", label: "File name", width: "minmax(160px, 2fr)", render: (f) => dim(f.filename) },
  { key: "format", label: "Format", width: "140px", render: (f) => <span className="num text-dim">{fmtFormat(f)}</span> },
  { key: "duration", label: "Length", width: "72px", align: "right", render: (f) => <span className="num">{fmtDuration(f.duration_ms)}</span> },
  { key: "bpm", label: "BPM", width: "56px", align: "right", render: (f) => <span className="num text-dim">{f.bpm ?? ""}</span> },
  { key: "key", label: "Key", width: "48px", render: (f) => dim(f.key ?? "") },
  { key: "size", label: "Size", width: "70px", align: "right", render: (f) => <span className="num text-dim">{fmtSize(f.size)}</span> },
  { key: "mtime", label: "Modified", width: "118px", render: (f) => <span className="num text-dim">{fmtDate(f.mtime)}</span> },
  { key: "imported", label: "Imported", width: "118px", render: (f) => <span className="num text-dim">{fmtDate(f.imported_at)}</span> },
  { key: "folder", label: "Folder", width: "minmax(120px, 1.5fr)", render: (f) => <span className="text-faint" title={f.dir}>{f.dir}</span> },
];

const DEFAULT_COLUMNS: SortKey[] = ["title", "artist", "status", "filename", "format", "duration", "bpm", "key", "size", "mtime"];
const ROW_HEIGHT = { compact: 25, comfortable: 30, spacious: 37 } as const;

export function useDetailedColumns(keepTitle = false) {
  const saved = useStore((s) => s.settings["ui.columns"]);
  const storedWidths = useStore((s) => s.settings["ui.columnWidths"]);
  const [live, setLive] = useState<{ key: SortKey; width: number } | null>(null);
  const widths = useMemo<Partial<Record<SortKey, number>>>(() => {
    try { return JSON.parse(storedWidths ?? "{}") ?? {}; }
    catch { return {}; }
  }, [storedWidths]);
  const keys = [...new Set((saved??"").split(","))].filter((key):key is SortKey=>COLUMNS.some(c=>c.key===key));
  const chosen = keys.length ? keys : DEFAULT_COLUMNS;
  const order = keepTitle && !chosen.includes("title") ? ["title", ...chosen] : chosen;
  const columns = order.map(key=>COLUMNS.find(c=>c.key===key)!);
  const sizes = columns.map((column) => {
    const width = live?.key === column.key ? live.width : widths[column.key];
    return typeof width === "number" && Number.isFinite(width) ? `${width}px` : column.width;
  });
  return {
    columns, chosen, keepTitle, setLive, template: `28px ${sizes.join(" ")}`,
    minWidth: 40 + sizes.reduce((sum, size) => sum + Number(/\d+/.exec(size)?.[0] ?? 0), 0),
    saveWidth: (key: SortKey, width: number) =>
      useStore.getState().saveSetting("ui.columnWidths", JSON.stringify({ ...widths, [key]: Math.round(width) })),
  };
}

export function DetailedHeader({ layout }: { layout: ReturnType<typeof useDetailedColumns> }) {
  const sort = useStore((s) => s.sort);
  const { columns, template, chosen, keepTitle, setLive, saveWidth } = layout;
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const st = useStore.getState;
  const clamp = (column: Column, width: number) => Math.min(720, Math.max(column.key === "title" ? 160 : 44, width));
  const headerMenu = (event: MouseEvent) => { const eventTarget=event.currentTarget.closest("[data-file-columns]"); openMenu(event, [
    { heading: "Columns" },
    ...COLUMNS.map((column): MenuItem => {
      const key = column.key;
      const required = keepTitle && key === "title";
      const on = chosen.includes(key);
      return {
        label: `${on || required ? "✓" : " "}  ${column.label}`,
        disabled: required || (on && chosen.length === 1),
        run: () => st().saveSetting("ui.columns", (on ? chosen.filter((shown) => shown !== key) : [...chosen, key]).join(",")),
      };
    }),
    "sep",
    { label: "Fit columns to window", run: () => {
      const width = Math.max(260,eventTarget?.clientWidth??700) - 40;
      const sizes:Partial<Record<SortKey,number>>={};
      const minimum=columns.reduce((n,c)=>n+(c.key==="title"?160:44),0);
      const extra=Math.max(0,width-minimum);
      const weights=columns.map(c=>Number(/\d+/.exec(c.width)?.[0]||80));
      const total=weights.reduce((a,b)=>a+b,0);
      columns.forEach((c,i)=>sizes[c.key]=(c.key==="title"?160:44)+Math.floor(extra*weights[i]!/total));
      st().saveSetting("ui.columnWidths",JSON.stringify(sizes));
    }},
    { label: "Reset columns", run: () => {
      st().saveSetting("ui.columns", DEFAULT_COLUMNS.join(","));
      st().saveSetting("ui.columnWidths", "{}");
    } },
  ]); };
  return <div className="grid h-[26px] shrink-0 items-center border-b border-line bg-panel pr-[10px]" style={{ gridTemplateColumns: template }} onContextMenu={headerMenu}>
    <button className="h-full text-dim hover:text-ink" title="Choose columns" aria-label="Choose columns" onClick={headerMenu}>☷</button>
    {columns.map((column) => <div key={column.key} className={"relative h-full min-w-0 "+(column.key==="title"?"pinned-title":"")} draggable
      onDragStart={e=>{e.dataTransfer.setData("application/x-column",column.key);e.dataTransfer.effectAllowed="move";}}
      onDragOver={e=>{if(e.dataTransfer.types.includes("application/x-column"))e.preventDefault();}}
      onDrop={e=>{
        const source=e.dataTransfer.getData("application/x-column");
        const keys=columns.map(c=>c.key);
        const idx=keys.findIndex(k=>k===source);
        if(idx<0)return;
        e.preventDefault();
        const target=keys.indexOf(column.key);
        keys.splice(target,0,keys.splice(idx,1)[0]!);
        st().saveSetting("ui.columns",keys.join(","));
      }}>
      <button className={`label flex h-full w-full items-center gap-1 overflow-hidden whitespace-nowrap px-2 hover:text-ink ${column.align === "right" ? "justify-end" : ""} ${sort.key === column.key ? "text-silver" : ""}`}
        onClick={() => st().set({ sort: { key: column.key, dir: sort.key === column.key && sort.dir === 1 ? -1 : 1 } })}>
        {column.label}{sort.key === column.key && <span className="text-[8px]">{sort.dir === 1 ? "▲" : "▼"}</span>}
      </button>
      <div role="separator" aria-orientation="vertical" aria-label={`Resize ${column.label} column`} tabIndex={0}
        className="absolute inset-y-0 right-0 z-10 w-[6px] cursor-col-resize touch-none hover:bg-accent focus:bg-accent"
        onPointerDown={(event) => {
          const original = event.currentTarget.parentElement?.getBoundingClientRect().width;
          if (!original || event.button !== 0) return;
          stopDrag.current?.();
          const { clientX: start, pointerId } = event;
          const widthAt = (pointer: PointerEvent) => clamp(column, original + pointer.clientX - start);
          const move = (pointer: PointerEvent) => {
            if (pointer.pointerId === pointerId) setLive({ key: column.key, width: widthAt(pointer) });
          };
          const end = (pointer: PointerEvent) => {
            if (pointer.pointerId !== pointerId) return;
            if (pointer.type === "pointerup" && pointer.clientX !== start) saveWidth(column.key, widthAt(pointer));
            cleanup();
            setLive(null);
          };
          const cancel = () => { cleanup(); setLive(null); };
          const cleanup = () => {
            window.removeEventListener("pointermove", move, true);
            window.removeEventListener("pointerup", end, true);
            window.removeEventListener("pointercancel", end, true);
            window.removeEventListener("blur", cancel);
            stopDrag.current = null;
          };
          stopDrag.current = cleanup;
          window.addEventListener("pointermove", move, true);
          window.addEventListener("pointerup", end, true);
          window.addEventListener("pointercancel", end, true);
          window.addEventListener("blur", cancel);
          event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          const width = event.currentTarget.parentElement?.getBoundingClientRect().width;
          if (!width) return;
          event.preventDefault();
          saveWidth(column.key, clamp(column, width + (event.key === "ArrowLeft" ? -12 : 12)));
        }} />
    </div>)}
  </div>;
}

export function FileTable({ rows, empty }: { rows: FileRow[]; empty: ReactNode }) {
  const selection = useStore((s) => s.selection);
  const anchor = useStore((s) => s.anchor);
  const density = useStore((s) => s.density);
  const currentId = useStore((s) => s.currentId);
  const scroller = useRef<HTMLDivElement>(null);

  useTablePosition(scroller,"files");
  const layout = useDetailedColumns();
  const { columns, template, minWidth } = layout;
  const rowH = ROW_HEIGHT[density];
  const ids = useMemo(() => rows.map((r) => r.id), [rows]);
  const audioQueue = useMemo(() => rows.filter((r) => r.kind === "audio" && !r.missing).map((r) => r.id), [rows]);

  const virt = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => rowH, overscan: 14 });
  useEffect(() => virt.measure(), [rowH, virt]);

  const st = useStore.getState;

  const click = (e: MouseEvent, f: FileRow) => {
    if (e.shiftKey && anchor) {
      const a = ids.indexOf(anchor);
      const b = ids.indexOf(f.id);
      if (a >= 0) return st().select(ids.slice(Math.min(a, b), Math.max(a, b) + 1), anchor);
    }
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selection);
      if (next.has(f.id)) next.delete(f.id);
      else next.add(f.id);
      return st().select([...next], f.id);
    }
    st().select([f.id]);
  };

  const context = (e: MouseEvent, f: FileRow) => {
    let chosen = rows.filter((r) => selection.has(r.id));
    if (!selection.has(f.id)) {
      chosen = [f];
    }
    openMenu(e, fileMenu(chosen, audioQueue));
  };

  const keydown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const focus = [...selection].pop();
      const last = focus ? ids.indexOf(focus) : -1;
      const next = Math.max(0, Math.min(ids.length - 1, last + (e.key === "ArrowDown" ? 1 : -1)));
      const id = ids[next];
      if (!id) return;
      if (e.shiftKey && anchor) {
        const a = ids.indexOf(anchor);
        st().select([...ids.slice(Math.min(a, next), Math.max(a, next) + 1).filter((x) => x !== id), id], anchor);
      } else st().select([id]);
      virt.scrollToIndex(next);
    } else if (e.key === "Enter") {
      const f = rows.find((r) => selection.has(r.id));
      if (f?.kind === "audio" && !f.missing) st().play(f.id, audioQueue);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-x-auto" data-file-columns>
      <div className="flex h-full flex-col" style={{ minWidth }}>
      <DetailedHeader layout={layout} />
      <div ref={scroller} tabIndex={0} onKeyDown={keydown} className="min-h-0 flex-1 overflow-y-scroll outline-none" data-table>
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center p-8 text-center text-dim">{empty}</div>
        ) : (
          <div style={{ height: virt.getTotalSize(), position: "relative" }}>
            {virt.getVirtualItems().map((v) => {
              const f = rows[v.index];
              if (!f) return null;
              const selected = selection.has(f.id);
              const playing = currentId === f.id;
              return (
                <div
                  key={f.id}
                  draggable
                  onDragStart={(e) => {
                    const dragged = selected ? ids.filter(id=>selection.has(id)) : [f.id];
                    if (!selected) st().select([f.id]);
                    e.dataTransfer.setData("application/x-vestige-files", JSON.stringify(dragged));
                    e.dataTransfer.effectAllowed = "copyMove";
                  }}
                  onMouseDown={(e) => { if(e.button===0){protectSongClick(e,f);if(!deferSelection(e,f.id))click(e,f);} }}
                  onDoubleClick={() => f.track_id && st().set({dialog:{type:"song",file:f,page:"history"}})}
                  onContextMenu={(e) => context(e, f)}
                  className={`absolute left-0 right-0 grid items-center border-b border-line/50 ${
                    selected ? "bg-accent-soft" : v.index % 2 ? "bg-white/[0.012] hover:bg-hover" : "hover:bg-hover"
                  } ${f.missing ? "opacity-55" : ""}`}
                  style={{ top: v.start, height: rowH, gridTemplateColumns: template }}
                >
                  <span className={`text-center text-[9px] ${playing ? "text-accent" : "text-transparent"}`}>▶</span>
                  {columns.map((c) => (
                    <LibraryCell key={c.key} field={c.key} file={f} right={c.align==="right"}>{c.render(f)}</LibraryCell>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
