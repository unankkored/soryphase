import { useState } from "react";
import { formatShortcut, shortcutFor, shortcutIds, shortcutKey, shortcuts, shortcutSetting, type Shortcut } from "../shortcuts";
import { api } from "../api";
import { useStore } from "../store";

export function ShortcutSettings() {
  const settings = useStore((state) => state.settings);
  const [editing, setEditing] = useState<Shortcut | null>(null);
  const [error, setError] = useState("");
  async function change(id: Shortcut, next: string) {
    const st = useStore.getState;
    const key = next || shortcuts[id].key;
    const conflict = shortcutIds.find((other) => other !== id && shortcutFor(st().settings, other) === key);
    if (conflict) {
      setError(`${formatShortcut(key)} is assigned to ${shortcuts[conflict].label}.`);
      return;
    }
    try {
      await api.setSetting(shortcutSetting(id), next);
      st().set({ settings: { ...st().settings, [shortcutSetting(id)]: next } });
      setEditing(null);
      setError("");
    } catch (failure) { st().fail(failure); }
  }

  return <section aria-label="Keyboard shortcuts">
    <h2 className="label mb-2">Keyboard shortcuts</h2>
    <p className="mb-2 text-dim">Select a shortcut and press its replacement. Press Esc to cancel.</p>
    {error && <p className="mb-2 text-warn" role="alert">{error}</p>}
    <div className="grid gap-x-6 md:grid-cols-2">
      {shortcutIds.map((id) => <div className="flex flex-wrap items-center gap-2 border-b border-line py-1" key={id}>
        <span className="mr-auto">{shortcuts[id].label}</span>
        <button className="btn num min-w-20" aria-label={`Remap ${shortcuts[id].label}`}
          onClick={() => { setEditing(id); setError(""); }}
          onBlur={() => setEditing((current) => current === id ? null : current)}
          onKeyDown={(event) => {
            if (editing !== id) return;
            event.stopPropagation();
            event.preventDefault();
            if (event.key === "Escape") { setEditing(null); setError(""); return; }
            const chord = shortcutKey(event.nativeEvent);
            if (chord && !event.repeat) void change(id, chord === shortcuts[id].key ? "" : chord);
          }}>
          {editing === id ? "Press keys…" : formatShortcut(shortcutFor(settings, id))}
        </button>
        {!!settings[shortcutSetting(id)] && <button className="btn" aria-label={`Restore ${shortcuts[id].label}`} onClick={() => void change(id, "")}>Reset</button>}
      </div>)}
    </div>
  </section>;
}
