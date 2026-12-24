export const THEMES = [
  { id: "soryphase", label: "Soryphase", accent: "#c9b3ff", background: "#0e0e11" },
  { id: "graphite", label: "Graphite", accent: "#a33a3a", background: "#0b0b0c" },
  { id: "slate", label: "Slate", accent: "#517baf", background: "#0b1018" },
  { id: "plum", label: "Plum", accent: "#986bb0", background: "#120e17" },
  { id: "classic98", label: "Windows 98", accent: "#000080", background: "#c0c0c0" },
  { id: "classic98dark", label: "Windows 98 Dark", accent: "#94beec", background: "#17191c" },
  { id: "xp", label: "Windows XP", accent: "#1753ba", background: "#ece9d8" },
  { id: "aero", label: "Windows 7", accent: "#12588b", background: "#e8f3fc" },
  { id: "grunge", label: "Grunge", accent: "#ffbf6a", background: "#1b1916" },
  { id: "horror", label: "Horror", accent: "#ff7771", background: "#100b0d" },
  { id: "terminal", label: "Green Terminal", accent: "#9affb2", background: "#05110c" },
  { id: "paper", label: "Paper", accent: "#9c3421", background: "#faf6eb" },
  { id: "oxide", label: "Stereo", accent: "#ffac56", background: "#161719" },
  { id: "olive", label: "Olive", accent: "#778345", background: "#10120d" },
];
import {compileSkin} from "./skin.ts";

