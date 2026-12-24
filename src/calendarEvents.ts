export const calendarKey = "calendar.personal.v1";
export const eventTypes = ["Session", "Deadline", "Collaboration", "Artwork", "Video", "Reminder"];
export interface PersonalEvent {
  id:string;
  title:string;
  date:string;
  time:string;
  category:string;
  notes:string;
}

// Keep local dates as entered. Using UTC here moves late sessions to another day.
export function personalEvents(raw?:string): PersonalEvent[] | null {
  if(raw===undefined) return [];
  try {
    const data = JSON.parse(raw);
    if(!Array.isArray(data) || !data.every(item=>item && ["id","title","date","time","category","notes"]
      .every(field=>typeof item[field]==="string") && /^\d{4}-\d\d-\d\d$/.test(item.date))) return null;
    return data.sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time) || a.title.localeCompare(b.title));
  } catch {return null;}
}
