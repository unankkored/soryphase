export function finishPixels(ctx:CanvasRenderingContext2D,grain:number,levels:number,pixel:number) {
  const {width:w,height:h}=ctx.canvas;
  if (pixel>1) {
    const mini=document.createElement("canvas");
    mini.width=Math.max(1, Math.round(300*w/Math.max(w,h)/pixel));
    mini.height=Math.max(1, Math.round(300*h/Math.max(w,h)/pixel));
    const down=mini.getContext("2d")!;
    down.drawImage(ctx.canvas,0,0,mini.width,mini.height);
    ctx.clearRect(0,0,w,h);
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(mini,0,0,w,h);
  }
  if (!grain && !levels) return;
  const frame=ctx.getImageData(0,0,w,h);
  const pixels=frame.data;
  let seed=901;
  for(let i=0;i<pixels.length;i+=4){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const noise=(seed/4294967296-0.5)*grain;
    for(let c=i;c<i+3;c++){
      const value=pixels[c]!;
      pixels[c]=(levels?Math.round(value*(levels-1)/255)*255/(levels-1):value)+noise;
    }
  }
  ctx.putImageData(frame,0,0);
}

export async function encodeCover(canvas:HTMLCanvasElement,format:string,quality:number,limit:number){
  const encode=async(q:number)=>{
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,format,q));
    if(!blob || blob.type!==format) throw Error("Could not encode that image format.");
    return blob;
  };
  const first=await encode(quality);
  if(first.size<=limit) return first;
  if(format!=="image/png"){
    let lo=0.1,hi=quality;
    let best=await encode(lo);
    if(best.size<=limit){
      for(let i=0;i<6;i++){
        const q=(lo+hi)/2;
        const next=await encode(q);
        if(next.size<=limit){lo=q;best=next;}else hi=q;
      }
      return best;
    }
  }
  throw Error("Too large for this limit. Reduce the dimensions or raise the limit.");
}
