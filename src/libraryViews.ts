import { presetTest, useStore, type Preset, type SortKey } from "./store";
import type { FileKind } from "./api";

const sortKeys: SortKey[] = ["title", "artist", "status", "filename", "format", "duration", "bpm", "key", "size", "mtime", "imported", "folder"];
const fileKinds: FileKind[] = ["audio", "video", "project", "archive", "artwork", "text", "midi"];
export const lastLibraryView = "ui.library.lastView";
export const savedLibraryViews = "ui.library.savedViews";

export function captureLibraryView(state = useStore.getState()) {
  const { preset, search, folder, folderDeep, artistFilter, statusFilter, favouriteKind, sort, settings } = state;
  return { preset, search, folder, folderDeep, artistFilter, statusFilter, favouriteKind, sort,
    columns: settings["ui.columns"] ?? "", layout: settings["ui.libraryLayout"] ?? "",
    widths: settings["ui.columnWidths"] ?? "", artworkLayout: settings["ui.artworkLayout"] ?? "" };
}

export type LibrarySnapshot = ReturnType<typeof captureLibraryView>;

export function parseLibraryView(value: unknown): LibrarySnapshot | null {
  if (!value || typeof value !== "object") return null;
  const view = value as LibrarySnapshot;
  if (typeof view.preset !== "string" || !Object.hasOwn(presetTest, view.preset) ||
    typeof view.search !== "string" || !view.sort || !sortKeys.includes(view.sort.key) ||
    ![-1, 1].includes(view.sort.dir)) return null;
  return {
    preset: view.preset as Preset, search: view.search,
    folder: typeof view.folder === "string" ? view.folder : null,
    folderDeep: view.folderDeep !== false,
    artistFilter: typeof view.artistFilter === "string" ? view.artistFilter : null,
    statusFilter: typeof view.statusFilter === "string" ? view.statusFilter : null,
    favouriteKind: fileKinds.includes(view.favouriteKind as FileKind) ? view.favouriteKind : "",
    sort: view.sort, columns: typeof view.columns === "string" ? view.columns : "",
    layout: typeof view.layout === "string" ? view.layout : "", widths: typeof view.widths === "string" ? view.widths : "",
    artworkLayout: typeof view.artworkLayout === "string" ? view.artworkLayout : "",
  };
}

export function readLibraryViews(raw: string | undefined): { name: string; view: LibrarySnapshot }[] {
  try {
    const entries: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(entries)) return [];
    return entries.flatMap((entry) => {
      const view = parseLibraryView(entry?.view);
      return view && typeof entry.name === "string" ? [{ name: entry.name, view }] : [];
    });
  } catch { return []; }
}

export function readLibrarySession(raw: string | undefined) {
  try {
    const saved = JSON.parse(raw ?? "null");
    const view = parseLibraryView(saved?.view);
    return view ? { view, fileId: typeof saved.fileId === "string" ? saved.fileId : undefined } : null;
  } catch { return null; }
}

export function rememberLibrarySession() {
  let timer: number | undefined;
  let pending: string | undefined;
  function flush() {
    const value = pending;
    pending = undefined;
    const state = useStore.getState();
    if (value && state.settings[lastLibraryView] !== value) state.saveSetting(lastLibraryView, value);
  }
  const unsubscribe = useStore.subscribe((state, previous) => {
    if (state.view !== "library") return;
    const view = captureLibraryView(state);
    const fileId = state.anchor;
    if (fileId === previous.anchor && JSON.stringify(view) === JSON.stringify(captureLibraryView(previous))) return;
    pending = JSON.stringify({ view, fileId });
    window.clearTimeout(timer);
    timer = window.setTimeout(flush, 350);
  });
  return () => {
    unsubscribe();
    window.clearTimeout(timer);
    flush();
  };
}

export function restoreLibraryView(view: LibrarySnapshot, fileId?: string) {
  const state = useStore.getState();
  const { columns, layout, widths, artworkLayout, ...filters } = view;
  if (filters.folder && !state.roots.some((root) => {
    const base = root.path.toLowerCase().replace(/\\+$/, "");
    const folder = filters.folder!.toLowerCase();
    return folder === base || folder.startsWith(base + "\\");
  })) {
    state.toast("This view’s folder is no longer indexed. Add the folder again to use this view.", "error");
    return;
  }
  if (filters.artistFilter && !state.artists.some((artist) => artist.id === filters.artistFilter)) {
    state.toast("This view’s artist is no longer in the library.", "error");
    return;
  }
  state.set({ ...filters, ...(fileId ? { inspectorOpen: true } : {}) });
  for (const [key, value] of [["ui.columns", columns], ["ui.libraryLayout", layout], ["ui.columnWidths", widths], ["ui.artworkLayout", artworkLayout]] as const) {
    if ((state.settings[key] ?? "") !== value) state.saveSetting(key, value);
  }
  state.select(fileId && state.files.some((file) => file.id === fileId) ? [fileId] : []);
  state.setView("library");
}
