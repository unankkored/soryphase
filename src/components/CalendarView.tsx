import {Ico} from "../icons";
import {PlusIcon as ActionPlus} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { Modal } from "../ui";
import { calendarKey, personalEvents, eventTypes, type PersonalEvent } from "../calendarEvents";
import { plural } from "../format";
import { openRelease, openUploads } from "../actions";
import { api, type ReleaseSummary } from "../api";
import { collaboratorsKey, localDay, readCollaborators } from "../collaborators";
import { useStore } from "../store";
import { uploadActivity } from "../uploadActivity";

const CATEGORIES = { personal:"My events", release: "Releases", import: "Library additions", youtube: "YouTube schedules", followUp: "Follow-ups" } as const;
type Category = keyof typeof CATEGORIES;
interface CalendarEvent { key: string; day: string; kind: Category; title: string; detail: string; open: () => void }

export function CalendarView() {
  const [day, setDay] = useState<string|undefined>(()=>useStore.getState().calendarDay);
  const [month, setMonth] = useState(()=>new Date((day||localDay()).slice(0,7)+"-01T12:00"));
  const [editing,setEditing]=useState<PersonalEvent>();
  useEffect(()=>{useStore.getState().set({calendarDay:undefined});},[]);
  const [releases, setReleases] = useState<ReleaseSummary[]>([]);
  const [error, setError] = useState("");
  const [kinds, setKinds] = useState<Category[]>(["personal","release", "import", "youtube", "followUp"]);
  const files = useStore((state) => state.files);
  const settings = useStore((state) => state.settings);
  const personal = useMemo(()=>personalEvents(settings[calendarKey]),[settings[calendarKey]]);
  const today = localDay();
  const prefix = localDay(month).slice(0, 7);
  const calendar = useMemo(() => {
    const events = new Map<string, CalendarEvent[]>();
    function add(event: CalendarEvent) {
      if (!kinds.includes(event.kind) || !event.day.startsWith(prefix + "-")) return;
      const group = events.get(event.day) ?? [];
      group.push(event);
      events.set(event.day, group);
    }
    for(const item of personal??[])add({
      key:"personal-"+item.id,day:item.date,kind:"personal",title:item.title,
      detail:[item.time||"All day",item.category].join(" · "),open:()=>setEditing(item)
    });
    releases.forEach((release) => {
      if (release.release_date) add({
        key: release.id, day: release.release_date, kind: "release", title: release.title,
        detail: [release.artist, release.distribution_status === "live" ? "Marked live" : "Planned release"].filter(Boolean).join(" · "),
        open: () => openRelease(release.id),
      });
    });
    uploadActivity(settings).forEach(({ request, state }) => {
      if (request.publishAt) add({ key: request.projectId + request.exportPath, day: localDay(new Date(request.publishAt)),
        kind: "youtube", title: request.title, detail: state === "accepted" ? "Schedule requested" : "Proposed upload schedule",
        open: () => openUploads(request.projectId, request.exportPath) });
    });
    readCollaborators(settings[collaboratorsKey]).forEach((entry) => {
      if (entry.followUp) add({ key: entry.id, day: entry.followUp, kind: "followUp", title: entry.name, detail: entry.stage,
        open: () => useStore.getState().setView("collaborators") });
    });
    files.forEach((file) => {
      if (file.missing) return;
      add({ key: file.id, day: localDay(new Date(file.imported_at)), kind: "import",
        title: file.title ?? file.filename, detail: file.ext.toUpperCase(), open: () => {
          const store = useStore.getState();
          store.set({ preset: "all", search: "", folder: null, artistFilter: null, statusFilter: null, inspectorOpen: true });
          store.select([file.id]);
          store.setView("library");
        } });
    });
    return events;
  }, [prefix, releases, files, settings, kinds, personal]);

  useEffect(() => {
    let current = true;
    void api.listReleases().then((result) => { if (current) setReleases(result); })
      .catch((failure) => { if (current) setError(String(failure)); });
    return () => { current = false; };
  }, []);

  function move(offset: number) {
    setMonth(new Date(month.getFullYear(), month.getMonth() + offset, 1));
    setDay(undefined);
  }

  function create(date:string){
    setEditing({id:crypto.randomUUID(),title:"",date,time:"",category:"Session",notes:""});
  }
  const offset = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const agenda = [...calendar.entries()].filter(([date]) => !day || date === day).sort(([a], [b]) => a.localeCompare(b));
  return <main className="studio-page schedule">
    <div className="mx-auto max-w-6xl space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
        <div><h1 className="text-xl font-semibold">Calendar</h1>
          <p className="text-dim">{plural(calendar.size,"active day")} · {plural(Array.from(calendar.values()).reduce((n,list)=>n+list.length,0),"event")} this month</p></div>
        <button className="btn" onClick={() => useStore.getState().setView("releases")}>Manage releases</button>
        <button className="btn btn-primary" disabled={!personal} onClick={()=>create(day||(today.startsWith(prefix)?today:prefix+"-01"))}><Ico icon={ActionPlus} size={14}/>New event</button>
      </header>
      {!personal&&<p role="alert" className="text-warn">Personal events could not be read. Restore a backup before adding events.</p>}
      {editing&&personal&&<EventEditor initial={editing} items={personal} close={()=>setEditing(undefined)}
        saved={(date)=>{
          setMonth(new Date(date.slice(0,7)+"-01T12:00"));
          setDay(date);
          setKinds(current=>current.includes("personal")?current:[...current,"personal"]);
          setEditing(undefined);
        }}/>}
      {error && <p className="text-warn" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" title="Previous month" aria-label="Previous month" onClick={() => move(-1)}>‹</button>
        <h2 className="min-w-32 text-center font-semibold">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
        <button className="btn" title="Next month" aria-label="Next month" onClick={() => move(1)}>›</button>
        <button className="btn" onClick={() => { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setDay(today); }}>Today</button>
        <div className="calendar-filters flex flex-wrap gap-1">
        {Object.entries(CATEGORIES).map(([key, label]) => <label key={key} className="event-filter" data-kind={key}>
          <input type="checkbox" checked={kinds.includes(key as Category)} onChange={(e) => setKinds(e.target.checked
            ? [...kinds, key as Category] : kinds.filter((kind) => kind !== key))} />{label}
        </label>)}
        </div>
      </div>
      <div className="month-split">
      <div className="grid grid-cols-7 gap-px border border-line bg-line" aria-label="Month calendar">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label) => <div key={label} className="bg-panel p-2 text-dim">{label}</div>)}
        {Array.from({ length: offset }, (_, i) => <div key={`empty-${i}`} className="bg-panel" />)}
        {Array.from({ length: days }, (_, index) => {
          const date = prefix + "-" + String(index + 1).padStart(2, "0");
          const events = calendar.get(date) ?? [];
          return <button key={date} aria-label={`${date}, ${events.length} events`} aria-pressed={day === date}
            aria-current={date === today ? "date" : undefined}
            className="calendar-day" title={[...events.slice(0,4).map(e=>e.title),"Double-click to add an event"].join("\n")}
            onDoubleClick={()=>{if(personal)create(date);}} onClick={() => setDay(day === date ? undefined : date)}>
            <span className={date === today ? "font-bold text-silver" : ""}>{index + 1}</span>
            {events.length > 0 && <span className="ml-2 text-dim">{events.length}</span>}
            <span className="day-markers" aria-hidden="true">{Array.from(new Set(events.map(e=>e.kind))).map(kind=><i key={kind} data-kind={kind}/>)}</span>
          </button>;
        })}
        {Array.from({length:(7-(offset+days)%7)%7},(_,i)=><div key={"tail-"+i} className="bg-panel" aria-hidden="true"/>)}
      </div>
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{day ? `Agenda · ${day}` : "Month agenda"}</h2>
          {day && <><button className="btn" disabled={!personal} onClick={()=>create(day)}>Add on this day</button>
          <button className="btn" onClick={() => setDay(undefined)}>Show whole month</button></>}
        </div>
        {agenda.length ? agenda.map(([date, events]) => <div className="border border-line bg-panel p-2" key={date}>
          <h3 className="px-1 text-dim">{date}</h3>
          {events.filter((event) => event.kind !== "import").map((event) => <EventRow key={event.key} event={event} />)}
          {events.some((event) => event.kind === "import") && <details className="p-1"><summary className="cursor-pointer text-dim">
            Library additions · {events.filter((event) => event.kind === "import").length}</summary>
            {events.filter((event) => event.kind === "import").map((event) => <EventRow key={event.key} event={event} />)}
          </details>}
        </div>) : <p className="p-2 text-dim">No events here yet. Double-click a date to add a session or deadline.</p>}
        <p className="text-xs text-dim">Double-click a day to add an event. Select an event to edit it or open its source.</p>
      </section>
      </div>
    </div>
  </main>;
}

