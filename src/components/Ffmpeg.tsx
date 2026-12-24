import { useEffect } from "react";
import { create } from "zustand";
import { api, errText, type FfmpegStatus } from "../api";

const DOWNLOAD_PAGE = "https://www.gyan.dev/ffmpeg/builds/";

/** One shared answer for the whole app, so every notice disappears together after an install. */
const useFfmpeg = create<{
  status: FfmpegStatus | null;
  installing: boolean;
  error: string;
  check: () => Promise<FfmpegStatus | null>;
  install: () => Promise<boolean>;
}>((set, get) => ({
  status: null,
  installing: false,
  error: "",
  check: async () => {
    try {
      const status = await api.ffmpegStatus();
      set({ status });
      return status;
    } catch (e) {
      set({ error: errText(e) });
      return null;
    }
  },
  install: async () => {
    if (get().installing) return false;
    set({ installing: true, error: "" });
    try {
      set({ status: await api.installFfmpeg() });
      return true;
    } catch (e) {
      set({ error: errText(e) });
      await get().check();
      return false;
    } finally {
      set({ installing: false });
    }
  },
}));

export function useFfmpegReady() {
  const status = useFfmpeg((s) => s.status);
  const check = useFfmpeg((s) => s.check);
  useEffect(() => { if (!status) void check(); }, [status, check]);
  return status?.available ?? null;
}

/**
 * Shown where a feature needs FFmpeg and it is missing. Renders nothing when FFmpeg is there.
 * `why` finishes the sentence "Soryphase uses it to …".
 */
export function FfmpegNotice({ why, onInstalled, className = "" }: { why: string; onInstalled?: () => void; className?: string }) {
  const ready = useFfmpegReady();
  if (ready !== false) return null;
  return <div className={`card space-y-2 border-warn/50 p-3 ${className}`} role="status">
    <p><span className="font-medium">FFmpeg isn't installed.</span> <span className="text-dim">Soryphase uses this free tool to {why}.</span></p>
    <InstallControls onInstalled={onInstalled} />
  </div>;
}

function InstallControls({ onInstalled }: { onInstalled?: () => void }) {
  const { status, installing, error, install } = useFfmpeg();
  return <>
    <div className="flex flex-wrap items-center gap-2">
      {status?.can_install !== false && <button className="btn btn-primary" disabled={installing}
        onClick={async () => { if (await install()) onInstalled?.(); }}>
        {installing ? "Installing FFmpeg…" : `Install FFmpeg (about ${status?.download_mb ?? 110} MB)`}
      </button>}
      <button className="btn btn-ghost" onClick={() => void api.openWebLink(DOWNLOAD_PAGE)}>Download page</button>
    </div>
    {installing && <p className="text-faint">Downloading and setting up with Windows' app installer. This can take a few minutes; you can keep working.</p>}
    {status?.can_install === false && !error && <p className="text-faint">Windows' app installer isn't available on this PC, so download FFmpeg from its page and add its bin folder to PATH.</p>}
    {error && <p className="text-warn">{error}</p>}
  </>;
}

/** The Settings section: what is installed, or the install button. */
export function FfmpegSettings() {
  const ready = useFfmpegReady();
  const { status, check, installing } = useFfmpeg();
  return <div className="space-y-2" aria-label="FFmpeg">
    <div className="label">FFmpeg</div>
    <p className="text-dim">A free tool Soryphase uses to measure loudness, convert audio for distributors, make Discord previews and export videos. Everything else works without it.</p>
    {ready === true && <div className="flex flex-wrap items-center gap-2">
      <span className="text-ink">Installed</span>
      <span className="num min-w-0 truncate text-faint" title={status?.ffmpeg ?? ""}>{status?.ffmpeg}</span>
    </div>}
    {ready === false && <InstallControls />}
    {!installing && <button className="btn btn-ghost" onClick={() => void check()}>Check again</button>}
  </div>;
}
