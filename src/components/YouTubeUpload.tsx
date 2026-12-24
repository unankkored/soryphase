import {Ico} from "../icons";
import {ArrowSquareOutIcon as ActionArrowSquareOut} from "@phosphor-icons/react";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { copyText, reveal } from "../actions";
import { api } from "../api";
import type { ArtistPreset } from "../artistPresets";
import { baseName } from "../format";
import { useStore } from "../store";
import { useYouTubeConnection, YouTubeConnectionFields } from "./YouTubeSettings";
import { activeUploads, activityKey, legacyUpload, readUpload, saveUpload, uploadKey, uploadStatus, type UploadDraft } from "../uploadActivity";

export function YouTubeUpload({ projectId, exportPath, title, artist, preset, close }: {
  projectId: string; exportPath: string; title: string; artist?: string; preset?: ArtistPreset; close: () => void;
}) {
  const connection = useYouTubeConnection();
  const { channel } = connection;
  const settings = useStore((state) => state.settings);
  const key = uploadKey(projectId, exportPath);
  const activity = readUpload(settings[activityKey(projectId, exportPath)]);
  const saved = activity?.request;
  const fill = (template: string) => template.replace(/\{(title|artist)\}/g, (_, field) => field === "artist" ? artist ?? "" : title);
  const [draft, setDraft] = useState({
    title: saved?.title ?? (preset?.videoTitle ? fill(preset.videoTitle) : title).slice(0, 100),
    description: saved?.description ?? fill(preset?.description ?? ""), category: saved?.category ?? "10",
    visibility: saved?.visibility ?? (preset?.visibility || settings["youtube.defaultVisibility"] || "private"),
    license: saved?.license ?? "youtube", synthetic: saved?.synthetic ?? false,
    notify: saved?.notify ?? settings["youtube.notifySubscribers"] === "on", embeddable: saved?.embeddable ?? true,
  });
  const [thumbnail, setThumbnail] = useState<string | null>(saved?.thumbnailPath ?? null);
  const [tags, setTags] = useState(saved?.tags?.join(", ") ?? preset?.tags ?? "");
  const [schedule, setSchedule] = useState(() => {
    if (!saved?.publishAt) return "";
    const date = new Date(saved.publishAt);
    return new Date(+date - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });
  const [audience, setAudience] = useState(saved?.madeForKids === undefined ? "" : saved.madeForKids ? "yes" : "no");
  const result = activity?.result ?? legacyUpload(settings, projectId, exportPath);
  const [saving, setSaving] = useState(false);
  const busy = saving || activeUploads.has(key);
  const [error, setError] = useState("");
  const patch = (changes: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...changes }));
  const tagList = [...new Set(tags.split(",").map((tag) => tag.trim()).filter(Boolean))];
  const tagLength = tagList.reduce((total, tag) => total + [...tag].length + (tag.includes(" ") ? 2 : 0), 0)
    + Math.max(0, tagList.length - 1);
  const publishAt = draft.visibility === "private" && schedule ? new Date(schedule) : null;
  const blockers = [
    !channel && "Connect the YouTube channel you want to upload to.",
    !draft.title.trim() && "Enter a video title.",
    /[<>]/.test(draft.title) && "Remove angle brackets from the title.",
    (new TextEncoder().encode(draft.description).length > 5000 || /[<>]/.test(draft.description))
      && "Use up to 5,000 UTF-8 bytes and remove angle brackets from the description.",
    (tagLength > 500 || tagList.some((tag) => /[<>]/.test(tag))) && "Shorten the tags to 500 characters including separators and remove angle brackets.",
    !audience && "Choose the intended audience.",
    publishAt && !(publishAt.getTime() > Date.now()) && "Choose a future publication date and time.",
  ].filter((issue): issue is string => typeof issue === "string");

  async function chooseThumbnail() {
    try {
      const path = await open({ multiple: false, filters: [{ name: "Thumbnail", extensions: ["jpg", "jpeg", "png"] }] });
      if (typeof path === "string") setThumbnail(path);
    } catch (error) { useStore.getState().fail(error); }
  }

  function buildRequest(): UploadDraft {
    return {
      ...draft, projectId, exportPath, channelId: channel?.id ?? saved?.channelId, thumbnailPath: thumbnail,
      tags: tagList, publishAt: publishAt && Number.isFinite(+publishAt) ? publishAt.toISOString() : null,
      madeForKids: audience ? audience === "yes" : undefined,
    };
  }

  async function saveDraft() {
    setSaving(true);
    try {
      await saveUpload({ request: buildRequest(), channelTitle: channel?.title ?? activity?.channelTitle,
        state: activity?.state === "failed" || activity?.state === "uploading" ? activity.state : "draft",
        error: activity?.error, updatedAt: Date.now() });
      useStore.getState().toast("YouTube draft saved", "ok");
    } catch (failure) { setError(String(failure)); }
    finally { setSaving(false); }
  }

  function confirmUpload() {
    if (!channel || blockers.length) return;
    if (publishAt && publishAt.getTime() <= Date.now()) {
      setError("Choose a future publication date and time.");
      return;
    }
    const request = buildRequest();
    const entry = { request, channelTitle: channel.title, updatedAt: Date.now() };
    const interrupted = activity?.state === "uploading";
    useStore.getState().set({ dialog: {
      type: "confirm", title: "Upload to YouTube",
      message: `${interrupted ? "Check YouTube Studio for a previous upload before retrying. " : ""}Send “${baseName(exportPath)}” to ${channel.title} as ${draft.visibility}${publishAt ? ` and publish it on ${publishAt.toLocaleString()}` : ""}?`,
      confirm: "Upload video",
      onSubmit: async () => {
        if (activeUploads.has(key)) return;
        activeUploads.add(key);
        setError("");
        void (async () => {
          try {
            await saveUpload({ ...entry, state: "uploading" });
            const uploaded = await api.uploadYouTube({ ...request, credentialsPath: "", madeForKids: audience === "yes" })
              .catch(async (failure) => {
              activeUploads.delete(key);
              setError(String(failure));
              await saveUpload({ ...entry, state: "failed", error: String(failure), updatedAt: Date.now() });
              return null;
            });
            if (uploaded) {
              activeUploads.delete(key);
              await saveUpload({ ...entry, state: "accepted", result: uploaded, updatedAt: Date.now() });
            }
          } catch (failure) { setError(String(failure)); }
          finally { activeUploads.delete(key); }
        })();
      },
    } });
  }

  return <section className="mt-4 space-y-3 border border-line p-3" aria-label="YouTube upload">
    <div className="flex items-center gap-2">
      <h2 className="mr-auto font-semibold">YouTube upload</h2>
      <button className="btn" disabled={busy} onClick={close}>Close</button>
    </div>
    <p className="truncate text-dim" title={exportPath}>{baseName(exportPath)}</p>
    {result ? <div className="space-y-2" role="status">
      <p>YouTube accepted the video. Check Studio for processing and visibility.</p>
      {result.thumbnail_warning && <p>{result.thumbnail_warning} You can set the thumbnail in Studio.</p>}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" onClick={() => void api.openYouTubeVideo(result.id).catch((e) => useStore.getState().fail(e))}>Open in YouTube Studio</button>
        <button className="btn" onClick={() => void copyText(`https://youtu.be/${result.id}`, "video link")}>Copy video link</button>
      </div>
    </div> : <fieldset disabled={busy} className="space-y-3">
      {activity && <p className="text-dim">{uploadStatus(activity)}{activity.error && ` · ${activity.error}`}</p>}
      <YouTubeConnectionFields {...connection} disabled={busy} />
      <label>YouTube title<input className="field" value={draft.title} maxLength={100} onChange={(e) => patch({ title: e.target.value })} /></label>
      <label>Description<textarea className="field min-h-24" value={draft.description} onChange={(e) => patch({ description: e.target.value })} /></label>
      <label>Tags (comma-separated)<input className="field" value={tags} onChange={(e) => setTags(e.target.value)} /></label>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" onClick={() => void chooseThumbnail()}>Choose thumbnail…</button>
        {thumbnail && <><span className="max-w-full truncate text-dim">{baseName(thumbnail)}</span><button className="btn" onClick={() => setThumbnail(null)}>Clear thumbnail</button></>}
      </div>
      {thumbnail && <p className="text-dim">For Shorts, set the thumbnail in Studio if it does not appear after processing.</p>}
      <div className="grid grid-cols-2 gap-2">
        <label>Category<select className="field" value={draft.category} onChange={(e) => patch({ category: e.target.value })}>
          <option value="10">Music</option><option value="1">Film &amp; Animation</option><option value="22">People &amp; Blogs</option>
          <option value="24">Entertainment</option><option value="26">Howto &amp; Style</option>
        </select></label>
        <label>Visibility<select className="field" value={draft.visibility} onChange={(e) => patch({ visibility: e.target.value })}>
          <option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option>
        </select></label>
        <label>Audience<select className="field" value={audience} onChange={(e) => setAudience(e.target.value)}>
          <option value="">Choose audience</option><option value="no">Not made for kids</option><option value="yes">Made for kids</option>
        </select></label>
        <label>License<select className="field" value={draft.license} onChange={(e) => patch({ license: e.target.value })}>
          <option value="youtube">Standard YouTube License</option><option value="creativeCommon">Creative Commons Attribution</option>
        </select></label>
      </div>
      {draft.visibility === "private" && <label>Scheduled publication (local time, optional)
        <input className="field" type="datetime-local" value={schedule} onChange={(e) => setSchedule(e.target.value)} />
      </label>}
      <label className="flex items-center gap-2"><input type="checkbox" checked={draft.synthetic} onChange={(e) => patch({ synthetic: e.target.checked })} />Disclose realistic altered or synthetic content</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={draft.notify} onChange={(e) => patch({ notify: e.target.checked })} />Notify subscribers</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={draft.embeddable} onChange={(e) => patch({ embeddable: e.target.checked })} />Allow embedding</label>
      <div className="space-y-2 border-t border-line pt-3">
        {blockers.length ? <ul aria-label="Before you upload" className="list-disc space-y-1 pl-5 text-dim">
          {blockers.map((issue) => <li key={issue}>{issue}</li>)}
        </ul> : <p className="text-dim">{channel?.title} · {draft.visibility}{publishAt && ` · Publishes ${publishAt.toLocaleString()}`}</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" title={blockers.join("\n")||"Review the video and destination before sending"} disabled={blockers.length > 0} onClick={confirmUpload}>{activity?.state === "failed" || activity?.state === "uploading" ? "Review retry…" : "Review upload…"}</button>
          <button className="btn" onClick={() => void saveDraft()}>Save upload draft</button>
        </div>
      </div>
    </fieldset>}
    {busy && <p role="status">Keep Soryphase open while the video uploads.</p>}
    {error && <p role="alert" className="text-ink">{error}</p>}
    {!result && <div className="flex flex-wrap gap-2">
      <button className="btn" disabled={busy} onClick={() => reveal(exportPath)}>Show video file</button>
      <button className="btn" disabled={busy} onClick={() => void api.openYouTubeStudio().catch((failure) => setError(String(failure)))}><Ico icon={ActionArrowSquareOut} size={14}/>Open YouTube Studio</button>
    </div>}
  </section>;
}
