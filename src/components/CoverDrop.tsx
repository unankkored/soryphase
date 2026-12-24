import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";
import { CoverEditor } from "./CoverEditor";

export function CoverImage({ path, className }: { path?: string | null; className: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return path && path !== failed
    ? <img className={`${className} shrink-0 bg-raised object-contain`} loading="lazy" src={convertFileSrc(path)} alt="Cover artwork" onError={() => setFailed(path)} />
    : <span aria-hidden="true" className={`${className} block shrink-0 border border-line bg-raised`} />;
}

export function CoverEditButton({ fileId, assetPath, onSave, disabled, saveLabel }: ({
  fileId: string; assetPath?: never;
} | {
  assetPath: string; fileId?: never;
}) & {
  onSave: (bytes: ArrayBuffer) => Promise<void>;
  disabled?: boolean;
  saveLabel?: string;
}) {
  const [editor, setEditor] = useState<ImageBitmap | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => () => editor?.close(), [editor]);
  async function open() {
    setLoading(true);
    try {
      let blob: Blob;
      if (fileId) {
        const data = await api.readCover(fileId);
        const bytes = Array.isArray(data) ? new Uint8Array(data) : data;
        blob = new Blob([bytes]);
      } else if (assetPath) {
        const response = await fetch(convertFileSrc(assetPath));
        if (!response.ok) throw new Error("Could not read the selected image.");
        blob = await response.blob();
      } else return;
      setEditor(await createImageBitmap(blob));
    } catch (error) {
      useStore.getState().fail(error);
    } finally {
      setLoading(false);
    }
  }
  return <>
    <button type="button" className="btn" disabled={disabled || loading} onClick={() => void open()}>{loading ? "Opening…" : "Edit artwork…"}</button>
    {editor && <CoverEditor image={editor} onClose={() => setEditor(null)} onSave={onSave} saveLabel={saveLabel} />}
  </>;
}

export function CoverDrop({ path, fileId, label, clearLabel = "Clear cover", onChange }: {
  path?: string | null;
  fileId?: string | null;
  label: string;
  clearLabel?: string | null;
  onChange: (id: string | null) => Promise<void> | void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error) {
      setError(typeof error === "string" ? error : error instanceof Error ? error.message : "Could not attach artwork");
    } finally {
      setBusy(false);
    }
  }

  async function attach(files: FileList) {
    const file = files.item(0);
    if (files.length !== 1 || !file) throw new Error("Choose one cover image.");
    if (file.size > 16 * 1024 * 1024) throw new Error("Choose a cover smaller than 16 MiB.");
    let image: ImageBitmap;
    try {
      image = await createImageBitmap(file);
    } catch {
      throw new Error("This image could not be decoded.");
    }
    image.close();
    await saveCover(await file.arrayBuffer());
  }

  async function saveCover(bytes: ArrayBuffer) {
    const id = await api.importCover(bytes);
    await onChange(id);
    await useStore.getState().refresh();
  }

  return <div>
    <div
      role="group" aria-label={label} data-cover-drop
      className={`flex items-center gap-3 border border-dashed p-2 ${over ? "border-accent bg-accent-soft" : "border-line-strong"}`}
      onDragOver={(e) => {
        if (busy || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        if (!busy) {
          // FileList is cleared when the browser finishes dispatching the event.
          void run(() => attach(e.dataTransfer.files));
        }
      }}
    >
      {path && <CoverImage path={path} className="h-16 w-16" />}
      <div className="flex min-w-0 flex-col items-start gap-1">
        <span className="text-dim">Drop PNG, JPEG, or WebP to attach</span>
        <div className="flex flex-wrap gap-1">
          <button type="button" className="btn" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Attaching…" : path ? "Replace cover…" : "Choose image…"}</button>
          {fileId && <CoverEditButton fileId={fileId} disabled={busy} onSave={saveCover} />}
          {path && clearLabel && <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => {
            await onChange(null);
            await useStore.getState().refresh();
          })}>{clearLabel}</button>}
        </div>
      </div>
    </div>
    <input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => {
      const element = e.currentTarget;
      if (element.files?.length) void run(() => attach(element.files!));
      element.value = "";
    }} />
    {error && <p role="alert" className="mt-1 text-warn">{error}</p>}
  </div>;
}