const palettes=[
  ["Windows 95","#008080","#000080"],["Windows 2000","#bec9d3","#153b75"],["Classic Mac","#dedede","#3d4365"],
  ["DOS","#000080","#ffff60"],["Gothic","#17101b","#c898d9"],["Black Metal","#080808","#efefef"],
  ["Rust","#231915","#ff946b"],["Photocopy","#f2f2ec","#242424"],["VHS","#141128","#ff99ca"],
  ["Concrete","#313438","#e1e2d7"],["Blueprint","#102c52","#9fd4ff"],["Newspaper","#f3eddf","#71251b"],
  ["Y2K","#25203f","#b6f4ff"],["Chrome","#262b34","#d9e0f1"],["Glass","#112030","#8de4ff"],
  ["OLED Black","#000000","#fafafa"],["High Contrast","#040404","#ffff00"],["Monochrome","#171717","#ececec"],
  ["Dark Red","#17090d","#ff6b74"],["Pastel","#f5edf9","#705390"],["Pixel","#162133","#8af6bb"],
  ["Brutalist","#faf9f6","#172fea"],["Sketchbook","#faf4dd","#27518c"]
] as const;
export const extra=palettes.map(([label,background,accent])=>({label,background,accent,id:label.toLowerCase().replaceAll(" ","-")}));
THEMES.push(...extra);
export const players=["Default","Vinyl","Cassette","CD","Windows 98","Windows XP","2000s","CRT","Horror","Industrial","Studio","Minimal","Lyrics","Ambient","Oscilloscope","Spectrogram","Polaroid","Windows 98 Dark","Poster"];
export const fonts=["Default","Segoe UI","Tahoma","Arial","Consolas","Courier New","Georgia","Impact","Trebuchet MS"];
export const textures=["None","Grain","Scratches","Paper","Metal","Scanlines","Grid"];
export const defaults={
  panel:"",ink:"",line:"",hover:"",wave:"",waveDim:"",font:"Default",texture:"None",wall:"",gradient:"",
  radius:-1,weight:0,spacing:0,size:13,shadow:0,border:1,bevel:false,blur:0,opacity:100,motion:100,
  waveWidth:2,waveShape:"Bars",density:"Default",
  player:"Default",coverSize:100,side:"Left",rotate:0,spin:18,metadata:true,clock:false,artOnly:false,
  lyricFont:"Default",lyricSize:100,lyricMotion:true,visual:"Auto",sensitivity:100,autoColour:false,progress:"Waveform",
  backdrop:"",random:"Off",playerColour:"",lyricSide:"Right"
};
export type Design=typeof defaults;
export type Skin={name:string;css:string;base:string;accent:string;background:string;design:Design};
export const blank:Skin={name:"",css:"",base:"soryphase",accent:"",background:"",design:defaults};
export const choices:Partial<Record<keyof Design,string[]>>={font:fonts,texture:textures,player:players,lyricFont:fonts,side:["Left","Right"],lyricSide:["Left","Right"],density:["Default","Compact","Comfortable","Spacious"],waveShape:["Bars","Line","Dots","Blocks"],visual:["Auto","Off","Spectrum","Oscilloscope","Spectrogram","Meters"],random:["Off","Song","Album"],progress:["Waveform","Line","Blocks"]};
export const ranges:Partial<Record<keyof Design,[number,number]>>={radius:[-1,24],weight:[0,900],spacing:[-1,3],size:[11,18],shadow:[0,20],border:[0,3],blur:[0,24],opacity:[30,100],motion:[0,200],waveWidth:[1,8],coverSize:[40,110],rotate:[-180,180],spin:[0,80],lyricSize:[70,155],sensitivity:[10,250]};
const hex=(value:unknown)=>typeof value==="string"&&(!value||/^#[a-f0-9]{6}$/i.test(value));
export function parseSkin(data:unknown):Skin{
  if(!data||typeof data!=="object")throw Error("Expected a skin file.");
  const item=data as Partial<Skin>;
  if(typeof item.name!=="string"||item.name.length>48||!THEMES.some(t=>t.id===item.base)||!hex(item.background)||!hex(item.accent)||typeof item.css!=="string")throw Error("Invalid name, base or colours.");
  if(item.css.trim())compileSkin(item.css);
  const design={...defaults};
  for(const [key,value] of Object.entries(item.design??{})){
    const k=key as keyof Design, options=choices[k],range=ranges[k];
    if(!Object.hasOwn(defaults,k)||typeof value!==typeof defaults[k])throw Error("Unknown skin setting "+key);
    const valid=options?options.includes(String(value)):range?Number.isInteger(value)&&Number(value)>=range[0]&&Number(value)<=range[1]:
      k==="wall"||k==="backdrop"?value===""||typeof value==="string"&&value.length<=4000000&&/^data:(image\/(png|jpeg|webp)|video\/(mp4|webm));base64,[A-Za-z0-9+/]+=*$/.test(value)&&!(k==="wall"&&value.startsWith("data:video")):
      typeof value==="boolean"||hex(value);
    if(!valid)throw Error("Invalid skin setting "+key);
    Object.assign(design,{[k]:value});
  }
  return {name:item.name,css:item.css,base:item.base!,background:item.background!,accent:item.accent!,design};
}
export function pack(skin:Skin){
  return JSON.stringify({format:"soryskin",version:1,skin:parseSkin(skin)},null,2);
}
export function unpack(raw:string){
  if(raw.length>8500000)throw Error("Skin exceeds 8.5 MB.");
  const data=JSON.parse(raw);
  if(data?.format!=="soryskin"||data.version!==1||!data.skin?.design)throw Error("Unsupported .soryskin version.");
  return parseSkin(data.skin);
}
export function savedSkins(raw:string):Skin[]{
  try{return (JSON.parse(raw) as unknown[]).flatMap(item=>{try{return [parseSkin(item)]}catch{return []}})}catch{return []}
}
export function current(settings:Record<string,string>):Skin{
  let design=defaults;
  try{design=parseSkin({...blank,design:JSON.parse(settings["ui.design"]||"{}")}).design}catch{/* recover bad settings */}
  return {name:settings["ui.skinName"]||"",css:settings["ui.skinCss"]||"",base:settings["ui.theme"]||blank.base,accent:settings["ui.accent"]||"",background:settings["ui.background"]||"",design};
}
export function choosePlayer(d:Design,song:string,album:string|null){
  if(d.random==="Off")return d.player;
  let hash=0;
  for(const c of (d.random==="Album"&&album)||song)hash=(Math.imul(hash,31)+c.charCodeAt(0))>>>0;
  return players[hash%players.length]!;
}

export function isLightColour(hex: string) {
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
    const channel = parseInt(hex.slice(1 + 2 * index, 3 + 2 * index), 16) / 255;
    return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0) > 0.179;
}


