import {Ico} from "../icons";
import {PlusIcon as ActionPlus} from "@phosphor-icons/react";
import {ArtistRoom} from "./ArtistRoom";
import { useMemo, useState } from "react";
import { newArtist } from "../actions";
import { api, type Artist } from "../api";
import { plural } from "../format";
import { useStore } from "../store";
import { ArtistPresetEditor } from "./ArtistPresetEditor";

export function ArtistsView() {
  const artists = useStore((s) => s.artists);
  const files = useStore((s) => s.files);
  const [search,setSearch]=useState("");
  const [stars,setStars]=useState(false);
  const counts=useMemo(()=>{
    const ids=new Map<string,Set<string>>();
    for(const f of files) if(f.artist_id&&f.track_id){
      if(!ids.has(f.artist_id))ids.set(f.artist_id,new Set());
      ids.get(f.artist_id)!.add(f.track_id);
    }
    return ids;
  },[files]);
  const shown=new Set(artists.filter(a=>(!stars||a.favourite)&&a.name.toLowerCase().includes(search.trim().toLowerCase())));
  const st = useStore.getState;
  const remove = (artist: Artist) => st().set({ dialog: {
    type: "confirm",
    title: "Remove artist",
    message: `Remove ${artist.name}? Tracks and folders using this profile will become unassigned. Files stay on disk.`,
    confirm: "Remove artist",
    onSubmit: async () => {
      await api.removeArtist(artist.id);
      if (st().artistFilter === artist.id) st().set({ artistFilter: null });
      await st().refresh();
      st().toast(`Removed ${artist.name}`, "ok");
    },
  } });
  return (
    <div className="artist-page h-full overflow-auto">
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <h1 className="text-[15px] font-semibold">Artist profiles</h1>
        <input className="field w-48" type="search" aria-label="Find artist" placeholder="Find artist" value={search} onChange={e=>setSearch(e.target.value)}/>
        <button className="btn" aria-pressed={stars} onClick={()=>setStars(!stars)}>Favourites</button>
        <button className="btn btn-primary" onClick={() => {setSearch("");setStars(false);newArtist();}}><Ico icon={ActionPlus} size={14}/>New artist</button>
      </header>
      {artists.length === 0 && <div className="studio-empty">
        <h2>Set up your first artist</h2>
        <p>Choose New artist, then open Launch preset to save credits, cover art and upload defaults. Each profile keeps its own settings.</p>
      </div>}
      {!!artists.length&&!shown.size&&<p className="p-4 text-dim">No matching artists.</p>}
      {artists.map((artist) => {
        const count = counts.get(artist.id)?.size??0;
        return <section hidden={!shown.has(artist)} key={artist.id} className="border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
          <span className="profile-mark" aria-hidden="true">{Array.from(artist.name)[0]?.toUpperCase()}</span>
          <span className="mr-auto break-all font-semibold">{artist.name} <span className="ml-2 text-dim">{plural(count, "track")}</span></span>
          <ArtistRoom artist={artist}/><button className="btn" onClick={()=>{st().set({artistFilter:artist.id,folder:null,preset:"audio",statusFilter:null,search:""});st().setView("library");}}>View tracks</button>
          <button className="btn" aria-pressed={artist.favourite} aria-label={`${artist.favourite ? "Unfavourite" : "Favourite"} ${artist.name}`}
            onClick={() => void api.favouriteArtist(artist.id, !artist.favourite).then(() => st().refresh()).catch((error) => st().fail(error))}>
            {artist.favourite ? "★ Favourite" : "☆ Favourite"}
          </button>
          <button className="btn" onClick={() => remove(artist)}>Remove {artist.name}</button>
          </div>
          <details className="mt-2"><summary className="cursor-pointer text-dim hover:text-ink">Launch preset</summary>
            <ArtistPresetEditor artistId={artist.id} />
          </details>
        </section>;
      })}
    </div>
  );
}
