import {Ico} from "../icons";
import {PlusIcon as ActionPlus} from "@phosphor-icons/react";
import { useMemo } from "react";
import { api } from "../api";
import { openVideos } from "../actions";
import { plural } from "../format";
import { useStore, visibleFiles } from "../store";
import { trackGroups } from "../trackLibrary";
import { TrackTable } from "./TrackTable";
import { SearchBox, useVisibleSelection } from "./SearchBox";

const st = useStore.getState;

function promptCollection(id: string | null, name = "", onSave?: (id: string) => Promise<void>) {
  st().set({ dialog: {
    type: "prompt", title: id ? "Rename collection" : "New collection", label: "Collection name",
    initial: name, confirm: id ? "Rename" : "Create", onSubmit: async (value) => {
      const saved = await api.saveCollection(id, value);
      await onSave?.(saved);
      await st().refresh();
      if (st().view === "collections") st().set({ collectionId: saved });
    },
  } });
}

export function AddToCollection({ trackIds }: { trackIds: string[] }) {
  const collections = useStore((s) => s.collections);
  if (!trackIds.length) return null;
  return <select className="field w-auto max-w-full" aria-label="Add to collection" value="" onChange={(e) => {
    const id = e.target.value;
    if (!id) return;
    if (id === "new") {
      promptCollection(null, "", async (collection) => {
        await api.setCollectionMembers(collection, trackIds, true);
        st().toast("Added to collection", "ok");
      });
    } else {
      void api.setCollectionMembers(id, trackIds, true).then(async () => {
        await st().refresh();
        st().toast("Added to collection", "ok");
      }).catch((error) => st().fail(error));
    }
  }}>
    <option value="">Add to collection…</option>
    {collections.map((collection) => <option key={collection.id} value={collection.id}
      disabled={trackIds.every((track) => collection.track_ids.includes(track))}>{collection.name}</option>)}
    <option value="new"><Ico icon={ActionPlus} size={14}/>New collection…</option>
  </select>;
}

export function CollectionsView() {
  const collections = useStore((s) => s.collections);
  const active = useStore((s) => s.collectionId);
  const files = useStore((s) => s.files);
  const selection = useStore((s) => s.selection);
  const sort = useStore((s) => s.sort);
  const search = useStore((s) => s.search);
  const collection = collections.find((item) => item.id === active) ?? collections[0];
  const rows = useMemo(() => {
    const ids = new Set(collection?.track_ids);
    const matches = files.filter((file) => file.track_id && ids.has(file.track_id));
    const filtered = visibleFiles({ files: matches, view: "library", preset: "audio", search, sort,
      artistFilter: null, statusFilter: null, folder: null, folderDeep: false });
    return filtered;
  }, [collection, files, search, sort]);
  useVisibleSelection(rows);
  const tracks = useMemo(() => trackGroups(rows, rows), [rows]);
  const selected = tracks.filter((track) => track.versions.some((version) => version.files.some((file) => selection.has(file.id))));

  return <div className="collection-page flex h-full min-w-0">
    <aside hidden={!collections.length} className="w-44 max-w-[30%] shrink-0 overflow-auto border-r border-line bg-panel">
      <div className="border-b border-line p-2"><h1 className="mb-2 font-semibold">Collections</h1><button className="btn w-full" onClick={() => promptCollection(null)}><Ico icon={ActionPlus} size={14}/>New collection</button></div>
      {collections.map((item) => <button key={item.id} aria-pressed={item.id === collection?.id}
        className={`flex w-full items-center gap-2 border-b border-line px-2 py-2 text-left hover:bg-hover ${item.id === collection?.id ? "bg-raised" : ""}`}
        onClick={() => { st().select([]); st().set({ collectionId: item.id, search: "" }); }}>
        <span className="flex-1 truncate">{item.name}</span><span className="num text-dim">{item.track_ids.length}</span>
      </button>)}
    </aside>
    {collection ? <section className="flex min-w-0 flex-1 flex-col">
      <header className="flex max-h-[27vh] overflow-y-auto flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <h1 className="mr-auto break-all font-semibold">{collection.name} <span className="ml-2 font-normal text-dim">{plural(tracks.length, "track")}</span></h1>
        <button className="btn" onClick={() => openVideos({ name: collection.name, links: { collection_id: collection.id },
          audio: selected[0] && { kind: "indexed", id: selected[0].file.id } })}>Collection videos</button>
        <button className="btn" onClick={() => promptCollection(collection.id, collection.name)}>Rename collection</button>
        <button className="btn" onClick={() => st().set({ dialog: {
          type: "confirm", title: "Delete collection", message: `Delete “${collection.name}”? Its tracks stay in the library.`,
          confirm: "Delete collection", onSubmit: async () => {
            await api.removeCollection(collection.id);
            st().set({ collectionId: null });
            st().select([]);
            await st().refresh();
          },
        } })}>Delete collection</button>
        {selected.length > 0 && <button className="btn" onClick={() => void api.setCollectionMembers(collection.id, selected.map((track) => track.id), false)
          .then(async () => { st().select([]); await st().refresh(); }).catch((error) => st().fail(error))}>Remove from collection</button>}
      </header>
      <div className="border-b border-line px-3 py-2"><SearchBox /></div>
      <TrackTable key={collection.id} tracks={tracks} ready={false} empty={search ? "No tracks match this search." : "Select tracks in the Library and choose Add to collection."} />
    </section> : <div className="studio-empty">
      <h2>Organise songs without moving them</h2>
      <p>Drag songs from Library to a collection in the sidebar. You can put the same song in several collections.</p>
      <button className="btn btn-primary mt-3" onClick={()=>promptCollection(null)}><Ico icon={ActionPlus} size={14}/>Create a collection</button>
    </div>}
  </div>;
}
