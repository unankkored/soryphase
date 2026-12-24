import {useEffect, useRef, useState} from "react";
import {SidebarSimpleIcon} from "@phosphor-icons/react";
import {useStore} from "../store";
import "./workbench.css";

export function ProjectToggle({kind}:{kind:"video"|"release"}) {
  const key = kind+".hideList";
  const hidden = useStore(s=>s.settings[key]==="on");
  const label = (hidden?"Show ":"Hide ")+kind+" list";
  return <button className="btn" title={label} aria-label={label} aria-expanded={!hidden}
    onClick={()=>useStore.getState().saveSetting(key,hidden?"off":"on")}><SidebarSimpleIcon size={17}/></button>;
}

export function SectionNav({label,items}:{label:string;items:string[]}) {
  const ref = useRef<HTMLElement>(null);
  const [active,setActive] = useState(items[0]);
  const key = items.join("|");
  useEffect(()=>{
    const el=ref.current!;
    const scroll=el.closest<HTMLElement>("[data-work-scroll]")!;
    const targets=Array.from(scroll.querySelectorAll<HTMLElement>("[data-work-section]"));
    const update=()=>{
      const edge=el.getBoundingClientRect().bottom+14;
      const last=scroll.scrollHeight>scroll.clientHeight && scroll.scrollTop+scroll.clientHeight>=scroll.scrollHeight-2;
      const current=last ? targets.at(-1) : targets.filter(t=>t.getBoundingClientRect().top<=edge).at(-1);
      setActive((current || targets[0])?.dataset.workSection);
    };
    const observer=new ResizeObserver(update);
    observer.observe(scroll);
    targets.forEach(t=>observer.observe(t));
    scroll.addEventListener("scroll",update);
    update();
    return ()=>{observer.disconnect();scroll.removeEventListener("scroll",update);};
  },[key]);
  return <nav className="work-nav" ref={ref} aria-label={label}>
    {items.map(item=><button key={item} aria-current={active===item?"location":undefined}
      onClick={()=>{
        const el=ref.current!;
        const scroll=el.closest<HTMLElement>("[data-work-scroll]")!;
        const target=scroll.querySelector<HTMLElement>('[data-work-section="'+item+'"]');
        if(target)scroll.scrollTop+=target.getBoundingClientRect().top-el.getBoundingClientRect().bottom-8;
      }}>{item}</button>)}
  </nav>;
}

export function ProjectTitle({name,dirty,fallback}:{name:string;dirty:boolean;fallback:string}) {
  return <div className="work-title">
    <strong className="truncate" title={name}>{name.trim()||fallback}</strong>
    {dirty && <span className="text-warn text-xs">Unsaved</span>}
  </div>;
}
