import { newTab } from "../workspaces";
import { useEffect, useState, type DragEvent } from "react";
import { api, type DirNode, type Root } from "../api";
import { fillBulkMetadata, openLibraryFolder, reveal } from "../actions";
import { baseName, fmtRelative, fmtSize, plural } from "../format";
import { useStore, visibleFiles } from "../store";
import { openMenu, type MenuItem } from "../ui";
import { AudioAnalysisButton } from "./AudioAnalysisButton";

import {FolderIcon} from "@phosphor-icons/react";
import {internalFiles,filesMime as FILES_MIME} from "./FileDrag";
const st = () => useStore.getState();
const relativeTo = (root: Root, path: string) => {
  const prefix = root.path.replace(/\\$/, "") + "\\";
  return path.toLowerCase().startsWith(prefix.toLowerCase()) ? path.slice(prefix.length) : "";
};

function excludedBy(root: Root, relative: string) {
  const lower = relative.toLowerCase();
  return root.exclusions.find((path) => lower === path || lower.startsWith(path + "\\"));
}

async function changeExclusion(root: Root, relative: string, excluded: boolean) {
  try {
    await api.setScanExclusion(root.id, relative, excluded);
    await st().refresh();
    st().toast(excluded ? "Subfolder excluded from future scans" : "Subfolder will be included in the next scan");
  } catch (error) {
    st().fail(error);
  }
}

function promptNewFolder(parent: string) {
  st().set({
    dialog: {
      type: "prompt",
      title: "New folder",
      label: `Create inside ${baseName(parent)}`,
      initial: "",
      confirm: "Create",
      onSubmit: async (name) => {
        const r = await api.createFolder(parent, name);
        await st().reportBatch(r, "Folder created");
        if (r.failed === 0) st().set({ folder: `${parent.replace(/\\$/, "")}\\${name}` });
      },
    },
  });
}

function promptRenameFolder(path: string) {
  st().set({
    dialog: {
      type: "prompt",
      title: "Rename folder",
      label: "New folder name",
      initial: baseName(path),
      confirm: "Rename",
      onSubmit: async (name) => {
        if (name === baseName(path)) return;
        const r = await api.renameFolder(path, name);
        await st().reportBatch(r, "Folder renamed");
        if (r.failed === 0) st().set({ folder: path.slice(0, path.length - baseName(path).length) + name });
      },
    },
  });
}

function removeRoot(root: Root) {
  st().set({ dialog: {
    type: "confirm",
    title: "Remove library folder",
    message: `Remove ${root.path} and its ${plural(root.file_count, "indexed file")} from the library? The files stay on disk.`,
    confirm: "Remove folder",
    option: "Also remove unused embedded covers from Artwork",
    onSubmit: async (removeUnusedArtwork) => {
      const removed = await api.removeRoot(root.id, removeUnusedArtwork);
      st().set({ folder: null });
      await st().refresh();
      if (removed) st().toast(`Removed ${plural(removed, "unused embedded cover")} from Artwork`, "ok");
    },
  } });
}

function folderMenu(path: string, root: Root | undefined, owner: Root): MenuItem[] {
  const items: MenuItem[] = [
    { label: "New folder inside…", run: () => promptNewFolder(path) },
    { label: "Rename folder…", disabled: !!root, run: () => promptRenameFolder(path) },
    { label: "Reveal in Explorer", run: () => reveal(path) },
    { label: "Copy path", run: () => void navigator.clipboard.writeText(path).then(() => st().toast("Copied path")) },
  ];
  if (root) {
    items.push(
      "sep",
      { label: "Rescan this folder", run: () => void st().scan(root.id) },
      { label: root.pinned ? "Unpin" : "Pin to top", run: () => void api.updateRoot(root.id, root.recursive, root.artist_id, !root.pinned).then(() => st().refresh()) },
      { label: "Remove from library (keeps files)", danger: true, run: () => void removeRoot(root) },
    );
  } else {
    const relative = relativeTo(owner, path);
    const exclusion = excludedBy(owner, relative);
    if (!exclusion || exclusion === relative.toLowerCase()) {
      items.push({ label: exclusion ? "Include in scans" : "Exclude from scans",
        run: () => void changeExclusion(owner, relative, !exclusion) });
    }
  }
  return items;
}

