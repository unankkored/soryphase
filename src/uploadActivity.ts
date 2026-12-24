import { api, type YouTubeUpload, type YouTubeUploaded } from "./api";
import { useStore } from "./store";

const prefix = "youtube.activity.";
export const activeUploads = new Set<string>();

export function uploadKey(projectId: string, path: string) {
  return `${projectId}.${path}`;
}

export type UploadDraft = Omit<YouTubeUpload, "credentialsPath" | "madeForKids"> & { madeForKids?: boolean };

export interface UploadActivity {
  request: UploadDraft;
  channelTitle?: string;
  state: "draft" | "uploading" | "failed" | "accepted";
  updatedAt: number;
  error?: string;
  result?: YouTubeUploaded;
}

export function readUpload(raw?: string): UploadActivity | undefined {
  try {
    const value = JSON.parse(raw ?? "null") as UploadActivity | null;
    if (value?.request?.projectId && value.request.exportPath && value.request.title != null
      && ["draft", "uploading", "failed", "accepted"].includes(value.state)) return value;
  } catch { /* An invalid entry is ignored. */ }
}

export function uploadActivity(settings: Record<string, string>) {
  return Object.entries(settings).flatMap(([key, raw]) => {
    const value = key.startsWith(prefix) ? readUpload(raw) : undefined;
    return value ? [value] : [];
  }).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function activityKey(projectId: string, path: string) {
  return prefix + uploadKey(projectId, path);
}

export async function saveUpload(activity: UploadActivity) {
  const key = activityKey(activity.request.projectId, activity.request.exportPath);
  const value = JSON.stringify(activity);
  await api.setSetting(key, value);
  const store = useStore.getState();
  store.set({ settings: { ...store.settings, [key]: value } });
}

export function legacyUpload(settings: Record<string, string>, projectId: string, path: string): YouTubeUploaded | undefined {
  try {
    const result = JSON.parse(settings["youtube.upload." + uploadKey(projectId, path)] ?? "null") as YouTubeUploaded | null;
    if (result && typeof result.id === "string") return result;
  } catch { /* Older receipts are optional. */ }
}

export function uploadStatus(activity: UploadActivity) {
  if (activity.state === "accepted") return activity.request.publishAt ? "Schedule requested" : "Accepted by YouTube";
  if (activity.state === "uploading") return activeUploads.has(uploadKey(activity.request.projectId, activity.request.exportPath))
    ? "Uploading" : "Interrupted · check Studio";
  return activity.state === "failed" ? "Failed" : "Draft";
}
