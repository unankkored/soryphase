import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { type FileRow, errText } from "../api";
import { collaboratorsKey, localDay, readCollaborators } from "../collaborators";
import { packsKey, playedBefore, readList, type Pack } from "../studio";
import { useStore } from "../store";
import { reveal } from "../actions";
import { Modal } from "../ui";

const st = useStore.getState;
const defaults = { format: "source", zip: true, covers: false, limitMb: 0, template: "{n} - {title} - {bpm} {key}", contact: "", license: "" };
const cleanEdit = { start: 0, length: 0, fade: 0, reverse: false, mono: false, rate: 0 };

export function PackBuilder({ files, clip }: { files: FileRow[]; clip?: { start: number; length: number } }) {
  const settings = useStore(s => s.settings);
  const contacts = readCollaborators(settings[collaboratorsKey]);
  const packs = readList<Pack>(settings[packsKey]);
  const [recipient, setRecipient] = useState("");
  const [name, setName] = useState((clip ? "Clip " : "Beat pack ") + localDay());
  const [options, setOptions] = useState({ ...defaults, ...(clip || files[0]?.kind === "video" ? { format: "mp3", zip: false } : {}) });
  const [edit, setEdit] = useState({ ...cleanEdit, ...clip });
  const [selected, setSelected] = useState(files);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Pack>();
  const close = () => { if (!busy) st().set({dialog:null}); };
  const sent = (file: FileRow) => playedBefore(packs, recipient, file);
  const presetKey = "pack.preset." + (recipient || "default");
  async function build() {
    setBusy(true); setError("");
    try {
      const destination = await open({ directory:true, multiple:false, title:"Choose a parent folder for the new pack" });
      if (!destination || typeof destination !== "string") return;
      const request = { destination, name: name.trim(), ids: selected.map(f => f.id), ...options,
        ...(options.format === "source" ? cleanEdit : edit) };
      const path = await invoke<string>("build_pack", {request});
      const record: Pack = {id: crypto.randomUUID(), path, name:request.name, recipient, created:localDay(),
        songs:selected.map(f => ({file:f.id, track:f.track_id ?? "", title:f.final_title || f.title || f.filename, source:f.filename, hash:f.hash}))};
      setResult(record);
      if (recipient) st().saveSetting(packsKey, JSON.stringify([record, ...readList<Pack>(st().settings[packsKey])]));
    } catch (e) {setError(errText(e));} finally {setBusy(false);}
  }
  return <Modal title="Beat pack & audio export" width={690} onClose={close} footer={<>
    <button className="btn" disabled={busy} onClick={close}>{result ? "Done" : "Cancel"}</button>
    {result ? <button className="btn btn-primary" onClick={() => reveal(result.path)}>Reveal export</button> :
      <button className="btn btn-primary" disabled={busy || !name.trim() || !selected.length || !options.template.trim()} onClick={() => void build()}>{busy ? "Building…" : "Create pack…"}</button>}
  </>}>
    {result ? <div className="space-y-2 p-5"><h2 className="text-lg">Exported {result.songs.length} selections</h2>
      <p className="break-all">{result.path}</p><p className="text-dim">Nothing has been sent. {recipient && "Mark it sent in Collaborators after sharing."}</p></div> :
    <fieldset disabled={busy} className="space-y-3 p-4">
      <div className="grid grid-cols-2 gap-3">
        <label>Pack name<input className="field" aria-label="Pack name" value={name} onChange={e=>setName(e.target.value)} /></label>
        <label>Recipient<select className="field" aria-label="Pack recipient" value={recipient} onChange={e=>setRecipient(e.target.value)}>
          <option value="">Local export only</option>{contacts.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
      </div>
      <div className="flex items-center gap-2"><strong className="mr-auto">{selected.length} selected</strong>
        {recipient && <button className="btn" onClick={()=>setSelected(files.filter(f=>!sent(f)))}>Only unsent</button>}
        <button className="btn" onClick={()=>setSelected(files)}>Select all</button>
        <button className="btn" onClick={()=>{st().saveSetting(presetKey,JSON.stringify(options));st().toast("Export preset saved","ok");}}>Save preset</button>
        <button className="btn" disabled={!settings[presetKey]} onClick={()=>{try {setOptions({...defaults,...JSON.parse(settings[presetKey]!)});}catch {setError("Couldn’t read preset.");}}}>Load preset</button>
      </div>
      <div className="max-h-36 overflow-auto rounded border border-line">{files.map(f=><label key={f.id} className="flex items-center gap-2 px-3 py-1">
        <input type="checkbox" checked={selected.includes(f)} onChange={()=>setSelected(selected.includes(f)?selected.filter(x=>x!==f):files.filter(x=>x===f||selected.includes(x)))} />
        <span className="flex-1 truncate">{f.filename}</span>{sent(f)&&<span className="text-warn">Already sent</span>}</label>)}</div>
      <div className="grid grid-cols-[1fr_2fr] gap-3">
        <label>Format<select className="field" aria-label="Pack format" value={options.format} onChange={e=>setOptions({...options,format:e.target.value})}>
          <option value="source" disabled={files.some(f=>f.kind==="video")}>Source copies</option><option value="mp3">MP3 · 256 kbps</option>
          <option value="wav">WAV · 24-bit</option><option value="both">MP3 + WAV</option></select></label>
        <label>File names<input className="field" value={options.template} onChange={e=>setOptions({...options,template:e.target.value})}/></label>
      </div>
      <p className="text-xs text-dim">{"{n}   {artist}   {title}   {bpm}   {key}"} · Source copies retain embedded metadata.</p>
      {options.format!=="source" && <div className="grid grid-cols-4 gap-2 rounded border border-line p-3">
        {([["start","Start (s)"],["length","Length (0 = rest)"],["fade","Fade in/out (s)"]] as const).map(([key,label])=>
          <label key={key}>{label}<input type="number" min="0" step="0.1" className="field" value={edit[key]} onChange={e=>setEdit({...edit,[key]:Number(e.target.value)})}/></label>)}
        <label>Sample rate<select className="field" value={edit.rate} onChange={e=>setEdit({...edit,rate:Number(e.target.value)})}>
          <option value={0}>Auto</option><option>44100</option><option>48000</option></select></label>
        {(["mono","reverse"] as const).map(key=><label className="flex items-center gap-2 capitalize" key={key}><input type="checkbox" checked={edit[key]} onChange={()=>setEdit({...edit,[key]:!edit[key]})}/>{key}</label>)}
        <span className="col-span-2 text-dim">Requires FFmpeg and FFprobe</span>
      </div>}
      <div className="flex items-center gap-4">{(["zip","covers"] as const).map(key=><label key={key} className="flex items-center gap-2">
        <input type="checkbox" checked={options[key]} onChange={()=>setOptions({...options,[key]:!options[key]})}/>{key==="zip"?"ZIP archive":"Available covers"}</label>)}
        <label className="ml-auto flex items-center gap-2">Max MiB (0 = off)<input className="field w-20" type="number" min="0" value={options.limitMb} onChange={e=>setOptions({...options,limitMb:Number(e.target.value)})}/></label></div>
      <details><summary className="cursor-pointer">Contact and licence files</summary>
        {(["contact","license"] as const).map(key=><textarea key={key} className="field mt-2" placeholder={key+" text (optional)"} value={options[key]} onChange={e=>setOptions({...options,[key]:e.target.value})}/>)}</details>
      <p className="text-dim">Creates a new {options.zip?"ZIP":"folder"} with a tracklist. Sharing is manual.</p>
      {error && <p role="alert" className="text-warn">{error}</p>}
    </fieldset>}
  </Modal>;
}
