export interface ArtistPreset {
  genre: string;
  credits: string;
  copyright: string;
  artwork: string;
  videoTitle: string;
  description: string;
  tags: string;
  visibility: string;
}

export const emptyArtistPreset: ArtistPreset = {
  genre: "", credits: "", copyright: "", artwork: "", videoTitle: "", description: "", tags: "", visibility: "",
};

export function artistPresetKey(id: string) {
  return `artist.preset.${id}`;
}

export function artistPreset(settings: Record<string, string>, id?: string | null): ArtistPreset {
  try {
    const value: unknown = JSON.parse(id ? settings[artistPresetKey(id)] ?? "null" : "null");
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(emptyArtistPreset).map(([key, fallback]) => {
        const field = (value as Record<string, unknown>)[key];
        return [key, typeof field === "string" ? field : fallback];
      })) as unknown as ArtistPreset;
    }
  } catch { /* Fall back to a blank preset. */ }
  return emptyArtistPreset;
}
