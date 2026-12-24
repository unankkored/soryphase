import test from "node:test";
import assert from "node:assert/strict";
import {compileSkin,starterSkin} from "../src/skin.ts";

// Allowlist checks must work even for values accepted by the CSS engine.
globalThis.CSS={supports:()=>true};
test("starter and grouped controls compile to local style declarations",()=>{
  assert.match(compileSkin(starterSkin),/--color-accent: #ffac73 !important/);
  assert.match(compileSkin("/* hi */ .btn:hover, .field {color:var(--color-ink)}"),/\.btn:hover,.field/);
});
test("local skins cannot inject requests, generated content or layout overrides",()=>{
  for(const source of [
    '@import "file.css";',".btn {color:u/**/rl(x)}",String.raw`.btn {color:\75rl(x)}`,
    ".btn {color: red;display:none}",".btn {background-image:image-set('x')}",
    ".btn::before {content:'message'}","body {--color-ink:var(--color-bg)}",
    ".btn {color: red !important}","body {color:red} junk","body {color:red;position:fixed}",
    "body {font-family:attr(data-name)}","*{color:black}", " ".repeat(16001)
  ])assert.throws(()=>compileSkin(source),source.slice(0,30));
});

import {pack,unpack,blank,defaults,choosePlayer,THEMES,players,parseSkin} from "../src/appearance.ts";
test("portable v1 roundtrip for all themes and fullscreen looks",()=>{
  for(const t of THEMES)for(const player of players){
    const skin={...blank,name:"Night 月",base:t.id,design:{...defaults,player,spin:35,texture:"Grain"}};
    assert.deepEqual(unpack(pack(skin)),skin);
  }
});
test("reject remote media and invalid layout, shape, size, version, colours and injected CSS",()=>{
  for(const bad of [{wall:"https://example.com"},{player:"fake"},{coverSize:15000},{texture:"fake"},{playerColour:"url(foo)"},{font:"x;display:none"}])assert.throws(()=>parseSkin({...blank,design:bad}));
  assert.throws(()=>unpack(JSON.stringify({format:"soryskin",version:2,skin:blank})));
  assert.throws(()=>pack({...blank,css:"body {display:none}"}));
  assert.equal(pack({...blank,privatePath:"D:/"}).includes("D:/"),false);
});
test("older CSS presets migrate and album layout stays consistent",()=>{
  const {design,...legacy}=blank;
  assert.deepEqual(parseSkin(legacy).design,design);
  assert.equal(choosePlayer({...defaults,random:"Album"},"A","Record"),choosePlayer({...defaults,random:"Album"},"B","Record"));
});

import {seedFrom,shuffleDisc} from "../src/disc.ts";
test("disc designs are stable by logical song and change with the shuffle seed",()=>{
  const title="月";
  const base={title,artist:"Example",ink:"#ffffff",colour:"#555555",lettering:true,finish:"Silver",seed:0};
  const design=(song,epoch=0)=>shuffleDisc(base,seedFrom(epoch+":cd.song."+song));
  assert.deepEqual(design("song-a"),design("song-a"));
  assert.notEqual(design("song-a").seed,design("song-b").seed);
  assert.notEqual(design("song-a").seed,design("song-a",1).seed);
  assert.equal(base.finish,"Silver");
  assert.equal(design("song-a").title,title);
  assert.match(design("song-a").colour,/^#[0-9a-f]{6}$/);
});

import {palette,paletteNames} from "../src/palettes.ts";
test("CD palettes preserve the selected ink across unique designs",()=>{
  for(const label of [...paletteNames.slice(1,-1),"#abc123,#fefefe"]){
    const disc=shuffleDisc({palette:label},10);
    const next=shuffleDisc(disc,17);
    assert.deepEqual([next.colour,next.ink],palette(label));
    assert.notEqual(next.seed,disc.seed);
  }
  for(const invalid of ["Automatic","__proto__","Custom","red,blue","#abc,"])assert.equal(palette(invalid),undefined);
});
