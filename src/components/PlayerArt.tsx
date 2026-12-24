import {useEffect,useRef,useState,type ReactNode} from "react";

export function PlayerArt({look,spin,playing,children}:{look:string;spin:number;playing:boolean;children:ReactNode}){
  const rotation={animationDuration:60/Math.max(1,spin)+"s",animationPlayState:playing&&spin?"running":"paused"};
  return <span className="disc-holder" data-disc={look}>
    <span className="disc" style={rotation}><span>{children}</span></span>
    {look==="Vinyl"&&<i className="arm"/>}
    {look==="Cassette"&&<span className="tape"><i style={rotation}/><b/><i style={rotation}/></span>}
  </span>;
}
export function Clock(){
  const [now,set]=useState(()=>new Date());
  useEffect(()=>{const timer=setInterval(()=>set(new Date()),10000);return ()=>clearInterval(timer)},[]);
  return <time>{now.toLocaleDateString(undefined,{month:"short",day:"numeric"})} · {now.toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit"})}</time>;
}

// Capture a read-only stream, leaving the audio element and selected output device intact.
export function Signal({audio,mode,gain,id}:{audio:HTMLAudioElement;mode:string;gain:number;id:string}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const [error,setError]=useState(false);
  useEffect(()=>{
    const el=canvas.current!,g=el.getContext("2d")!;
    let ctx:AudioContext|undefined,stream:MediaStream|undefined,frame=0;
    function connect(){
      if(ctx||audio.readyState<2)return;
      try{
        stream=(audio as HTMLAudioElement&{captureStream():MediaStream}).captureStream();
        if(!stream.getAudioTracks().length){setError(true);return}
        const context=ctx=new AudioContext();
        const analyser=context.createAnalyser();
        analyser.fftSize=2048;analyser.smoothingTimeConstant=.68;
        context.createMediaStreamSource(stream).connect(analyser);
        void context.resume().catch(()=>setError(true));
        setError(false);
        const wave=new Float32Array(analyser.fftSize),bins=new Uint8Array(analyser.frequencyBinCount);
        const w=el.width,h=el.height,colour=getComputedStyle(el).color;
        let previous=0;
        function paint(t:number){
          frame=requestAnimationFrame(paint);
          if(t-previous<33||audio.paused)return;
          previous=t;analyser.getFloatTimeDomainData(wave);analyser.getByteFrequencyData(bins);
          const scale=gain/100;
          const band=(i:number)=>Math.min(1,bins[Math.min(bins.length-1,Math.round(Math.pow(bins.length,i)))]!/255*scale);
          g.fillStyle=colour;g.strokeStyle=colour;g.lineWidth=2;
          if(mode==="Spectrogram"){
            g.drawImage(el,-3,0);g.clearRect(w-3,0,3,h);
            for(let y=0;y<h;y+=2){
              const v=band(1-y/h);g.fillStyle="hsl("+(245-v*210)+" 90% "+v*65+"%)";g.fillRect(w-3,y,3,2)
            }
          }else{
            g.clearRect(0,0,w,h);
            if(mode==="Oscilloscope"){
              g.beginPath();for(let i=0;i<w;i++)g.lineTo(i,h/2-wave[i]!*h*.46*scale);g.stroke();
            }else if(mode==="Meters"){
              const peak=wave.reduce((m,x)=>Math.max(m,Math.abs(x)),0),rms=Math.sqrt(wave.reduce((s,x)=>s+x*x,0)/wave.length);
              g.font="18px monospace";
              [peak,rms].forEach((v,i)=>{
                const db=20*Math.log10(Math.max(1e-5,v));
                g.fillText((i?"RMS ":"PEAK ")+db.toFixed(1)+" dBFS",0,28+i*70);
                g.fillRect(0,38+i*70,w*Math.min(1,scale*Math.max(0,1+db/60)),14);
              });
            }else for(let i=0;i<80;i++){const value=band(i/80);g.fillRect(i*10,h*(1-value),7,value*h)}
          }
        }
        frame=requestAnimationFrame(paint);
      }catch{setError(true)}
    }
    connect();audio.addEventListener("playing",connect);
    return ()=>{cancelAnimationFrame(frame);audio.removeEventListener("playing",connect);stream?.getTracks().forEach(t=>t.stop());void ctx?.close()};
  },[audio,mode,gain,id]);
  return <div className="signal">{error&&<small>Live audio unavailable for this source.</small>}<canvas hidden={error} ref={canvas} aria-label={mode} width="800" height="144"/></div>
}
