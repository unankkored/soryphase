import { useMemo } from "react";
import { statusLabel } from "../format";
import { useStore } from "../store";

const defaults: Record<string, string> = {
  idea: "#8e94a0", sketch: "#9d88ba", demo: "#af88a6", wip: "#be9969", arrangement: "#b8ab68",
  mix: "#7a9abb", master: "#6fb2bf", final: "#78b799", release_ready: "#a3bd76",
  scheduled: "#9a9ed1", submitted: "#b1a0d8", live: "#7bc38c", archived: "#85878f",
};
const keyFor = (kind: "status" | "tag", label: string) => `ui.colour.${kind}.${encodeURIComponent(label.toLowerCase())}`;
const defaultColour = (kind: "status" | "tag", label: string) => kind === "status" ? defaults[label] ?? "#8e94a0" : "#85a5a0";
const hex = (value: string | undefined, fallback: string) => value && /^#[a-f0-9]{6}$/i.test(value) ? value : fallback;

export function LabelColour({ kind, value }: { kind: "status" | "tag"; value: string }) {
  const shown = useStore((s) => s.settings["ui.showColours"] !== "off");
  const colour = useStore((s) => hex(s.settings[keyFor(kind, value)], defaultColour(kind, value)));
  return <span className="inline-flex min-w-0 items-center gap-1.5">
    {shown && <span aria-hidden="true" data-label-colour={kind} className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: colour }} />}
    <span className="truncate">{kind === "status" ? statusLabel(value) : value}</span>
  </span>;
}

export function LabelColourSettings() {
  const files = useStore((s) => s.files);
  const statuses = useStore((s) => s.statuses);
  const settings = useStore((s) => s.settings);
  const tags = useMemo(() => [...new Set(files.flatMap((file) => file.tags))].sort((a, b) => a.localeCompare(b)), [files]);
  const st = useStore.getState;
  const rows = (kind: "status" | "tag", labels: string[]) => labels.map((label) => {
    const name = kind === "status" ? statusLabel(label) : label;
    const key = keyFor(kind, label);
    const fallback = defaultColour(kind, label);
    return <div key={key} className="flex items-center gap-3 border-b border-line px-1 py-1">
      <label className="flex min-w-0 flex-1 items-center gap-2">
        <input type="color" aria-label={`${name} colour`} className="h-6 w-8 bg-panel"
          value={hex(settings[key], fallback)} onChange={(e) => st().saveSetting(key, e.target.value)} />
        <span className="truncate">{name}</span>
      </label>
      {settings[key] && settings[key] !== fallback && <button className="btn h-6" onClick={() => st().saveSetting(key, fallback)}>Reset</button>}
    </div>;
  });
  return <section className="mb-1">
    <label className="mb-3 flex items-center gap-2">
      <input type="checkbox" checked={settings["ui.showColours"] !== "off"} onChange={(e) => st().saveSetting("ui.showColours", e.target.checked ? "on" : "off")} />
      Show status and tag colours
    </label>
    <div className="grid gap-3">
      <div><h3 className="label mb-1">Statuses</h3><div className="label-settings-grid">{rows("status", statuses)}</div></div>
      <div><h3 className="label mb-1">Tags</h3>{tags.length ? <div className="label-settings-grid">{rows("tag", tags)}</div> : <p className="text-dim">Tags appear here once you add them to a track.</p>}</div>
    </div>
  </section>;
}
