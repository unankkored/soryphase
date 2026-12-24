import { analyseAudioMetadata } from "../actions";
import type { FileRow } from "../api";
import { useStore } from "../store";

export function AudioAnalysisButton({ files, label = "Analyse audio", field }: { files: FileRow[]; label?: string; field?: "bpm" | "key" }) {
  const progress = useStore((s) => s.audioAnalysis);
  const canAnalyse = files.some((file) => file.kind === "audio" && !file.missing && file.track_id);
  return <button className="btn" disabled={!canAnalyse || progress !== null} aria-live="polite"
    title={field ? "Recheck this value from the selected audio" : "Estimate BPM and key from the sound and fill blank fields"}
    onClick={() => {
      const name = field === "bpm" ? "BPM" : "key";
      if (field && files.some((file) => file[field] != null)) {
        useStore.getState().set({ dialog: {
          type: "confirm", title: `Recheck ${name}`,
          message: `Replace the saved ${name} if the selected audio gives a confident estimate?`,
          confirm: `Recheck ${name}`, onSubmit: async () => { void analyseAudioMetadata(files, field); },
        } });
      } else void analyseAudioMetadata(files, field);
    }}>
    {progress ? (progress.total ? `Analysing ${progress.done}/${progress.total}` : "Starting analysis…") : label}
  </button>;
}
