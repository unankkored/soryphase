import { useLayoutEffect } from "react";
import type { FileRow } from "../api";
import { useStore } from "../store";
import { formatShortcut, shortcutFor } from "../shortcuts";

/** Don't let an invisible selection leak into the inspector, a shortcut, or a drag. */
export function useVisibleSelection(rows: FileRow[]) {
  const selection = useStore(s => s.selection);
  useLayoutEffect(() => {
    if (!selection.size) return;
    const visible = new Set(rows.map(f => f.id));
    const kept = [...selection].filter(id => visible.has(id));
    if (kept.length !== selection.size) useStore.getState().select(kept);
  }, [rows, selection]);
}

export function SearchBox() {
  const search = useStore((s) => s.search);
  const shortcut = useStore((s) => formatShortcut(shortcutFor(s.settings, "search")));
  return (
    <div className="relative min-w-0 w-[280px] max-w-full">
      <input
        id="search"
        aria-label="Search library"
        className="field pr-14"
        placeholder="Search songs"
        title="Search titles, artists, folders and tags. Try bpm:120-140, key:F#m, rating:4+, is:favourite or missing:cover"
        value={search}
        spellCheck={false}
        onChange={(e) => useStore.getState().set({ search: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            useStore.getState().set({ search: "" });
            e.currentTarget.blur();
          }
        }}
      />
      <span className="kbd pointer-events-none absolute right-1.5 top-[5px]">{shortcut}</span>
    </div>
  );
}
