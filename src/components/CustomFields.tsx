import {useStore} from "../store";
import {readList} from "../studio";

export function CustomFields({id}:{id:string}){
  const key="song.fields."+id;
  const raw=useStore(s=>s.settings[key]);
  const fields=readList<[string,string]>(raw);
  const save=(next:typeof fields)=>useStore.getState().saveSetting(key,JSON.stringify(next));
  return <details className="border-t border-line py-2">
    <summary className="cursor-pointer text-dim">Custom fields · {fields.length}</summary>
    {fields.map(([label,value],i)=><div key={i} className="my-2 flex gap-1">
      <input className="field min-w-0" placeholder="Field name" aria-label={"Field name "+(i+1)} value={label} onChange={e=>save(fields.map((p,j)=>i===j?[e.target.value,value]:p))}/>
      <input className="field min-w-0" placeholder="Value" aria-label={"Field value "+(i+1)} value={value} onChange={e=>save(fields.map((p,j)=>i===j?[label,e.target.value]:p))}/>
      <button className="btn" aria-label={"Remove field "+(i+1)} onClick={()=>save(fields.filter((_,j)=>i!==j))}>×</button></div>)}
    <button className="btn mt-2" onClick={()=>save([...fields,["",""]])}>Add field</button>
  </details>;
}
