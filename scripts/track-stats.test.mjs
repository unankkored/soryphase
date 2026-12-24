import test from "node:test";
import assert from "node:assert/strict";
import {median,trackStats,listeningCounts} from "../src/trackStats.ts";

test("separate denominators exclude missing and silent readings",()=>{
  const result=trackStats([{bpm:140,lufs:-10,key:"C minor",true_peak_db:0},{bpm:149,key:" C minor ",lufs:-9,true_peak_db:-1},{bpm:0,key:" ",lufs:-200,true_peak_db:-200},{}]);
  assert.deepEqual(result.tempoGroups,[["140–149",2]]);
  assert.deepEqual(result.keyGroups,[["C minor",2]]);
  assert.deepEqual(result.loudnessGroups,[["-10 to <-8",2]]);
  assert.equal(result.atLimit,1);
  assert.equal(result.peaks.length,2);
  assert.equal(median(result.loudness),-9.5);
  assert.equal(median([]),null);
  assert.equal(median([-8,-9,-15]),-9);
});

test("only starts for selected files contribute to listening coverage",()=>{
  const counts=listeningCounts([{id:"a"},{id:"b"}],{"listen.2026-01-01.a":"2,3400","listen.2026-01-02.a":"1,8400","listen.2026-01-02.b":"bad","listen.2026-01-01.c":"5,3600"});
  assert.deepEqual([...counts],[["a",3]]);
});