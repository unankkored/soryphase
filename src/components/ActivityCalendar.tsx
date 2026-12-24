import { useEffect, useMemo, useState } from "react";
import { activityByDay, monthlyStats, activityDays, metrics, type EventItem, type Metric } from "../activity";
import { openRelease, openUploads, openVideos } from "../actions";
import { packsKey, readList, type Pack } from "../studio";
import { api, type ReleaseSummary } from "../api";
import { useStore } from "../store";
import { uploadActivity } from "../uploadActivity";
import { Modal } from "../ui";

const descriptions: Record<Metric, string> = {
  worked: "Changed FLP contents after indexing, once per project and modification day.",
  renders: "New watched audio and changed audio contents, once per file per day. Copies can count.",
  listening: "Player starts, ignoring repeats of the same file within 30 seconds.",
  videos: "Saved video exports by completion date.",
  sends: "Songs in recipient packs you marked sent, counted on the entered date.",
  finished: "Status changed to Final, once per song per day.",
  creative: "Combined creation, project edits, exports, finishes, videos, sends, uploads and live releases.",
  songs: "First audio import per song in the current library. Grouped versions count once.",
  made: "Only songs with a Made on date in track details. File dates are never used here.",
  audio: "Each indexed audio file on the day it was first imported, including alternate versions.",
  projects: "Production project files on the day you added them to this library.",
  uploads: "Videos accepted by YouTube through this app. Drafts and failed uploads are excluded.",
  live: "Release dates for releases you’ve marked live.",
};
const dateLabel = (day: string) => new Date(day + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

export function ActivityCalendar({ today, releases, openFile }: {
  today: string; releases: ReleaseSummary[]; openFile: (id: string) => void;
}) {
  const settings = useStore(s => s.settings);
  const files = useStore(s => s.files);
  const st = useStore.getState;
  const metric = Object.hasOwn(metrics, settings["home.metric"] ?? "") ? settings["home.metric"] as Metric : "songs";
  const range = [30, 90, 180, 365].includes(Number(settings["home.range"])) ? Number(settings["home.range"]) : 365;
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState("");
  const days = useMemo(() => activityDays(today, range, offset), [today, range, offset]);
  const [records,setRecords]=useState<[string,string,string,string][]>([]);
  const [recap,setRecap]=useState(false);
  useEffect(()=>{
    let active=true;
    api.studioActivity().then(rows=>{if(active)setRecords(rows);}).catch(st().fail);
    return ()=>{active=false;};
  },[files]);
  const getHistory = (key:Metric) => activityByDay(key,files,releases,uploadActivity(settings),records,settings,readList<Pack>(settings[packsKey]));
  const history = useMemo(()=>getHistory(metric),[files,metric,releases,settings,records]);
  const goal = Number(settings["home.goal"]||0);
  const counts = days.map(day => history.get(day)?.length ?? 0);
  const total = counts.reduce((a, b) => a + b, 0);
  const active = counts.filter(Boolean).length;
  const peak = Math.max(1, ...counts);
  const first = days[0]!;
  const start = (new Date(first + "T12:00").getDay() + 6) % 7;
  const columns = Math.ceil((start + range) / 7);
  const tone = (level: number) => level === 0 ? "var(--color-line)" :
    `color-mix(in srgb, var(--color-accent) ${20 + level * 20}%, var(--color-panel))`;
  const grid = { gridTemplateColumns: `repeat(${columns}, minmax(0,1fr))` };
  const open = (item: EventItem) => {
    setSelected("");
    if(item.video) openVideos(null,item.video);
    if(item.contact) st().setView("collaborators");
    if (item.fileId) openFile(item.fileId);
    if (item.releaseId) openRelease(item.releaseId);
    if (item.upload) openUploads(item.upload.request.projectId, item.upload.request.exportPath);
  };
  return <section className="card min-w-0 p-4" aria-label="Activity history">
    <header className="mb-3 flex items-center gap-2">
      <h2 title={descriptions[metric]} className="mr-1 text-base font-semibold">Activity</h2>
      <select className="field min-w-0 w-auto" aria-label="Activity type" value={metric}
        onChange={e => st().saveSetting("home.metric", e.target.value)}>
        {Object.entries(metrics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <select className="field w-auto" aria-label="Activity range" value={range}
        onChange={e => { setOffset(0); st().saveSetting("home.range", e.target.value); }}>
        {[30, 90, 180, 365].map(value => <option key={value} value={value}>{value} days</option>)}
      </select>
      <button className="btn btn-ghost" onClick={()=>setRecap(true)}>Recap{goal>0?" · "+monthlyStats(getHistory("finished"),today).now+"/"+goal:""}</button>
      <div className="ml-auto flex items-center gap-1">
        <button className="btn px-2" aria-label="Earlier period" onClick={() => setOffset(offset + range)}>‹</button>
        <button className="btn btn-ghost" disabled={!offset} onClick={() => setOffset(0)}>Today</button>
        <button className="btn px-2" aria-label="Later period" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - range))}>›</button>
      </div>
    </header>
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-semibold" data-activity-total={total}>{metrics[metric]} · {total}</span>
      <span className="text-dim">· {active} active {active === 1 ? "day" : "days"}</span>
      <span className="num ml-auto text-dim">{dateLabel(first)} – {dateLabel(days.at(-1)!)}</span>
    </div>
    <div className="mt-2 flex gap-2">
      <div className="grid grid-rows-7 gap-[3px] pt-5 text-[10px] leading-[12px] text-dim">
        {["Mon","","Wed","","Fri","","Sun"].map((label,i) => <span key={i}>{label}</span>)}
      </div>
      <div className="min-w-0 flex-1">
        <div style={grid} className="grid h-5 gap-[3px] text-[11px] text-dim">
          {days.map((day, i) => {
            const column = Math.floor((i + start) / 7) + 1;
            if (day.slice(-2) !== "01" || (columns - column + 1) * 11 < 33) return null;
            return <span key={day} style={{ gridColumn: column, gridRow: 1 }}>{new Date(day + "T12:00").toLocaleDateString(undefined, { month: "short" })}</span>;
          })}
        </div>
        <div className="grid grid-rows-7 gap-[3px]" style={grid}>
          {days.map((day, i) => {
            const count = counts[i]!;
            const level = count ? 1 + Math.round(3 * Math.log(count) / Math.log(Math.max(2, peak))) : 0;
            const label = `${dateLabel(day)} · ${count} ${metrics[metric].toLowerCase()}`;
            return <button key={day} className="h-3 rounded-[2px] enabled:hover:ring-1 enabled:hover:ring-ink"
              data-activity-day={day} title={label} aria-label={label} disabled={!count}
              onClick={() => setSelected(day)} style={{ gridColumn: Math.floor((i + start) / 7) + 1, gridRow: ((i + start) % 7) + 1, background: tone(level) }} />;
          })}
        </div>
      </div>
    </div>
    <footer className="mt-3 flex items-center gap-3 text-xs text-dim">
      <p className="mr-auto">{descriptions[metric]} {active > 0 && "Select a day to open its entries."}</p>
      <div className="flex shrink-0 items-center gap-1">Less{[0,1,2,3,4].map(level =>
        <span key={level} className="size-3 rounded-[2px]" style={{ background: tone(level) }} />)}More</div>
    </footer>
    {recap && <Modal title="Monthly recap" width={690} onClose={()=>setRecap(false)}>
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-[2fr_1fr_1fr_1fr] text-dim"><span>Activity</span><span>This month</span><span>Last month</span><span>Change</span></div>
        {(Object.keys(metrics) as Metric[]).map(k=>{
          const stats=monthlyStats(getHistory(k),today);
          return <button key={k} title={descriptions[k]} className="grid w-full grid-cols-[2fr_1fr_1fr_1fr] border-t border-line pt-1 text-left hover:text-accent"
            onClick={()=>{st().saveSetting("home.metric",k);setOffset(0);setRecap(false);}}>
            <span>{metrics[k]}</span><span>{stats.now}</span><span>{stats.last}</span><span>{stats.now>stats.last?"+":""}{stats.now-stats.last}</span></button>;
        })}
        <label className="flex items-center gap-3">Monthly goal · songs finished
          <input type="number" min={0} max={9999} className="field w-24" value={goal} onChange={e=>st().saveSetting("home.goal",String(Math.min(9999,Math.max(0,Math.round(+e.target.value)))))}/>0 disables</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={settings["home.streaks"]==="on"} onChange={e=>st().saveSetting("home.streaks",e.target.checked?"on":"off")}/>Show streaks for {metrics[metric]}</label>
        {settings["home.streaks"]==="on" && <p className="text-accent">{monthlyStats(history,today).streak} days running · {monthlyStats(history,today).record} best · {monthlyStats(history,today).weeks} active weeks</p>}
        <label className="flex items-center gap-2"><input type="checkbox" checked={settings["home.retain"]==="on"} onChange={e=>st().saveSetting("home.retain",e.target.checked?"on":"off")}/>Keep listening, FLP edits, exports and finishes after removing files</label>
        <p className="text-xs text-dim">Turning this off clears those retained events for removed items. Imports and Made on dates follow the current library.</p>
      </div>
    </Modal>}
    {selected && <Modal title={`${metrics[metric]} · ${dateLabel(selected)}`} onClose={() => setSelected("")}>
      <div className="p-2">{history.get(selected)?.map((item, index) => <button key={index}
        className="flex w-full items-center justify-between gap-2 border-b border-line px-2 py-2 text-left hover:bg-hover"
        disabled={item.removed} onClick={() => open(item)}><span className="truncate">{item.title}</span><span className="text-dim">{item.removed?"History":"Open →"}</span></button>)}</div>
    </Modal>}
  </section>;
}
