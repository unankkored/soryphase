import {Ico} from "../icons";
import {PlusIcon as ActionPlus,CopyIcon as ActionCopy} from "@phosphor-icons/react";
import { packsKey, readList, type Pack } from "../studio";
import { plural } from "../format";
import { reveal } from "../actions";
import { useState } from "react";
import { copyText } from "../actions";
import { api } from "../api";
import { collaboratorsKey, collaboratorSheet, localDay, readCollaborators, stages, type Collaborator } from "../collaborators";
import { useStore } from "../store";

const blank = (): Collaborator => ({ id: crypto.randomUUID(), name: "", handle: "", links: "", stage: "To contact", lastSent: "", lastWorked: "", followUp: "", notes: "" });

export function CollaboratorsView() {
  const raw = useStore((state) => state.settings[collaboratorsKey]);
  const entries = readCollaborators(raw);
  const packs = readList<Pack>(useStore(s=>s.settings[packsKey]));
  const [draft, setDraft] = useState<Collaborator>();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const search = query.trim().toLowerCase();
  const today = localDay();
  const shown = entries.filter((entry) => (filter === "all" || (filter === "due"
    ? entry.followUp && entry.followUp <= today : entry.stage === filter))
    && [entry.name, entry.handle, entry.links, entry.notes, entry.sound??"", entry.bpm??""].some((value) => value.toLowerCase().includes(search)))
    .sort((a, b) => (a.followUp || "9999").localeCompare(b.followUp || "9999") || a.name.localeCompare(b.name));
  const store = useStore.getState;
  const patch = (changes: Partial<Collaborator>) => setDraft((value) => value && { ...value, ...changes });

  async function write(next: Collaborator[]) {
    setBusy(true);
    try {
      const value = JSON.stringify(next);
      await api.setSetting(collaboratorsKey, value);
      store().set({ settings: { ...store().settings, [collaboratorsKey]: value } });
      setDraft(undefined);
    } catch (error) { store().fail(error); }
    finally { setBusy(false); }
  }

  return <main className="studio-page contacts">
    <div className="mx-auto max-w-6xl space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
        <div><h1 className="text-xl font-semibold">Collaborators</h1>
          <p className="text-dim">{plural(entries.length,"contact")} · {plural(entries.filter((item) => item.followUp && item.followUp <= today).length,"follow-up")} due</p></div>
        <div className="flex flex-wrap gap-2">
          {entries.length > 0 && <button className="btn" disabled={!shown.length} onClick={() => void copyText(collaboratorSheet(shown), "rows for your spreadsheet")}><Ico icon={ActionCopy} size={14}/>Copy spreadsheet rows</button>}
          {entries.length > 0 && <button className="btn btn-primary" disabled={!!draft || busy} onClick={() => setDraft(blank())}><Ico icon={ActionPlus} size={14}/>Add collaborator</button>}
        </div>
      </header>
      {entries.length > 0 && <div className="flex flex-wrap gap-2">
        <input className="field w-64" aria-label="Search collaborators" placeholder="Name, sound, BPM or notes" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className="field w-44" aria-label="Collaborator stage" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All stages</option><option value="due">Follow-ups due</option>
          {stages.map((stage) => <option key={stage}>{stage}</option>)}
        </select>
        <button className="btn" aria-pressed={filter==="due"} onClick={()=>setFilter(filter==="due"?"all":"due")}>Due now · {entries.filter(e=>e.followUp&&e.followUp<=today).length}</button>
        {(query||filter!=="all")&&<button className="btn btn-ghost" onClick={()=>{setQuery("");setFilter("all");}}>Clear filters</button>}
      </div>}
      {draft && <form className="space-y-3 border border-line bg-panel p-3" onSubmit={(event) => {
        event.preventDefault();
        if (!draft.name.trim() || busy) return;
        void write([...entries.filter((item) => item.id !== draft.id), { ...draft, name: draft.name.trim() }]);
      }}>
        <h2>{entries.some(e=>e.id===draft.id)?"Edit contact":"New contact"}</h2>
        <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
          <label>Collaborator name<input autoFocus required className="field" value={draft.name} onChange={(e) => patch({ name: e.target.value })} /></label>
          <label>Contact or handle<input className="field" value={draft.handle} onChange={(e) => patch({ handle: e.target.value })} /></label>
          <label>Links, one per line<textarea rows={2} className="field" value={draft.links} onChange={(e) => patch({ links: e.target.value })} /></label>
          <label>Stage<select className="field" value={draft.stage} onChange={(e) => patch({ stage: e.target.value as Collaborator["stage"] })}>
            {stages.map((stage) => <option key={stage}>{stage}</option>)}
          </select></label>
          <label>Last beat sent<input className="field" type="date" value={draft.lastSent} onChange={(e) => patch({ lastSent: e.target.value })} /></label>
          <label>Last worked together<input className="field" type="date" value={draft.lastWorked} onChange={(e) => patch({ lastWorked: e.target.value })} /></label>
          <label>Follow-up date<input className="field" type="date" value={draft.followUp} onChange={(e) => patch({ followUp: e.target.value })} /></label>
          <label>Genres, sound and references<input className="field" value={draft.sound??""} onChange={e=>patch({sound:e.target.value})}/></label>
          <label>Preferred BPM range<input className="field" value={draft.bpm??""} onChange={e=>patch({bpm:e.target.value})}/></label>
          <label>Payments and split notes<textarea className="field" value={draft.terms??""} onChange={e=>patch({terms:e.target.value})}/></label>
          <label>Collaboration notes<textarea className="field" rows={3} value={draft.notes} onChange={(e) => patch({ notes: e.target.value })} /></label>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-primary" disabled={busy || !draft.name.trim()}>Save collaborator</button>
          <button type="button" className="btn" disabled={busy} onClick={() => setDraft(undefined)}>Cancel</button>
        </div>
      </form>}
      {shown.length ? <div className="overflow-x-auto border border-line">
        <table className="w-full text-left">
          <thead className="bg-panel text-dim"><tr>{["Artist / contact", "Stage", "Sent beats", "Worked", "Follow-up", "Links", "Actions"].map((col) =>
            <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium" key={col}>{col}</th>)}</tr></thead>
          <tbody>{shown.map((entry) => <tr data-due={!!entry.followUp&&entry.followUp<=today} className="border-t border-line align-top" key={entry.id}>
            <td className="min-w-40 px-3 py-2"><div className="font-semibold">{entry.name}</div>{entry.handle && <div className="text-dim">{entry.handle}</div>}
              {(entry.sound||entry.bpm)&&<p className="mt-1 text-xs text-dim">{[entry.sound,entry.bpm].filter(Boolean).join(" · ")}</p>}
              {entry.notes && <details className="mt-1 text-dim"><summary className="cursor-pointer">Notes</summary><p className="whitespace-pre-wrap">{entry.notes}</p></details>}</td>
            <td data-label="Stage" className="whitespace-nowrap px-3 py-2">{entry.stage}</td>
            <td data-label="Sent beats" className="whitespace-nowrap px-3 py-2 text-dim">{[entry.lastSent,...packs.filter(p=>p.recipient===entry.id).map(p=>p.sent||"")].sort().at(-1)||"—"}
              {packs.filter(p=>p.recipient===entry.id).map(p=><details className="mt-2" key={p.id}>
                <summary className="cursor-pointer text-ink">{p.name} · {p.sent?"Sent":"Prepared"}</summary>
                <div className="space-y-2 py-2"><button className="btn" onClick={()=>reveal(p.path)}>Reveal</button>
                  <label className="block">Sent on<input className="field" type="date" max={today} value={p.sent||""} onChange={e=>store().saveSetting(packsKey,JSON.stringify(packs.map(x=>x.id===p.id?{...x,sent:e.target.value}:x)))}/></label>
                  {p.songs.map(song=><div key={song.file}><span className="block max-w-52 truncate" title={song.source}>{song.source}</span>
                    <select className="field" aria-label={"Progress for "+song.source} value={song.status||""} onChange={e=>store().saveSetting(packsKey,JSON.stringify(packs.map(x=>x.id===p.id?{...x,songs:x.songs.map(t=>t.file===song.file?{...t,status:e.target.value}:t)}:x)))}>
                      <option value="">No response</option>{["Interested","Recording","Used","Released","Passed"].map(s=><option key={s}>{s}</option>)}</select></div>)}
                </div></details>)}</td>
            <td data-label="Worked" className="whitespace-nowrap px-3 py-2 text-dim">{entry.lastWorked || "—"}</td>
            <td data-label="Follow-up" className={`whitespace-nowrap px-3 py-2 ${entry.followUp && entry.followUp <= today ? "text-warn" : "text-dim"}`}>{entry.followUp || "—"}</td>
            <td data-label="Links" className="space-y-1 px-3 py-2">{entry.links.split(/\r?\n/).map((url) => url.trim()).filter(Boolean).map((url, index) =>
              <button className="block max-w-32 truncate text-left text-silver hover:underline" title={url} key={index}
                onClick={() => void (/^https?:\/\//i.test(url) ? api.openWebLink(url).catch((error) => store().fail(error)) : copyText(url, "link"))}>{url.replace(/^https?:\/\//i, "")}</button>)}</td>
            <td className="whitespace-nowrap px-3 py-2">
              <button className="btn mr-1" disabled={!!draft || busy} onClick={() => setDraft(entry)} aria-label={`Edit ${entry.name}`}>Edit</button>
              <button className="btn" disabled={!!draft || busy} aria-label={`Remove ${entry.name}`} onClick={() => store().set({ dialog: {
                type: "confirm", title: "Remove collaborator", message: `Remove ${entry.name} from your contacts?`, confirm: "Remove collaborator",
                onSubmit: () => write(entries.filter((item) => item.id !== entry.id)),
              } })}>Remove</button>
            </td>
          </tr>)}</tbody>
        </table>
      </div> : entries.length ? <p className="text-dim">No contacts match this filter.</p> : !draft && <div className="studio-empty"><h2>Start your contact list</h2><p>Add an artist or producer to track beat sends, shared projects and follow-ups.</p><button className="btn btn-primary mt-3" disabled={busy} onClick={() => setDraft(blank())}><Ico icon={ActionPlus} size={14}/>Add collaborator</button></div>}
    </div>
  </main>;
}
