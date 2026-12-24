import { useState } from "react";
import { artistPreset, artistPresetKey, type ArtistPreset } from "../artistPresets";
import { useStore } from "../store";

export function ArtistPresetEditor({ artistId }: { artistId: string }) {
  const [draft, setDraft] = useState(() => artistPreset(useStore.getState().settings, artistId));
  const artwork = useStore((s) => s.files.filter((file) => file.kind === "artwork" && !file.missing).length);
  const files = useStore((s) => s.files);
  const patch = (field: keyof ArtistPreset, value: string) => setDraft((previous) => ({ ...previous, [field]: value }));
  return <form className="mt-3 space-y-3 border-t border-line pt-3" onSubmit={(event) => {
    event.preventDefault();
    const store = useStore.getState();
    store.saveSetting(artistPresetKey(artistId), JSON.stringify(draft));
    store.toast("Artist preset saved", "ok");
  }}>
    <div className="grid gap-2 sm:grid-cols-2">
      <label>Default genre<input className="field" value={draft.genre} onChange={(e) => patch("genre", e.target.value)} /></label>
      <label>Default copyright<input className="field" value={draft.copyright} onChange={(e) => patch("copyright", e.target.value)} /></label>
      <label>Default credits<textarea className="field" rows={2} value={draft.credits} onChange={(e) => patch("credits", e.target.value)} /></label>
      <label>Default release cover<select className="field" value={draft.artwork} onChange={(e) => patch("artwork", e.target.value)}>
        <option value="">{artwork ? "No default" : "No indexed artwork"}</option>
        {files.filter((file) => file.kind === "artwork" && !file.missing).map((file) =>
          <option key={file.id} value={file.id}>{file.filename} · {file.dir}</option>)}
      </select></label>
      <label>YouTube title template<input className="field" placeholder="{artist} – {title}" value={draft.videoTitle} onChange={(e) => patch("videoTitle", e.target.value)} /></label>
      <label>YouTube visibility<select className="field" value={draft.visibility} onChange={(e) => patch("visibility", e.target.value)}>
        <option value="">Use app setting</option><option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option>
      </select></label>
      <label>YouTube description template<textarea className="field" rows={3} value={draft.description} onChange={(e) => patch("description", e.target.value)} /></label>
      <label>YouTube default tags<input className="field" value={draft.tags} onChange={(e) => patch("tags", e.target.value)} /></label>
    </div>
    <p className="text-dim">Use {"{artist}"} and {"{title}"} in your YouTube title and description.</p>
    <button className="btn btn-primary" type="submit">Save artist preset</button>
  </form>;
}
