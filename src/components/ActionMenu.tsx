import {useId,useRef,type ReactNode} from "react";
import {CaretDownIcon} from "@phosphor-icons/react";

export function ActionMenu({label,children}:{label:string;children:ReactNode}){
  const id=useId();
  const menu=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  function position(){
    const el=menu.current,button=trigger.current;
    if(!el||!button)return;
    const box=button.getBoundingClientRect();
    el.style.left=Math.max(6,Math.min(window.innerWidth-el.offsetWidth-6,box.right-el.offsetWidth))+"px";
    el.style.top=Math.max(6,Math.min(window.innerHeight-el.offsetHeight-6,box.bottom+5))+"px";
  }
  return <>
    <button className="btn" ref={trigger} popoverTarget={id} aria-controls={id} onClick={()=>requestAnimationFrame(position)}>{label}<CaretDownIcon size={12}/></button>
    <div className="studio-actions" popover="auto" role="group" aria-label={label} id={id} ref={menu} onToggle={e=>{if(e.newState==="open")position();}}
      onClick={e=>{if((e.target as HTMLElement).closest("button:enabled"))menu.current?.hidePopover();}}>
      {children}
    </div>
  </>;
}
