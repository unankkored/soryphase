export const shortcuts = {
  palette: { label: "Command palette", key: "Ctrl+K" },
  search: { label: "Search", key: "Ctrl+F" },
  play: { label: "Play / pause", key: "Space" },
  bookmark: { label: "Bookmark playback", key: "Ctrl+B" },
  fullscreen: { label: "Fullscreen player", key: "F11" },
  previous: { label: "Previous track", key: "Ctrl+ArrowLeft" },
  next: { label: "Next track", key: "Ctrl+ArrowRight" },
  rename: { label: "Rename selection", key: "F2" },
  move: { label: "Move selection", key: "Ctrl+M" },
  reveal: { label: "Reveal in Explorer", key: "Ctrl+E" },
  copyPath: { label: "Copy file paths", key: "Ctrl+Shift+C" },
  selectAll: { label: "Select all", key: "Ctrl+A" },
  undo: { label: "Undo file operation", key: "Ctrl+Z" },
  redo: { label: "Redo file operation", key: "Ctrl+Shift+Z" },
  inspector: { label: "Show / hide inspector", key: "Ctrl+I" },
  rescan: { label: "Rescan all folders", key: "F5" },
  library: { label: "Library", key: "Ctrl+1" },
  autopilot: { label: "Autopilot", key: "Ctrl+2" },
  releases: { label: "Releases", key: "Ctrl+3" },
  videos: { label: "Videos", key: "Ctrl+4" },
  folders: { label: "Browse folders", key: "Ctrl+5" },
  history: { label: "History", key: "Ctrl+6" },
} as const;

export type Shortcut = keyof typeof shortcuts;
export const shortcutIds = Object.keys(shortcuts) as Shortcut[];
export const shortcutSetting = (id: Shortcut) => `ui.shortcut.${id}`;
export const shortcutFor = (settings: Record<string, string>, id: Shortcut) => settings[shortcutSetting(id)] || shortcuts[id].key;
export const formatShortcut = (key: string) => key.replace("ArrowLeft", "←").replace("ArrowRight", "→").replace("ArrowUp", "↑").replace("ArrowDown", "↓");

export function shortcutKey(event: KeyboardEvent): string | null {
  if (event.isComposing || event.getModifierState("AltGraph")) return null;
  const modified = event.ctrlKey || event.metaKey || event.altKey;
  const key = event.key === " " ? "Space" : (/^Digit[0-9]$/.test(event.code) && modified)
    ? event.code.slice(-1) : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (!/^F([1-9]|1[0-2])$/.test(key) && key !== "Space" && !(modified && /^(?:[A-Z0-9]|Arrow(?:Left|Right|Up|Down))$/.test(key))) return null;
  const modifiers = [
    (event.ctrlKey || event.metaKey) && "Ctrl",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
  ].filter(Boolean);
  return [...modifiers, key].join("+");
}
