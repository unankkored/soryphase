import test from "node:test";
import assert from "node:assert/strict";
import {milestones,score} from "../src/milestones.ts";
import {lineage,recap,range} from "../src/companion.ts";
const f={id:"a",track_id:"song",hash:"h",kind:"audio",made_on:"2024-01-01",tags:[],duration_ms:5000,filename:"mix.wav"};
const now="2026-01-12";
const scores=(files=[f],events=[],settings={},releases=[])=>score(milestones(files,events,releases,settings),{});
test("36 challenges, 108 tiers, no idle rewards",()=>{
  const cards=milestones([],[],[],{});
  assert.equal(new Set(cards.map(c=>c.name)).size,36);
  assert.equal(cards.reduce((n,c)=>n+c.targets.length,0),108);
  assert.equal(score(cards,{}).earned,0);
});
test("repeat listens, renders and final toggles cannot farm levels",()=>{
  const e=Array(99).fill([["finished","song",now],["renders","a",now],["videos","clip",now]]).flat();
  const {levels}=scores([f,{...f,id:"copy",track_id:"copy"}],e,{"listen.2026-01-12.a":"100,1"});
  for(const title of ["Final cut","Full circle","Time capsule","Director","Archaeologist","Origins","Print to disk"])assert.equal(levels[title],1,title);
  assert.equal(levels["Another take"],0);
  assert.deepEqual(score(milestones([],[],[],{}),levels).levels,levels);
});
test("only verified relationships unlock milestones",()=>{
  const versions=[f,{...f,id:"b",hash:"second"}];
  const {levels}=scores(versions,[],{"studio.branches.song":JSON.stringify({b:{parent:"a",notes:[{accepted:true}]}}),"cues.a":'[{"hook":true}]'},[{kind:"album",distribution_status:"draft"}]);
  assert.equal(levels["New direction"],1);
  assert.equal(levels["Hook finder"],1);
  assert.equal(levels["Decision made"],1);
  assert.equal(levels.Discography,0);
  assert.equal(levels["Side B"],0);
  assert.deepEqual(lineage("c",{c:{parent:"b"},b:{parent:"a"},a:{parent:"c"}}),["b","a"]);
});
test("Sunday playlist crosses years, excludes missing files and duplicate encodes with identical hashes",()=>{
  assert.deepEqual(range("2026-01-05","Sunday"),["2025-12-29","2026-01-04"]);
  const report=recap([f,{...f,id:"b",track_id:"other",made_on:now},{...f,id:"c",missing:true}],[["renders","a",now]],{},...range(now,"Week"));
  assert.equal(report.clips.length,1);
  assert.equal(recap([f],[],{},...range(now,"Month")).songs.length,0);
});
test("distinct works automatically upgrade a tier and reimports do not",()=>{
  const many=Array.from({length:12},(_,i)=>({...f,id:String(i),track_id:String(i),hash:String(i)}));
  assert.equal(scores(many).levels.Origins,3);
  assert.equal(scores(many.map(x=>({...x,hash:"same"}))).levels.Origins,1);
});
