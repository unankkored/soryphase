import { create } from "zustand";
import { useStore } from "./store";

/** Which songs the Release screen is open for. `[]` shows the song picker; `null` means closed. */
export const useReleaseFlow = create<{ trackIds: string[] | null; fileIds?: string[] }>(() => ({ trackIds: null }));

/** Opens the one-step release for these songs, in this order. With none, the user picks songs first. */
export function openReleaseFlow(trackIds: string[] = [], fileIds?: string[]) {
  useReleaseFlow.setState({ fileIds, trackIds: [...new Set(trackIds.filter(Boolean))] });
}

export function closeReleaseFlow() {
  useReleaseFlow.setState({ fileIds: undefined, trackIds: null });
}

/** Song (track) ids for the audio files currently selected. */
export function selectedTrackIds(): string[] {
  const s = useStore.getState();
  return [...new Set(s.files.filter((f) => s.selection.has(f.id) && f.kind === "audio" && f.track_id).map((f) => f.track_id!))];
}