function TreeNode(props: { path: string; name: string; depth: number; root?: Root; owner: Root; expandable: boolean }) {
  const folder = useStore((s) => s.folder);
  const version = useStore((s) => s.treeVersion);
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<DirNode[] | null>(null);
  const [over, setOver] = useState(false);
  const [preview,setPreview]=useState("");
  const selected = folder?.toLowerCase() === props.path.toLowerCase();
  const offline = props.root ? !props.root.reachable : false;

  useEffect(() => {
    const prefix = props.path.toLowerCase().replace(/\\$/, "") + "\\";
    if (selected || folder?.toLowerCase().startsWith(prefix)) setOpen(true);
  }, [selected, folder, props.path]);

  useEffect(() => {
    if (!open || offline) return;
    let alive = true;
    api
      .listSubdirs(props.path)
      .then((d) => alive && setChildren(d))
      .catch(() => alive && setChildren([]));
    return () => {
      alive = false;
    };
  }, [open, props.path, version, offline]);

  const drop = (e: DragEvent) => {
    setOver(false);
    const raw = e.dataTransfer.getData(FILES_MIME) || JSON.stringify(internalFiles(e.dataTransfer)?.ids);
    if (!raw) return;
    e.preventDefault();
    st().set({ dialog: { type: "transfer", fileIds: JSON.parse(raw) as string[], destDir: props.path, copy: e.ctrlKey } });
  };
  const hasKids = children ? children.length > 0 : props.expandable;

  return (
    <div>
      <div
        className={`flex h-[25px] items-center gap-1 pr-2 ${over ? "bg-accent-soft outline outline-1 -outline-offset-1 outline-accent" : selected ? "bg-raised text-ink" : "text-dim hover:bg-hover hover:text-ink"}`}
        style={{ paddingLeft: 6 + props.depth * 13 }}
        onDoubleClick={() => setOpen(!open)}
        onContextMenu={(e) => openMenu(e, folderMenu(props.path, props.root, props.owner))}
        onDragOver={(e) => {
          if (internalFiles(e.dataTransfer) || e.dataTransfer.types.includes(FILES_MIME)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = e.ctrlKey || internalFiles(e.dataTransfer) ? "copy" : "move";
            const n=internalFiles(e.dataTransfer)?.ids.length;
            setPreview((e.ctrlKey?"Copy ":"Move ")+(n? n+(n===1?" file":" files"):"files")+" to ");
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        title={props.path}
      >
        <button
          className={`w-4 shrink-0 text-center text-[9px] ${hasKids ? "text-faint hover:text-ink" : "text-transparent"}`}
          aria-label={`${open ? "Collapse" : "Expand"} ${props.name}`}
          aria-expanded={hasKids ? open : undefined}
          disabled={!hasKids || offline}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          {open ? "▼" : "▶"}
        </button>
        <button className={`min-w-0 flex-1 truncate text-left ${props.depth === 0 ? "font-semibold" : ""}`}
          aria-current={selected ? "location" : undefined} onAuxClick={e=>{if(e.button===1)newTab("audio",props.path);}} onClick={() => openLibraryFolder(props.path)}>
          <FolderIcon className="mr-1 inline" size={14}/>{over&&preview}{props.name}
        </button>
        {props.root?.pinned && <span aria-label="Pinned folder">◆</span>}
        {offline && <span className="chip ml-auto h-[16px] shrink-0 border-accent px-1 text-[10px] text-[#d47878]">OFFLINE</span>}
        {excludedBy(props.owner, relativeTo(props.owner, props.path)) && <span className="chip ml-auto shrink-0">Excluded</span>}
      </div>
      {open && children?.map((c) => <TreeNode key={c.path} path={c.path} name={c.name} depth={props.depth + 1} owner={props.owner} expandable={c.has_children} />)}
    </div>
  );
}

export function LibraryFolderTree() {
  const roots = useStore((s) => s.roots);
  return <div aria-label="Library folders">
    {roots.map((root) => <TreeNode key={root.id} path={root.path} name={baseName(root.path)} depth={0} root={root} owner={root} expandable />)}
  </div>;
}

export function FolderTools() {
  const roots = useStore((s) => s.roots);
  const artists = useStore((s) => s.artists);
  const folder = useStore((s) => s.folder);
  const deep = useStore((s) => s.folderDeep);
  const scanning = useStore((s) => s.scans);
  const files = useStore((s) => s.files);

  const root = roots.find((r) => r.path.toLowerCase() === folder?.toLowerCase());
  const owner = root ?? (folder ? roots.filter((r) => relativeTo(r, folder)).sort((a, b) => b.path.length - a.path.length)[0] : undefined);
  const relative = owner && folder ? relativeTo(owner, folder) : "";
  const exclusion = owner && relative ? excludedBy(owner, relative) : undefined;
  const crumbs = folder && owner ? [baseName(owner.path), ...folder.slice(owner.path.length).split("\\").filter(Boolean)] : [];

  if (!folder || !owner) return null;
  const folderFiles = () => visibleFiles({ ...st(), files, view: "library", folder, folderDeep: deep, preset: "all", artistFilter: null, statusFilter: null, search: "" });

  return (
      <section className="shrink-0" aria-label="Selected folder controls">
        <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-1">
          <div className="flex min-w-0 items-center gap-1 text-[13px]">
            {crumbs.map((c, i) => (
              <span key={i} className="flex min-w-0 items-center gap-1">
                {i > 0 && <span className="text-faint">/</span>}
                <button
                  className={`truncate ${i === crumbs.length - 1 ? "font-semibold text-ink" : "text-dim hover:text-ink"}`}
                  onClick={() => owner && st().set({ folder: [owner.path, ...crumbs.slice(1, i + 1)].join("\\") })}
                >
                  {c}
                </button>
              </span>
            ))}
          </div>
          <button className="btn" onClick={() => { st().set({ folder: null }); st().select([]); }}>Clear folder</button>
          <div className="flex-1" />
          <label className="flex items-center gap-1.5 text-dim">
            <input type="checkbox" checked={deep} onChange={(e) => st().set({ folderDeep: e.target.checked })} className="accent-[#c4c6cc]" />
            Include subfolders
          </label>
          {owner && relative && (!exclusion || exclusion === relative.toLowerCase()) && <button className="btn"
            title="Already indexed files stay in the library"
            onClick={() => void changeExclusion(owner, relative, !exclusion)}>
            {exclusion ? "Include in scans" : "Exclude from scans"}
          </button>}
          <AudioAnalysisButton label="Analyse folder audio" files={folderFiles()} />
          <button className="btn" disabled={!folder} title="Fill blank BPM and key values for this folder from embedded tags or filename markers"
            onClick={() => void fillBulkMetadata(folderFiles())}>Fill folder BPM/key</button>
          <button className="btn" disabled={!folder} onClick={() => folder && promptNewFolder(folder)}>
            New folder
          </button>
          <button className="btn" disabled={!folder || !!root} onClick={() => folder && promptRenameFolder(folder)} title={root ? "A library folder itself is renamed in Explorer, then re-added" : "Rename this folder"}>
            Rename
          </button>
          <button className="btn" disabled={!folder} onClick={() => folder && reveal(folder)}>
            Reveal
          </button>
        </div>

        {root && (
          <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-3 border-b border-line bg-panel px-3 py-1 text-dim">
            <span className="num">
              {plural(root.file_count, "file")} · {fmtSize(root.total_size)} · scanned {fmtRelative(root.last_scan_at)}
            </span>
            <div className="flex-1" />
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={root.watch} onChange={(e) => void api.watchRoot(root.id, e.target.checked).then(() => st().refresh()).catch((error) => st().fail(error))} />
              Watch folder
            </label>
            <label className="flex items-center gap-1.5" title="When off, only files directly in this folder are indexed">
              <input
                type="checkbox"
                className="accent-[#c4c6cc]"
                checked={root.recursive}
                onChange={(e) => void api.updateRoot(root.id, e.target.checked, root.artist_id, root.pinned).then(() => st().refresh())}
              />
              Scan subfolders
            </label>
            <span>New files belong to</span>
            <select
              className="field w-[130px]"
              value={root.artist_id ?? ""}
              onChange={(e) => void api.updateRoot(root.id, root.recursive, e.target.value || null, root.pinned).then(() => st().refresh())}
              title="Artist assigned to tracks newly found in this folder. Existing tracks are not changed."
            >
              <option value="">No artist</option>
              {artists.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            {scanning[root.id] ? (
              <button className="btn" onClick={() => void api.cancelScan(root.id)}>
                Cancel scan
              </button>
            ) : (
              <button className="btn" disabled={!root.reachable} onClick={() => void st().scan(root.id)}>
                Rescan
              </button>
            )}
            <button className="btn" onClick={() => removeRoot(root)}>Remove folder</button>
          </div>
        )}
        {root && root.exclusions.length > 0 && <section className="border-b border-line px-3 py-2" aria-label="Scan exclusions">
          <div className="mb-1 text-dim">Excluded subfolders · previously indexed files stay in the library</div>
          <div className="flex flex-wrap gap-2">
            {root.exclusions.map((path) => <button key={path} className="btn" title={`Include ${path} in scans`}
              onClick={() => void changeExclusion(root, path, false)}>{path} ×</button>)}
          </div>
        </section>}
      </section>
  );
}
