import { LyricsStudio } from "./LyricsStudio";
import { useMemo, useState } from "react";
import { copyText, reveal, setField } from "../actions";
import { api, type FileRow } from "../api";
import { useStore } from "../store";

export function TrackProduction({ file, expanded }: { file: FileRow; expanded?: boolean }) {
  const files = useStore((state) => state.files);
  const projects = useMemo(() => files.filter((row) => row.kind === "project" && row.ext.toLowerCase() === "flp" && !row.missing)
    .sort((a, b) => a.filename.localeCompare(b.filename)), [files]);
  const linked = projects.find((project) => project.id === file.project_file_id);
  const draftKey="lyrics.write."+file.track_id;
  const draft=useStore(s=>s.settings[draftKey]);
  const lyrics=draft ? draft.slice(1) : file.lyrics??"";
  function setLyrics(value:string){store().saveSetting(draftKey,"="+value);}
  const [writing,setWriting]=useState(false);
  const [sync, setSync] = useState(false);
  const [saving, setSaving] = useState(false);
  const store = useStore.getState;

  return <details open={expanded} className="border-b border-line px-3 py-3">
    <summary className="cursor-pointer text-ink">Lyrics and FL Studio{linked && <span className="ml-2 text-dim">Linked</span>}</summary>
    <div className="mt-3 space-y-3">
      <label>FL Studio project<select aria-label="FL Studio project" className="field mt-1" value={file.project_file_id ?? ""}
        onChange={(event) => void setField([file], "project_file_id", event.target.value || null)}>
        <option value="">{projects.length ? "No linked project" : "No indexed FL Studio projects"}</option>
        {file.project_file_id && !linked && <option value={file.project_file_id}>Project is missing</option>}
        {projects.map((project) => <option key={project.id} value={project.id}>{project.filename} · {project.dir}</option>)}
      </select></label>
      {linked && <div className="flex flex-wrap gap-2">
        <button className="btn" onClick={() => void api.openFlProject(linked.id).catch((error) => store().fail(error))}>Open FL Studio project</button>
        <button className="btn" onClick={() => reveal(linked.path)}>Reveal project</button>
      </div>}
      {!expanded&&<button className="btn" onClick={()=>store().set({dialog:{type:"song",page:"lyrics",file}})}>Expand lyrics &amp; project</button>}
      <label>Lyrics<textarea aria-label="Lyrics" className="field mt-1" rows={8} spellCheck={false} value={lyrics} onChange={(event) => setLyrics(event.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={saving || lyrics.trim() === (file.lyrics ?? "")} onClick={async () => {
          if (!file.track_id) return;
          setSaving(true);
          try {
            await api.updateTracks([file.track_id], "lyrics", lyrics);
            await store().refresh();
            if(store().settings[draftKey]==="="+lyrics)store().saveSetting(draftKey,"");
            store().toast("Lyrics saved", "ok");
          } catch (error) { store().fail(error); }
          finally { setSaving(false); }
        }}>Save lyrics</button>
        {file.track_id && <button className="btn" onClick={() => { store().set({playing:false}); setWriting(false); setSync(true); }}>Timed lyrics</button>}
        <button className="btn" onClick={()=>{store().set({playing:false});setWriting(true);setSync(true);}}>Write &amp; drafts</button>
        {sync && <LyricsStudio key={file.id} writing={writing} file={file} initial={lyrics} apply={setLyrics} close={() => setSync(false)} />}
        {lyrics!==(file.lyrics??"")&&<span className="self-center text-dim">Local draft · Save lyrics to apply to the song</span>}
        <button className="btn" disabled={!lyrics.trim()} onClick={() => void copyText(lyrics, "lyrics")}>Copy lyrics</button>
      </div>
    </div>
  </details>;
}
