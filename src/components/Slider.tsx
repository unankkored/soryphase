import {useLayoutEffect,useRef,useState,type ComponentProps,type CSSProperties} from "react";
import "./slider.css";

// A pointer passing over a neighbour must not leave the previous readout behind.
let dismissReadout:(()=>void)|undefined;
type Props=Omit<ComponentProps<"input">,"type">;
export function Slider({min=0,max=100,value,className="",style,...props}:Props){
  const input=useRef<HTMLInputElement>(null);
  const bubble=useRef<HTMLSpanElement>(null);
  const [active,setActive]=useState(false);
  const low=Number(min),high=Number(max),v=Number(value);
  const fraction=high>low&&Number.isFinite(v)?Math.max(0,Math.min(1,(v-low)/(high-low))):0;
  const label=props["aria-label"]||"";
  const number=Number(v.toFixed(2));
  const display=props["aria-valuetext"]??(
    /volume/i.test(label)?Math.round(high===1?v*100:v)+"%":
    /playhead|^(Comparison|Shortlist|Song) position|^Clip (start|end)|Fade seconds/i.test(label)?number+" s":
    label==="CD Rotation"?number+"°":
    /^(Cover size|Lyric size)$/.test(label)?number+" px":
    /^(Disc reveal|Lyric position|Crop zoom|Quality|CD Zoom|Horizontal crop|Vertical crop)$/.test(label)?number+"%":
    String(number));
  useLayoutEffect(()=>{
    const tip=bubble.current,el=input.current;
    if(!active||!tip||!el)return;
    function position(){
      if(!tip||!el||!el.isConnected)return;
      if(!tip.matches(":popover-open"))tip.showPopover();
      const box=el.getBoundingClientRect();
      const x=box.left+6+fraction*(box.width-12)-tip.offsetWidth/2;
      tip.style.left=Math.max(4,Math.min(x,innerWidth-tip.offsetWidth-4))+"px";
      tip.style.top=(box.top>tip.offsetHeight+6?box.top-tip.offsetHeight-4:box.bottom+4)+"px";
    }
    const hide=()=>setActive(false);
    dismissReadout?.();
    dismissReadout=hide;
    position();
    window.addEventListener("scroll",hide,true);
    window.addEventListener("resize",hide);
    return ()=>{
      if(dismissReadout===hide)dismissReadout=undefined;
      window.removeEventListener("scroll",hide,true);
      window.removeEventListener("resize",hide);
    };
  },[active,display,fraction]);
  return <>
    <input {...props} ref={input} type="range" className={"studio-slider "+className} min={min} max={max} value={value}
      aria-valuetext={display} style={{...style,"--fill":(fraction*100)+"%"} as CSSProperties}
      onPointerEnter={e=>{if(!e.buttons)setActive(true)}} onPointerDown={()=>setActive(true)}
      onPointerLeave={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))setActive(false)}} onPointerUp={e=>{if(!e.currentTarget.matches(":hover")||e.pointerType==="touch")setActive(false)}} onPointerCancel={()=>setActive(false)}
      onKeyDown={e=>setActive(e.key!=="Escape"&&e.key!=="Tab")}
      onFocus={e=>{if(e.currentTarget.matches(":focus-visible"))setActive(true)}} onBlur={()=>setActive(false)}/>
    {active&&!props.disabled&&<span aria-hidden="true" className="slider-value" ref={bubble} popover="manual">{display}</span>}
  </>;
}
