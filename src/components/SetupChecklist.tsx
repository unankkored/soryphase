import { useEffect, useState } from "react";
import { CheckCircleIcon, CircleIcon } from "@phosphor-icons/react";
import { api } from "../api";
import { useStore, type View } from "../store";
import { useFfmpegReady } from "./Ffmpeg";

export const setupHiddenKey = "ui.setup.hidden";

/** Opens Settings at one section. */
export function openSettings(section: string) {
  useStore.getState().setView("settings");
  window.setTimeout(() => document.getElementById(`settings-${section}`)?.scrollIntoView({ block: "start" }), 60);
}

type Step = { id: string; label: string; hint: string; done: boolean; optional?: boolean; go: () => void };

/**
 * A short, hideable list of the things that make releasing easier, shown on Home until they are done.
 * Nothing here is required: every feature works without it, the steps just save typing later.
 */
export function SetupChecklist() {
  const artists = useStore((s) => s.artists);
  const settings = useStore((s) => s.settings);
  const ffmpeg = useFfmpegReady();
  const [discord, setDiscord] = useState<boolean>();
  const [youtube, setYouTube] = useState<boolean>();

  useEffect(() => {
    void api.discordStatus().then((s) => setDiscord(s.configured)).catch(() => setDiscord(false));
    void api.youtubeConnection().then((c) => setYouTube(!!c)).catch(() => setYouTube(false));
  }, []);

  if (settings[setupHiddenKey] === "on") return null;
  const view = (v: View) => () => useStore.getState().setView(v);
  const steps: Step[] = [
    { id: "artist", label: "Add your artist profile", hint: "Your name, links and release details, filled into every release.", done: artists.length > 0, go: view("artists") },
    { id: "distributor", label: "Pick your distributor", hint: "So the release check knows its rules (cover size, formats, titles).", done: !!settings["release.distributor"], go: () => openSettings("distributors") },
    { id: "ffmpeg", label: "Install FFmpeg", hint: "Free tool for loudness, conversions and video export.", done: ffmpeg === true, go: () => openSettings("ffmpeg") },
    { id: "discord", label: "Post to Discord", hint: "Optional. Paste a server webhook to announce releases and new exports.", done: !!discord, optional: true, go: () => openSettings("discord") },
    { id: "youtube", label: "Connect YouTube", hint: "Optional. Upload visualisers and lyric videos straight from Soryphase.", done: !!youtube, optional: true, go: () => openSettings("youtube") },
  ];
  // Wait for the checks so finished steps don't flash as open.
  if (ffmpeg === null || discord === undefined || youtube === undefined) return null;
  const left = steps.filter((s) => !s.done);
  if (!left.length) return null;

  return <section aria-label="Get set up" className="card shrink-0 p-3">
    <div className="mb-2 flex items-center gap-2">
      <h2 className="font-semibold">Get set up</h2>
      <span className="text-dim">{steps.length - left.length} of {steps.length} done</span>
      <button className="btn btn-ghost ml-auto h-6 px-2" onClick={() => useStore.getState().saveSetting(setupHiddenKey, "on")}>Hide</button>
    </div>
    <div className="flex flex-wrap gap-1.5">
      {steps.map((step) => <button key={step.id} type="button" title={step.hint} disabled={step.done}
        className={`pill gap-1.5 ${step.done ? "text-faint line-through" : "hover:text-ink"}`} onClick={step.go}>
        {step.done ? <CheckCircleIcon size={14} weight="fill" className="text-ok" /> : <CircleIcon size={14} className={step.optional ? "text-faint" : "text-accent"} />}
        {step.label}{step.optional && !step.done ? <span className="text-faint">· optional</span> : null}
      </button>)}
    </div>
  </section>;
}
