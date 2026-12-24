type Finding={code:string;scope:string;message:string;fix?:string|null};
export function ReleaseIssue({issue,expand}:{issue:Finding;expand?:()=>void}){
  const code=issue.code.toLowerCase();
  const text=issue.message;
  const track=Number((issue.scope+" "+text).match(/track\s+(\d+)/i)?.[1]);
  function jump(el:HTMLElement){
    const root=el.closest(".release-scroll,[data-app-dialog]")??document;
    expand?.();
    requestAnimationFrame(()=>{
      const find=(selector:string)=>root.querySelector<HTMLElement>(selector);
      let field:HTMLElement|null=null;
      if(track){
        const name=code.includes("isrc")?"ISRC":code.includes("explicit")?"Explicit":/title/i.test(code+text)?"Title":"Audio";
        field=Array.from(root.querySelectorAll<HTMLElement>("input[aria-label],select[aria-label]")).find(x=>{
          const label=x.getAttribute("aria-label")??"";
          return label.toLowerCase().includes(name.toLowerCase())&&label.endsWith("track "+track);
        })??find('[data-release-track="'+(track-1)+'"] select');
      }else if(/cover|artwork/i.test(code+text))field=find('[aria-label^="Release cover"] button');
      else if(/track/i.test(code+text))field=find('[aria-label="Audio to add"]');
      if(!field){
        const key=["artist","genre","date","label","copyright","language","upc","credit","title"].find(x=>(code+" "+text).toLowerCase().includes(x))??"title";
        field=Array.from(root.querySelectorAll("label")).find(x=>(x.firstChild?.textContent??"").toLowerCase().includes(key))?.querySelector<HTMLElement>("input,select,textarea")??null;
      }
      if(!field)return;
      for(let p=field.parentElement;p;p=p.parentElement)if(p instanceof HTMLDetailsElement)p.open=true;
      field.scrollIntoView({block:"center"});
      field.focus({preventScroll:true});
    });
  }
  return <button type="button" title="Go to field" className="min-w-0 text-left hover:text-accent" onClick={e=>jump(e.currentTarget)}>{text} ↗{issue.fix&&<span className="block text-dim">{issue.fix}</span>}</button>;
}
