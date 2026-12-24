export const APP_NAME = "Soryphase";

export function fmtDuration(ms: number | null | undefined): string {
  if (ms == null) return "";
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function fmtDate(ms: number | null | undefined): string {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtRelative(ms: number | null | undefined): string {
  if (!ms) return "never";
  const diff = Date.now() - ms;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} h ago`;
  return `${Math.floor(diff / 86_400_000)} d ago`;
}

const STATUS_LABELS: Record<string, string> = {
  idea: "Idea",
  sketch: "Sketch",
  demo: "Demo",
  wip: "Work in progress",
  arrangement: "Arrangement",
  mix: "Mix",
  master: "Master",
  final: "Final",
  release_ready: "Release ready",
  scheduled: "Scheduled",
  submitted: "Submitted",
  live: "Live",
  archived: "Archived",
};
export const statusLabel = (s: string | null | undefined): string => (s ? (STATUS_LABELS[s] ?? s) : "");

export function fmtFormat(f: { ext: string; sample_rate: number | null; bit_depth: number | null; bitrate_kbps: number | null }): string {
  const parts = [f.ext.toUpperCase()];
  if (f.sample_rate) parts.push(`${(f.sample_rate / 1000).toFixed(f.sample_rate % 1000 === 0 ? 0 : 1)}k`);
  if (f.bit_depth) parts.push(`${f.bit_depth}bit`);
  else if (f.bitrate_kbps) parts.push(`${f.bitrate_kbps}kbps`);
  return parts.join(" ");
}

export const baseName = (path: string): string => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? path;
export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
