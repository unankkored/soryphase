import {DiscButton} from "./DiscDesigner";
import { useEffect, useState } from "react";
import { api, type CoverVariant, type FileRow } from "../api";
import { useStore } from "../store";
import { CoverDrop, CoverImage } from "./CoverDrop";

export function TrackCovers({ file }: { file: FileRow & { track_id: string } }) {
  const track = file.track_id;
  const refreshVersion = useStore((s) => s.treeVersion);
  const [variants, setVariants] = useState<CoverVariant[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.listTrackCovers(track).then((rows) => {
      if (active) setVariants(rows);
    }).catch((error) => {
      if (active) useStore.getState().fail(error);
    });
    return () => { active = false; };
  }, [track, refreshVersion]);

  async function change(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
      await useStore.getState().refresh();
    } catch (error) {
      useStore.getState().fail(error);
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-2">
    {file.cover_path && !file.cover_is_selected && <p className="text-dim">Embedded cover</p>}
    <CoverDrop path={file.cover_path} fileId={file.cover_file_id} label="Track cover artwork"
      clearLabel={file.cover_is_selected ? "Use embedded default" : null}
      onChange={(id) => api.setTrackCover(track, id)} />
    <DiscButton file={file}/>
    {variants.length > 0 && <details className="border border-line" data-cover-versions>
      <summary className="cursor-pointer px-2 py-1.5 text-dim hover:text-ink">Cover versions ({variants.length})</summary>
      <ul className="divide-y divide-line border-t border-line">
        {variants.map((cover, index) => {
          const current = cover.id === file.cover_file_id;
          return <li key={cover.id} className="flex items-center gap-2 p-2" data-cover-variant={cover.id}>
            <CoverImage path={cover.path} className="h-11 w-11" />
            <div className="min-w-0 flex-1">
              <div className="truncate" title={cover.filename}>{cover.embedded ? "Embedded cover" : `Cover ${variants.length - index}`}{current && " · Current"}</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {!current && <button className="btn" disabled={busy} onClick={() => void change(() => api.setTrackCover(track, cover.id))}>Use cover</button>}
                {cover.attached && <button className="btn" disabled={busy} onClick={() => void change(() => api.removeTrackCover(track, cover.id))}>Detach</button>}
              </div>
            </div>
          </li>;
        })}
      </ul>
    </details>}
  </div>;
}
