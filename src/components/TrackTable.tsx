import {deferSelection} from "./FileDrag";
import { CaretRightIcon } from "@phosphor-icons/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { LibraryCell } from "./LibraryCell";
import { protectSongClick, useTablePosition } from "../workspaces";
import { fileMenu } from "../actions";
import { plural } from "../format";
import { useStore } from "../store";
import { isReadableAudio, type TrackGroup } from "../trackLibrary";
import { openMenu } from "../ui";
import { CoverImage } from "./CoverDrop";
import { LabelColour } from "./LabelColour";
import { DetailedHeader, useDetailedColumns } from "./FileTable";

type Row = { kind: "track" | "version" | "file"; key: string; track: TrackGroup; file: TrackGroup["file"]; formats: string[] };

export function TrackTable({ tracks, empty, ready }: { tracks: TrackGroup[]; empty: ReactNode; ready: boolean }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const selection = useStore((s) => s.selection);
  const settings = useStore(s=>s.settings);
  const layout = useDetailedColumns(true);
  const currentId = useStore((s) => s.currentId);
  const scroller = useRef<HTMLDivElement>(null);
  useTablePosition(scroller,"tracks");
  const st = useStore.getState;
  const rows = useMemo(() => tracks.flatMap((track): Row[] => {
    const formats = (files: TrackGroup["versions"][number]["files"]) => [...new Set(files.map((f) => f.ext.toUpperCase()))];
    const head: Row = { kind: "track", key: track.id, track, file: track.file, formats: formats(track.versions.flatMap((v) => v.files)) };
    if (!expanded.has(track.id)) return [head];
    return [head, ...track.versions.flatMap((version, index): Row[] => {
      const first = version.files[0]!;
      return [
        { kind: "version", key: `version-${version.id}`, track, file: first, formats: formats(version.files) },
        ...version.files.map((file): Row => ({ kind: "file", key: `file-${file.id}-${index}`, track, file, formats: [file.ext.toUpperCase()] })),
      ];
    })];
  }), [tracks, expanded]);
  const queue = useMemo(()=>tracks.map((t) => t.file).filter(isReadableAudio).map((f) => f.id),[tracks]);
  const ids = useMemo(()=>[...new Set(rows.filter((r) => r.kind !== "version").map((r) => r.file.id))],[rows]);
  const virtual = useVirtualizer({
    count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => 38,
    getItemKey: (index) => rows[index]?.key ?? index, overscan: 12,
  });
  const toggle = (id: string) => setExpanded((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  function select(e: MouseEvent, id: string) {
    const { anchor } = st();
    const start = anchor ? ids.indexOf(anchor) : -1;
    if (e.shiftKey && start >= 0) {
      const end = ids.indexOf(id);
      if (end >= 0) return st().select(ids.slice(Math.min(start, end), Math.max(start, end) + 1), anchor);
    }
    if (e.ctrlKey || e.metaKey) {
      return st().select(selection.has(id) ? [...selection].filter((selected) => selected !== id) : [...selection, id], id);
    }
    st().select([id]);
  }

  return <div className="min-h-0 flex-1 overflow-x-auto" data-file-columns><div className="flex h-full flex-col" style={{ minWidth: layout.minWidth }}>
    <DetailedHeader layout={layout} />
    <div ref={scroller} tabIndex={0} className="min-h-0 flex-1 overflow-y-scroll outline-none" onKeyDown={(e) => {
      const id = [...selection].at(-1);
      if (e.key === "Enter" && id) {
        const file = rows.find((row) => row.file.id === id)?.file;
        if (file && isReadableAudio(file)) st().play(id, queue.includes(id) ? queue : [id]);
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const index = Math.max(0, Math.min(ids.length - 1, (id ? ids.indexOf(id) : -1) + (e.key === "ArrowDown" ? 1 : -1)));
      const next = ids[index];
      if (next) {
        st().select([next]);
        virtual.scrollToIndex(rows.findIndex((row) => row.file.id === next && row.kind !== "version"));
      }
    }}>
      {!rows.length ? <div className="flex h-full items-center justify-center p-8 text-center text-dim">{empty}</div> :
        <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
          {virtual.getVirtualItems().map(({ index, start, key }) => {
            const row = rows[index]!;
            const { kind, file, track, formats } = row;
            const name = file.title ?? file.filename;
            const title = kind === "track" ? name : kind === "file" ? file.filename : file.version_label || file.filename.replace(/\.[^.]+$/, "");
            const picked = kind !== "version" && selection.has(file.id);
            const state = !isReadableAudio(file) ? "Pick audio" : file.release_count ? "In a release" : !file.cover_path ? "Add cover" : "Create release";
            return <div key={key}
              data-track-row={kind === "track" ? track.id : undefined}
              data-format-file={kind === "file" ? file.id : undefined}
              data-version-row={kind === "version" ? true : undefined}
              className={`absolute inset-x-0 grid h-[38px] items-center border-b border-line/60 ${picked ? "bg-accent-soft" : kind === "track" ? "hover:bg-hover" : "bg-panel"}`}
              style={{ top: start, gridTemplateColumns: layout.template }}
              draggable={kind !== "version"}
              onDragStart={(e) => {
                const dragged = picked ? ids.filter(id=>selection.has(id)) : [file.id];
                if (!picked) st().select([file.id]);
                e.dataTransfer.setData("application/x-vestige-files", JSON.stringify(dragged));
                e.dataTransfer.effectAllowed = "copyMove";
              }}
              onMouseDown={(e) => { if (e.button === 0 && kind !== "version") { protectSongClick(e,file); if(!deferSelection(e,file.id))select(e, file.id); } }}
              onDoubleClick={() => { if (file.track_id) st().set({dialog:{type:"song",file,page:"history"}}); }}
              onContextMenu={(e) => {
                if (kind === "version") return;
                const files = [...new Map(rows.filter((r) => selection.has(r.file.id)).map((r) => [r.file.id, r.file])).values()];
                openMenu(e, fileMenu(picked ? files : [file], queue));
              }}
            >
              <div className="flex justify-center">
                {kind === "track" && (
                  <button type="button" className="version-caret grid size-6 shrink-0 place-items-center rounded text-dim hover:bg-hover hover:text-ink" title={expanded.has(track.id)?"Collapse versions":"Show versions and files"} aria-expanded={expanded.has(track.id)} aria-label={`Versions for ${name}`}
                    onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={() => toggle(track.id)}>
                    <CaretRightIcon size={14} weight="bold" className={expanded.has(track.id)?"rotate-90":""}/>
                  </button>
                )}
              </div>
              {layout.columns.map((column) => {
                let content: ReactNode;
                if (column.key === "title") {
                  content = <span className={`flex min-w-0 items-center gap-2 ${kind === "file" ? "pl-9 text-dim" : kind === "version" ? "pl-4 text-dim" : ""}`}>
                    {kind==="track" && settings["pin."+track.id] && <span className="text-accent" title="Pinned">◆</span>}
                    {kind==="track" && settings["colour."+track.id] && <span className="size-2 shrink-0 rounded-full" style={{backgroundColor:settings["colour."+track.id]}}/>}
                    {kind === "track" && file.cover_path && <CoverImage path={file.cover_path} className="h-7 w-7" />}
                    {file.favourite && <span className="shrink-0 text-warn" title="Favourite">★</span>}
                    <span className={`truncate ${kind === "track" ? "font-semibold" : ""}`} title={title}>{title}</span>
                    {currentId === file.id && kind !== "version" && <span className="text-accent" aria-label="Playing">▶</span>}
                  </span>;
                } else if (column.key === "status") {
                  content = kind === "track" ? ready ? state : file.status && <LabelColour kind="status" value={file.status} />
                    : file.missing ? "Missing" : file.preferred ? "Preferred" : "";
                } else if (column.key === "format" && formats.length > 1) {
                  content = <span className="num text-dim">{formats.join(" · ")}</span>;
                } else {
                  content = column.render(file);
                }
                return <LibraryCell key={column.key} file={file} field={column.key} editable={kind==="track"} right={column.align==="right"}>{content}</LibraryCell>;
              })}
            </div>;
          })}
        </div>}
    </div>
    {tracks.length > 0 && <div className="border-t border-line px-3 py-1 text-faint">{plural(tracks.length, "track")}</div>}
  </div></div>;
}
