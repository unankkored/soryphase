import {HeadphonesIcon, InfoIcon, WaveformIcon, ArrowsClockwiseIcon} from "@phosphor-icons/react";
import {Ico} from "../icons";
import {median, measured} from "../trackStats";
import {useEffect,useRef,useState,useId,useMemo} from "react";
import {convertFileSrc} from "@tauri-apps/api/core";
import {invoke} from "@tauri-apps/api/core";
import {type FileRow} from "../api";
import {useStore} from "../store";
import {Modal} from "../ui";
import {fmtDuration} from "../format";
type Report={sample_peak_db:number|null;range:number|null;momentary:number[];bands:number[];peaks:number[];spectrum:number[][];seconds:number;rms_db:number|null;correlation:number|null;loudness:{lufs:number;true_peak_db:number}};
const ranges=["20–60 Hz","60–250 Hz","250–500 Hz","0.5–2 kHz","2–4 kHz","4–6 kHz","6–20 kHz"];
const names=["Sub","Bass","Low mids","Mids","Presence","Upper","Air"];
const db=(v:number|null)=>v==null?"—":v<=-199?"−∞":v.toFixed(1);
const reports=new Map<string,Report>();
const active=new Map<string,Promise<Report>>();
function analyse(file:FileRow){
  const key=file.id+":"+file.hash+":"+file.mtime;
  const running=active.get(key);
  if(running)return running;
  const promise=invoke<Report>("master_report",{fileId:file.id}).then(report=>{
    reports.set(key,report);
    if(reports.size>8)reports.delete(reports.keys().next().value!);
    void useStore.getState().refresh();
    return report;
  }).finally(()=>active.delete(key));
  active.set(key,promise);
  return promise;
}
const explanations=[
  "Average perceived loudness over the whole track. −10 LUFS is louder than −14 LUFS. Match playback levels before comparing mixes.",
  "Loudness range in loudness units. A larger range means bigger differences between quiet and loud passages. Short clips can give unreliable readings.",
  "An estimate of the highest level between samples. At 0 dBTP or higher, listen for distortion after encoding.",
  "Highest decoded sample relative to digital full scale. True peak can be higher even if no individual sample reaches 0 dBFS.",
  "Root mean square level of the stereo signal. This measures average signal strength without the hearing-based weighting used for LUFS.",
  "How similarly left and right move. +1 means aligned, near zero means little correlation, and negative values can signal cancellation in mono."
];
const bandHints=[
  "Deep rumble and the lowest notes of a sub bass. Check on speakers that reproduce these frequencies.",
  "Bass notes and the body of the kick. Listen for the two masking each other.",
  "Warmth and body. A buildup can make a busy mix sound muddy.",
  "The core of many voices and instruments. Check whether melodies remain clear.",
  "Speech clarity and attack. Listen for fatigue at higher levels.",
  "Edge and definition. Check sharp consonants and percussion.",
  "Cymbals, breath and brightness. Check for hiss or harsh sibilance."
];
function Hint({label,help,children}:{label:string;help:string;children:React.ReactNode}){
  const id=useId();
  return <button type="button" className="measure-tip" aria-label={label} onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();e.currentTarget.blur();}}} aria-describedby={id}>
    {children}<span role="tooltip" id={id}>{help}</span>
  </button>;
}
function Reference({file,lufs}:{file:FileRow;lufs:number}){
  const files=useStore(s=>s.files);
  const values=useMemo(()=>files.filter(f=>f.kind==="audio"&&!f.missing&&f.track_id!==file.track_id&&(!file.hash||f.hash!==file.hash))
    .map(f=>f.lufs).filter(measured),[files,file.track_id,file.hash]);
  const mid=median(values);
  if(mid===null||values.length<3||!measured(lufs))return null;
  const delta=lufs-mid;
  return <p className="text-dim">{Math.abs(delta)<.1?"Matches":Math.abs(delta).toFixed(1)+" LU "+(delta>0?"above":"below")} your median of {mid.toFixed(1)} LUFS across {values.length} other measured files.</p>;
}
function Plot({data,seek,position}:{data:Report;seek:(fraction:number)=>void;position:number}){
  const ref=useRef<HTMLCanvasElement>(null);
  const [hover,point]=useState("");
  useEffect(()=>{
    const el=ref.current!;
    const ctx=el.getContext("2d")!;
    const height=96;
    const palette=Array.from({length:256},(_,i)=>`hsl(${255-i*.86} 68% ${4+Math.pow(i/255,1.6)*82}%)`);
    data.spectrum.forEach((frame,x)=>{
      frame.forEach((level,y)=>{ctx.fillStyle=palette[level]!;ctx.fillRect(x,height-y-1,1,1);});
      const h=Math.max(.25,Math.min(1,data.peaks[x]!)*14);
      ctx.fillStyle=getComputedStyle(el).getPropertyValue("--color-accent");
      ctx.fillRect(x,115-h,1,h*2);
    });
  },[data]);
  return <>
    <div className="flex items-center justify-between"><Hint label="Reading the spectrogram and waveform" help="Time runs left to right. Bass is low on the plot, treble is high. Brighter areas are stronger. The waveform below shows peaks and the line tracks loudness in 400 ms windows."><span className="label">Spectrogram &amp; waveform</span><InfoIcon size={14}/></Hint><span className="num">{hover||"Quiet → loud · −90 to 0 dB"}</span></div>
    <div className="flex gap-2">
      <div className="num flex flex-col justify-between text-right text-dim" style={{height:"calc(var(--plot-height) * 96 / 132)"}}>{["20k","2k","200","20 Hz"].map(v=><span key={v}>{v}</span>)}</div>
      <div className="relative min-w-0 flex-1"><canvas onClick={e=>seek((e.clientX-e.currentTarget.getBoundingClientRect().left)/e.currentTarget.clientWidth)} title="Click to audition" aria-label="Master spectrogram" className="block w-full" style={{height:"var(--plot-height)",cursor:"crosshair"}} width={data.peaks.length} height={132} ref={ref}
       onMouseLeave={()=>point("")} onMouseMove={e=>{
         const b=e.currentTarget.getBoundingClientRect(),x=(e.clientX-b.left)/b.width,y=(e.clientY-b.top)/b.height*132;
         point(fmtDuration(x*data.seconds*1000)+(y<96?" · "+Math.round(20000*Math.pow(.001,y/96))+" Hz":""));
       }}/>
       {data.momentary.length>0&&<svg viewBox="0 0 1000 60" preserveAspectRatio="none" role="img" aria-label="Momentary loudness history" className="w-full cursor-crosshair bg-raised" style={{height:"var(--trace-height)"}} onClick={e=>seek((e.clientX-e.currentTarget.getBoundingClientRect().left)/e.currentTarget.clientWidth)}>
         <path fill="none" stroke="var(--color-accent)" strokeWidth="2" d={data.momentary.map((v,i)=>(i?"L":"M")+i*1000/Math.max(1,data.momentary.length-1)+" "+Math.min(60,Math.max(0,-v))).join(" ")}/>
         <text x="10" y="51" fontSize="18" fill="currentColor">Momentary · 0 to −60 LUFS</text>
       </svg>}
       <div className="pointer-events-none absolute top-0 w-px bg-white" style={{height:data.momentary.length?"calc(var(--plot-height) + var(--trace-height))":"var(--plot-height)",left:Math.min(100,100*position/data.seconds)+"%"}}/>
       <div className="num flex justify-between text-dim">{[0,.25,.5,.75,1].map(x=><span key={x}>{fmtDuration(data.seconds*1000*x)}</span>)}</div></div>
    </div>
  </>;
}
export function MasterAnalysis({file}:{file:FileRow}){
  const preview=useRef<HTMLAudioElement>(null);
  const [position,setPosition]=useState(0);
  function seek(fraction:number){
    const audio=preview.current;
    if(!audio||!report)return;
    audio.currentTime=report.seconds*fraction;
    setPosition(audio.currentTime);
    void audio.play().catch(e=>fail(String(e)));
  }
  const [show,open]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState("");
  const report=reports.get(file.id+":"+file.hash+":"+file.mtime);
  function run(){
    setBusy(true);fail("");
    void analyse(file).catch(e=>fail(String(e))).finally(()=>setBusy(false));
  }
  const loud=report?.loudness;
  return <>
    <button className="btn" title={file.missing?"Locate the missing file first":"Inspect loudness, stereo correlation, peaks and frequency energy"} disabled={file.missing} onClick={()=>{setPosition(0);open(true);if(!report)run();}}><Ico icon={WaveformIcon}/>Master analysis</button>
    {show&&<Modal title={"Master analysis · "+file.filename} width={940} onClose={()=>open(false)} footer={<>
      <span className="mr-auto text-dim">Read only · Original audio is unchanged</span>
      <button className="btn" disabled={busy} onClick={run}><Ico icon={ArrowsClockwiseIcon}/>Measure again</button><button className="btn" onClick={()=>open(false)}>Close</button></>}>
      <div className="master-report space-y-3 p-4">
        {busy&&<p role="status">Measuring the full recording… You can close this window.</p>}
        {error&&<p role="alert" className="text-warn">{error}</p>}
        {report&&loud&&<>
          <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1"><strong className="block truncate text-lg">{file.final_title||file.title||file.filename}</strong>
          <p className="text-dim">{[file.artist||file.tag_artist,file.version_label,file.bpm&&file.bpm+" BPM",file.key,file.codec,file.sample_rate&&file.sample_rate+" Hz",file.bit_depth&&file.bit_depth+" bit",fmtDuration(report.seconds*1000)].filter(Boolean).join(" · ")}</p></div>
          <audio controls className="h-9" ref={preview} src={convertFileSrc(file.path)} onPlay={()=>useStore.getState().set({playing:false})} onTimeUpdate={e=>setPosition(e.currentTarget.currentTime)}/>
          </div>
          <div className="master-metrics grid grid-cols-3 gap-2 md:grid-cols-6">
            {[["Integrated",db(loud.lufs)+" LUFS"],["Range",db(report.range)+" LU"],["True peak",db(loud.true_peak_db)+" dBTP"],["Sample peak",db(report.sample_peak_db??file.peak_db)+" dBFS"],["RMS · stereo",db(report.rms_db)+" dBFS"],["Correlation",file.channels===1?"Mono":report.correlation?.toFixed(2)??"—"]].map(([name,value],i)=>
              <Hint key={name} label={name+" "+value} help={explanations[i]!}><span>{name}<InfoIcon size={13}/></span><strong className="num">{value}</strong></Hint>)}
          </div>
          <Reference file={file} lufs={loud.lufs}/>
          {loud.true_peak_db>=0&&<p className="text-warn">True peak reaches full scale. Listen for distortion and check headroom before encoding.</p>}
          {(report.correlation??0)<0&&<p className="text-warn">Negative correlation. Check for cancellation in mono.</p>}
          <div className="grid gap-5 md:grid-cols-[2fr_1fr]">
            <section className="min-w-0 space-y-2"><Plot data={report} seek={seek} position={position}/></section>
            <section className="energy-share"><Hint label="About frequency energy" help="Each bar estimates the share of signal power in this band across both channels. Bass often carries more power. There is no ideal shape for every song."><span className="label">Energy share · 20 Hz–20 kHz</span><InfoIcon size={14}/></Hint>
            {report.bands.map((value,i)=><Hint key={i} label={names[i]+" "+ranges[i]+" "+value.toFixed(1)+"%"} help={bandHints[i]!}><span className="flex items-center gap-2"><strong>{names[i]}</strong><span className="num text-dim">{ranges[i]}</span><span className="num ml-auto">{value.toFixed(1)}%</span></span>
              <span className="mt-1 block h-1 rounded bg-raised"><span className="block h-full rounded bg-accent" style={{width:value+"%"}}/></span></Hint>)}</section>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {report.momentary.length>0&&<button className="btn" onClick={()=>seek(Math.max(0,report.momentary.indexOf(Math.max(...report.momentary))/report.momentary.length-1/report.seconds))}><Ico icon={HeadphonesIcon}/>Hear loudest moment</button>}
            <button className="btn" onClick={()=>seek(Math.max(0,report.peaks.indexOf(Math.max(...report.peaks))/report.peaks.length-1/report.seconds))}><Ico icon={HeadphonesIcon}/>Hear highest peak</button>
            <span className="num text-dim">{fmtDuration(position*1000)} · Click either graph to listen</span>
          </div>
          <details><summary className="cursor-pointer">How to read these measurements</summary>
            <p className="mt-2">Integrated LUFS measures perceived loudness over the song. Range describes variation in short-term loudness and is less meaningful for short clips. The momentary trace uses 400 ms windows and retains the maximum when grouped. Peak jumps start about a second early. Sample peak is the highest decoded sample. True peak estimates peaks between samples. RMS measures average signal power. Stereo correlation runs from −1 (opposite) to +1 (identical).</p>
            <p className="mt-2 text-dim">The plots, RMS and correlation use a 48 kHz stereo decode. The spectrum uses 4096-sample Hann windows. Each colour shows the strongest energy in a time and frequency cell. Band percentages estimate power across both channels. Silence has no frequency share.</p></details>
        </>}
      </div>
    </Modal>}
  </>;
}
