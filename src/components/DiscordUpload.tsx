import { useState } from "react";
import { api, type DiscordUploadOptions, type FileRow } from "../api";
import { useStore } from "../store";
import { Modal } from "../ui";

export const defaultDiscordUpload: DiscordUploadOptions = {
  upload: "preview", previewSeconds: 30, cover: true, naming: "source", nameTemplate: "",
};

export function DiscordUploadFields({ value, change, artwork = false }: {
  value: DiscordUploadOptions; change: (patch: Partial<DiscordUploadOptions>) => void; artwork?: boolean;
}) {
  return <>
    <label>What to upload<select className="field mt-1" value={value.upload}
      onChange={(event) => change({ upload: event.target.value as DiscordUploadOptions["upload"] })}>
      {!artwork && <><option value="preview">MP3 preview</option><option value="full">Full original audio</option></>}
      <option value="cover">Cover art only</option><option value="message">Message only</option>
    </select></label>
    {value.upload === "preview" && <label>Preview length<select className="field mt-1" value={value.previewSeconds}
      onChange={(event) => change({ previewSeconds: Number(event.target.value) })}>
      <option value={15}>15 seconds</option><option value={30}>30 seconds</option><option value={60}>60 seconds</option>
    </select></label>}
    {(value.upload === "preview" || value.upload === "full") && <label className="flex items-center gap-2">
      <input type="checkbox" checked={value.cover} onChange={(event) => change({ cover: event.target.checked })} />Attach cover when available
    </label>}
    {value.upload !== "message" && <label>Attachment naming<select className="field mt-1" value={value.naming}
      onChange={(event) => change({ naming: event.target.value as DiscordUploadOptions["naming"] })}>
      <option value="source">Current filename</option><option value="original">Original imported filename</option>
      <option value="title">Track title</option><option value="template">Custom filename template</option>
    </select></label>}
    {value.upload !== "message" && value.naming === "template" && <label>Filename template
      <input className="field mt-1" maxLength={160} value={value.nameTemplate} placeholder="{artist} - {title}"
        onChange={(event) => change({ nameTemplate: event.target.value })} />
      <span className="text-dim">{"{filename} {original} {title} {artist} {version}"}. The extension is added automatically.</span>
    </label>}
    {value.upload === "full" && <p className="text-dim">Full audio preserves the source bytes and embedded tags. Audio and cover can total up to 9 MiB.</p>}
  </>;
}

export function DiscordShareDialog({ file }: { file: FileRow }) {
  const st = useStore.getState;
  const [value, setValue] = useState<DiscordUploadOptions>({
    ...defaultDiscordUpload, upload: file.kind === "artwork" ? "cover" : "preview",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => { if (!busy) st().set({ dialog: null }); };
  const oversized = value.upload === "full" && file.size > 9 * 1024 * 1024;
  return <Modal title="Share to Discord" onClose={close} footer={<>
    <button className="btn" disabled={busy} onClick={close}>Cancel</button>
    <button className="btn btn-primary" disabled={busy || oversized || (value.upload !== "message" && value.naming === "template" && !value.nameTemplate.trim())}
      onClick={async () => {
        setBusy(true);
        setError("");
        try {
          await api.queueDiscordMedia(file.id, value);
          st().set({ dialog: null });
          st().toast("Discord post queued", "ok");
        } catch (failure) { setError(String(failure)); }
        finally { setBusy(false); }
      }}>Queue Discord post</button>
  </>}>
    <fieldset className="space-y-3 p-4" disabled={busy}>
      <p className="break-all text-dim">{file.filename}</p>
      <DiscordUploadFields value={value} change={(patch) => setValue({ ...value, ...patch })} artwork={file.kind === "artwork"} />
      {oversized && <p role="status">This audio file exceeds 9 MiB. Choose a preview, cover or message.</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </Modal>;
}