function EventRow({ event }: { event: CalendarEvent }) {
  return <button data-kind={event.kind} className="event-row flex w-full flex-wrap items-baseline justify-between gap-2 p-1.5 text-left hover:bg-hover" onClick={event.open}>
    <span className="min-w-0 truncate">{event.title}</span><span className="text-dim">{event.detail}</span>
  </button>;
}

function EventEditor({initial,items,saved,close}:{
  initial:PersonalEvent;items:PersonalEvent[];saved:(date:string)=>void;close:()=>void
}){
  const [event,setEvent]=useState(initial);
  const [busy,setBusy]=useState(false);
  const [remove,setRemove]=useState(false);
  const [error,setError]=useState("");
  const existing=items.some(item=>item.id===initial.id);
  const patch=(value:Partial<PersonalEvent>)=>setEvent(current=>({...current,...value}));
  async function commit(deleting:boolean){
    if(busy)return;
    setBusy(true);
    try {
      const store=useStore.getState;
      const current=personalEvents(store().settings[calendarKey]);
      if(!current)throw Error("Could not read saved events.");
      const remaining=current.filter(item=>item.id!==event.id);
      if(!deleting)remaining.push({...event,title:event.title.trim()});
      const value=JSON.stringify(remaining);
      await api.setSetting(calendarKey,value);
      store().set({settings:{...store().settings,[calendarKey]:value}});
      store().toast(deleting?"Event removed":"Event saved","ok");
      if(deleting)close();else saved(event.date);
    } catch(e){setError(String(e));setBusy(false);}
  }
  return <Modal title={existing?"Edit event":"New event"} onClose={()=>{if(!busy)close();}}>
    <form className="event-editor" onSubmit={e=>{e.preventDefault();if(!remove&&event.title.trim())void commit(false);}}>
      <fieldset disabled={busy||remove}>
        <label>Event title<input required autoFocus className="field" maxLength={160} placeholder="Mix session, artwork deadline…" value={event.title} onChange={e=>patch({title:e.target.value})}/></label>
        <div className="grid grid-cols-2 gap-3">
          <label>Event date<input className="field" required type="date" min="1000-01-01" max="9999-12-31" value={event.date} onChange={e=>patch({date:e.target.value})}/></label>
          <label>Time (optional)<input type="time" className="field" value={event.time} onChange={e=>patch({time:e.target.value})}/></label>
        </div>
        <label>Event type<select className="field" value={event.category} onChange={e=>patch({category:e.target.value})}>
          {eventTypes.map(type=><option key={type}>{type}</option>)}
        </select></label>
        <label>Event notes<textarea className="field" rows={3} maxLength={4000} value={event.notes} onChange={e=>patch({notes:e.target.value})}/></label>
      </fieldset>
      {error&&<p className="text-warn" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {remove?<><span className="mr-auto">Remove this event?</span>
          <button type="button" disabled={busy} className="btn" onClick={()=>setRemove(false)}>Keep event</button>
          <button type="button" disabled={busy} className="btn text-warn" onClick={()=>void commit(true)}>Confirm removal</button>
        </>:<>
          {existing&&<button type="button" disabled={busy} className="btn btn-ghost mr-auto" onClick={()=>setRemove(true)}>Remove event</button>}
          <button type="button" disabled={busy} className="btn" onClick={close}>Cancel</button>
          <button type="submit" disabled={busy||!event.title.trim()||!event.date} className="btn btn-primary">Save event</button>
        </>}
      </div>
    </form>
  </Modal>;
}
