import {Slider} from "./Slider";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { api, errText, type FileRow } from "../api";
import { matchGains } from "../comparison";
import { fmtDuration, fmtFormat } from "../format";
import { useStore } from "../store";
import { Modal } from "../ui";

const st = useStore.getState;

export function CompareAudio({ files, onClose }: { files: FileRow[]; onClose: () => void }) {
  const [pair, setPair] = useState<[string, string]>(() => [files[0]!.id, files[1]!.id]);
  const a = files.find(file => file.id === pair[0]);
  const b = files.find(file => file.id === pair[1]);
  useEffect(() => { st().set({ playing: false }); }, []);
  return <Modal title="Compare versions" width={650} onClose={onClose}
    footer={<>
      <span className="mr-auto text-dim">Listening only · original files stay unchanged</span>
      <button className="btn" onClick={onClose}>Done</button>
    </>}>
    <div className="space-y-4 p-4">
      {files.length > 2 && <div className="grid grid-cols-2 gap-3">{pair.map((id, side) =>
        <select key={side} className="field min-w-0" aria-label={side ? "Version B" : "Version A"} value={id}
          onChange={event => setPair(side ? [pair[0], event.target.value] : [event.target.value, pair[1]])}>
          {files.map(file => <option key={file.id} value={file.id} disabled={file.id === pair[1 - side]}>{file.filename}</option>)}
        </select>)}</div>}
      {a && b ? <ListeningPair key={JSON.stringify([a.id, a.hash, b.id, b.hash])} files={[a, b]} /> :
        <p role="alert">A file is no longer available. Reopen the comparison after rescanning its folder.</p>}
    </div>
  </Modal>;
}

function ListeningPair({ files }: { files: [FileRow, FileRow] }) {
  const [matched, setMatched] = useState(false);
  const [volume, setVolume] = useState(() => {
    const value = Number(localStorage.getItem("vestige.volume") ?? "0.9");
    return value >= 0 && value <= 1 ? value : 0.9;
  });
  const audio = useRef<(HTMLAudioElement | null)[]>([]);
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [linked, setLinked] = useState(true);
  const [measuring, setMeasuring] = useState(false);
  const [error, setError] = useState("");
  const gains = matchGains(files[0].lufs, files[1].lufs);
  const applyGain = (side: number) => volume * (matched && gains ? gains[side]! : 1);
  const duration = (files[active]?.duration_ms ?? 0) / 1000;
  useEffect(() => {
    const elements = audio.current.slice();
    return () => elements.forEach(el => el?.pause());
  }, []);
  useEffect(() => {
    audio.current.forEach((el, i) => { if (el) el.volume = applyGain(i); });
  }, [volume, matched, files[0].lufs, files[1].lufs]);
  async function measure() {
    setMeasuring(true);
    setError("");
    try {
      await api.measureLoudness(files.map(f => f.id));
      await st().refresh();
      const levels = files.map(f => st().files.find(row => row.id === f.id)?.lufs ?? null);
      if (!matchGains(levels[0]!, levels[1]!)) throw new Error("Both files need measurable audio for matching.");
      setMatched(true);
    } catch (e) { setError(errText(e)); }
    finally { setMeasuring(false); }
  }
  function listen(side: number) {
    const el = audio.current[side];
    if (!el) return;
    if (!el.paused) { el.pause(); return; }
    setError("");
    const other = audio.current[1 - side];
    other?.pause();
    if (linked && active !== side && other) el.currentTime = other.currentTime < el.duration ? other.currentTime : 0;
    if (el.ended) el.currentTime = 0;
    el.volume = applyGain(side);
    setActive(side);
    setTime(el.currentTime);
    void el.play().catch(e => {
      if (e.name !== "AbortError") setError("This file couldn’t play. Check the format and rescan its folder.");
    });
  }
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3">
      {files.map((file, side) => {
        const letter = side ? "B" : "A";
        const current = active === side && playing;
        return <div key={file.id} className={`min-w-0 rounded-lg border p-3 ${current ? "border-accent bg-accent-soft" : "border-line bg-bg"}`}>
          <audio ref={el => { audio.current[side] = el; }} src={convertFileSrc(file.path)} preload="metadata"
            onPlaying={() => setPlaying(true)}
            onPause={() => { if (audio.current.every(el => !el || el.paused)) setPlaying(false); }}
            onTimeUpdate={e => { if (active === side) setTime(e.currentTarget.currentTime); }} />
          <div className="mb-3 flex items-center justify-between">
            <span className="text-2xl font-medium">{letter}</span>
            <span className="num text-dim">{file.preferred ? "Preferred" : file.version_label}</span>
          </div>
          <div className="mb-3 space-y-1">
            <p className="truncate" title={file.filename}>{file.filename}</p>
            <div className="num text-dim">{fmtFormat(file)} · {fmtDuration(file.duration_ms)}</div>
            <div className="num" title="LUFS measures overall loudness. dBTP includes estimated peaks between samples.">{file.lufs == null ? "Not measured" : `${file.lufs.toFixed(1)} LUFS · ${file.true_peak_db?.toFixed(1) ?? "—"} dBTP`}</div>
          </div>
          <div className="flex gap-2">
            <button className="btn flex-1 justify-center" onClick={() => listen(side)}>{current ? "Pause" : "Play"} {letter}</button>
          </div>
        </div>;
      })}
    </div>
    <div className="flex items-center gap-3">
      <span className="num">{active ? "B" : "A"} · {fmtDuration(time * 1000)}</span>
      <Slider className="min-w-0 flex-1 accent-accent" min={0} max={duration} step={0.01} disabled={!duration}
        value={time} aria-label="Comparison position" onChange={e => {
          const seconds = Number(e.target.value);
          if (audio.current[active]) audio.current[active]!.currentTime = seconds;
          setTime(seconds);
        }} />
      <span className="num">{fmtDuration(duration * 1000)}</span>
      <Slider aria-label="Comparison volume" min={0} max={1} step={0.01} className="w-20 accent-accent"
        value={volume} onChange={e => setVolume(Number(e.target.value))} />
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2"><input type="checkbox" checked={linked} onChange={e => setLinked(e.target.checked)} />Sync position</label>
      {gains ? <label className="flex items-center gap-2"><input type="checkbox" checked={matched} onChange={e => setMatched(e.target.checked)} />Match loudness</label>
        : <button className="btn" disabled={measuring} onClick={() => void measure()}>{measuring ? "Measuring…" : "Measure & match loudness"}</button>}
    </div>
    {gains && <p className="num text-dim">B relative to A · {(files[1].lufs! - files[0].lufs!).toFixed(1)} LU · {(((files[1].duration_ms ?? 0) - (files[0].duration_ms ?? 0)) / 1000).toFixed(2)} s</p>}
    <p className="text-dim">{gains && matched ? "Matching only reduces playback volume." : "Use FFmpeg to match listening levels without changing either file."}</p>
    {error && <p role="alert" className="break-words text-warn">{error}</p>}
  </div>;
}
