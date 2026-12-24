export const palettes={
  Monochrome:["#171717","#eeeeee"],
  Paper:["#eee6cd","#28241d"],
  Cobalt:["#11216a","#aedcff"],
  Forest:["#12352b","#bce4a3"],
  Rust:["#3e1e1c","#ff9d6e"],
  Violet:["#291e44","#dcbcff"],
  Pink:["#491830","#ffc1d7"],
  "Black & red":["#120e10","#ff5761"]
} as const;
export const paletteNames=["Automatic",...Object.keys(palettes),"Custom"];
export function palette(value?:string):readonly [string,string]|undefined{
  if(!value)return;
  if(Object.hasOwn(palettes,value))return palettes[value as keyof typeof palettes];
  const parts=value.split(",");
  if(parts.length===2&&parts.every(v=>/^#[0-9a-f]{6}$/i.test(v)))return [parts[0]!,parts[1]!];
}
