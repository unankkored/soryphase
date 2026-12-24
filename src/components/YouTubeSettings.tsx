import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { api, type YouTubeChannel } from "../api";
import { baseName } from "../format";
import { useStore } from "../store";

export function useYouTubeConnection() {
  const [channel, setChannel] = useState<YouTubeChannel | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = () => void api.youtubeConnection().then((value) => { if (active) setChannel(value); })
      .catch((error) => { if (active) useStore.getState().fail(error); });
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return { channel, setChannel };
}

export function YouTubeConnectionFields({ channel, setChannel, disabled }: {
  channel: YouTubeChannel | null; setChannel: (channel: YouTubeChannel | null) => void; disabled?: boolean;
}) {
  const credentials = useStore((state) => state.settings["youtube.credentialsPath"] ?? "");
  const [bundled, setBundled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void api.youtubeOAuthBundled().then(setBundled).catch((failure) => setError(String(failure)));
  }, []);
  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (failure) { setError(String(failure)); }
    finally { setBusy(false); }
  }
  function choose() {
    void act(async () => {
      const path = await open({ multiple: false, filters: [{ name: "Google Desktop OAuth credentials", extensions: ["json"] }] });
      if (typeof path === "string") useStore.getState().saveSetting("youtube.credentialsPath", path);
    });
  }
  return <fieldset className="space-y-2" disabled={busy || disabled}>
    <div className="flex flex-wrap gap-2">
      <button className="btn" onClick={choose}>{credentials ? "Change OAuth JSON…" : "Choose Google OAuth JSON…"}</button>
      {bundled && credentials && <button className="btn" onClick={() => useStore.getState().saveSetting("youtube.credentialsPath", "")}>Use built-in sign-in</button>}
      <button className="btn" disabled={!credentials && !bundled}
        onClick={() => void act(async () => setChannel(await api.connectYouTube(credentials)))}>
        {channel ? "Switch Google account…" : "Sign in with Google"}
      </button>
      {channel && <button className="btn" onClick={() => void act(async () => {
        await api.disconnectYouTube();
        setChannel(null);
      })}>Disconnect</button>}
    </div>
    {credentials && <p className="truncate text-dim">OAuth file · {baseName(credentials)}</p>}
    {channel ? <p>Connected channel · {channel.title}</p> : <p className="text-dim">
      {!bundled && "Choose your Desktop OAuth JSON once, then sign in through your browser. "}
      The connection lasts until it expires or Soryphase closes.
    </p>}
    {busy && <p role="status">Waiting for the Google sign-in or file selection.</p>}
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}

export function YouTubeSettings() {
  const connection = useYouTubeConnection();
  const visibility = useStore((state) => state.settings["youtube.defaultVisibility"] ?? "private");
  const notify = useStore((state) => state.settings["youtube.notifySubscribers"] === "on");
  return <section className="space-y-3" aria-label="YouTube settings">
    <h2 className="label">YouTube</h2>
    <YouTubeConnectionFields {...connection} />
    <label>Default upload visibility<select className="field mt-1" value={visibility}
      onChange={(event) => useStore.getState().saveSetting("youtube.defaultVisibility", event.target.value)}>
      <option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option>
    </select></label>
    <label className="flex items-center gap-2"><input type="checkbox" checked={notify}
      onChange={(event) => useStore.getState().saveSetting("youtube.notifySubscribers", event.target.checked ? "on" : "off")} />
      Notify subscribers by default
    </label>
  </section>;
}
