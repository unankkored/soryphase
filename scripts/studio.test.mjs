import test from "node:test";
import assert from "node:assert/strict";
import { uniqueSongs, rotation, playedBefore } from "../src/studio.ts";
import { activityByDay, monthlyStats } from "../src/activity.ts";

import { personalEvents } from "../src/calendarEvents.ts";

test("personal calendar preserves local dates and sorts all-day entries before timed sessions",()=>{
  const event={title:"音 · Mix",notes:"take two",category:"Session",date:"2032-02-29"};
  const events=personalEvents(JSON.stringify([
    {...event,id:"next",date:"2032-03-01",time:"00:01"},
    {...event,id:"late",time:"23:59"},
    {...event,id:"all",time:""},
    {...event,id:"morning",time:"07:30"}
  ]));
  assert.deepEqual(events.map(e=>e.id),["all","morning","late","next"]);
  assert.equal(events[2].date,event.date);
  assert.equal(events[2].title,event.title);
});
test("unreadable personal events are distinct from a new calendar",()=>{
  assert.deepEqual(personalEvents(undefined),[]);
  for(const value of ["{", "null",'[{"title":"partial"}]'])assert.equal(personalEvents(value),null);
});

const files = Array.from({length:20},(_,i)=>({id:"id"+i,track_id:"t"+i,kind:"audio",filename:i+".wav",hash:"h"+i,imported_at:0}));
test("a daily five is stable across sorting and changes tomorrow",()=>{
  const day=rotation(files,"2026-12-14");
  assert.equal(new Set(day).size,5);
  assert.deepEqual(day,rotation(files.toReversed(),"2026-12-14"));
  assert.notDeepEqual(day,rotation(files,"2026-12-15"));
});
test("shortlist collapses hash duplicates and versions, never unknown hashes",()=>{
  const extra=[{...files[1],hash:"h0"},{...files[1],track_id:"t0"},{...files[2],missing:true}];
  assert.deepEqual(uniqueSongs([files[0],...extra]),[files[0]]);
  assert.equal(uniqueSongs(files.map(f=>({...f,hash:null}))).length,20);
});
test("pack reminders require a recorded sent date and the right contact",()=>{
  const pack={recipient:"A",name:"Demo",songs:[{file:"id0",track:"t0",hash:"h0",title:"Demo"}]};
  assert.equal(playedBefore([pack],"A",files[0]),false);
  pack.sent="2026-12-14";
  assert.equal(playedBefore([pack],"A",{...files[1],hash:"h0"}),true);
  assert.equal(playedBefore([pack],"B",files[0]),false);
  assert.equal(activityByDay("sends",files,[],[],[],{},[pack]).get(pack.sent).length,1);
});
test("removed audio and retained daily counts respect the history choice",()=>{
  const settings={"listen.2026-12-12.id0":"2,1234"};
  const count=()=>activityByDay("listening",[],[],[],[],settings).get("2026-12-12");
  assert.equal(count(),undefined);
  settings["home.retain"]="on";
  assert.equal(count().length,2);
  assert.equal(count()[0].removed,true);
});
test("monthly comparisons cross year boundaries and count a streak across Sunday",()=>{
  const days=["2026-12-31","2027-01-02","2027-01-03","2027-01-04"];
  const stats=monthlyStats(new Map(days.map(d=>[d,[{}]])),"2027-01-05");
  assert.deepEqual(stats,{now:3,last:1,record:3,streak:3,weeks:2});
});
test("productivity excludes listening and imports",()=>{
  const rows=[["worked","id0","2026-12-14",""],["finished","t1","2026-12-14",""],["videos","vid1","2026-12-13","Video"]];
  const result=activityByDay("creative",files,[],[],rows,{"listen.2026-12-14.id0":"4,124"});
  assert.equal(result.size,2);
  assert.equal(result.get("2026-12-14").length,2);
});
