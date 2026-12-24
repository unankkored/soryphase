import type { FileRow, ReleaseSummary } from "./api";
import type { UploadActivity } from "./uploadActivity";

export const metrics = {
  songs: "Songs added", made: "Tracks made", audio: "Audio imports", projects: "Projects added",
  uploads: "YouTube uploads", live: "Live releases",
  worked: "FL Studio edits", renders: "Exports", finished: "Songs finished", videos: "Videos", sends: "Beat sends", listening: "Listening", creative: "Productivity",
};
export type Metric = keyof typeof metrics;
export type EventItem = { title: string; video?: string; contact?: boolean; removed?: boolean; fileId?: string; releaseId?: string; upload?: UploadActivity };
export function dayKey(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

/** Calendar days in the user's timezone, including the day the clocks change. */
export function activityDays(today: string, days: number, offset: number) {
  const date = new Date(today + "T12:00:00");
  date.setDate(date.getDate() - offset - days + 1);
  return Array.from({ length: days }, () => {
    const day = dayKey(date);
    date.setDate(date.getDate() + 1);
    return day;
  });
}

export function activityByDay(metric: Metric, files: FileRow[], releases: ReleaseSummary[], uploads: UploadActivity[], records: [string,string,string,string][] = [], settings: Record<string,string> = {}, sends: {name:string;sent?:string;songs:{file:string;title:string}[]}[] = []) {
  const result = new Map<string, EventItem[]>();
  function add(day: string, item: EventItem) {
    if (!result.has(day)) result.set(day, []);
    result.get(day)!.push(item);
  }
  if (metric==="creative") {
    for (const category of ["made","worked","renders","finished","videos","sends","live","uploads"] as const) {
      for (const [day,items] of activityByDay(category,files,releases,uploads,records,settings,sends))
        for (const item of items) add(day,{...item,title:metrics[category]+" · "+item.title});
    }
  } else if (metric==="sends") {
    for (const pack of sends) if(pack.sent) for (const song of pack.songs) add(pack.sent,{title:pack.name+" · "+song.title,contact:true});
  } else if (metric==="listening" || metric==="worked" || metric==="renders" || metric==="finished" || metric==="videos") {
    const byId = new Map(files.map(f=>[metric==="finished"?f.track_id:f.id,f]));
    function push(day:string,id:string) {
      const f=byId.get(id);
      if(f) add(day,{title:f.final_title||f.title||f.filename,fileId:f.id});
      else if(settings["home.retain"]==="on") add(day,{title:"Removed from library",removed:true});
    }
    if(metric==="listening") {
      for (const [key,value] of Object.entries(settings)) if(key.startsWith("listen.")) {
        const count=Math.min(3000,Number(value.split(",")[0]));
        for(let i=0;i<count;i++) push(key.slice(7,17),key.slice(18));
      }
    } else for (const [type,id,day,title] of records) {
      if(type!==metric)continue;
      if(type==="videos")add(day,{title,video:id}); else push(day,id);
    }
  } else if (metric === "uploads") {
    for (const upload of uploads) {
      if (upload.state === "accepted" && upload.result?.id && Number.isFinite(upload.updatedAt)) {
        add(dayKey(new Date(upload.updatedAt)), { title: upload.request.title, upload });
      }
    }
  } else if (metric === "live") {
    for (const release of releases) {
      if (release.distribution_status === "live" && release.release_date) add(release.release_date, { title: release.title, releaseId: release.id });
    }
  } else {
    const first = new Map<string, FileRow>();
    for (const f of files) {
      if (metric === "audio" || metric === "projects") {
        if (f.kind === (metric === "audio" ? "audio" : "project"))
          add(dayKey(new Date(f.imported_at)), { title: f.filename, fileId: f.id });
      } else if (f.kind === "audio" && f.track_id && f.imported_at < (first.get(f.track_id)?.imported_at ?? Infinity)) {
        first.set(f.track_id, f);
      }
    }
    for (const f of first.values()) {
      const day = metric === "made" ? f.made_on : dayKey(new Date(f.imported_at));
      if (day) add(day, { title: f.final_title || f.title || f.filename, fileId: f.id });
    }
  }
  return result;
}

export function monthlyStats(history: Map<string,EventItem[]>, today: string) {
  const current=today.slice(0,7), previous=dayKey(new Date(+today.slice(0,4),+today.slice(5,7)-2,1)).slice(0,7);
  let now=0, last=0, record=0, streak=0, prior=0;
  const weeks=new Set<number>();
  for(const day of [...history.keys()].sort()) {
    const n=history.get(day)!.length;
    if(day.startsWith(current))now+=n;
    if(day.startsWith(previous))last+=n;
    if(day>today)continue;
    const num=Date.parse(day)/86400000;
    weeks.add(Math.floor((num+3)/7));
    streak=num===prior+1?streak+1:1;
    prior=num; record=Math.max(record,streak);
  }
  return {now,last,record,weeks:weeks.size,streak:Date.parse(today)/86400000-prior>1?0:streak};
}
