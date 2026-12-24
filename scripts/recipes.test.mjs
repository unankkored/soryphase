import test from "node:test";
import assert from "node:assert/strict";
import {pendingCount,readRecipes,recipeMatches} from "../src/recipes.ts";

const rule={id:"1",name:"Bounces",enabled:true,since:500,root:"exports",format:"wav",contains:"master",status:"final",action:"tag",value:"Send"};
const file={kind:"audio",track_id:"A",id:"1",imported_at:501,filename:"反響 MASTER.wav",ext:"WAV",root_id:"exports",tags:[],status:"final"};
const match=(rows,r=rule,collections=[])=>recipeMatches(r,rows,collections).map(f=>f.id);

test("one eligible file per logical song, even if the first version is ineligible",()=>{
  assert.deepEqual(match([{...file,ext:"mp3"},file,{...file,id:"2"},{...file,id:"3",track_id:"B"}]),["1","3"]);
});
test("a rule requires all conditions on one readable library entry",()=>{
  for(const patch of [{missing:true},{track_id:null},{root_id:"other"},{filename:"demo.wav"},{status:"demo"},{imported_at:499},{kind:"video"},{ext:"flac"},{tags:["SEND"]}]){
    assert.deepEqual(match([{...file,...patch}]),[]);
  }
  assert.deepEqual(match([{...file,imported_at:500}]),["1"]);
});
test("collection previews skip members and unavailable destinations",()=>{
  const add={...rule,action:"collection",value:"c"};
  assert.deepEqual(match([file],add),[]);
  assert.deepEqual(match([file],add,[{id:"c",track_ids:["A"]}]),[]);
  assert.deepEqual(match([file],add,[{id:"c",track_ids:[]}]),["1"]);
});
test("multi-step recipes complete missing links only and require every destination",()=>{
  const plan={...rule,extra:[{action:"collection",value:"c"}]};
  const tagged={...file,tags:["send"]};
  assert.deepEqual(match([file],plan),[]);
  assert.deepEqual(match([tagged],plan,[{id:"c",track_ids:[]}]),["1"]);
  assert.deepEqual(match([tagged],plan,[{id:"c",track_ids:["A"]}]),[]);
  assert.equal(readRecipes(JSON.stringify([{...rule,extra:[{action:"upload",value:"x"}]}])),null);
});
test("paused recipes and malformed settings never queue changes",()=>{
  assert.equal(pendingCount(JSON.stringify([rule,{...rule,enabled:false}]),[file],[]),1);
  for(const raw of ["[", "{}", "[null]",JSON.stringify([{...rule,action:"upload"}])]){
    assert.equal(readRecipes(raw),null);
    assert.equal(pendingCount(raw,[file],[]),0);
  }
});
