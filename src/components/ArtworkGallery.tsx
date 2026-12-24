import type { ReactNode } from "react";
import type { FileRow } from "../api";
import { fileMenu } from "../actions";
import { useStore } from "../store";
import { openMenu } from "../ui";
import { CoverImage } from "./CoverDrop";

export function ArtworkGallery({ files, empty }: { files: FileRow[]; empty: ReactNode }) {
  const selection = useStore((s) => s.selection);
  const st = useStore.getState;
  if (!files.length) return <div className="flex min-h-0 flex-1 items-center justify-center p-8 text-center text-dim">{empty}</div>;
  return <div className="min-h-0 flex-1 overflow-auto p-3">
    <div className="grid grid-cols-[repeat(auto-fill,minmax(125px,1fr))] gap-3">
      {files.map((file) => <button type="button" key={file.id} data-artwork-card={file.id}
        draggable onDragStart={e=>e.dataTransfer.setData("application/x-vestige-files",JSON.stringify(selection.has(file.id)?files.filter(f=>selection.has(f.id)).map(f=>f.id):[file.id]))}
        aria-pressed={selection.has(file.id)}
        className={`min-w-0 border bg-panel p-2 text-left hover:border-silver ${selection.has(file.id) ? "border-accent" : "border-line"}`}
        onClick={(e) => {
          const a=files.findIndex(f=>f.id===st().anchor), b=files.indexOf(file);
          if(e.shiftKey && a>=0)st().select(files.slice(Math.min(a,b),Math.max(a,b)+1).map(f=>f.id),st().anchor);
          else if (e.ctrlKey || e.metaKey) {
            const next = new Set(selection);
            if (next.has(file.id)) next.delete(file.id);
            else next.add(file.id);
            st().select([...next]);
          } else st().select([file.id]);
        }}
        onContextMenu={(e) => {
          openMenu(e, fileMenu(selection.has(file.id)?files.filter(item=>selection.has(item.id)):[file], []));
        }}>
        <CoverImage path={file.missing ? null : file.path} className="aspect-square w-full" />
        <span className="mt-2 block truncate" title={file.filename}>{file.filename}</span>
        <span className="num text-dim">{file.missing ? "Missing" : file.ext.toUpperCase()}</span>
      </button>)}
    </div>
  </div>;
}
