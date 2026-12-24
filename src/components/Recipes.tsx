import {Ico} from "../icons";
import {PlusIcon as ActionPlus} from "@phosphor-icons/react";
import {useMemo,useState} from "react";
import {api} from "../api";
import {plural,statusLabel} from "../format";
import {invoke} from "@tauri-apps/api/core";
import {steps,type Step,recipeKey,readRecipes,recipeMatches,type Recipe} from "../recipes";
import {useStore} from "../store";
import {Modal} from "../ui";

const store=useStore.getState;
const blank=():Recipe=>({id:crypto.randomUUID(),name:"",enabled:true,since:0,root:"",format:"",contains:"",status:"",action:"tag",value:""});

export function Recipes(){
  const raw=useStore(s=>s.settings[recipeKey]);
  const files=useStore(s=>s.files);
  const collections=useStore(s=>s.collections);
  const roots=useStore(s=>s.roots);
  const statuses=useStore(s=>s.statuses);
  const [draft,setDraft]=useState<Recipe>();
  const [review,setReview]=useState<Recipe>();
  const [picked,setPicked]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [last,setLast]=useState<{rule:Recipe;ids:string[]}>();
  const rules=useMemo(()=>readRecipes(raw),[raw]);
  const plans=useMemo(()=>(rules??[]).map(rule=>({rule,matches:rule.enabled?recipeMatches(rule,files,collections):[]})),[rules,files,collections]);
  const pending=plans.reduce((n,p)=>n+p.matches.length,0);
  const matches=useMemo(()=>review?recipeMatches(review,files,collections):[],[review,files,collections]);
  const selectionKey=(f:typeof files[number])=>JSON.stringify([f.id,f.track_id]);
  const selected=new Set(picked);
  const ids=matches.filter(f=>selected.has(selectionKey(f))).map(f=>f.track_id!);
  const patch=(change:Partial<Recipe>)=>setDraft(d=>d&&{...d,...change});
  const describe=(r:Step)=>r.action==="tag"?"Tag · "+r.value:"Collection · "+(collections.find(c=>c.id===r.value)?.name??"Unavailable");
  const action=(r:Recipe)=>steps(r).map(describe).join(" → ");
  if(!rules)return <p role="alert" className="p-3 text-warn">Recipes could not be read. Restore a backup before editing.</p>;
  async function work(fn:()=>Promise<void>){
    setBusy(true);
    try{await fn();}catch(e){store().fail(e);}finally{setBusy(false);}
  }
  function save(next:Recipe[]){
    return work(async()=>{
      const value=JSON.stringify(next);
      await api.setSetting(recipeKey,value);
      store().set({settings:{...store().settings,[recipeKey]:value}});
      setDraft(undefined);
    });
  }
  function apply(rule:Recipe,tracks:string[],undo=false){
    void work(async()=>{
      if(undo)await invoke("undo_recipe");
      else if(!await invoke<number>("apply_recipe",{steps:steps(rule),tracks})){
        setReview(undefined);store().toast("Those changes are already applied.");await store().refresh();return;
      }
      setMessage((undo?"Undone":"Applied")+" · "+action(rule)+" · "+plural(tracks.length,"song"));
      setLast(undo?undefined:{rule,ids:tracks});
      setReview(undefined);
      await store().refresh();
    });
  }
  const valid=draft&&draft.name.trim()&&(!draft.root||roots.some(r=>r.id===draft.root))&&
    steps(draft).every(step=>step.value.trim()&&(step.action==="tag"||collections.some(c=>c.id===step.value)));
  function changeStep(i:number,next:Partial<Step>){
    if(i===0)patch(next);
    else patch({extra:draft?.extra?.map((s,j)=>j===i-1?{...s,...next}:s)});
  }
  return <section className="recipes" aria-label="Automation recipes">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="font-semibold">Recipes</h2>
      <span className="mr-auto text-xs text-dim">{pending?plural(pending,"change")+" to review":"Check imports and review changes before applying"}</span>
      <button className="btn" disabled={busy} onClick={()=>setDraft(blank())}><Ico icon={ActionPlus} size={14}/>New recipe</button>
    </div>
    {plans.map(({rule,matches})=><div key={rule.id} className="recipe-row">
      <label className="flex min-w-0 flex-1 items-center gap-2">
        <input type="checkbox" checked={rule.enabled} disabled={busy} aria-label={"Enable "+rule.name}
          onChange={()=>save(rules.map(r=>r.id===rule.id?{...r,enabled:!r.enabled}:r))}/>
        <span className="min-w-0"><strong className="block truncate">{rule.name}</strong>
          <span className="block truncate text-xs text-dim">{rule.enabled?action(rule):"Paused"} · {rule.since?"New imports":"All imports"}</span></span>
      </label>
      <button className="btn btn-ghost" disabled={busy} onClick={()=>setDraft(rule)}>Edit</button>
      <button className="btn" disabled={busy||!rule.enabled} onClick={()=>{setPicked([]);setReview(rule);}}>Review ({matches.length})</button>
    </div>)}
    {message&&<div className="recipe-row"><span role="status" className="mr-auto">{message}</span>
      {last&&<button className="btn" disabled={busy} onClick={()=>apply(last.rule,last.ids,true)}>Undo recipe</button>}</div>}
    {draft&&<Modal title="Automation recipe" width={590} onClose={()=>{if(!busy)setDraft(undefined);}} footer={<>
      {rules.some(r=>r.id===draft.id)&&<button className="btn btn-ghost mr-auto" disabled={busy} onClick={()=>{
        store().set({dialog:{type:"confirm",title:"Remove recipe",message:"Remove "+draft.name+"? Applied tags and collection memberships stay in place.",confirm:"Remove recipe",onSubmit:()=>save(rules.filter(r=>r.id!==draft.id))}});
        setDraft(undefined);
      }}>Remove recipe</button>}
      <button className="btn" disabled={busy} onClick={()=>setDraft(undefined)}>Cancel</button>
      <button className="btn btn-primary" disabled={!valid||busy} onClick={()=>{
        const item={...draft,name:draft.name.trim(),value:draft.value.trim(),extra:draft.extra?.map(s=>({...s,value:s.value.trim()}))};
        save([...rules.filter(r=>r.id!==item.id),item]);
      }}>Save recipe</button>
    </>}>
      <div className="recipe-fields">
        <label>Recipe name<input className="field" autoFocus value={draft.name} maxLength={80} placeholder="Collect finished masters" onChange={e=>patch({name:e.target.value})}/></label>
        <label>Check<select className="field" value={draft.since?"new":"all"} onChange={e=>patch({since:e.target.value==="new"?Date.now():0})}>
          <option value="all">Existing and future imports</option><option value="new">New imports from now</option></select></label>
        <label className="col-span-2">Source folder<select className="field" value={draft.root} onChange={e=>patch({root:e.target.value})}>
          <option value="">All library folders</option>
          {draft.root&&!roots.some(r=>r.id===draft.root)&&<option value={draft.root}>Folder unavailable</option>}
          {roots.map(r=><option key={r.id} value={r.id}>{r.path}</option>)}</select></label>
        <label>Audio format<select className="field" value={draft.format} onChange={e=>patch({format:e.target.value})}>
          <option value="">Any audio</option>{["wav","mp3","flac","ogg","m4a","aac","aif","aiff"].map(f=><option key={f} value={f}>{f.toUpperCase()}</option>)}</select></label>
        <label>Track status<select className="field" value={draft.status} onChange={e=>patch({status:e.target.value})}>
          <option value="">Any status</option>{statuses.map(s=><option value={s} key={s}>{statusLabel(s)}</option>)}</select></label>
        <label className="col-span-2">Filename contains<input className="field" value={draft.contains} placeholder="Any filename" onChange={e=>patch({contains:e.target.value})}/></label>
        {steps(draft).map((step,i)=><div key={i} className="col-span-2 flex items-end gap-2">
          <label className="min-w-0 flex-1">Step {i+1}<select className="field" value={step.action} onChange={e=>changeStep(i,{action:e.target.value as Step["action"],value:""})}>
            <option value="tag">Add a tag</option><option value="collection">Add to collection</option>
          </select></label>
          {step.action==="tag"?<label className="min-w-0 flex-1">Tag name<input className="field" aria-label={i?"Tag name "+(i+1):"Tag name"} maxLength={80} value={step.value} onChange={e=>changeStep(i,{value:e.target.value})}/></label>:
            <label className="min-w-0 flex-1">Collection<select className="field" aria-label={"Collection "+(i+1)} value={step.value} onChange={e=>changeStep(i,{value:e.target.value})}>
              <option value="">{collections.length?"Choose collection":"Create a collection first"}</option>
              {collections.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>}
          {i>0&&<button className="btn" onClick={()=>patch({extra:draft.extra?.filter((_,j)=>j!==i-1)})}>Remove</button>}
        </div>)}
        {steps(draft).length<12&&<button className="btn" onClick={()=>patch({extra:[...(draft.extra??[]),{action:"tag",value:""}]})}>Add step</button>}
        <p className="col-span-2 text-dim">{valid?plural(recipeMatches(draft,files,collections).length,"song")+" currently eligible. ":""}Matches update after scans. Saving a rule never changes a song by itself.</p>
      </div>
    </Modal>}
    {review&&<Modal title={review.name} width={650} onClose={()=>{if(!busy)setReview(undefined);}} footer={<>
      <button className="btn" disabled={busy} onClick={()=>setReview(undefined)}>Close</button>
      <button className="btn btn-primary" disabled={busy||!ids.length} onClick={()=>apply(review,ids)}>Apply recipe ({ids.length})</button>
    </>}>
      <div className="p-4">
        <strong>{action(review)}</strong>
        <p className="my-2 text-dim">All steps apply to each selected song, including its versions. Files stay in place. Already applied changes are omitted.</p>
        {matches.length?<button className="btn mb-2" disabled={busy} onClick={()=>setPicked(ids.length===matches.length?[]:matches.map(selectionKey))}>
          {ids.length===matches.length?"Clear selection":"Select matches"}</button>:<p>No new matches. Check the folder and conditions in Edit.</p>}
        {matches.map(f=><label key={f.id} className="recipe-row"><input type="checkbox" disabled={busy} checked={selected.has(selectionKey(f))}
          onChange={e=>setPicked(e.target.checked?[...picked,selectionKey(f)]:picked.filter(id=>id!==selectionKey(f)))}/>
          <span className="min-w-0"><strong className="block truncate">{f.filename}</strong><span className="block break-words text-xs">{steps(review).filter(step=>step.action==="tag"?!f.tags.some(t=>t.toLowerCase()===step.value.trim().toLowerCase()):!collections.find(c=>c.id===step.value)?.track_ids.includes(f.track_id!)).map(describe).join(" → ")}</span><span className="block truncate text-xs text-dim" title={f.dir}>{f.dir}</span></span></label>)}
      </div>
    </Modal>}
  </section>;
}

