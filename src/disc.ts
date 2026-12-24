import {palette} from "./palettes.ts";
export const finishes=["Plain","Silver","Artwork","Generated"] as const;
export type Disc={finish:typeof finishes[number];colour:string;ink:string;title:string;artist:string;seed:number;lettering:boolean;palette?:string;imageId?:string;zoom?:number;offsetX?:number;offsetY?:number;angle?:number;reveal?:number;left?:boolean};
export function seedFrom(id:string){
  let n=2166136261;
  for(const char of id)n=Math.imul(n^char.charCodeAt(0),16777619);
  return n>>>0;
}
export function newSeed(){return crypto.getRandomValues(new Uint32Array(1))[0]!}
export function shuffleDisc(disc:Disc,seed=newSeed()):Disc{
  const pair=palette(disc.palette);
  if(pair)return {...disc,seed,finish:"Generated",colour:pair[0],ink:pair[1]};
  const hue=seed%360;
  const channel=(offset:number)=>Math.round(115+89*Math.cos((hue+offset)*Math.PI/180)).toString(16).padStart(2,"0");
  return {...disc,seed,finish:"Generated",colour:"#"+channel(0)+channel(240)+channel(120)};
}
export function paintDisc(canvas:HTMLCanvasElement,disc:Disc,art?:CanvasImageSource){
  const g=canvas.getContext("2d")!;
  const {seed,colour,finish,ink}=disc;
  let n=seed;
  const rand=()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296};
  const tau=Math.PI*2;
  g.setTransform(canvas.width/1000,0,0,canvas.height/1000,canvas.width/2,canvas.height/2);
  g.clearRect(-500,-500,1000,1000);
  function circle(r:number,fill?:string|CanvasGradient,stroke?:string,width=1){
    g.beginPath();g.arc(0,0,r,0,tau);
    if(fill){g.fillStyle=fill;g.fill()}
    if(stroke){g.strokeStyle=stroke;g.lineWidth=width;g.stroke()}
  }
  g.save();
  const silver=g.createConicGradient(-1.2,0,0);
  ["#838a9e","#dcd6eb","#e2f4ea","#8c94ac","#acedff","#fcf8cd","#d49aac","#e1e4f3","#838a9e"].forEach((v,i)=>silver.addColorStop(i/8,v));
  circle(499,silver,"#555759",2);
  circle(488,finish==="Silver"?silver:colour);g.clip();
  function print(img:HTMLImageElement,radius:number){
    const scale=(2*radius/Math.min(img.naturalWidth,img.naturalHeight))*(disc.zoom??100)/100;
    const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
    g.save();
    g.rotate((disc.angle||0)*Math.PI/180);
    g.drawImage(img,-w/2+(disc.offsetX||0)*(w/2-radius)/100,-h/2+(disc.offsetY||0)*(h/2-radius)/100,w,h);
    g.restore();
  }
  if(finish==="Artwork"&&art)print(art as HTMLImageElement,490);
  if(finish==="Generated"){
    const gradient=g.createRadialGradient(-185,-240,0,0,0,490);
    gradient.addColorStop(0,colour);gradient.addColorStop(1,"#121018");circle(489,gradient);
    const lobes=3+Math.floor(rand()*15),cycles=2+Math.floor(rand()*6),phase=rand()*tau;
    g.strokeStyle=ink;g.lineWidth=1.4;
    for(let ring=0;ring<68;ring++){
      g.beginPath();
      for(let index=0;index<=960;index++){
        const a=tau*index/960,angle=a+ring*.004;
        const r=257+ring*1.3+Math.cos(a*lobes+phase)*69+Math.sin(a*cycles+ring*.048)*43;
        g.lineTo(Math.cos(angle)*r,Math.sin(angle)*r);
      }
      g.globalAlpha=.27+ring/160;g.stroke();
    }
    g.fillStyle=ink;g.globalAlpha=.83;
    for(let i=0;i<240;i++){
      g.rotate(tau/240);
      if(rand()>.3)g.fillRect(-1,460,2,rand()*18);
    }
    g.globalAlpha=1;
  }
  if(finish==="Silver"&&art){
    g.save();circle(232);g.clip();
    print(art as HTMLImageElement,232);g.restore();
  }
  if(finish!=="Plain"){
    const sheen=g.createConicGradient(.2,0,0);
    ["#0000","#ffffff26","#0000","#0002","#fff2","#0000"].forEach((v,i)=>sheen.addColorStop(i/5,v));
    circle(488,sheen);
  }
  function text(value:string,bottom:boolean){
    if(!value)return;
    const chars=Array.from(value.toUpperCase().slice(0,76));
    const step=Math.min(.084,2.5/chars.length);
    g.font="bold "+Math.min(34,step*490)+"px Consolas, monospace";
    g.fillStyle=ink;g.textAlign="center";g.textBaseline="middle";
    g.shadowColor="#000a";g.shadowBlur=4;
    chars.forEach((c,i)=>{
      g.save();g.rotate((i-(chars.length-1)/2)*step*(bottom?-1:1));g.fillText(c,0,bottom?431:-431);g.restore();
    });
    g.shadowBlur=0;
  }
  if(disc.lettering){text(disc.title,false);text(disc.artist,true)}
  circle(152,undefined,"#ffffff70",2);circle(147,"#19192180","#1c1d28",2);
  circle(132,silver);circle(123,"#10101bd9","#fff8",2);circle(102,"#bbbcc44d","#eee9",1);
  circle(72,silver,"#080808",2);circle(64,"#333","#fff9",2);
  g.globalCompositeOperation="destination-out";circle(61,"black");
  g.restore();
  if(finish==="Generated"&&disc.palette==="Monochrome"){
    // Desaturate even the metallic hub and rim without flattening alpha.
    g.save();
    g.resetTransform();
    g.globalCompositeOperation="copy";
    g.filter="grayscale(100%)";
    g.drawImage(canvas,0,0);
    g.restore();
  }
}
