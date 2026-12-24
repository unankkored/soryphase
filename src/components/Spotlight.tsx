import {useMemo} from "react";
import {PlayIcon, PauseIcon, ArrowUpRightIcon} from "@phosphor-icons/react";
import {useStore} from "../store";
import {fmtDuration} from "../format";
import {isReadableAudio} from "../trackLibrary";
import {Sleeve} from "./RecordDeck";

export function Spotlight() {
  const files = useStore(s => s.files);
  const current = useStore(s => s.currentId);
  const playing = useStore(s => s.playing);
  const artist = useStore(s => s.artists.some(a => a.id === s.settings["home.listenArtist"]) ? s.settings["home.listenArtist"] : "");
  const st = useStore.getState;
  const file = useMemo(() => {
    let latest;
    for (const f of files) {
      if (!f.track_id || !isReadableAudio(f) || (artist && f.artist_id !== artist)) continue;
      if (f.id === current) return f;
      if (!latest || latest.imported_at < f.imported_at) latest = f;
    }
    return latest;
  }, [files, current, artist]);
  if (!file) return null;
  const active = current === file.id && playing;
  const Icon = active ? PauseIcon : PlayIcon;
  const title = file.final_title || file.title || file.filename;
  return <div className="spotlight">
    <button aria-label={active ? "Pause featured song" : "Play featured song"} onClick={() => {
      if (current === file.id) st().set({playing:!playing});
      else st().play(file.id,[file.id]);
    }}><Sleeve file={file}/><Icon weight="fill" size={32}/></button>
    <button title={"Open " + title} className="min-w-0 text-left" onClick={() => st().set({dialog:{type:"song",file,page:"history"}})}>
      <span className="label flex items-center gap-1 text-accent">{active ? "Now playing" : file.id === current ? "On deck" : "Latest import"}<ArrowUpRightIcon/></span>
      <strong className="block truncate">{title}</strong>
      <span className="block truncate text-dim">{[file.artist || file.tag_artist, file.bpm && file.bpm+" BPM", file.key, fmtDuration(file.duration_ms)].filter(Boolean).join(" · ")}</span>
    </button>
  </div>;
}
