import {fitOverlay, replaceTitleTokens} from "../src/videoTimeline.ts";
import {test} from "node:test";
import assert from "node:assert/strict";
import {parseLyrics, lyricText, stamp, cues, readLines, reviseLyrics} from "../src/lyrics.ts";

test("dynamic overlays fit portrait frames and keep short titles at the requested size",()=>{
  const long=replaceTitleTokens("{{song}}: 100% 'live'",{song:"Glass 142bpm F#min MASTER v3"});
  const portrait=fitOverlay(long,720,1280,64,0,1);
  assert.ok(parseFloat(portrait.fontSize)*7.2<64);
  assert.ok(parseFloat(portrait.left)>40 && parseFloat(portrait.top)<100);
  assert.equal(fitOverlay("Glass",1280,720,64,0.5,0.5).fontSize,"5cqw");
});

test("LRC supports repeated times, Unicode and offsets",()=>{
  const lines=parseLyrics("[ar:Example]\r\n[offset:-100]\r\n[00:01.23][01:02.08]夢","lrc");
  assert.equal(lyricText(lines,65,"lrc"),"[00:01.130]夢\n[01:01.980]夢");
  assert.equal(stamp(3599.9999,true),"01:00:00,000");
});
test("Subtitle gaps, multiline verses and hours survive export",()=>{
  const srt="1\n00:00:01,500 --> 00:00:03,750\nFirst\nline\n\n2\n01:00:00,001 --> 01:00:02,050\nLast\n";
  const lines=parseLyrics(srt,"srt");
  assert.equal(lyricText(lines,3800,"srt"),srt);
  assert.equal(lyricText(lines,3800,"txt"),"First\nline\nLast");
  assert.deepEqual(readLines(JSON.stringify(lines)),lines);
});
test("Reject malformed timestamps and invalid order",()=>{
  assert.throws(()=>parseLyrics("invalid","srt"));
  assert.throws(()=>parseLyrics("[00:63]bad","lrc"));
  assert.throws(()=>cues([{text:"a",start:3},{text:"b",start:1}],4));
  assert.throws(()=>cues([{text:"a",start:4}],4));
  assert.deepEqual(readLines("bad"),[]);
});
test("Plain text keeps empty lines while captions use active rows",()=>{
  const lines=parseLyrics("first\n\nlast","txt");
  lines[0].start=0; lines[2].start=1.5;
  assert.equal(lyricText(lines,4,"txt"),"first\n\nlast");
  assert.deepEqual(cues(lines,4),[{start:0,end:1.5,text:"first"},{start:1.5,end:4,text:"last"}]);
});

test("writing retains unchanged timing and leaves inserted words untimed",()=>{
  const lines=[{text:"A",start:0,end:1},{text:"B",start:2,end:3}];
  assert.deepEqual(reviseLyrics(lines,"A\n声\nB"),[lines[0],{text:"声",start:null},lines[1]]);
  assert.deepEqual(reviseLyrics(lines,"A\nC"),[lines[0],{...lines[1],text:"C"}]);
  assert.deepEqual(reviseLyrics(lines,"B"),[lines[1]]);
  assert.deepEqual(reviseLyrics(lines,"X\nY"),[{text:"X",start:null},{text:"Y",start:null}]);
  assert.deepEqual(reviseLyrics(lines,""),[{text:"",start:null}]);
});
