// Run against a freshly started desktop app with a scratch VESTIGE_DATA_DIR.
// Usage: node scripts/smoke-workflows.mjs <empty scratch folder>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { chordLoop } from "./audio-fixtures.mjs";

const root = resolve(process.argv[2]);
mkdirSync(root, { recursive: true });
const run = (...args) => execFileSync(process.execPath, ["scripts/cdp.mjs", ...args], {
  encoding: "utf8", maxBuffer: 4 * 1024 * 1024, timeout: args[0]==="eval" && args[1]?.includes('invoke("list_files"') ? 30_000 : 0,
}).trim();
const screenshot = (name) => {
  const directory = process.env.SORYPHASE_SCREENSHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  run("shot", join(directory, name));
};
const demoCover = () => Buffer.from(evaluate(`(() => {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 1280;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 720, 1280);
  gradient.addColorStop(0, "#111425");
  gradient.addColorStop(0.55, "#262047");
  gradient.addColorStop(1, "#0d2d33");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 720, 1280);
  for (let i = 0; i < 44; i++) {
    ctx.beginPath();
    ctx.strokeStyle = i % 3 ? "#91ebd555" : "#b7a3f27a";
    ctx.lineWidth = 2;
    ctx.ellipse(360 + i * 4, 440 + i * 5, 103 + i * 5, 210 + i * 5, 0.9 + i * 0.014, 0, 2 * Math.PI);
    ctx.stroke();
  }
  return canvas.toDataURL("image/png").split(",")[1];
})()`), "base64");
const evaluate = (script) => {
  const result = run("eval", script);
  return result === "undefined" ? undefined : JSON.parse(result);
};
const invoke = (command, args = {}) => evaluate(
  `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`,
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(label, check, timeout = 14000) {
  const deadline = Date.now() + timeout;
  do {
    if (check()) return;
    await sleep(200);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}
await waitFor("native bridge and application startup", () => evaluate("Boolean(window.__TAURI_INTERNALS__?.invoke && document.getElementById('root')?.children.length)"), 35_000);
assert.equal(invoke("bootstrap").data_dir, process.env.VESTIGE_DATA_DIR, "the desktop target uses the scratch database");
const text = (label) => evaluate(`document.body.innerText.includes(${JSON.stringify(label)})`);
const button = (label) => evaluate(`[...document.querySelectorAll("button")].some(b => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled)`);
const click = (label) => evaluate(`(() => {
  const label = ${JSON.stringify(label)};
  const buttons = [...document.querySelectorAll("button")];
  const target = buttons.findLast(b => !b.disabled && (b.textContent.trim() === label || b.firstElementChild?.textContent.trim() === label));
  if (!target) throw new Error("Button not found: " + label);
  target.click();
  return true;
})()`);
const rows = () => invoke("list_files");
const row = (name) => rows().find((f) => f.filename === name);
const select = (name) => run("click", `text=${name}`);
const setField = (label, value) => evaluate(`(() => {
  const label = ${JSON.stringify(label)};
  const field = document.querySelector('[aria-label="' + label + '"]')
    ?? [...document.querySelectorAll('label')].find(el => el.firstChild?.textContent.trim() === label)?.querySelector('input, select, textarea');
  if (!field) throw new Error("Field not found: " + label);
  const prototype = Object.getPrototypeOf(field);
  Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, ${JSON.stringify(value)});
  field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  return true;
})()`);

// Four seconds of valid mono PCM with no dependency on external media.
const samples = 32000;
const wav = Buffer.alloc(44 + samples * 2);
wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(samples * 2, 40);
for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.sin(i * 0.16) * 12000, 44 + i * 2);
function exportWav(name, age = false) {
  const path = join(root, name);
  writeFileSync(path, wav);
  if (age) utimesSync(path, new Date(0), new Date(Date.now() - 5000));
  return path;
}

const checkLabel = (label, checked) => evaluate(`(() => {
  const toggle = [...document.querySelectorAll("label")].find(item => item.textContent.trim() === ${JSON.stringify(label)})?.querySelector('input[type=checkbox]');
  if (!toggle || toggle.disabled) throw new Error("Toggle unavailable");
  if (toggle.checked !== ${JSON.stringify(checked)}) toggle.click();
  return true;
})()`);

if(process.env.VESTIGE_SMOKE_PHASE?.startsWith("companion")){
  process.env.SORYPHASE_SCREENSHOTS ||= resolve(root,"..","screens");
  mkdirSync(process.env.SORYPHASE_SCREENSHOTS,{recursive:true});
  const phase=process.env.VESTIGE_SMOKE_PHASE;
  const settings=()=>invoke("bootstrap").settings;
  const badges=()=>JSON.parse(settings()["studio.badges.v1"]||"{}");
  if(phase==="companion-seed"){
    invoke("set_setting",{key:"ui.accent",value:"#E8E8ED"});
    const song=join(root,"Orbit.wav");
    writeFileSync(song,chordLoop(128,57,true));
    utimesSync(song,new Date(0),new Date(Date.now()-5000));
    const statsOnly=process.env.SORYPHASE_STATS_ONLY==="1";
    if(statsOnly){
      for(const title of ["Static","Glow","Light","Loop"]) {
        const blank=Buffer.from(wav);
        blank.fill(0,44);
        const path=join(root,title+".wav");
        writeFileSync(path,blank);
        utimesSync(path,new Date(0),new Date(Date.now()-5000));
      }
    }
    const rootId=invoke("add_root",{path:root,recursive:true,allowDrive:false});
    invoke("start_scan",{rootId});
    await waitFor("audio scan",()=>row("Orbit.wav"));
    const trackIds=[row("Orbit.wav").track_id];
    const artist=invoke("create_artist",{name:"Orbit Records"});
    const day=evaluate("new Date().toLocaleDateString('sv-SE')");
    for(const [field,value] of [["artist_id",artist],["made_on",day],["status","final"]])invoke("update_tracks",{trackIds,field,value});
    if(statsOnly){
      await waitFor("five files",()=>rows().length===5);
      const files=rows();
      for(const [i,file] of files.entries()){
        for(const [field,value] of [["bpm",[140,142,146,110,170][i]],["key",["A minor","C minor","A minor","C minor","G major"][i]]])
          invoke("update_tracks",{trackIds:[file.track_id],field,value});
      }
      invoke("set_setting",{key:"listen."+day+"."+row("Orbit.wav").id,value:"3,4000"});
      invoke("master_report",{fileId:row("Orbit.wav").id});
    }
    process.exit(0);
  }
  if(process.env.SORYPHASE_STATS_ONLY==="1"){
    if(phase==="companion-restart")process.exit(0);
    const volume='[aria-label="Player volume"]';
    run("click",volume);
    assert.ok(evaluate(`document.querySelector('${volume}').classList.contains('studio-slider')`));
    const before=evaluate(`Number(document.querySelector('${volume}').value)`);
    run("key","ArrowUp");
    assert.ok(Math.abs(evaluate(`Number(document.querySelector('${volume}').value)`)-before-.01)<.0001);
    assert.ok(evaluate("document.querySelector('.slider-value:popover-open')?.textContent.endsWith('%')"));
    click("Library");
    await waitFor("library",()=>button("Track stats"));
    run("click","[data-library-tools] button[popovertarget]");
    click("Track stats");
    await waitFor("charts",()=>evaluate("!!document.querySelector('.stats-bar')"));
    assert.ok(text("3 local plays"));
    assert.ok(text("140–149"));
    assert.ok(!text("Most played"));
    await waitFor("notifications settled",()=>evaluate("!document.querySelector('.pin-popup')"),30000);
    screenshot("track-stats.png");
    run("click",".stats-bar");
    assert.ok(button("Clear filter"));
    assert.equal(evaluate("document.querySelectorAll('.stats-list button').length"),3);
    screenshot("stats-filter.png");
    click("Clear filter");
    run("key","Escape");
    run("click",`[data-track-row="${row("Orbit.wav").track_id}"]`);
    await waitFor("workspace",()=>button("Open song workspace"));
    click("Open song workspace");
    await waitFor("song details",()=>button("Branches"));
    click("Master analysis");
    await waitFor("analysis",()=>button("Hear highest peak"),35000);
    for(const size of ["1040x620","1600x900"]){
      const geometry=JSON.parse(run("layout",size,`(()=>{
        const root=document.querySelector('.master-report');
        const hints=[...root.querySelectorAll('.measure-tip')];
        const visible=hints.every(el=>{
          el.focus();
          const tip=el.querySelector('[role=tooltip]').getBoundingClientRect();
          return tip.width>0 && tip.left>=0 && tip.right<=innerWidth && tip.bottom<=innerHeight;
        });
        hints[2].focus();
        return [hints.length,visible,root.scrollWidth-root.clientWidth,root.parentElement.scrollHeight-root.parentElement.clientHeight];
      })()`,join(process.env.SORYPHASE_SCREENSHOTS,"analysis-"+size+".png")));
      console.log(size,geometry);
      assert.deepEqual(geometry.slice(0,3),[15,true,0]);
    }
    evaluate("document.activeElement.blur()");
    screenshot("master-analysis.png");
    console.log("Chart drill-down, listening coverage and measurement explanations passed");
    process.exit(0);
  }
  if(process.env.SORYPHASE_FORMS_ONLY==="1"){
    if(phase==="companion-restart")process.exit(0);
    for(const [page,action,selector] of [
      ["Home","Companion",".pin-case"],
      ["Calendar","New event","[data-app-dialog]"],
      ["Autopilot","New recipe","[data-app-dialog]"],
      ["Collaborators","Add collaborator",".contacts form"],
      ["Releases","New release",".release-workbench"],
      ["Videos","New video",".video-workbench"]
    ]){
      click(page);
      await waitFor(action,()=>button(action));
      click(action);
      await waitFor(selector,()=>evaluate(`!!document.querySelector('${selector}')`));
      for(const size of ["1040x620","1600x900"]){
        const check=run("layout",size,`(()=>{
          const el=document.querySelector('${selector}');
          return [el.clientWidth,el.scrollWidth,el.getBoundingClientRect().top];
        })()`,join(process.env.SORYPHASE_SCREENSHOTS,page+"-"+size+".png"));
        console.log(page,size,check);
        const [w,full]=JSON.parse(check);
        assert.ok(w>100&&full<=w+2);
      }
      if(evaluate("!!document.querySelector('[data-app-dialog]')"))run("key","Escape");
    }
    process.exit(0);
  }
  if(process.env.SORYPHASE_LAYOUT_ONLY==="1"){
    if(phase!=="companion-restart"){
      const nav=".studio-nav button[aria-label].mx-2";
      const pages=evaluate(`Array.from(document.querySelectorAll('${nav}'),b=>b.ariaLabel)`);
      assert.ok(pages.length>=10);
      for(const page of pages){
        const label=page.replace(/[^a-z0-9]/gi,"-");
        for(const size of ["1040x620","1600x900"]){
          const report=JSON.parse(run("layout",size,`(async()=>{
            const item=Array.from(document.querySelectorAll('${nav}')).find(b=>b.ariaLabel===${JSON.stringify(page)});
            item?.click();
            await new Promise(resolve=>setTimeout(resolve,300));
            const all=[...document.querySelectorAll('#root *')].filter(e=>e.clientWidth>10);
            return {loaded:!!item&&!!document.querySelector('.studio-nav'),overflow:all.filter(e=>e.scrollWidth>e.clientWidth+5&&['auto','scroll'].includes(getComputedStyle(e).overflowX)).map(e=>[String(e.className).slice(0,42),e.scrollWidth-e.clientWidth]),clipped:all.filter(e=>e.tagName==='BUTTON'&&e.scrollWidth>e.clientWidth+3).map(e=>[e.innerText.slice(0,25)||e.ariaLabel||e.title,e.scrollWidth-e.clientWidth])};
          })()`,join(process.env.SORYPHASE_SCREENSHOTS,label+"-"+size+".png")));
          assert.ok(report.loaded,page);
          console.log(page,size,JSON.stringify(report));
        }
      }
    }
    process.exit(0);
  }
  if(process.env.SORYPHASE_DECK_ONLY==="1"){
    const key="cd.song."+row("Orbit.wav").track_id;
    const disc=()=>JSON.parse(settings()[key]||"null");
    if(phase==="companion-restart"){
      assert.ok(disc().imageId!==row("Orbit.wav").cover_file_id&&disc().reveal===64&&disc().angle===23);
      console.log("Independent artwork and CD settings survived restart");
      process.exit(0);
    }
    click("Settings");
    await waitFor("appearance",()=>button("Appearance"));
    click("Appearance");
    await waitFor("gallery",()=>evaluate("!!document.querySelector('.skin-editor')"));
    evaluate("document.querySelector('.skin-editor').open=true");
    const preview=theme=>evaluate(`document.querySelector('[aria-label="Edit ${theme}"]').click()`);
    preview("Windows 98");
    await waitFor("isolated frame",()=>evaluate("!!document.querySelector('.skin-frame iframe')?.contentDocument?.querySelector('.mini-shell .btn')"));
    const sample=`(()=>{
      const frame=document.querySelector('.skin-frame iframe').contentDocument;
      const style=s=>frame.defaultView.getComputedStyle(frame.querySelector(s));
      return [frame.documentElement.dataset.theme,style('.pref-title').backgroundImage,style('.field').borderRadius,style('.mini-shell footer button').boxShadow,style('body').fontFamily];
    })()`;
    const retro=evaluate(sample);
    console.log("Windows preview",retro);
    assert.equal(retro[0],"classic98");
    assert.match(retro[1],/linear-gradient/);
    assert.equal(retro[2],"0px");
    assert.match(retro[3],/inset/);
    assert.match(retro[4],/Tahoma/);
    assert.notEqual(evaluate("document.documentElement.dataset.theme"),"classic98");
    screenshot("windows-preview.png");
    for(const size of ["1040x620","1600x900"]){
      assert.equal(run("layout",size,`Array.from(document.querySelectorAll('.skin-cards button:first-child')).every(el=>el.scrollWidth<=el.clientWidth+1)`),"true","All skin names fit "+size);
    }
    preview("Windows 98 Dark");
    const dark=evaluate(sample);
    assert.equal(dark[0],"classic98dark");
    assert.match(dark[1],/linear-gradient/);
    assert.match(dark[3],/inset/);
    assert.equal(evaluate("(()=>{const f=document.querySelector('.skin-frame iframe');return f.contentWindow.getComputedStyle(f.contentDocument.querySelector('.field')).backgroundColor})()"),"rgb(20, 22, 26)");
    evaluate("[...document.querySelectorAll('.skin-stage button')].find(b=>b.textContent==='Apply').click()");
    await waitFor("dark skin applied",()=>evaluate("document.documentElement.dataset.theme==='classic98dark'"));
    assert.equal(evaluate("getComputedStyle(document.querySelector('.preferences .field')).backgroundColor"),"rgb(20, 22, 26)");
    screenshot("dark-98.png");
    for(const size of ["1040x620","1366x768"]){
      const result=run("layout",size,`(()=>{
        const pane=document.querySelector('.preference-pages');
        pane.scrollTop=pane.scrollHeight;
        return pane.getBoundingClientRect().bottom-document.querySelector('#settings-appearance').getBoundingClientRect().bottom<30;
      })()`,join(process.env.SORYPHASE_SCREENSHOTS,"end-"+size+".png"));
      assert.equal(result,"true",size+" has no trailing blank page");
    }
    console.log("Windows 98 Dark and scroll bounds passed at two sizes");
    evaluate("document.querySelector('.preference-pages').scrollTop=0");
    preview("Soryphase");
    assert.notDeepEqual(evaluate(sample),retro);
    click("Fullscreen");
    setField("Player layout","Windows 98 Dark");
    await waitFor("Windows player preview",()=>evaluate(`!!document.querySelector('.skin-frame iframe').contentDocument.querySelector('[data-look="Windows 98 Dark"]')`));
    screenshot("fullscreen-preview.png");
    console.log("Isolated theme styles and player preview passed");
    setField("Default CD","Generated");
    setField("Generated covers","Custom");
    setField("Generated covers background","#25182d");
    setField("Generated covers ink","#ffc1d7");
    setField("Generated CDs","Monochrome");
    evaluate("document.querySelector('.skin-editor').open=false");
    evaluate("document.querySelector('.disc-default').scrollIntoView({block:'center'})");
    screenshot("palettes.png");
    click("Library");await waitFor("Deck option",()=>button("Deck"));
    click("Deck");
    await waitFor("separate targets",()=>evaluate("!!document.querySelector('.jacket-front')"));
    await waitFor("palette settings",()=>settings()["cover.palette"]==="#25182d,#ffc1d7"&&settings()["cd.palette"]==="Monochrome");
    assert.equal(evaluate("document.querySelector('.jacket-front svg rect').getAttribute('fill')"),"#25182d");
    const grey=evaluate(`(()=>{
      const c=document.querySelector('.record-disc canvas'),w=c.width;
      const d=c.getContext("2d").getImageData(0,0,w,w).data;
      let opaque=0;
      for(let i=0;i<d.length;i+=4)if(d[i+3]===255){
        if(Math.max(d[i],d[i+1],d[i+2])-Math.min(d[i],d[i+1],d[i+2])>1)return false;
        opaque++;
      }
      return opaque>w*w*.6&&d[3]===0&&d[(w*w/2+w/2)*4+3]===0;
    })()`);
    assert.equal(grey,true,"Monochrome ink, silver rim and transparent CD cutout");
    screenshot("automatic-art.png");
    evaluate("document.querySelector('.record-disc').click()");
    await waitFor("CD palette",()=>button("Random CD"));
    setField("CD palette","Cobalt");
    click("Random CD");
    assert.equal(evaluate("document.querySelector('[aria-label=\"CD palette\"]').value"),"Cobalt");
    screenshot("generated-disc.png");
    run("key","Escape");
    await waitFor("close CD",()=>evaluate("!document.querySelector('[data-disc-editor]')"));
    console.log("Independent custom cover, monochrome CD, transparent cutout and palette shuffle passed");
    const attach=(selector,colour)=>evaluate(`(async()=>{
      const c=document.createElement("canvas");c.width=c.height=800;
      const g=c.getContext("2d");g.fillStyle="${colour}";g.fillRect(0,0,800,800);
      g.fillStyle="#fff6";g.font="bold 88px Georgia";g.fillText("ORBIT",40,120);
      const input=document.querySelector('${selector}');
      const transfer=new DataTransfer();
      transfer.items.add(new File([await new Promise(r=>c.toBlob(r))],"art.png",{type:"image/png"}));
      input.files=transfer.files;input.dispatchEvent(new Event("change",{bubbles:true}));return true;
    })()`);
    const replace=async colour=>{
      const old=row("Orbit.wav").cover_file_id;
      run("click",".jacket-front");
      await waitFor("art editor",()=>evaluate("!!document.querySelector('[data-app-dialog] [data-cover-drop]')"));
      attach("[data-app-dialog] input[type=file]",colour);
      await waitFor("new front cover",()=>row("Orbit.wav").cover_file_id!==old);
      run("key","Escape");await waitFor("close artwork",()=>!evaluate("!!document.querySelector('[data-app-dialog]')"));
    };
    await replace("#682b58");
    const cover=row("Orbit.wav").cover_file_id;
    evaluate("document.querySelector('.record-disc').click()");
    await waitFor("disc controls",()=>button("Random CD"));
    attach("[data-disc-editor] input[type=file]","#427fff");
    await waitFor("new print",()=>text("Image added to Artwork"));
    run("click",".cd-adjust summary");
    await waitFor("rotation visible",()=>evaluate(`document.querySelector('[aria-label="CD Rotation"]').clientWidth>20`));
    run("drag",'[aria-label="CD Rotation"]',"-0.08");
    const angle=()=>evaluate(`Number(document.querySelector('[aria-label="CD Rotation"]').value)`);
    const dragged=angle();
    assert.ok(dragged<0&&dragged>-180,"Dragged to "+dragged);
    run("key","ArrowDown");
    assert.equal(angle(),dragged-1);
    assert.deepEqual(evaluate(`Array.from(document.querySelectorAll('.slider-value:popover-open'),el=>el.textContent)`),[(dragged-1)+"°"]);
    screenshot("slider-drag.png");
    evaluate("document.activeElement.blur()");
    setField("CD Rotation",23);setField("Disc reveal",64);
    assert.equal(evaluate(`document.querySelector('[aria-label="Disc reveal"]').getAttribute("aria-valuetext")`),"64%");
    console.log("Signed sliders, keyboard steps and live value bubbles passed");
    screenshot("disc-composition.png");
    click("Save CD");await waitFor("disc saved",()=>!!disc()?.imageId);
    assert.equal(row("Orbit.wav").cover_file_id,cover);
    const custom=disc();
    assert.notEqual(custom.imageId,cover);
    run("key","Escape");
    await replace("#18615e");
    assert.deepEqual(disc(),custom);
    await waitFor("CD picture",()=>evaluate("document.querySelector('.record-disc canvas').getContext('2d').getImageData(490,350,1,1).data[2]>200"));
    assert.ok(evaluate(`(()=>{
      const disc=document.querySelector(".record-disc"),r=disc.getBoundingClientRect();
      return disc.contains(document.elementFromPoint(r.right-r.width*.2,r.top+r.height*.5));
    })()`));
    screenshot("separate-cover.png");
    console.log("Separate cover and disc image import, rotation, exposure and update passed");
    process.exit(0);
  }
  const skinOnly=process.env.SORYPHASE_SKIN_ONLY==="1";
  if(skinOnly&&phase==="companion-restart"){
    const presets=JSON.parse(settings()["ui.skins"]);
    assert.equal(presets[0].design.player,"Vinyl");
    assert.equal(settings()["player.skin"],"Poster");
    assert.equal(settings()["ui.theme"],"soryphase");
    assert.equal(settings()["cd.default"],"Generated");
    assert.equal(JSON.parse(settings()["cd.song."+row("Orbit.wav").track_id]).title,"Night print");
    console.log("Saved design and independent fullscreen override persisted after restart");
    process.exit(0);
  }
  if(!skinOnly){
  await waitFor("automatic final and dated song",()=>badges()["Final cut"]===1&&badges().Origins===1);
  if(phase==="companion-restart"){
    assert.equal(settings()["ui.theme"],"soryphase");
    assert.ok(JSON.parse(settings()["ui.skins"]).some(s=>s.name==="Studio test" && s.base==="classic98" && s.css.includes("#a35840")));
    assert.ok(!evaluate("!!document.querySelector('#user-skin')"));
    assert.equal(badges()["Decision made"],1);
    assert.equal(row("Orbit.wav").lyrics,"First line\nSecond line");
    assert.equal(JSON.parse(settings()["lyrics.history."+row("Orbit.wav").track_id])[0].name,"Original");
    assert.ok(Object.values(settings()).some(v=>v.includes("Making a tape")));
    const pins=JSON.parse(settings()["artist.pins."+row("Orbit.wav").artist_id]);
    assert.deepEqual(pins,["Final cut","Origins"]);
    click("Artist profiles");
    await waitFor("saved artist",()=>button("Artist page"));
    click("Artist page");
    assert.equal(evaluate('document.querySelectorAll(".pin-strip figure").length'),2);
    assert.ok(!evaluate('!!document.querySelector(".pin-popup")'));
    console.log("Badge, two showcase pins and artist page persistence passed without a repeated popup");
    process.exit(0);
  }
  click("Home");
  run("click",".command-trigger");
  await waitFor("sidebar commands",()=>evaluate(`!!document.querySelector('[aria-label="Command palette"]')`));
  run("key","Escape");
  await waitFor("companion",()=>button("Companion"));
  const homeStyle=`(()=>{
    const badge=document.querySelector('.studio-nav button[aria-label="Home"] .bg-accent');
    const action=document.querySelector('[aria-label="Needs you"] article:last-child .btn');
    if(!badge||!action)return false;
    const style=getComputedStyle(badge);
    const bounds=action.getBoundingClientRect();
    const range=document.createRange();
    range.selectNodeContents(action);
    const label=range.getBoundingClientRect();
    const aligned=Math.abs((label.left-bounds.left)-(bounds.right-label.right))<1.5;
    return aligned&&label.left-bounds.left>=5&&style.color==="rgb(0, 0, 0)"&&style.backgroundColor==="rgb(232, 232, 237)";
  })()`;
  for(const [size,hover,name] of [["1040x620",'[aria-label="Needs you"] article:last-child .btn',"companion-home"],["1366x768",'.studio-nav button[aria-label="Home"]',"home-counter"]]){
    assert.equal(run("layout",size,homeStyle,join(process.env.SORYPHASE_SCREENSHOTS,name+".png"),hover),"true","Centred Home action and dark count on a pale accent");
  }
  console.log("Dashboard button text centred and sidebar counter contrast passed under hover at two sizes");
  click("Companion");
  await waitFor("auto badges",()=>text("Final cut"));
  assert.ok(!button("Log completion"));
  setField("Challenge category","2");
  evaluate(`document.querySelector('[aria-label="Inspect Final cut"]').scrollIntoView({block:"center"})`);
  screenshot("challenges.png");
  run("click",'[aria-label="Inspect Final cut"]');
  await waitFor("pin button",()=>button("Pin to artist page"));
  click("Pin to artist page");
  assert.ok(button("Remove from showcase"));
  screenshot("badge-detail.png");
  click("Remove from showcase");
  click("Pin to artist page");
  run("key","Escape");
  click("Progress");
  assert.equal(evaluate("document.querySelectorAll('.pin-case').length"),0);
  screenshot("levels.png");
  checkLabel("Automatic badges",false);
  await waitFor("opt out",()=>settings()["studio.progress"]==="off"&&!button("Challenges"));
  checkLabel("Automatic badges",true);
  click("Rewind");
  assert.ok(button("Waveform MP4"));
  screenshot("rewind.png");
  run("key","Escape");
  const f=row("Orbit.wav");
  const destination=resolve(root,"..","recaps");
  mkdirSync(destination);
  const snapshot=invoke("studio_snapshot",{id:f.id,destination});
  assert.deepEqual(readFileSync(snapshot),chordLoop(128,57,true));
  for(const movie of [false,true]){
    const path=invoke("studio_recap",{ids:[f.id],destination,movie,jobId:"sample"});
    const result=JSON.parse(execFileSync("ffprobe",["-v","error","-show_streams","-of","json",path],{encoding:"utf8"}));
    assert.ok(result.streams.some(s=>s.codec_type==="audio"));
    assert.equal(result.streams.some(s=>s.codec_type==="video"),movie);
    execFileSync("ffmpeg",["-v","error","-i",path,"-f","null","-"]);
  }
  console.log("Automatic badges, opt out, snapshot, WAV and MP4 decode passed");
  click("Artist profiles");
  await waitFor("artist",()=>button("Artist page"));
  click("Artist page");
  setField("Status","Making a tape");
  setField("Featured song",f.track_id);
  run("click",".pin-showcase summary");
  evaluate(`document.querySelector('[aria-label="Showcase Origins"]').scrollIntoView({block:"center"})`);
  run("click",'[aria-label="Showcase Origins"]');
  assert.equal(evaluate('document.querySelectorAll(".pin-strip figure").length'),2);
  click("Preview page");
  assert.ok(button("Play featured"));
  screenshot("artist-room.png");
  run("key","Escape");
  click("Library");
  await waitFor("song",()=>evaluate("!!document.querySelector('[data-track-row]')"));
  run("click","[data-track-row]");
  await waitFor("inspector workspace",()=>button("Open song workspace"));
  screenshot("library-inspector.png");
  run("click","[data-library-tools] button[popovertarget]");
  await waitFor("actions popover",()=>evaluate("!!document.querySelector('.studio-actions:popover-open')"));
  screenshot("library-actions.png");
  run("key","Escape");
  click("Open song workspace");
  await waitFor("branches",()=>button("Branches"));
  assert.ok(evaluate('!!document.querySelector("[data-app-dialog] [aria-label=\'Working title\']")'));
  screenshot("song-details.png");
  click("Master analysis");
  await waitFor("master report",()=>button("Hear loudest moment"),30000);
  assert.ok(Number.isFinite(row("Orbit.wav").true_peak_db));
  const report=invoke("master_report",{fileId:f.id});
  assert.ok(Number.isFinite(report.sample_peak_db)&&report.sample_peak_db<=report.loudness.true_peak_db+0.1);
  assert.ok(report.momentary.length>=140&&Number.isFinite(report.range));
  assert.ok(Math.abs(report.bands.reduce((a,b)=>a+b,0)-100)<0.001);
  assert.equal(report.spectrum.length,report.peaks.length);
  assert.ok(report.spectrum.length>100&&report.spectrum[0].length===96);
  if(process.env.SORYPHASE_SCREENSHOTS){
    await new Promise(resolve=>setTimeout(resolve,10000)); // let the badge notification clear
    run("layout","1366x850","true",join(process.env.SORYPHASE_SCREENSHOTS,"master-analysis.png"));
  }
  run("click",'[aria-label="Master spectrogram"]');
  await waitFor("graph playback",()=>evaluate('Array.from(document.querySelectorAll("[data-app-dialog] audio")).some(a=>!a.paused && a.currentTime>6)'));
  click("Hear highest peak");
  click("Hear loudest moment");
  run("key","Escape");
  assert.deepEqual(readFileSync(f.path),chordLoop(128,57,true));
  console.log("Integrated LUFS, peak, range, momentary trace, spectral energy, seek and original bytes passed");
  click("Lyrics & FL Studio");
  click("Write & drafts");
  setField("Write lyrics","First line\nSecond line");
  click("Sync");
  setField("Line 1 seconds","0.5");
  setField("Line 2 seconds","2");
  setField("Draft name","Original");
  click("Save version");
  click("Write");
  setField("Write lyrics","First line\nAdded line\nSecond line");
  click("Sync");
  assert.equal(evaluate('document.querySelector("[aria-label=\'Line 3 seconds\']").value'),"2");
  setField("Restore lyric draft","0");
  await waitFor("restored timing",()=>text("2 / 2 lines timed"));
  screenshot("lyrics-versions.png");
  click("Use as song draft");
  await waitFor("song draft in inspector and workspace",()=>evaluate('Array.from(document.querySelectorAll("[aria-label=Lyrics]")).filter(x=>x.value.includes("Second line")).length===2'));
  click("Save lyrics");
  await waitFor("saved song lyrics",()=>row("Orbit.wav").lyrics==="First line\nSecond line");
  console.log("Shared song fields, Write and Sync, named restore, timing and promotion passed");
  click("Branches");
  setField("Branch name","First recording");
  setField("Version suggestion","Keep that bass");
  click("Add suggestion");
  click("Accept");
  await waitFor("automatic badge for accepted proposal",()=>badges()["Decision made"]===1);
  await waitFor("badge popup",()=>evaluate('document.querySelector(".pin-popup")?.textContent.includes("Decision made")'));
  screenshot("badge-unlock.png");
  run("click",'[aria-label="Dismiss badge"]');
  assert.ok(!evaluate('!!document.querySelector(".pin-popup")'));
  screenshot("branches.png");
  run("key","Escape");
  const before=invoke("list_releases").length;
  assert.ok(!button("Open in release editor"));
  click("Release");
  await waitFor("quick editor",()=>button("Open full editor"));
  const quickId=invoke("list_releases")[0].id;
  await waitFor("genre validation",()=>evaluate('Array.from(document.querySelectorAll("button[title=\'Go to field\']")).some(b=>/genre/i.test(b.textContent))'));
  evaluate('Array.from(document.querySelectorAll("button[title=\'Go to field\']")).find(b=>/genre/i.test(b.textContent)).click()');
  await waitFor("genre field focused",()=>evaluate('document.activeElement.closest("label")?.textContent.includes("Genre")'));
  setField("Release title","Orbit extended");
  click("Open full editor");
  await waitFor("same saved draft in editor",()=>button("Recheck")&&text("Orbit extended"));
  assert.equal(invoke("list_releases").length,before+1);
  assert.equal(invoke("get_release",{id:quickId}).draft.title,"Orbit extended");
  assert.equal(invoke("get_release",{id:quickId}).draft.tracks[0].file_id,row("Orbit.wav").id);
  screenshot("full-release.png");
  console.log("Quick release to full editor retained edits on one draft");
  console.log("Artist customisation, version notes and new badge unlocked without confirmation");
  }
  click("Settings");
  await waitFor("appearance navigation",()=>button("Appearance"));
  click("Appearance");
  await waitFor("skin editor",()=>button("Windows 98"));
  if(skinOnly){
    const all=evaluate(`(async()=>{
      const themes=[...document.querySelectorAll('.theme-choice')];
      const ids=new Set();
      for(const theme of themes){
        theme.click();await new Promise(ok=>setTimeout(ok,75));
        ids.add(document.documentElement.dataset.theme);
      }
      return ids.size;
    })()`);
    assert.equal(all,37);
    console.log("All 37 interface themes switched in WebView2.");
  }
  for(const [label,id] of [["Paper","paper"],["Green Terminal","terminal"],["Stereo","oxide"],["Windows XP","xp"],["Windows 7","aero"],["Grunge","grunge"],["Horror","horror"],["Windows 98","classic98"]]){
    if(skinOnly&&id!=="classic98")continue;
    click(label);
    await waitFor(label,()=>evaluate("document.documentElement.dataset.theme")==id);
    screenshot("skin-"+id+".png");
    if(["xp","aero","horror","grunge"].includes(id)){
      click("Home");
      await waitFor("skin on Home",()=>button("Open library"));
      screenshot("home-"+id+".png");
      click("Settings");
      await waitFor("open appearance",()=>button("Appearance"));
      click("Appearance");
    }
  }
  click("Home");
  await waitFor("classic desktop",()=>button("Open library"));
  screenshot("home-98.png");
  click("Settings");
  await waitFor("settings",()=>button("Appearance"));
  click("Appearance");
  await waitFor("skin options",()=>button("Windows 98"));
  evaluate("document.querySelector('.skin-editor').open=true");
  click("Controls");
  setField("Corners",12);
  click("Fullscreen");
  setField("Player layout","Vinyl");
  setField("Cover size",85);
  click("Colours");
  screenshot("appearance-studio.png");
  setField("Default CD","Generated");
  const example=readFileSync("docs/purple.css","utf8");
  evaluate(`(()=>{
    const input=document.querySelector('.skin-editor input[type=file]');
    const transfer=new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(example)}],"purple.css",{type:"text/css"}));
    input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await waitFor("local import",()=>text("Imported for review."));
  assert.equal(evaluate("document.querySelector('.skin-editor textarea').value"),example.replaceAll("\r\n","\n"));
  setField("Skin name","Studio test");
  setField("Skin CSS",".btn {background-color:url(https://example.invalid/test)}");
  click("Preview for 20s");
  assert.ok(text("URLs")&&!evaluate("!!document.querySelector('#user-skin')"));
  setField("Skin CSS",":root { --color-accent: #a35840; } .btn { border-radius: 6px; }");
  click("Preview for 20s");
  await waitFor("preview",()=>evaluate("!!document.querySelector('#user-skin')"));
  click("Save & apply");
  await waitFor("saved preset",()=>button("Studio test"));
  click("Restore default");
  await waitFor("default",()=>evaluate("!document.querySelector('#user-skin')"));
  click("Studio test");
  evaluate("document.querySelector('.skin-editor .skin-stage button:nth-of-type(3)').click()");
  await waitFor("restore skin",()=>evaluate("getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim()==='#a35840'"));
  assert.equal(invoke("bootstrap").settings["ui.skinName"],"Studio test");
  const skinPath=join(root,"sample.soryskin");
  const item=JSON.parse(settings()["ui.skins"])[0];
  assert.equal(item.design.radius,12);
  assert.equal(item.design.player,"Vinyl");
  assert.equal(item.design.coverSize,85);
  const content=JSON.stringify({format:"soryskin",version:1,skin:item});
  invoke("export_skin",{destination:skinPath,content});
  assert.equal(readFileSync(skinPath,"utf8"),content);
  const duplicate=evaluate(`window.__TAURI_INTERNALS__.invoke("export_skin",${JSON.stringify({destination:skinPath,content})}).then(()=>false,()=>true)`);
  assert.ok(duplicate);
  click("Restore default");
  evaluate(`(()=>{
    const input=document.querySelector('.skin-editor input[accept=".css,.soryskin"]');
    const transfer=new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(readFileSync(skinPath,"utf8"))}],"sample.soryskin"));
    input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await waitFor("portable import",()=>text("Imported for review."));
  click("Fullscreen");
  assert.equal(evaluate("document.querySelector('[aria-label=\"Player layout\"]').value"),"Vinyl");
  click("Update & apply");
  click("Try fullscreen");
  await waitFor("try full preview",()=>evaluate("document.querySelector('[data-listener]')?.dataset.look==='Vinyl'"));
  run("key","Escape");
  await waitFor("preview closed",()=>!evaluate("!!document.querySelector('[data-listener]')"));
  console.log("Visual edit, portable import, export and conflict protection passed");
  evaluate("window.dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,altKey:true,code:'Backspace'}))");
  await waitFor("safe recovery",()=>evaluate("!document.querySelector('#user-skin')&&document.documentElement.dataset.theme==='soryphase'"));
  click("Home");
  console.log("Eight built-in skins, CSS restrictions, preview, save, restore and emergency reset passed");
  click("Library");
  await waitFor("track row",()=>evaluate("!!document.querySelector('[data-track-row]')"));
  run("click","[data-track-row]");
  run("click","[data-player] button[title^='Play / pause']");
  await waitFor("playback before skin changes",()=>evaluate("!document.querySelector('[data-player] audio').paused"));
  run("click",'[aria-label="Fullscreen player"]');
  await waitFor("fullscreen skin selector",()=>evaluate("!!document.querySelector('.look-switch')"));
  evaluate("document.querySelector('[data-player] audio').loop=true");
  const looks=evaluate("[...document.querySelector('.look-switch').options].slice(1).map(o=>o.value)");
  assert.equal(looks.length,19);
  for(const look of looks){
    console.log("Testing fullscreen",look);
    setField("Fullscreen skin",look);
    evaluate("document.querySelector('[data-listener]').dispatchEvent(new MouseEvent('mousemove',{bubbles:true}))");
    assert.equal(evaluate("document.querySelector('[data-listener]').dataset.look"),look);
    assert.ok(evaluate("document.querySelector('.listen-exit').getBoundingClientRect().right<=innerWidth"));
    if(["Cassette","Studio","Vinyl","Windows 98","Spectrogram","Horror","Lyrics","CD","2000s","Windows 98 Dark"].includes(look))screenshot("player-"+look+".png");
    if(look==="CD"){
      assert.ok(evaluate("!!document.querySelector('.song-disc canvas').ariaLabel.includes('Generated')"));
      const seed=evaluate("document.querySelector('.song-disc canvas').dataset.seed");
      click("Design");await waitFor("CD designer",()=>button("Random CD"));
      click("Random CD");
      assert.notEqual(evaluate("document.querySelector('[data-disc-editor] canvas').dataset.seed"),seed);
      setField("Disc title","Night print");click("Save CD");
      await waitFor("saved CD",()=>text("Saved for this song."));
      screenshot("disc-designer.png");
      const path=join(root,"disc.png");
      evaluate(`(async()=>{
        const c=document.querySelector('[data-disc-editor] canvas');
        const g=c.getContext("2d");
        if(g.getImageData(320,320,1,1).data[3] || g.getImageData(0,0,1,1).data[3] || !g.getImageData(200,200,1,1).data[3])throw Error("Transparency check");
        const bytes=await (await new Promise(r=>c.toBlob(r))).arrayBuffer();
        const name=new TextEncoder().encode(${JSON.stringify(path)});
        const body=new Uint8Array(name.length+1+bytes.byteLength);body.set(name);body.set(new Uint8Array(bytes),name.length+1);
        await window.__TAURI_INTERNALS__.invoke("export_cover",body.buffer);
        return true;
      })()`);
      assert.equal(readFileSync(path).toString("ascii",1,4),"PNG");
      run("key","Escape");await waitFor("return from designer",()=>evaluate("!document.querySelector('[data-disc-editor]')&&!!document.querySelector('[data-listener]')"));
      console.log("Automatic CD, randomise, per-song save, transparent centre and export passed");
    }
    if(["Studio","Spectrogram","Oscilloscope"].includes(look)){
      assert.ok(evaluate("!!document.querySelector('.signal canvas:not([hidden])')"),look);
    }
  }
  assert.equal(settings()["ui.theme"],"soryphase");
  assert.ok(evaluate("!document.querySelector('[data-player] audio').paused"));
  run("key","Escape");
  console.log("All 19 fullscreen layouts, analysis canvases and independent UI theme passed");
  process.exit(0);
}
const queueState=()=>JSON.parse(invoke("bootstrap").settings["video.renderQueue.v1"]||"null");
const lastJobs=()=>queueState()?.batches.at(-1)?.jobs;
const openQueue=()=>evaluate(`document.querySelector('button[aria-label="Render queue"]').click()`);
if(process.env.VESTIGE_SMOKE_PHASE==="queue-restart"){
  assert.deepEqual(lastJobs().map(j=>j.status),["Queued","Queued","Queued"]);
  const folder=lastJobs()[0].folder;
  await waitFor("queue player available",()=>button("Studio"));
  click("Studio");
  screenshot("restored-player.png");
  await waitFor("restored deduplicated playback queue",()=>evaluate('Array.from(document.querySelectorAll("h3")).some(h=>h.textContent==="Queue · 2")'));
  assert.ok(evaluate("document.querySelector('[data-player] audio').paused"));
  run("key","Escape");
  console.log("Restored queue filtered removed and duplicate entries and stayed paused");
  click("Videos");
  await waitFor("render queue",()=>evaluate(`!!document.querySelector('button[aria-label="Render queue"]')`));
  openQueue();
  await waitFor("restored queue paused",()=>button("Resume queue"));
  const elapsed=evaluate(`(async()=>{
    const find=()=>[...document.querySelectorAll(".recipe-row")].find(el=>el.innerText.includes("Rendering"));
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    [...document.querySelectorAll("button")].find(b=>b.textContent==="Resume queue").click();
    for(let i=0;i<200&&!find();i++)await wait(25);
    await wait(350);
    const active=find();
    if(!active)throw Error("No active job");
    const start=performance.now();
    active.querySelector("button").click();
    for(let i=0;i<200&&!active.innerText.includes("Cancelled");i++)await wait(25);
    return performance.now()-start;
  })()`);
  await waitFor("cancel and continue",()=>lastJobs().map(j=>j.status).join()==="Cancelled,Done,Done",120000);
  assert.equal(readdirSync(folder).length,2);
  screenshot("queue-recovered.png");
  click("Open project");
  await waitFor("source project",()=>!button("Retry elsewhere…")&&button("Batch export"));
  openQueue();
  await waitFor("reopen queue",()=>button("Retry"));
  click("Retry");
  await waitFor("retry cancelled render",()=>lastJobs().every(j=>j.status==="Done"),90000);
  assert.equal(readdirSync(folder).length,3);
  click("Close");
  click("Library");
  run("click",'[aria-label="Background jobs"]');
  await waitFor("shared jobs",()=>button("Review upload")&&button("YouTube…"));
  screenshot("background-jobs.png");
  click("Review upload");
  await waitFor("failed upload recovery",()=>button("Open video project"));
  click("Open video project");
  await waitFor("source from upload",()=>button("Batch export"));
  console.log("Render and simulated failed upload project links passed");
  click("Settings");
  click("About");
  await waitFor("update options",()=>button("Check now")&&button("Open releases"));
  const daily="Check GitHub on startup, once a day";
  assert.ok(!invoke("bootstrap").settings["updates.daily"]);
  for(const enabled of [true,false]){
    checkLabel(daily,enabled);
    await waitFor("update preference",()=>invoke("bootstrap").settings["updates.daily"]===(enabled?"on":"off"));
  }
  screenshot("updates.png");
  console.log("Opt-in release checks and preference persistence passed");
  console.log("Queue restart, active cancellation ("+Math.round(elapsed)+" ms), cleanup, continuation and retry passed");
  process.exit(0);
}
if (process.env.SORYPHASE_EDITORS_ONLY === "1") {
  const path = exportWav("Long captions.wav", true);
  const art=join(root,"Signal.png");
  writeFileSync(art,demoCover());
  utimesSync(art,new Date(0),new Date(Date.now()-5000));
  const rootId=invoke("add_root",{path:root,recursive:true,allowDrive:false});
  invoke("start_scan",{rootId});
  await waitFor("sources indexed",()=>row("Long captions.wav") && row("Signal.png"));
  const screenDir=process.env.SORYPHASE_SCREENSHOTS||root;
  mkdirSync(screenDir,{recursive:true});
  for(const [page,selector] of [
    ["Settings",".preferences"],["Calendar",".schedule"],["YouTube uploads",".publishing"],
    ["Collaborators",".contacts"],["Artist profiles",".artist-page"],["Collections",".collection-page"],
    ["History",".history-page"],["Autopilot",".review-page"],
  ]){
    click(page);
    await waitFor(page,()=>evaluate("!!document.querySelector('"+selector+"')"));
    if(page==="Settings"){
      setField("Find a setting","webhook");
      assert.equal(evaluate("document.querySelector('.preferences nav button').textContent"),"Discord");
      click("Discord");
      await waitFor("settings jump",()=>evaluate("document.querySelector('.preferences nav [aria-current]')?.textContent==='Discord'"));
      setField("Find a setting","");
      click("Appearance");
    }
    if(page==="Calendar"){
      click("Today");
      assert.ok(button("Show whole month"));
      click("Add on this day");
      setField("Event title","Listening session");
      setField("Time (optional)","17:45");
      setField("Event notes","Check the ending");
      const eventDate=evaluate("document.querySelector('[data-app-dialog] input[type=date]').value");
      click("Save event");
      await waitFor("personal event",()=>text("Listening session")&&text("17:45"));
      const storedEvents=()=>JSON.parse(invoke("bootstrap").settings["calendar.personal.v1"]??"[]");
      assert.equal(storedEvents()[0].notes,"Check the ending");
      click("Home");
      await waitFor("event on Home",()=>text("Listening session"));
      evaluate(`[...document.querySelectorAll(".agenda button")].find(el=>el.textContent.includes("Listening session")).click()`);
      await waitFor("calendar date from Home",()=>text("Agenda · "+eventDate));
      click("Show whole month");
    }
    if(page==="Collaborators"){
      click("Add collaborator");
      setField("Collaborator name","Signal Studio");
      setField("Preferred BPM range","138–144");
    }
    if(page==="History") { click("Scans"); await waitFor("scan history",()=>text("Long captions.wav")||text("exports")); }
    for(const size of ["1040x620","1366x768"]){
      const fits=`(()=>{const el=document.querySelector('${selector}');return el.scrollWidth<=el.clientWidth+1 && el.clientHeight>200 && el.getBoundingClientRect().bottom<=innerHeight+1})()`;
      assert.equal(run("layout",size,fits,join(screenDir,selector.slice(1)+"-"+size+".png")),"true",page+" fits "+size);
    }
    if(page==="Calendar"){
      run("click",".event-row[data-kind=personal]");
      setField("Event title","Finish cover");
      setField("Event type","Artwork");
      setField("Event date","2032-02-29");
      click("Save event");
      await waitFor("moved event",()=>text("Agenda · 2032-02-29")&&text("Finish cover"));
      run("click",".event-row[data-kind=personal]");
      click("Remove event");
      click("Keep event");
      click("Remove event");
      click("Confirm removal");
      await waitFor("event removed",()=>!text("Finish cover")&&invoke("bootstrap").settings["calendar.personal.v1"]==="[]");
      run("click",".calendar-day","double");
      await waitFor("double click event",()=>button("Cancel")&&text("Event title"));
      click("Cancel");
      console.log("Personal event save, Home link, leap-day reschedule, confirmed removal and double click passed");
    }
    if(page==="Autopilot"){
      click("New recipe");
      setField("Recipe name","Caption edits");
      setField("Audio format","wav");
      setField("Filename contains","CAPTIONS");
      setField("Tag name","Review mix");
      click("Add step");
      setField("Tag name 2","Second step");
      assert.ok(text("1 song currently eligible"));
      screenshot("recipe-editor.png");
      click("Save recipe");
      await waitFor("recipe saved",()=>button("Review (1)"));
      click("Review (1)");
      assert.ok(!button("Apply recipe (1)"));
      click("Select matches");
      click("Apply recipe (1)");
      await waitFor("recipe applied",()=>button("Review (0)")&&row("Long captions.wav").tags.includes("Review mix"));
      assert.ok(row("Long captions.wav").tags.includes("Second step"));
      click("Undo recipe");
      await waitFor("recipe undo",()=>button("Review (1)")&&!row("Long captions.wav").tags.includes("Review mix"));
      assert.ok(!row("Long captions.wav").tags.includes("Second step"));
      console.log("Multi-step recipe preview, approval, duplicate suppression and undo passed");
    }
    if(page==="Collaborators") click("Cancel");
  }
  console.log("Eight management screens, search, settings jump, agenda, contact form and history passed at both sizes");
  const stableMenu = async selector => {
    await waitFor(selector,()=>evaluate("!!document.querySelector('"+selector+"')"));
    const rect=()=>evaluate("JSON.stringify(document.querySelector('"+selector+"').getBoundingClientRect())");
    await waitFor("row settled",()=>evaluate(`(()=>{const e=document.querySelector("${selector}");const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`));
    const before=rect();
    run("click",selector,"right");
    await waitFor("context menu",()=>evaluate("!!document.querySelector('[role=menu]')"));
    assert.equal(rect(),before,"Opening a context menu must not shift "+selector);
    run("key","Escape");
    await waitFor("menu closed",()=>evaluate("!document.querySelector('[role=menu]')"));
  };
  click("Library");
  click("Tracks");
  await stableMenu("[data-track-row]");
  run("click",".version-caret");
  await waitFor("expand version",()=>evaluate("!!document.querySelector('[data-version-row]')"));
  run("click",".version-caret");
  await waitFor("collapse version",()=>evaluate("!document.querySelector('[data-version-row]')"));
  const dropped=resolve(root,"..","Drop fixture");
  mkdirSync(join(dropped,"nested"),{recursive:true});
  const take=join(dropped,"Incoming 反響.wav");
  writeFileSync(take,wav);
  writeFileSync(join(dropped,"nested","Nested take.wav"),wav);
  for(const name of [take,join(dropped,"nested","Nested take.wav")])utimesSync(name,new Date(0),new Date(Date.now()-5000));
  run("drop","[data-library-tools]",take);
  await waitFor("loose file review",()=>button("Scan selected folders"));
  assert.ok(text("Drop fixture"));
  assert.equal(evaluate("document.querySelectorAll('[data-app-dialog] input[type=checkbox]')[1].checked"),false);
  click("Cancel");
  assert.equal(row("Incoming 反響.wav"),undefined);
  run("drop","[data-library-tools]",dropped);
  await waitFor("folder review",()=>button("Scan selected folders"));
  assert.equal(evaluate("document.querySelectorAll('[data-app-dialog] input[type=checkbox]')[1].checked"),true);
  click("Cancel");
  console.log("Windows file and folder drop review and cancel passed");
  evaluate(`document.querySelector('[data-track-row] button[title="Edit title"]').click()`);
  evaluate(`document.querySelector('input[aria-label="Edit title"]').focus()`);
  setField("Edit title","New title");
  evaluate(`document.querySelector('input[aria-label="Edit title"]').blur()`);
  await waitFor("inline save",()=>row("Long captions.wav").title==="New title");
  run("key","z","ctrl");
  await waitFor("undo metadata",()=>row("Long captions.wav").title==="Long captions");
  run("click","[data-track-row]");
  run("click",'[data-player] button[aria-label="Play audio"]');
  await waitFor("playing",()=>evaluate("document.querySelector('[data-player] audio').currentTime>0"));
  if(process.env.SORYPHASE_SCREENSHOTS){
    mkdirSync(process.env.SORYPHASE_SCREENSHOTS,{recursive:true});
    run("layout","1320x850","true",join(process.env.SORYPHASE_SCREENSHOTS,"player-dock.png"));
  }
  run("click",'[data-player] button[title="Floating mini-player"]');
  assert.ok(evaluate("document.querySelector('[data-player]').scrollWidth<=document.querySelector('[data-player]').clientWidth"));
  run("layout","1320x850","true",join(process.env.SORYPHASE_SCREENSHOTS||resolve(root,".."),"mini-player.png"));
  run("click",'[data-player] button[title="Dock player"]');
  if(evaluate("!!document.querySelector('[aria-label=\"Pause audio\"]')"))run("click",'[aria-label="Pause audio"]');
  await waitFor("docked player paused",()=>evaluate("document.querySelector('[data-player] audio').paused"));
  run("click",'[aria-label="Seek audio"]');
  run("key","b","ctrl");
  await waitFor("bookmark stored against file",()=>JSON.parse(invoke("bootstrap").settings["cues."+row("Long captions.wav").id]||"[]").some(c=>Math.abs(c.at-2)<.15));
  await waitFor("docked waveform midpoint",()=>evaluate("Math.abs(document.querySelector('[data-player] audio').currentTime-2)<0.15"));
  click("Studio");
  click("Full screen");
  const nativeFull=()=>invoke("plugin:window|is_fullscreen",{label:"main"});
  const listener=()=>evaluate("!!document.querySelector('[data-listener][open]')");
  const entered=()=>listener()&&nativeFull();
  const returned=()=>!listener()&&!nativeFull();
  await waitFor("Studio to Windows fullscreen",entered);
  assert.ok(evaluate("Math.abs(document.querySelector('[data-player] audio').currentTime-2)<0.15"));
  setField("Fullscreen position","1.25");
  await waitFor("scrub from fullscreen",()=>evaluate("Math.abs(document.querySelector('[data-player] audio').currentTime-1.25)<.1"));
  run("key","Escape");
  await waitFor("return to Studio",()=>returned()&&button("Mark hook"));
  click("Shortlist");
  await waitFor("review current queue",()=>button("Play remaining"));
  click("Play remaining");
  await waitFor("resume queue",()=>!button("Play remaining")&&evaluate("!document.querySelector('[data-player] audio').paused"));
  run("click",'[aria-label="Pause audio"]');
  await waitFor("persistent queue",()=>JSON.parse(invoke("bootstrap").settings["player.queue"]||"[]").includes(row("Long captions.wav").id));
  console.log("Studio queue to Shortlist and back passed");
  run("key","F11");
  await waitFor("F11 opens native fullscreen",entered);
  run("key","F11");
  await waitFor("F11 returns to library",returned);
  console.log("Native fullscreen, scrub, Studio return and F11 passed");
  click("Clear selection");
  run("click","[data-track-row]","double");
  run("layout","1320x850","true",join(process.env.SORYPHASE_SCREENSHOTS||resolve(root,".."),"open-workspace.png"));
  await waitFor("workspace",()=>evaluate("document.querySelector('[data-app-dialog]')?.textContent.includes('Song workspace')"));
  click("Branches");
  click("Prefer");
  await waitFor("master eligible",()=>button("Lock master"));
  click("Lock master");
  await waitFor("master locked",()=>button("Unlock master"));
  click("Unlock master");
  await waitFor("master unlocked",()=>button("Lock master"));
  run("key","Escape");
  const xTitle=()=>evaluate("document.querySelector('[data-track-row] .pinned-title').getBoundingClientRect().x");
  const left=xTitle();
  assert.ok(evaluate("document.querySelector('[data-file-columns]').scrollLeft=110"));
  await waitFor("title stayed visible",()=>evaluate("document.querySelector('[data-file-columns]').scrollLeft>0")&&Math.abs(left-xTitle())<1);
  run("key","t","ctrl");
  await waitFor("second tab",()=>evaluate("document.querySelectorAll('[title=\"Close library tab\"]').length===2"));
  setField("Search library","different song");
  run("click",'[title="Duplicate current tab"]');
  assert.equal(evaluate("document.querySelector('#search').value"),"different song");
  run("click",'[title="Close library tab"]');
  click("Settings");
  click("Drive");
  const quickDrive="One-click private uploads · skip sharing options";
  assert.ok(evaluate("!document.querySelector('#settings-drive input[type=checkbox]').checked"));
  checkLabel(quickDrive,true);
  checkLabel(quickDrive,false);
  click("Data");
  click("Back up now");
  await waitFor("verified snapshot",()=>button("Restore…")&&text("Snapshot verified"));
  click("Artwork");
  await stableMenu("[data-artwork-card]");
  run("click","[data-artwork-card]");
  run("click",".inspector-fold summary");
  await waitFor("Drive inspector",()=>button("Google Drive…"));
  click("Google Drive…");
  assert.ok(button("Upload privately"));
  checkLabel("Anyone with the link can view and download",true);
  assert.ok(button("Upload and share"));
  click("Cancel");
  click("Google Drive…");
  assert.ok(button("Upload privately"));
  click("Cancel");
  console.log("Drive options and private defaults passed without cloud transfer");
  click("Edit artwork…");
  await waitFor("artwork loaded",()=>text("720 × 1280 px"));
  const shotDir=process.env.SORYPHASE_SCREENSHOTS || resolve(root,"..");
  const checkWorkspace=(selector,name,size="1040x620")=>{
    assert.equal(run("layout",size,`(()=>{
      const el=document.querySelector(${JSON.stringify(selector)});
      const r=el.getBoundingClientRect();
      return r.width>0 && r.height>0 && r.left>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1 &&
        [...el.querySelectorAll(".work-nav,.work-tools,.release-scroll")].every(node=>node.scrollWidth<=node.clientWidth+1);
    })()`,join(shotDir,name+".png")),"true",name);
  };
  const jumpTool=(label,section)=>{
    run("click",'nav[aria-label="'+label+'"] button:nth-child('+section+')');
    assert.ok(evaluate(`(()=>{
      const nav=document.querySelector('nav[aria-label="${label}"]');
      const tool=nav.closest("[data-work-scroll]").querySelectorAll("[data-work-section]")[${section-1}];
      const r=tool.getBoundingClientRect();
      return r.bottom>nav.getBoundingClientRect().bottom && r.top<nav.parentElement.getBoundingClientRect().bottom;
    })()`),label+" section "+section);
  };
  jumpTool("Artwork tools",2);
  setField("Grain","12");
  checkWorkspace(".art-workbench","art-effects");
  jumpTool("Artwork tools",4);
  setField("Cover text","Signal");
  click("Add another text layer");
  setField("Cover text","Second");
  assert.ok(button("Signal"));
  evaluate(`(async()=>{
    const input=document.querySelector('[data-app-dialog] input[type=file]');
    const canvas=document.createElement("canvas");
    canvas.getContext("2d").fillRect(0,0,300,150);
    const data=new DataTransfer();
    const blob=await new Promise(done=>canvas.toBlob(done));
    data.items.add(new File([blob],"Overlay.png",{type:"image/png"}));
    input.files=data.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
  })()`);
  await waitFor("picture layer loaded",()=>button("Remove image"));
  setField("Image opacity 1","35");
  click("Remove image");
  click("Undo");
  assert.ok(button("Remove image"));
  jumpTool("Artwork tools",5);
  checkWorkspace(".art-workbench","art-output","1366x768");
  run("key","Escape");
  console.log("Stable track and artwork menus, inline edit and undo, playback, floating player and workspace passed");
  click("Videos");
  await waitFor("video projects",()=>button("New video"));
  click("New video");
  setField("Video title","Long captions");
  setField("Music",row("Long captions.wav").id);
  setField("Image or video",row("Signal.png").id);
  click("Use full audio");
  checkWorkspace(".video-workbench","cut-small");
  run("click",'[aria-label="Hide video list"]');
  jumpTool("Video tools",2);
  checkWorkspace(".video-workbench","cut-timing","1366x768");
  run("click",'[aria-label="Show video list"]');
  jumpTool("Video tools",3);
  setField("Add picture layer",row("Signal.png").id);
  setField("Start X layer 1","10");
  setField("End X layer 1","80");
  jumpTool("Video tools",4);
  click("Time lyrics");
  click("Paste lyrics");
  setField("Plain lyrics","One\nTwo");
  click("Use lyrics");
  const lyricRows=()=>evaluate(`[...document.querySelectorAll('textarea[aria-label^="Lyric line "]')].map(el=>el.value)`);
  assert.deepEqual(lyricRows(),["One","Two"]);
  click("Paste lyrics");
  setField("Plain lyrics","Three");
  click("Append lines");
  assert.deepEqual(lyricRows(),["One","Two","Three"]);
  click("Undo");
  assert.deepEqual(lyricRows(),["One","Two"]);
  const lrc=Array.from({length:100},(_,i)=>"[00:0"+(i/25).toFixed(2)+"]"+(i===50?"Playing quietly · jumping again":"Line "+(i+1))).join("\n");
  evaluate(`(() => {
    const input=document.querySelector('input[accept=".lrc,.txt,.srt"]');
    const d=new DataTransfer();
    d.items.add(new File([${JSON.stringify(lrc)}],"words.lrc",{type:"text/plain"}));
    input.files=d.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
  })()`);
  await waitFor("imported 100 lines",()=>text("100 / 100 lines timed"));
  click("Start timing");
  run("key","Space");
  await waitFor("line advanced",()=>evaluate("document.querySelector('[aria-label=\"Line 2 seconds\"]').parentElement.classList.contains('bg-accent-soft')"));
  click("Back");
  click("Add lyrics");
  setField("Timeline playhead","1.25");
  assert.equal(evaluate("document.querySelector('[data-caption]').textContent"),"Line 32");
  run("click",".video-workbench header button[popovertarget]");
  await waitFor("project menu",()=>evaluate("!!document.querySelector('.studio-actions:popover-open')"));
  screenshot("project-menu.png");
  run("key","Escape");
  click("Save project");
  await waitFor("saved captions",()=>invoke("list_videos").length===1);
  const id=invoke("list_videos")[0].id;
  const draft=invoke("get_video",{id}).draft;
  const template=invoke("save_video_template",{name:"Fresh",draft});
  assert.equal(template.draft.timeline.layers?.length??0,0);
  assert.equal(draft.timeline.layers.length,1);
  assert.equal(template.draft.timeline.studio.captions.length,0);
  assert.equal(draft.timeline.studio.captions.length,100);
  const destination=resolve(root,"..","outputs");
  mkdirSync(destination);
  const render=invoke("render_video",{id,destination});
  execFileSync("ffmpeg",["-v","error","-i",render.path,"-f","null","-"]);
  const conflict=render.path.replace(/\.mp4$/i," - 720x720.mp4");
  writeFileSync(conflict,"keep this file",{flag:"wx"});
  click("Batch export");
  setField("Export folder",destination);
  click("Save and export (3)");
  await waitFor("batch conflict",()=>button("Retry remaining (1)")&&text("2 of 3 saved"),150000);
  screenshot("batch-conflict.png");
  assert.equal(readFileSync(conflict,"utf8"),"keep this file");
  const retryFolder=join(destination,"retry");
  mkdirSync(retryFolder);
  setField("Export folder",retryFolder);
  click("Retry remaining (1)");
  await waitFor("batch completion",()=>button("Close")&&text("3 of 3 saved"),90000);
  screenshot("batch-outputs.png");
  const renderedProject=invoke("get_video",{id});
  assert.equal(renderedProject.draft.aspect,draft.aspect);
  assert.equal(renderedProject.exports.length,4);
  for(const size of ["1280x720","720x1280","720x720"]){
    const output=renderedProject.exports.find(e=>e.path.endsWith(" - "+size+".mp4"));
    assert.ok(output,size+" registered");
    const info=JSON.parse(execFileSync("ffprobe",["-v","error","-show_streams","-of","json",output.path],{encoding:"utf8"}));
    const video=info.streams.find(s=>s.codec_type==="video");
    assert.equal(video.width+"x"+video.height,size);
    assert.ok(info.streams.some(s=>s.codec_type==="audio"));
    execFileSync("ffmpeg",["-v","error","-i",output.path,"-f","null","-"]);
  }
  click("Close");
  console.log("Batch export, collision preservation, retry, three canvas sizes and audio decoding passed");
  openQueue();
  click("Pause queue");
  click("Close");
  const pendingFolder=join(destination,"pending");
  mkdirSync(pendingFolder);
  click("Batch export");
  setField("Export folder",pendingFolder);
  click("Save and export (3)");
  await waitFor("paused queue saved",()=>queueState()?.paused&&lastJobs()?.every(j=>j.status==="Queued"&&j.folder===pendingFolder));
  click("Run in background");
  const request={projectId:id,exportPath:join(destination,"test.mp4"),title:"Recovery test",tags:[]};
  invoke("set_setting",{key:"youtube.activity."+id+"."+request.exportPath,value:JSON.stringify({request,state:"failed",updatedAt:Date.now(),error:"Offline test"})});
  const lyrics=join(destination,"lyrics.lrc");
  invoke("export_lyrics",{destination:lyrics,content:lrc});
  assert.equal(readFileSync(lyrics,"utf8"),lrc);
  assert.deepEqual(readFileSync(path),wav);
  console.log("100-line LRC import, Space sync, native subtitle export, template isolation, MP4 decoding and originals passed");
  evaluate("(()=>{window.listenerErrors=[]; window.addEventListener('error',e=>window.listenerErrors.push(e.message+' '+e.error?.stack));})()");
  run("click",'[aria-label="Fullscreen player"]');
  await waitFor("player bar to fullscreen",entered);
  // Measure the actual font below the baseline, including the clamped title in panel mode.
  const glyphsFit = `(() => {
    const title=document.querySelector(".listen-info h1");
    const probe=title.cloneNode(false);
    probe.style.cssText="position:absolute;visibility:hidden;width:100vw;top:0;left:0";
    probe.textContent="gyjpq";
    const marker=document.createElement("span");
    marker.style.cssText="display:inline-block;height:0;width:1px;vertical-align:baseline";
    probe.append(marker);
    title.after(probe);
    const style=getComputedStyle(probe);
    const ctx=document.createElement("canvas").getContext("2d");
    ctx.font=style.fontWeight+" "+style.fontSize+" "+style.fontFamily;
    const ink=ctx.measureText("gyjpq").actualBoundingBoxDescent;
    const space=probe.getBoundingClientRect().bottom-marker.getBoundingClientRect().top;
    probe.remove();
    return ink>0 && space>=ink;
  })()`;
  run("click","[data-listener] header button:nth-of-type(2)");
  await waitFor("lyrics",()=>evaluate("document.querySelectorAll('.listen-words button').length===100"));
  evaluate("document.querySelectorAll('.listen-words button')[50].click()");
  assert.deepEqual(evaluate("window.listenerErrors"),[]);
  await waitFor("lyric seeks",()=>evaluate("Math.abs(document.querySelector('[data-player] audio').currentTime-2)<.08"));
  await waitFor("timed line active",()=>evaluate(`document.querySelector('.listen-words [aria-current=true]')?.textContent==="Playing quietly · jumping again"`));
  assert.equal(run("layout","1040x620",`(()=>{
    const list=document.querySelector('.listen-words').getBoundingClientRect();
    const line=document.querySelector('.listen-words [aria-current=true]').getBoundingClientRect();
    const active=getComputedStyle(document.querySelector('.listen-words [aria-current=true]'));
    const other=getComputedStyle(document.querySelector('.listen-words [aria-current=false]'));
    return active.boxShadow==='none'&&active.paddingLeft===other.paddingLeft&&line.top>=list.top&&line.bottom<=list.bottom;
  })()`,join(process.env.SORYPHASE_SCREENSHOTS||destination,"fullscreen-lyrics.png")),"true","active lyric visible after resize");
  assert.ok(evaluate(glyphsFit),"title descenders fit above lyrics");
  run("click",'[aria-label="Exit fullscreen"]');
  await waitFor("window restored",returned);
  const records=["After Hours 132bpm Dmin","Blue Noise 145bpm","Crossfade 95bpm","Downstream 102bpm","Echo Trace 138bpm","Friction 120bpm","Glowing quietly 98bpm","Half Light 165bpm","In Orbit 150bpm","June 144bpm","Kite 130bpm","Low Tide 94bpm"];
  for(const title of records)exportWav(title+".wav",true);
  invoke("start_scan",{rootId});
  await waitFor("additional recordings",()=>row("Low Tide 94bpm.wav"));
  click("Library");
  click("Deck");
  await waitFor("deck",()=>evaluate("!!document.querySelector('[data-deck-row]')"));
  evaluate("document.querySelector('[data-deck-row]').parentElement.parentElement.scrollTop=0");
  const firstVisible=()=>evaluate(`(()=>{
    const rows=Array.from(document.querySelectorAll("[data-deck-row]"));
    const bounds=rows[0].parentElement.parentElement.getBoundingClientRect();
    const visible=rows.filter(el=>el.getBoundingClientRect().top>=bounds.top&&el.getBoundingClientRect().bottom<=bounds.bottom);
    if(!visible.length)throw Error("No visible deck rows");
    visible[0].setAttribute("data-visible-entry","");
    return visible[1]?.querySelector(".font-medium")?.textContent;
  })()`);
  assert.equal(evaluate("getComputedStyle(document.querySelector('.layout-switch [aria-pressed=true]')).boxShadow"),"none");
  firstVisible();
  await stableMenu("[data-visible-entry]");
  const sizes=process.env.SORYPHASE_SCREENSHOTS||destination;
  const shotLayout=(size,name)=>{
    const fit=run("layout",size,`(()=>{
      const stage=document.querySelector("[data-deck-stage]");
      const first=document.querySelector("[data-deck-row]");
      return stage.scrollWidth<=stage.clientWidth+1 && stage.scrollHeight<=stage.clientHeight+1 &&
        first.getBoundingClientRect().top<document.querySelector("[data-player]").getBoundingClientRect().top;
    })()`,join(sizes,name+".png"));
    assert.equal(fit,"true",name+" should fit");
  };
  shotLayout("1366x768","deck");
  shotLayout("1040x620","deck-small");
  run("click",'[aria-label="Collapse sidebar"]');
  await waitFor("narrow sidebar",()=>evaluate("!!document.querySelector('.nav-rail')"));
  shotLayout("1040x620","rail");
  assert.equal(run("layout","1040x620",`document.querySelector('.rail-label')?.textContent==='Videos'`,join(sizes,"rail-hover.png"),'.nav-rail [aria-label="Videos"]'),"true");
  assert.ok(evaluate(`[...document.querySelectorAll(".nav-rail button")].every(b=>{
    const center=el=>{const r=el.getBoundingClientRect();return r.x+r.width/2};
    return Math.abs(center(b)-center(b.closest("nav")))<1 && Math.abs(center(b)-center(b.querySelector("svg")))<1;
  })`),"rail icons and buttons centred");
  run("click",'[aria-label="Expand sidebar"]');
  evaluate("document.querySelectorAll('[data-visible-entry]').forEach(el=>el.removeAttribute('data-visible-entry'))");
  const nextName=firstVisible();
  run("click","[data-visible-entry] button:last-child");
  run("key","ArrowDown");
  run("key","Space");
  await waitFor("second track playing",()=>evaluate("document.querySelector('[data-deck-stage]').textContent.includes("+JSON.stringify(nextName)+")&&!document.querySelector('[data-player] audio').paused"));
  run("click",'[aria-label="Deck playback"]');
  await waitFor("deck paused",()=>evaluate("document.querySelector('[data-player] audio').paused"));
  run("click",'[aria-label="Fullscreen player"]');
  await waitFor("fullscreen deck",entered);
  run("click",'[data-listener] [aria-label="Repeat track"]');
  run("key","Space");
  await waitFor("unpaused",()=>evaluate("!document.querySelector('[data-player] audio').paused"));
  for(const size of ["1366x768","1040x620"]){
    assert.equal(run("layout",size,`(()=>{
      const main=document.querySelector('[data-listener] main').getBoundingClientRect();
      const controls=document.querySelector('.listen-bar').getBoundingClientRect();
      return main.bottom<controls.top&&controls.bottom<=innerHeight;
    })()`,join(sizes,"player-"+size+".png")),"true");
    assert.ok(evaluate(glyphsFit),"fullscreen title descenders fit at "+size);
  }
  evaluate("document.querySelector('[data-listener]').dispatchEvent(new MouseEvent('mousemove',{bubbles:true}))");
  await waitFor("auto hide",()=>evaluate("document.querySelector('[data-listener]').dataset.idle==='true'"));
  evaluate("document.querySelector('[data-listener]').dispatchEvent(new MouseEvent('mousemove',{bubbles:true}))");
  run("click",'[data-listener] header button:nth-of-type(3)');
  await waitFor("queue",()=>evaluate("document.querySelectorAll('.listen-list button').length===13"));
  run("layout","1320x800","true",join(sizes,"fullscreen-queue.png"));
  const beforeTrack=evaluate("document.querySelector('[data-listener] h1').textContent");
  run("click",'[data-listener] [aria-label="Next"]');
  await waitFor("next song",()=>entered()&&evaluate("document.querySelector('[data-listener] h1').textContent")!==beforeTrack);
  setField("Fullscreen volume","0.4");
  run("key","Escape");
  await waitFor("return while playing",()=>returned()&&evaluate("!document.querySelector('[data-player] audio').paused&&document.querySelector('[data-player] audio').volume===.4"));
  run("click",'[data-player] [aria-label="Pause audio"]');
  click("Settings");
  setField("Player bar","compact");
  await waitFor("compact dock",()=>evaluate("document.querySelector('[data-player]').clientHeight<=54"));
  click("Library");
  assert.deepEqual(evaluate("window.listenerErrors"),[]);
  console.log("Lyrics, native playback, queue navigation, volume, control fading and compact bar passed");
  click("Covers");
  click("Compact cards");
  await waitFor("dense covers",()=>evaluate("document.querySelectorAll('.sleeve-row').length===13"));
  run("layout","1320x800","true",join(sizes,"compact-cards.png"));
  click("Tracks");
  await waitFor("detailed table restored",()=>evaluate("!!document.querySelector('[data-track-row]')"));
  for(const [tab,selector] of [["Tracks","[data-track-row]"],["Files","[data-table] [draggable=true]"]]){
    click(tab);
    await waitFor(tab+" rows",()=>evaluate(`document.querySelectorAll('${selector}').length>=3`));
    const cell=i=>selector+":nth-child("+i+") [data-column=title]";
    run("click",cell(1));
    run("click",cell(3),"ctrl");
    const multiple=JSON.parse(run("library-drag",cell(1)));
    assert.ok(multiple?.native,tab+" intercepts the web drag for Windows");
    assert.equal(new Set(multiple.ids).size,2,tab+" preserves Ctrl selection");
    run("click",cell(1));
    run("click",cell(3),"shift");
    const range=JSON.parse(run("library-drag",cell(2)));
    assert.equal(new Set(range.ids).size,3,tab+" preserves Shift selection");
    run("click",cell(1));
    assert.equal(JSON.parse(run("library-drag",cell(1))).ids.length,1,tab+" single selection");
  }
  console.log("Drag gesture selection on Tracks and Files passed for single, Ctrl and Shift selections");
  click("Tracks");
  click("Board");
  await waitFor("board",()=>evaluate("document.querySelectorAll('.status-board article').length===13"));
  assert.ok(evaluate("document.querySelectorAll('[data-stage]').length>=4"));
  const statusInput = evaluate("document.querySelector('.status-board select').ariaLabel");
  setField(statusInput, "demo");
  await waitFor("updated board",()=>evaluate("!!document.querySelector('[data-stage=demo] article')"));
  assert.ok(rows().some(f=>f.status==="demo"),"board status persisted");
  click("All stages");
  click("Compact");
  evaluate(`(()=>{
    const source=document.querySelector('[data-stage=demo] article');
    const target=document.querySelector('[data-stage=mix]');
    const dataTransfer=new DataTransfer();
    source.dispatchEvent(new DragEvent("dragstart",{bubbles:true,dataTransfer}));
    target.dispatchEvent(new DragEvent("drop",{bubbles:true,dataTransfer}));
  })()`);
  await waitFor("drag to mix",()=>rows().some(f=>f.status==="mix") && evaluate("!!document.querySelector('[data-stage=mix] article')"));
  click("All stages");
  click("Compact");
  for(const stage of ["demo","master","demo","master"]){
    const field=evaluate("document.querySelector('[data-stage=\"\"] select').ariaLabel");
    setField(field,stage);
    await waitFor("stage update",()=>evaluate("[...document.querySelectorAll('.status-board select')].find(el=>el.ariaLabel==="+JSON.stringify(field)+")?.value==="+JSON.stringify(stage)));
  }
  run("click","[data-library-tools] button[popovertarget]");
  await waitFor("library actions",()=>evaluate("!!document.querySelector('.studio-actions:popover-open')"));
  run("click",".studio-actions:popover-open button:last-child");
  await waitFor("pinned actions",()=>button("Unpin actions"));
  click("Unpin actions");
  run("layout","1366x768","true",join(sizes,"board.png"));
  assert.ok(button("Actions"));
  click("Tracks");
  click("Settings");
  setField("Corner style","square");
  setField("Interface font","mono");
  await waitFor("style change",()=>evaluate("!!document.querySelector('[data-corners=square][data-typeface=mono]')"));
  setField("Interface font","default");
  setField("Corner style","studio");
  click("Home");
  await waitFor("home",()=>button("Open library"));
  for(const [preset,size] of [["Balanced","1040x620"],["Balanced","1366x768"],["Planning","1366x768"],["Wide library","1040x620"],["Listening focus","1366x768"],["Balanced","1600x900"]]){
    run("click",'[aria-label="Customise Home"]');
    await waitFor("layouts",()=>button(preset));
    click(preset);
    click("Done");
    assert.equal(run("layout",size,`(()=>{
      const main=document.querySelector(".home");
      const agenda=main.querySelector(".agenda");
      const list=main.querySelector('[aria-label="Listen on Home"]');
      return main.scrollWidth<=main.clientWidth && main.scrollHeight<=main.clientHeight &&
        (!agenda || agenda.scrollHeight<=agenda.clientHeight+1) &&
        list.querySelector("button[aria-label^='Play ']").getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
    })()`,join(sizes,preset.replaceAll(" ","-")+"-"+size+".png")),"true",preset+" "+size);
  }
  run("click",".spotlight button:first-child");
  await waitFor("featured playback",()=>evaluate("!document.querySelector('[data-player] audio').paused"));
  run("click",".spotlight button:first-child");
  await waitFor("featured pause",()=>evaluate("document.querySelector('[data-player] audio').paused"));
  assert.deepEqual(evaluate("window.listenerErrors"),[]);
  click("Releases");
  await waitFor("release manager",()=>button("New release"));
  click("New release");
  await waitFor("release tools",()=>button("Save draft")||button("Details"));
  setField("Release title","Signal study");
  setField("Type","ep");
  jumpTool("Release sections",3);
  for(const title of records.slice(0,3)){
    setField("Audio to add",row(title+".wav").id);
    click("Add track");
  }
  evaluate(`(()=>{
    const rows=document.querySelectorAll("[data-release-track]");
    const dataTransfer=new DataTransfer();
    rows[0].querySelector("[draggable]").dispatchEvent(new DragEvent("dragstart",{bubbles:true,dataTransfer}));
    rows[2].dispatchEvent(new DragEvent("drop",{bubbles:true,dataTransfer}));
  })()`);
  click("Save draft");
  await waitFor("saved release",()=>invoke("list_releases").length===1 && button("Recheck"));
  const release=invoke("get_release",{id:invoke("list_releases")[0].id});
  assert.equal(release.draft.tracks[2].file_id,row(records[0]+".wav").id);
  run("click",".release-workbench header button[popovertarget]");
  await waitFor("release actions menu",()=>evaluate("!!document.querySelector('.studio-actions:popover-open')"));
  screenshot("release-menu.png");
  run("key","Escape");
  setField("Search releases","absent");
  assert.ok(text("No matching releases"));
  setField("Search releases","Signal");
  jumpTool("Release sections",1);
  checkWorkspace(".release-workbench","release-overview","1366x768");
  run("click",'[aria-label="Hide release list"]');
  jumpTool("Release sections",3);
  checkWorkspace(".release-workbench","release-order");
  jumpTool("Release sections",6);
  run("click",'[aria-label="Show release list"]');
  assert.deepEqual(evaluate("window.listenerErrors"),[]);
  click("Library");
  await waitFor("drop zone",()=>evaluate("!!document.querySelector('[data-library-tools]')"));
  run("drop","[data-library-tools]",dropped);
  await waitFor("confirm folder",()=>button("Scan selected folders"));
  click("Scan selected folders");
  await waitFor("nested files indexed",()=>row("Incoming 反響.wav") && row("Nested take.wav"));
  assert.deepEqual(readFileSync(take),wav);
  const playbackIds=records.slice(0,2).map(title=>row(title+".wav").id);
  invoke("set_setting",{key:"player.last",value:playbackIds[0]});
  invoke("set_setting",{key:"player.queue",value:JSON.stringify([...playbackIds,"missing-file",playbackIds[0]])});
  console.log("Confirmed Explorer folder indexed in place");
  console.log("Artwork, video and release navigation, resizing, search and persisted track order passed");
  console.log("Board edit and drag, custom styles, Home presets and featured playback passed");
  console.log("Deck, keyboard playback, compact cards, sidebar collapse, right click and layout switching passed");
  process.exit(0);
}

const backgroundFolder = resolve(root, "..", "Background fixture");
if (process.env.VESTIGE_SMOKE_PHASE === "hidden") {
  writeFileSync(join(backgroundFolder, "Indexed while hidden.wav"), wav);
  await waitFor("watcher indexes audio while the native window is hidden", () => !!row("Indexed while hidden.wav"), 22_000);
  console.log("Closing the window hid it to the tray and the watcher indexed a new WAV");
  process.exit(0);
}

if (process.env.VESTIGE_SMOKE_PHASE === "restart") {
  const persisted = invoke("bootstrap").settings;
  assert.equal(persisted["home.metric"], "made");
  assert.equal(persisted["home.range"], "90");
  console.log("Activity preferences persisted after restart");
  if (process.env.VESTIGE_SMOKE_RELEASES === "1") {
    assert.equal(JSON.parse(persisted["collaborators.entries"])[0].name, "Example Producer");
    assert.ok(Object.entries(persisted).some(([key, value]) => key.startsWith("artist.preset.") && value.includes("Electronic")));
  }
  if (process.env.VESTIGE_SMOKE_TIMELINE === "1") {
    assert.ok(Object.entries(persisted).some(([key, value]) => key.startsWith("youtube.activity.")
      && JSON.parse(value).request.title === "Signal Lab Visualiser"));
  }
  assert.equal(row("Signal North.wav").bpm_source, "audio");
  assert.equal(row("Signal West.wav").key_source, "audio");
  if (process.env.SORYPHASE_SMOKE_BACKGROUND === "1") {
    assert.equal(invoke("bootstrap").settings["monitor.tray"], "on");
    assert.equal(invoke("list_artists")[0].name, "Zenith Demo");
    assert.equal(invoke("list_artists")[0].favourite, true);
    assert.equal(row("Favourite Loop.wav").favourite, true);
    assert.equal(row("Favourite Notes.txt").favourite, true);
    assert.equal(row("Favourite Loop.wav").rating, 4);
    assert.equal(row("Favourite Notes.txt").rating, 3);
    assert.deepEqual(invoke("list_roots").find((r) => r.path === backgroundFolder).exclusions, ["private drafts"]);
    assert.deepEqual(invoke("discord_status"), { configured: true, notify_watch: false, share_watch_media: false, deliveries: [] });
  }
  await waitFor("appearance restored", () => evaluate(
    "document.documentElement.dataset.theme === 'plum' && document.documentElement.style.getPropertyValue('--color-accent') === '#006bb0'",
  ));
  click("Settings");
  await waitFor("background survives restart", () => evaluate("document.documentElement.style.getPropertyValue('--custom-background') === '#e9eef5'"));
  run("click", '[aria-label="Reset background to theme"]');
  await waitFor("workspace background reset", () => evaluate("!document.documentElement.hasAttribute('data-background')"));
  run("key", "k", "ctrl", "shift");
  await waitFor("remapped command palette survives restart", () => evaluate("Boolean(document.querySelector('input[aria-label=\"Command palette\"]'))"));
  run("key", "Escape");
  run("click", '[aria-label="Reset accent to theme"]');
  await waitFor("theme accent restored", () => evaluate(
    "getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim() === '#986bb0'",
  ));
  console.log("Theme and custom accent survived restart and reset worked");
  if (process.env.SORYPHASE_SMOKE_BACKGROUND === "1") {
    await waitFor("saved webhook visible", () => button("Remove webhook"));
    click("Remove webhook");
    await waitFor("webhook removed", () => !invoke("discord_status").configured);
    console.log("Artist and file favourites, exclusions, tray mode and protected Discord configuration survived restart");
  }
  const watched = resolve(root, "..", "restart-watched");
  const paused = resolve(root, "..", "restart-paused");
  const roots = invoke("list_roots");
  assert.equal(roots.find((r) => r.path === watched)?.watch, true);
  assert.equal(roots.find((r) => r.path === paused)?.watch, false);
  await sleep(2500);
  writeFileSync(join(watched, "new after restart.wav"), wav);
  writeFileSync(join(paused, "still paused.wav"), wav);
  await waitFor("watcher resumed after restart", () => !!row("new after restart.wav"));
  assert.equal(row("still paused.wav"), undefined);
  console.log("Watching and pause both persisted across a fresh desktop process");
  if (process.env.VESTIGE_SMOKE_TRACKS === "1") {
    const track = rows().find((f) => f.filename.endsWith("MASTER v3.mp3"));
    const variants = invoke("list_track_covers", { trackId: track.track_id });
    assert.equal(variants.length, 2);
    assert.ok(variants.some((cover) => cover.embedded));
    assert.deepEqual(readFileSync(track.cover_path), readFileSync(resolve(root, "..", "track-cover.png")));
    console.log("Embedded cover and selected alternate persisted across restart");
  }
  if (process.env.VESTIGE_SMOKE_ORGANISATION === "1") {
    const groups = invoke("list_collections");
    assert.equal(groups.length, 2);
    assert.equal(groups[0].track_ids[0], groups[1].track_ids[0]);
    const settings = invoke("bootstrap").settings;
    assert.equal(settings["ui.colour.status.release_ready"], "#123456");
    assert.equal(settings["ui.colour.tag.promo"], "#ad391b");
    assert.equal(settings["ui.showColours"], "on");
    const project = invoke("list_videos").find((video) => video.title === "Glass artwork clip");
    const saved = invoke("get_video", { id: project.id });
    assert.ok(saved.draft.links.track_id && saved.draft.links.file_id && saved.draft.links.collection_id && saved.draft.links.release_id);
    assert.equal(saved.exports.length, 1);
    assert.ok(readFileSync(saved.exports[0].path).length > 100);
    console.log("Collections, custom colours and the linked MP4 survived restart");
  }
  if (process.env.VESTIGE_SMOKE_TIMELINE === "1") {
    const template = invoke("list_video_templates")[0];
    assert.equal(template.name, "Portrait teaser");
    assert.equal(template.draft.timeline.text.length, 2);
    const videos = invoke("list_videos");
    const original = invoke("get_video", { id: videos.find((item) => item.title === "Glass timeline").id });
    const reuse = invoke("get_video", { id: videos.find((item) => item.title === "Afterimage timeline").id });
    assert.equal(original.exports.length, 1);
    assert.equal(reuse.exports.length, 1);
    assert.notEqual(reuse.draft.audio.id, original.draft.audio.id);
    assert.notEqual(reuse.draft.visual.id, original.draft.visual.id);
    assert.deepEqual(reuse.draft.timeline, original.draft.timeline);
    console.log("The timeline, template, and both exports survived restart");
  }
  process.exit(0);
}

assert.deepEqual(invoke("list_artists"), [], "a fresh library has no built-in artists");
await waitFor("first-run entry point", () => button("Choose export folder") && text("Get set up"));
if (process.env.VESTIGE_SMOKE_TRACKS === "1") {
  assert.ok(invoke("ffmpeg_status").available, "FFmpeg and FFprobe are detected for media export checks");
}
const exampleArtistId = invoke("create_artist", { name: "Example Artist" });
const original = exportWav("glass hall.wav", true);
const olderMaster = exportWav("glass hall master.wav", true);
const quietMix = Buffer.from(wav);
for (let i = 44; i < quietMix.length; i += 2) quietMix.writeInt16LE(Math.round(wav.readInt16LE(i) / 2), i);
writeFileSync(olderMaster, quietMix);
utimesSync(olderMaster, new Date(0), new Date(Date.now() - 31 * 86400_000));
const id = invoke("add_root", { path: root, recursive: true, allowDrive: false });
invoke("start_scan", { rootId: id });
await waitFor("dashboard counts imported tracks", () => evaluate(
  "document.querySelector('main')?.textContent.includes('2 in library')",
));
assert.equal(evaluate("document.querySelectorAll('[data-activity-day]').length"), 365);
assert.equal(evaluate("document.querySelector('[data-activity-total]').dataset.activityTotal"), "2");
setField("Activity range", "90");
run("click", '[aria-label="Earlier period"]');
assert.equal(evaluate("document.querySelector('[data-activity-total]').dataset.activityTotal"), "0");
run("click", '[aria-label="Later period"]');
setField("Activity type", "made");
assert.equal(evaluate("document.querySelector('[data-activity-total]').dataset.activityTotal"), "0");
const checkHome = (name, size = "1040x620") => {
  const directory = process.env.SORYPHASE_SCREENSHOTS;
  if (directory) mkdirSync(directory, { recursive: true });
  const bounds = JSON.parse(run("layout", size, `(() => {
    const main = document.querySelector("main");
    const list = main.querySelector('[aria-label="Listen on Home"]');
    const first = list.querySelector('button[aria-label^="Play "]');
    const activity = main.querySelector('[aria-label="Activity history"]');
    const bottom = Math.max(first.getBoundingClientRect().bottom, activity.getBoundingClientRect().bottom);
    return { width: main.clientWidth, content: main.scrollWidth, bottom, height: main.getBoundingClientRect().bottom,
      overflow: main.scrollHeight - main.clientHeight, overlap: list.getBoundingClientRect().bottom > activity.getBoundingClientRect().top };
  })()`, ...(directory ? [join(directory, name)] : [])));
  assert.ok(!bounds.overlap && bounds.overflow === 0 && bounds.content <= bounds.width && bounds.bottom <= bounds.height, JSON.stringify(bounds));
};
checkHome("home-compact.png");
click("Recap");
await waitFor("activity recap opens",()=>button("Recap") && text("Last month"));
run("key","Escape");
run("click",'[aria-label="Customise Home"]');
await waitFor("Home layout editor",()=>text("Listening width"));
click("Done");
checkHome("home-laptop.png", "1366x768");
click("Rediscover");
setField("Rediscover mode","daily");
assert.equal(evaluate(`document.querySelectorAll('[aria-label="Listen on Home"] button[aria-label^="Play "]').length`),2);
setField("Rediscover mode","older");
assert.equal(evaluate(`document.querySelectorAll('[aria-label="Listen on Home"] button[aria-label^="Play "]').length`), 1);
evaluate(`document.querySelector('[aria-label="Listen on Home"] button[aria-label^="Play "]').click()`);
await waitFor("Home playback", () => evaluate("document.querySelector('audio').currentTime > 0.05"));
evaluate(`document.querySelector('[aria-label="Listen on Home"] button[aria-label^="Pause "]').click()`);
click("Studio");
await waitFor("Listening room",()=>button("Mark hook"));
setField("Waveform zoom","4");
setField("Playback speed","0.75");
assert.equal(evaluate("document.querySelector('audio').playbackRate"),0.75);
setField("Playback speed","1");
setField("Timestamp note","Verse entrance");
click("Add note");
await waitFor("bookmark",()=>button("Select clip"));
click("Select clip");
screenshot("studio.png");
click("Export clip…");
await waitFor("audio pack",()=>button("Create pack…"));
assert.equal(evaluate("document.querySelector('[aria-label=\"Pack format\"]').value"),"mp3");
click("Cancel");
const packRequest = {destination:resolve(root,".."),name:"Test export",ids:[row("glass hall.wav").id],
 format:"source",zip:false,covers:false,limitMb:1,template:"{n} - {title}",contact:"",license:"",
 start:0,length:0,fade:0,reverse:false,mono:false,rate:0};
const packOutput=invoke("build_pack",{request:packRequest});
assert.deepEqual(readFileSync(join(packOutput,"01 - glass hall.wav")),wav);
assert.ok(Array.isArray(invoke("studio_activity")));
console.log("Recap, daily rotation, player speed, timestamp notes and verified pack export passed");
click("Open library");
await waitFor("library layout", () => button("Files"));
click("Covers");
setField("Group covers","Key");
assert.ok(text("glass hall"));
click("Tracks");
click("Files");
await waitFor("initial scan", () => rows().length === 2 && text("glass hall master.wav"));
select("glass hall.wav");
await waitFor("file selected before filtering", () => button("Mark reviewed"));
setField("Search library", "master");
await waitFor("filter drops hidden selections", () => !button("Mark reviewed"));
run("click", '[aria-label="Saved library views"]');
click("Save current view…");
await waitFor("save view dialog", () => evaluate("Boolean(document.querySelector('[aria-label=\"View name\"]'))"));
setField("View name", "Masters to check");
click("Save view");
await waitFor("saved library view stored", () => (invoke("bootstrap").settings["ui.library.savedViews"] ?? "").includes("Masters to check"));
click("Clear filters");
run("click", '[aria-label="Saved library views"]');
click("Masters to check");
assert.equal(evaluate('document.querySelector("#search").value'), "master");
select("glass hall master.wav");
await waitFor("library session stored", () =>
  JSON.parse(invoke("bootstrap").settings["ui.library.lastView"] ?? "{}").fileId === row("glass hall master.wav").id);
click("Home");
await waitFor("dashboard resume action", () => evaluate("Boolean(document.querySelector('[aria-label=\"Resume library\"]'))"));
run("click", '[aria-label="Resume library"]');
await waitFor("restored search and selection", () =>
  evaluate('document.querySelector("#search").value') === "master" && button("Mark reviewed"));
click("Clear filters");
assert.deepEqual(evaluate(`[...document.querySelectorAll('button')].map(button => button.firstElementChild?.textContent)
  .filter(label => label === "Library" || label === "Autopilot")`), ["Library", "Autopilot"]);
const paletteOpen = () => evaluate("Boolean(document.querySelector('input[aria-label=\"Command palette\"]'))");
run("key", "k", "ctrl");
await waitFor("Ctrl+K opens the command palette", paletteOpen);
setField("Command palette", "folders");
run("key", "ArrowDown");
run("key", "Escape");
await waitFor("Escape closes the command palette", () => !paletteOpen() && button("Inbox"));
run("key", "k", "ctrl");
await waitFor("the command palette reopens", paletteOpen);
run("key", "k", "ctrl");
await waitFor("Ctrl+K closes the palette", () => !paletteOpen() && button("Inbox"));
click("Inbox");
setField("Library folder", invoke("list_roots")[0].path);
assert.ok(button("All tracks") && button("Clear folder"), "Inbox keeps its review filter when choosing a folder");
assert.equal(evaluate("document.querySelectorAll('[aria-label=\"Library folders\"]').length"), 1);
click("Tracks");
await waitFor("grouped tracks use the detailed table", () => evaluate("Boolean(document.querySelector('[data-track-row]'))")
  && evaluate("Boolean(document.querySelector('[aria-label=\"Resize File name column\"]'))"));
run("drag", '[aria-label="Resize Artist column"]', 0.2);
await waitFor("resized column persisted", () => JSON.parse(invoke("bootstrap").settings["ui.columnWidths"] ?? "{}").artist > 90);
run("click", '[aria-label="Choose columns"]');
click("✓  Artist");
assert.equal(evaluate("Boolean(document.querySelector('[aria-label=\"Resize Artist column\"]'))"), false);
run("click", '[aria-label="Choose columns"]');
click("Reset columns");
assert.ok(evaluate("Boolean(document.querySelector('[aria-label=\"Resize Artist column\"]'))"));
click("Files");
setField("Library folder", "");
assert.ok(!button("Clear folder"));
click("All tracks");

run("click", '[aria-label="Saved library views"]');
run("click", "text=duration:0-30");
assert.equal(evaluate('document.querySelector("#search").value'), "duration:0-30");
click("Start shortlist");
await waitFor("shortlist controls", () => button("Keep") && button("Pass"));
const compactDialog = () => JSON.parse(run("layout", "1040x620", `(() => {
  const el = document.querySelector("[data-app-dialog]");
  const rect = el.getBoundingClientRect();
  return rect.bottom <= innerHeight && rect.top >= 0 && el.scrollWidth <= el.clientWidth;
})()`));
assert.ok(compactDialog(), "Shortlist fits the minimum supported window");
setField("New shortlist name", "Beat picks");
run("click", '[aria-label="Shortlist playback"]');
await waitFor("shortlist playback", () => evaluate("document.querySelector('[data-app-dialog] audio').currentTime > 0.05"));
screenshot("shortlist.png");
click("Maybe");
click("Undo");
await waitFor("review undo",()=>evaluate("document.querySelector('[data-app-dialog]')?.textContent.includes('Song 1 of 2')"));
click("Pass");
assert.equal(invoke("list_collections").length, 0);
await waitFor("pass advances", () => evaluate("document.querySelector('[data-app-dialog]')?.textContent.includes('Song 2 of 2')"));
click("Keep");
await waitFor("keep saved", () => text("1 added") && button("Open collection"));
const picks = invoke("list_collections")[0];
assert.deepEqual(picks.track_ids, [row("glass hall master.wav").track_id]);
assert.equal(row("glass hall master.wav").rating, null);
click("Previous");
assert.ok(text("Already kept"));
click("Done");
click("Clear filters");
click("Home");
click("Shortlist");
await waitFor("Home reflects shortlist", () => text("Beat picks") && text("glass hall master"));
evaluate(`document.querySelector('[aria-label="Listen on Home"] button[title^="Open "]').click()`);
await waitFor("Home song opens inspector", () => button("Mark reviewed"));
const made = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
evaluate("document.querySelector('[aria-label=\"Date made\"]').focus()");
setField("Date made", made);
assert.deepEqual(evaluate(`(() => {
 const f = document.querySelector('[aria-label="Date made"]');
 f.focus(); const info = [f.value, f.max, f.checkValidity(), document.activeElement === f];
 f.blur(); return info;
})()`).slice(2), [true, true]);
await waitFor("recording date persisted", () => row("glass hall master.wav").made_on === made);
click("Home");
assert.equal(evaluate("document.querySelectorAll('[data-activity-day]').length"), 90);
if (process.env.SORYPHASE_SCREENSHOTS) {
  run("layout", "1320x900", `(() => {document.querySelector('[aria-label="Activity history"]').scrollIntoView({block:"center"});return true})()`,
    join(process.env.SORYPHASE_SCREENSHOTS, "activity.png"));
}
assert.equal(evaluate("document.querySelector('[data-activity-total]').dataset.activityTotal"), "1");
evaluate("document.querySelector('[data-activity-day]:enabled').click()");
await waitFor("day opens its songs", () => evaluate("document.querySelector('[data-app-dialog]')?.textContent.includes('glass hall master')"));
run("key", "Escape");
click("Shortlist");
click("Open collection");
click("Delete collection");
click("Delete collection");
await waitFor("shortlist removal preserves audio", () => !invoke("list_collections").length && !!row("glass hall master.wav"));
click("Home");
evaluate(`document.querySelector(".home-work section:last-child > button:last-child").click()`);
evaluate(`[...document.querySelectorAll('[data-app-dialog] button')].find(b => b.textContent.includes("without covers")).click()`);
assert.equal(evaluate('document.querySelector("#search").value'), "missing:cover");
click("Clear filters");
console.log("Compact Home, rediscovery playback, Keep/Pass, activity dates, filtering and library links passed");
click("Autopilot");
await waitFor("reviewable version suggestion", () => text("glass hall") && text("· 2 versions"));
assert.ok(text("★ glass hall master.wav"));
assert.notEqual(row("glass hall.wav").track_id, row("glass hall master.wav").track_id);
assert.ok(evaluate("Boolean(document.querySelector('li[title^=\"Created \"][title*=\"Modified \"]'))"));
click("Last modified");
assert.ok(text("★ glass hall.wav"));
setField("Preferred version", row("glass hall master.wav").id);
assert.ok(text("★ glass hall master.wav"));
click("Last modified");
click("Select all");
assert.ok(text("Selected changes · 1 version group"));
click("Apply selected (1)");
await waitFor("grouping committed", () => row("glass hall.wav").versions === 2 && button("Undo run"));
assert.equal(row("glass hall.wav").track_id, row("glass hall master.wav").track_id);
assert.equal(row("glass hall.wav").preferred, true);
assert.deepEqual(readFileSync(original), wav);
click("Undo run");
await waitFor("Autopilot undo", () => row("glass hall.wav").versions === 1 && text("Undone"));
click("Apply");
await waitFor("individual approval", () => row("glass hall.wav").versions === 2);
assert.equal(row("glass hall master.wav").preferred, true);

click("Library");
await waitFor("library row", () => text("glass hall master.wav"));
select("glass hall master.wav");
await waitFor("version controls", () => button("Split selected version") && button("Set preferred"));
const listenButtons = `[...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Listen')`;
evaluate(`${listenButtons}[0].click()`);
await waitFor("audio playing", () => evaluate("document.querySelector('audio').currentTime > 0.5"));
const firstSource = evaluate("document.querySelector('audio').src");
evaluate("document.querySelector('audio').currentTime = 2");
evaluate(`${listenButtons}[1].click()`);
await waitFor("version comparison at the same position", () => evaluate(
  `(() => { const audio = document.querySelector('audio'); return audio.src !== ${JSON.stringify(firstSource)} && audio.currentTime > 1.75; })()`,
), 1800);
click("Compare versions");
assert.ok(compactDialog(), "Version comparison fits the minimum window");
await waitFor("comparison dialog", () => button("Measure & match loudness"));
click("Measure & match loudness");
await waitFor("loudness readouts", () => text("LUFS") && text("dBTP") && text("Match loudness"));
const levels = evaluate('[...document.querySelectorAll("[data-app-dialog] audio")].map(el => el.volume).sort()');
assert.ok(levels[0] > levels[1] * 0.47 && levels[0] < levels[1] * 0.53, "6 dB difference is matched without boosting");
assert.deepEqual(readFileSync(olderMaster), quietMix);
setField("Comparison volume", "0");
click("Play A");
await waitFor("A playing", () => button("Pause A"));
setField("Comparison position", "1.5");
click("Play B");
await waitFor("B plays at matching position", () => evaluate(`(() => {
  const audio = document.querySelectorAll("[data-app-dialog] audio");
  return audio[0].paused && !audio[1].paused && audio[1].currentTime >= 1.49;
})()`));
assert.equal(evaluate('[...document.querySelectorAll("[data-app-dialog] audio")].every(a => a.volume === 0)'), true);
screenshot("compare.png");
click("Done");
assert.deepEqual(readFileSync(original), wav);
console.log("Matched version playback, sync and file preservation passed");
click("Set preferred");
await waitFor("preferred version change", () => row("glass hall.wav").preferred);
click("Split selected version");
click("Split version");
await waitFor("manual split", () => row("glass hall.wav").versions === 1);
select("glass hall.wav");
run("click", "text=glass hall master.wav", "ctrl");
await waitFor("manual group control", () => button("Group versions"));
click("Group versions");
click("Group versions");
await waitFor("manual group", () => row("glass hall.wav").versions === 2);
click("Split selected version");
click("Split version");
await waitFor("second split", () => row("glass hall.wav").versions === 1);
console.log("Autopilot review, individual and batch approval, undo, preferred versions, comparison and split passed");
if (process.env.SORYPHASE_SMOKE_AUTOPILOT_ONLY === "1") process.exit(0);

run("click", '[aria-label="Show all library folders"]');
await waitFor("watch toggle", () => text("Watch folder"));
const watch = `[...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Watch folder').querySelector('input')`;
evaluate(`${watch}.click()`);
await waitFor("watch enabled", () => invoke("list_roots")[0].watch);
exportWav("new fl bounce.wav");
const exportStarted = Date.now();
await waitFor("automatic settled import", () => !!row("new fl bounce.wav") && text("new fl bounce.wav"));
assert.ok(Date.now() - exportStarted >= 2700, "watch import waited for the export to settle");
evaluate(`${watch}.click()`);
await waitFor("watch paused", () => !invoke("list_roots")[0].watch);
await sleep(1100);
const paused = exportWav("paused export.wav");
await sleep(4500);
assert.equal(row("paused export.wav"), undefined);
evaluate(`${watch}.click()`);
await waitFor("watch catch-up", () => !!row("paused export.wav"));
console.log("Watch enabled, imported a fresh WAV after settling, paused, and caught up when resumed");

if (process.env.VESTIGE_SMOKE_RELEASES === "1") {
  const planDate = new Date().toISOString().slice(0, 10);
  click("Collaborators");
  click("Add collaborator");
  setField("Collaborator name", "Example Producer");
  setField("Stage", "Beat sent");
  setField("Follow-up date", planDate);
  setField("Links, one per line", "https://example.com/producer");
  click("Save collaborator");
  await waitFor("collaborator entry saved", () => button("Copy spreadsheet rows") && text("Example Producer"));
  assert.equal(JSON.parse(invoke("bootstrap").settings["collaborators.entries"])[0].stage, "Beat sent");
  click("Artist profiles");
  evaluate("[...document.querySelectorAll('summary')].find(el => el.textContent === 'Launch preset').click()");
  setField("Default genre", "Electronic");
  setField("YouTube title template", "{artist} — {title}");
  click("Save artist preset");
  await waitFor("artist launch preset saved", () => (invoke("bootstrap").settings["artist.preset." + exampleArtistId] ?? "").includes("Electronic"));
  click("Library");
  const fifth = exportWav("glass outro.wav", true);
  const flp = join(root, "glass hall.flp");
  writeFileSync(flp, Buffer.from("FLhd", "ascii"));
  utimesSync(flp, new Date(0), new Date(Date.now() - 5000));
  const cover = join(root, "cover.png");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jpZkAAAAASUVORK5CYII=", "base64");
  writeFileSync(cover, png);
  utimesSync(cover, new Date(0), new Date(Date.now() - 5000));
  await waitFor("audio and artwork indexed", () => !!row("cover.png") && !!row("glass outro.wav"));
  invoke("update_tracks", { trackIds: [row("glass hall.wav").track_id], field: "final_title", value: "Glass Hall" });
  await waitFor("manual refresh available", () => button("Rescan"));
  click("Rescan");
  await waitFor("manual refresh complete", () => button("Rescan"));
  await waitFor("FL Studio project indexed", () => !!row("glass hall.flp"));
  click("Files");
  setField("Search library", "glass hall.wav");
  await waitFor("source for production links visible", () => text("glass hall.wav"));
  select("glass hall.wav");
  await waitFor("production editor available", () => text("Lyrics and FL Studio"));
  evaluate("[...document.querySelectorAll('summary')].find(el => el.textContent.includes('Lyrics and FL Studio')).click()");
  setField("Lyrics", "First line\nSecond line");
  click("Save lyrics");
  await waitFor("lyrics saved", () => row("glass hall.wav").lyrics === "First line\nSecond line");
  click("Timed lyrics");
  await waitFor("lyrics populated",()=>evaluate("document.querySelector('[aria-label=\"Lyric line 2\"]')?.value === 'Second line'"));
  click("Start timing");
  run("key","Space");
  await waitFor("Space timestamps first line",()=>text("1 / 2 lines timed"));
  setField("Line 2 seconds","1.25");
  assert.ok(button("Export SRT") && button("Export LRC"));
  if(process.env.SORYPHASE_SCREENSHOTS) run("layout","1040x620","true",join(process.env.SORYPHASE_SCREENSHOTS,"lyrics.png"));
  click("Back");
  click("Timed lyrics");
  await waitFor("timing restored",()=>text("2 / 2 lines timed"));
  click("Back");
  console.log("Space timing, subtitle availability and saved lyric draft passed");
  setField("FL Studio project", row("glass hall.flp").id);
  await waitFor("project linked", () => row("glass hall.wav").project_file_id === row("glass hall.flp").id && button("Open FL Studio project"));
  click("Clear filters");
  click("Releases");
  click("New release");
  setField("Release title", "Glass EP");
  setField("Type", "ep");
  setField("Artist", exampleArtistId);
  click("Fill blanks from artist preset");
  assert.ok(evaluate("[...document.querySelectorAll('label')].some(el => el.firstChild?.textContent === 'Genre' && el.querySelector('input')?.value === 'Electronic')"));
  setField("Release date", planDate);
  setField("Credits", "Produced by Example Artist");
  setField("Cover artwork", row("cover.png").id);
  const trackFiles = ["glass hall.wav", "glass hall master.wav", "new fl bounce.wav", "paused export.wav", "glass outro.wav"];
  for (const name of trackFiles) {
    setField("Audio to add", row(name).id);
    click("Add track");
  }
  assert.equal(evaluate("document.querySelector('[aria-label=\"Public title for track 1\"]').placeholder"), "Glass Hall");
  setField("Public title for track 2", "Glass Hall (Alternate)");
  evaluate("document.querySelector('[aria-label=\"Move track 5 up\"]').click()");
  click("Save draft");
  await waitFor("draft saved", () => text("Basic draft checks passed."));
  const summary = invoke("list_releases")[0];
  assert.equal(summary.track_count, 5);
  assert.equal(summary.release_date, planDate);
  click("Calendar");
  await waitFor("planned date displayed in calendar", () => text("Glass EP") && text("Planned release") && text("Example Producer"));
  click("Glass EP");
  await waitFor("calendar opens the selected release", () => button("5/5 masters available"));
  click("Home");
  await waitFor("dashboard displays plans and follow-ups", () => text("Upcoming") && text("Glass EP") && text("Example Producer"));
  checkHome("home-release.png");
  click("Library");
  click("Releases");
  await waitFor("last draft reopened", () => text("Basic draft checks passed.") && button("5/5 masters available"));
  const saved = invoke("get_release", { id: summary.id });
  assert.equal(saved.draft.title, "Glass EP");
  assert.equal(saved.draft.credits, "Produced by Example Artist");
  assert.equal(saved.draft.tracks[0].default_title, "Glass Hall");
  assert.equal(saved.draft.tracks[1].title_override, "Glass Hall (Alternate)");
  assert.equal(saved.draft.tracks[3].file_id, row("glass outro.wav").id);
  const destination = resolve(root, "..", "packages");
  mkdirSync(destination);
  const output = invoke("package_release", { id: summary.id, destination });
  const manifest = JSON.parse(readFileSync(join(output, "metadata.json"), "utf8"));
  assert.equal(manifest.tracks.length, 5);
  assert.equal(manifest.tracks[3].title, "glass outro");
  assert.deepEqual(readFileSync(join(output, manifest.tracks[3].audio_file)), readFileSync(fifth));
  assert.deepEqual(readFileSync(join(output, "cover.png")), png);
  assert.equal(readdirSync(join(output, "Audio")).length, 5);
  assert.ok(readFileSync(join(output, "tracklist.txt"), "utf8").includes("02. Glass Hall (Alternate)"));
  const duplicate = evaluate(`window.__TAURI_INTERNALS__.invoke("package_release", ${JSON.stringify({ id: summary.id, destination })}).then(() => false, () => true)`);
  assert.equal(duplicate, true);
  assert.equal(readdirSync(destination).length, 1);
  click("Home");
  click("Release a track");
  await waitFor("quick release song picker", () => evaluate(
    "Boolean(document.querySelector('[role=dialog] [aria-label=\"Search songs to release\"]'))",
  ));
  setField("Search songs to release", "Glass Hall");
  run("key", "Enter");
  await waitFor("quick release editor", () => button("Cancel") && evaluate(
    "Boolean(document.querySelector('[role=dialog] [aria-label=\"Audio for track 1\"]'))",
  ));
  const compactRelease = JSON.parse(run("layout", "1040x620", `(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const button = [...dialog.querySelectorAll("button")].find(el => el.textContent === "Cancel");
    const box = button.getBoundingClientRect();
    return innerWidth === 1040 && innerHeight === 620 && dialog.scrollWidth === dialog.clientWidth
      && document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === button;
  })()`));
  assert.ok(compactRelease, "quick release keeps its footer reachable at the minimum window size");
  setField("Release date", planDate);
  evaluate(`(async () => {
    const dialog = document.querySelector('[role="dialog"]');
    const input = [...dialog.querySelectorAll('label')].find(el => el.firstChild?.textContent === "Release title").querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Quick draft saved on close");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(resolve => requestAnimationFrame(resolve));
    const save = [...dialog.querySelectorAll('button')].find(el => el.textContent === "Save draft and close");
    if (!save) throw new Error("Save draft and close is unavailable");
    save.click();
    return true;
  })()`);
  await waitFor("immediate draft close persists the final edit", () => !evaluate("Boolean(document.querySelector('[role=dialog]'))")
    && text("Quick draft saved on close") && invoke("list_releases").some((release) => release.title === "Quick draft saved on close"));
  const quick = invoke("list_releases").find((release) => release.title === "Quick draft saved on close");
  const archive = invoke("archive_release", { id: quick.id, destination: resolve(root, "..", "packages") });
  assert.ok(readFileSync(archive.zip).length > 100);
  invoke("remove_release", { id: quick.id });
  console.log("Quick release retained an immediate edit, fit the minimum viewport, and produced a ZIP archive");
  click("Releases");
  await waitFor("saved release ready", () => button("5/5 masters available"));
  setField("Release title", "Unsaved navigation fixture");
  click("Home");
  await waitFor("leaving an edited release requests confirmation", () => button("Discard edits and leave"));
  click("Cancel");
  assert.ok(text("Unsaved"));
  click("Home");
  click("Discard edits and leave");
  await waitFor("confirmed navigation returns to Home", () => text("What's next"));
  assert.equal(invoke("get_release", { id: summary.id }).draft.title, "Glass EP");
  click("Library");
  select("glass outro.wav");
  click("Remove from library");
  click("Remove entries");
  await waitFor("audio library entry removed", () => !row("glass outro.wav"));
  assert.deepEqual(readFileSync(fifth), wav);
  assert.ok(invoke("get_release", { id: summary.id }).issues.some((issue) => issue.includes("Track 4 is missing")));
  console.log("Five-track EP edited, saved, reopened and packaged with original bytes; duplicate package blocked and missing audio flagged");
}

const artist = invoke("create_artist", { name: "Scratch artist" });
invoke("update_tracks", { trackIds: [row("new fl bounce.wav").track_id], field: "artist_id", value: artist });
await waitFor("manual rescan ready", () => button("Rescan"));
click("Rescan");
await waitFor("artist profile refresh", () => text("Scratch artist"));
click("Artist profiles");
click("Remove Scratch artist");
click("Remove artist");
await waitFor("artist removed", () => !invoke("list_artists").some((a) => a.id === artist));
assert.equal(row("new fl bounce.wav").artist_id, null);
run("click", '[aria-label="Show all library folders"]');
evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Remove folder').click()");
click("Remove folder");
await waitFor("folder removed", () => invoke("list_roots").length === 0);
assert.equal(rows().length, 0);
assert.deepEqual(readFileSync(original), wav);
assert.deepEqual(readFileSync(paused), wav);
console.log("Artist and folder removal cleared the library records and preserved source files");

if (process.env.VESTIGE_SMOKE_TRACKS === "1") {
  const tracksPath = resolve(root, "..", "track-library");
  mkdirSync(tracksPath);
  const stem = "Glass 142bpm F#min MASTER v3";
  const wavPath = join(tracksPath, stem + ".wav");
  const ffmpeg = (...args) => execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", ...args]);
  ffmpeg("-i", original, "-ar", "44100", "-ac", "2", wavPath);
  ffmpeg("-i", wavPath, join(tracksPath, stem + ".flac"));
  ffmpeg("-i", wavPath, "-af", "volume=0.5", join(tracksPath, "Glass 142bpm F#min demo.wav"));
  const trackCover = resolve(root, "..", "track-cover.png");
  const releaseCover = resolve(root, "..", "release-cover.jpg");
  const embeddedCover = resolve(root, "..", "embedded-cover.jpg");
  ffmpeg("-f", "lavfi", "-i", "color=red:s=64x64", "-frames:v", "1", "-threads", "1", trackCover);
  ffmpeg("-f", "lavfi", "-i", "color=blue:s=96x64", "-frames:v", "1", "-threads", "1", releaseCover);
  ffmpeg("-f", "lavfi", "-i", "color=green:s=80x80", "-frames:v", "1", "-threads", "1", embeddedCover);
  const mp3 = join(tracksPath, stem + ".mp3");
  ffmpeg("-i", wavPath, "-i", embeddedCover, "-map", "0:a", "-map", "1:v",
    "-c:a", "libmp3lame", "-c:v", "copy", "-disposition:v", "attached_pic",
    "-id3v2_version", "3", "-metadata:s:v", "comment=Cover (front)", mp3);
  const originalMp3 = readFileSync(mp3);
  const originalCoverBytes = readFileSync(releaseCover);
  for (const file of readdirSync(tracksPath)) utimesSync(join(tracksPath, file), new Date(0), new Date(Date.now() - 5000));
  const rootId = invoke("add_root", { path: tracksPath, recursive: true, allowDrive: false });
  invoke("update_root", { id: rootId, recursive: true, artistId: exampleArtistId, pinned: false });
  invoke("start_scan", { rootId });
  await waitFor("four real audio exports and cached embedded image", () => rows().filter((f) => f.kind === "audio").length === 4 && !!row(stem + ".mp3")?.cover_file_id);
  click("Autopilot");
  await waitFor("related formats and demo suggested", () => button("Apply"));
  click("Apply");
  await waitFor("song grouped", () => row(stem + ".wav")?.versions === 4);
  invoke("prefer_version", { fileId: row(stem + ".wav").id });
  click("Library");
  assert.equal(evaluate(`(() => {
    const scroller = document.querySelector("[data-file-columns]");
    if (!scroller) return false;
    // On a wide window every column fits; narrow the table so it has to scroll sideways.
    const width = scroller.style.maxWidth;
    if (scroller.scrollWidth <= scroller.clientWidth) scroller.style.maxWidth = "520px";
    if (scroller.scrollWidth <= scroller.clientWidth) return false;
    const header = scroller.querySelector('[aria-label="Choose columns"]');
    const row = scroller.querySelector("[draggable='true']");
    const headBefore = header.getBoundingClientRect().left;
    const rowBefore = row.getBoundingClientRect().left;
    scroller.scrollLeft = 80;
    const together = headBefore - header.getBoundingClientRect().left === rowBefore - row.getBoundingClientRect().left;
    const moved = scroller.scrollLeft > 0;
    scroller.scrollLeft = 0;
    scroller.style.maxWidth = width;
    return together && moved;
  })()`), true);
  assert.equal(evaluate("!!document.querySelector('[aria-label=\"Choose columns\"]')"), true);
  click("Tracks");
  await waitFor("one song row", () => evaluate("document.querySelectorAll('[data-track-row]').length === 1"));
  evaluate("document.querySelector('[aria-expanded][aria-label^=\"Versions for\"]').click()");
  await waitFor("expanded formats", () => evaluate("document.querySelectorAll('[data-format-file]').length === 4"));
  assert.equal(evaluate("document.querySelectorAll('[data-version-row]').length"), 2);
  assert.ok(evaluate("[...document.querySelectorAll('[data-version-row]')].some(el => ['WAV','FLAC','MP3'].every(format => el.innerText.includes(format)))"));
  assert.equal(row(stem + ".wav").bpm, 142);
  assert.equal(row(stem + ".wav").key, "F# minor");
  assert.equal(row(stem + ".wav").bpm_source, "filename");
  const embedded = row(stem + ".mp3").cover_file_id;
  await waitFor("embedded thumbnail", () => evaluate("document.querySelector('[data-track-row] img')?.naturalWidth === 80"));
  run("click", "[data-track-row]");
  await waitFor("track cover target", () => evaluate("!!document.querySelector('[aria-label=\"Track cover artwork\"]')"));
  run("drop", '[aria-label="Track cover artwork"]', trackCover);
  await waitFor("track cover saved", () => !!row(stem + ".wav").cover_file_id);
  await waitFor("track cover rendered", () => evaluate("document.querySelector('[data-track-row] img')?.naturalWidth === 64"));
  const manual = row(stem + ".wav").cover_file_id;
  assert.notEqual(manual, embedded);
  assert.deepEqual(readFileSync(trackCover), readFileSync(row(stem + ".wav").cover_path));
  await waitFor("both cover versions", () => text("Cover versions (2)"));
  evaluate("document.querySelector('[data-cover-versions] summary').click()");
  evaluate(`document.querySelector('[data-cover-variant="${embedded}"] button').click()`);
  await waitFor("embedded variant activated", () => row(stem + ".wav").cover_file_id === embedded);
  evaluate(`document.querySelector('[data-cover-variant="${manual}"] button').click()`);
  await waitFor("manual variant restored", () => row(stem + ".wav").cover_file_id === manual);
  assert.deepEqual(readFileSync(mp3), originalMp3);
  click("Artwork");
  await waitFor("embedded artwork card", () => evaluate(`document.querySelector('[data-artwork-card="${embedded}"] img')?.naturalWidth === 80`));
  evaluate(`document.querySelector('[data-artwork-card="${embedded}"]').click()`);
  click("Edit artwork…");
  await waitFor("gallery image editor", () => text("80 × 80 px"));
  assert.ok(evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const canvas = dialog.querySelector("canvas");
    const back = [...dialog.querySelectorAll("button")].find(button => button.textContent === "Back");
    const rect = back.getBoundingClientRect();
    return Math.abs(dialog.getBoundingClientRect().height - innerHeight) <= 1
      && canvas.getBoundingClientRect().width > 160
      && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === back;
  })()`), "the artwork workspace fills the window and keeps Back reachable");
  click("Back");
  click("Library");
  run("click", "[data-track-row]");
  click("Mark release ready");
  await waitFor("release-ready status", () => row(stem + ".wav").status === "release_ready");
  click("Release ready");
  await waitFor("queue shows candidate", () => evaluate("document.querySelectorAll('[data-track-row]').length === 1"));
  run("click", "[data-track-row]");
  click("Release");
  await waitFor("quick draft",()=>button("Open full editor"));
  click("Open full editor");
  await waitFor("seeded release", () => evaluate("!!document.querySelector('[aria-label=\"Release cover artwork\"] img')"));
  setField("Genre", "Electronic");
  run("drop", '[aria-label="Release cover artwork"]', releaseCover);
  await waitFor("replacement release cover rendered", () => evaluate("document.querySelector('[aria-label=\"Release cover artwork\"] img')?.naturalWidth === 96"));
  click("Edit artwork…");
  await waitFor("cover editor loaded source dimensions", () => text("96 × 64 px"));
  const originalPreview = evaluate("document.querySelector('[aria-label=\"Cover crop preview\"]').toDataURL()");
  click("Rotate 90°");
  assert.ok(text("64 × 96 px"));
  click("Undo");
  assert.ok(button("Redo"));
  setField("Cover text","Glass");
  setField("Grain","18");
  click("Save look");
  click("Before effects");
  assert.ok(!button("Save copy as cover"));
  click("Show edits");
  if(process.env.SORYPHASE_SCREENSHOTS) run("layout","1040x620","true",join(process.env.SORYPHASE_SCREENSHOTS,"art-tools.png"));
  setField("Cover text","");
  click("Reset adjustments");
  setField("Image filter", "Black & white");
  await waitFor("image filter changes preview pixels", () => evaluate("document.querySelector('[aria-label=\"Cover crop preview\"]').toDataURL()") !== originalPreview);
  click("3000 × 3000 JPEG");
  setField("Width (px)", "2000");
  assert.ok(text("2000 × 2000 px"), "the preset locks the output to a square");
  click("3000 × 3000 JPEG");
  setField("Framing", "fit");
  assert.ok(button("Export image…"));
  click("Save copy as cover");
  await waitFor("3000 × 3000 JPEG rendered", () => evaluate(`(() => {
    const image = document.querySelector('[aria-label="Release cover artwork"] img');
    return image?.naturalWidth === 3000 && image.naturalHeight === 3000 && image.src.endsWith(".jpg");
  })()`));
  const exportedCover = resolve(root, "..", "Edited cover.jpg");
  const exportCopy = (destination) => evaluate(`(async () => {
    const img = document.querySelector('[aria-label="Release cover artwork"] img');
    const source = await fetch(img.src).then(response => response.arrayBuffer());
    const path = new TextEncoder().encode(${JSON.stringify(destination)});
    const payload = new Uint8Array(path.length + 1 + source.byteLength);
    payload.set(path);
    payload.set(new Uint8Array(source), path.length + 1);
    return window.__TAURI_INTERNALS__.invoke("export_cover", payload.buffer).then(() => true, () => false);
  })()`);
  assert.equal(exportCopy(exportedCover), true);
  const exportedSize = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", exportedCover], { encoding: "utf8" }).trim();
  assert.equal(exportedSize, "3000,3000");
  const exportedBytes = readFileSync(exportedCover);
  assert.equal(exportCopy(exportedCover), false);
  assert.deepEqual(readFileSync(exportedCover), exportedBytes);
  assert.deepEqual(readFileSync(releaseCover), originalCoverBytes);
  click("Save draft");
  await waitFor("seeded draft saved", () => text("Basic draft checks passed."));
  const summary = invoke("list_releases").find((r) => r.title !== "Glass EP");
  const release = invoke("get_release", { id: summary.id });
  assert.equal(release.draft.tracks.length, 1);
  assert.equal(release.draft.tracks[0].file_id, row(stem + ".wav").id);
  assert.notEqual(release.draft.artwork_id, row(stem + ".wav").cover_file_id);
  const destination = resolve(root, "..", "track-packages");
  mkdirSync(destination);
  const output = invoke("package_release", { id: release.id, destination });
  const manifest = JSON.parse(readFileSync(join(output, "metadata.json"), "utf8"));
  assert.deepEqual(readFileSync(join(output, manifest.tracks[0].audio_file)), readFileSync(wavPath));
  assert.deepEqual(readFileSync(join(output, "cover.jpg")), readFileSync(release.artwork_path));
  assert.notDeepEqual(readFileSync(join(output, "cover.jpg")), originalCoverBytes);
  click("Release ready");
  await waitFor("queue updates after draft creation", () => text("In a release"));
  console.log("Track hierarchy, embedded MP3 artwork, cover switching, Artwork gallery editor, and release package passed");

  if (process.env.VESTIGE_SMOKE_ORGANISATION === "1") {
    const master = row(stem + ".wav");
    const masterBefore = readFileSync(wavPath);
    click("Library");
    run("click", "[data-track-row]");
    const tagInput = 'input[placeholder="add tag"]';
    evaluate(`document.querySelector(${JSON.stringify(tagInput)}).focus()`);
    run("type", "promo");
    run("key", "Enter");
    await waitFor("new tag saved", () => row(stem + ".wav").tags.includes("promo"));
    click("Settings");
    setField("Release ready colour", "#123456");
    setField("promo colour", "#ad391b");
    const colourToggle = `[...document.querySelectorAll('label')].find(label => label.textContent.trim() === 'Show status and tag colours').querySelector('input')`;
    evaluate(`${colourToggle}.click()`);
    click("Library");
    run("click", "[data-track-row]");
    assert.equal(evaluate("document.querySelectorAll('[data-label-colour]').length"), 0);
    click("Settings");
    evaluate(`${colourToggle}.click()`);
    click("Library");
    run("click", "[data-track-row]");
    await waitFor("edited palette applied", () => evaluate(`(() => {
      const status = document.querySelector('[data-label-colour="status"]');
      const tag = document.querySelector('[data-label-colour="tag"]');
      return status?.style.backgroundColor === 'rgb(18, 52, 86)' && tag?.style.backgroundColor === 'rgb(173, 57, 27)';
    })()`));
    for (const name of ["EP ideas", "Promo candidates"]) {
      setField("Add to collection", "new");
      run("type", name);
      click("Create");
      await waitFor(`collection ${name} saved`, () => invoke("list_collections").some((collection) =>
        collection.name === name && collection.track_ids.includes(master.track_id)));
    }
    const groups = invoke("list_collections");
    assert.equal(groups.length, 2);
    click("Collections");
    click("Promo candidates");
    await waitFor("track shown in collection", () => evaluate("document.querySelectorAll('[data-track-row]').length === 1"));
    run("click", "[data-track-row]");
    click("Remove from collection");
    await waitFor("membership removed only in the current collection", () => invoke("list_collections").find((collection) => collection.name === "Promo candidates").track_ids.length === 0);
    click("Library");
    run("click", "[data-track-row]");
    setField("Add to collection", groups.find((collection) => collection.name === "Promo candidates").id);
    await waitFor("same track restored to both collections", () => invoke("list_collections").every((collection) => collection.track_ids[0] === master.track_id));
    console.log("Edited status/tag colours, colour toggle and multiple collection membership passed");

    click("Related videos");
    click("New video");
    setField("Video title", "Glass artwork clip");
    setField("Canvas", "portrait");
    setField("Music start (s)", "0.5");
    setField("Length (s)", "2");
    setField("Release", release.id);
    setField("Collection", groups[0].id);
    click("Save project");
    await waitFor("video project saved from inspector", () => invoke("list_videos").length === 1);
    const project = invoke("list_videos")[0];
    const saved = invoke("get_video", { id: project.id });
    assert.equal(saved.draft.links.track_id, master.track_id);
    assert.equal(saved.draft.links.file_id, master.id);
    assert.equal(saved.draft.links.collection_id, groups[0].id);
    assert.equal(saved.draft.links.release_id, release.id);
    assert.equal(saved.draft.audio.id, master.id);
    assert.equal(saved.draft.visual.id, master.cover_file_id);
    const exportFolder = resolve(root, "..", "video-exports");
    mkdirSync(exportFolder);
    const exportProject = (id) => invoke("render_video", { id, destination: exportFolder });
    const checkMp4 = (output, width, height, duration) => {
      const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", output.path], { encoding: "utf8" }));
      assert.ok(info.streams.some((stream) => stream.codec_name === "h264" && stream.width === width && stream.height === height));
      assert.ok(info.streams.some((stream) => stream.codec_name === "aac"));
      assert.ok(Math.abs(Number(info.format.duration) - duration) < 0.15);
      ffmpeg("-i", output.path, "-f", "null", "-");
    };
    const coverVideo = exportProject(project.id);
    checkMp4(coverVideo, 720, 1280, 2);
    const duplicate = evaluate(`window.__TAURI_INTERNALS__.invoke("render_video", ${JSON.stringify({ id: project.id, destination: exportFolder })}).then(() => false, () => true)`);
    assert.equal(duplicate, true);
    click("Library");
    click("Videos");
    await waitFor("last video project reopened", () => evaluate(
      "[...document.querySelectorAll('label')].find(label => label.firstChild?.textContent.trim() === 'Video title')?.querySelector('input')?.value === 'Glass artwork clip'",
    ));
    click("Collections");
    click(groups[0].name);
    click("Collection videos");
    await waitFor("video visible from collection", () => button("Glass artwork clip"));
    click("Glass artwork clip");
    click("Preview export");
    await waitFor("MP4 preview loaded", () => evaluate("document.querySelector('video[aria-label=\"Exported video\"]')?.videoHeight === 1280"));
    click("Releases");
    await waitFor("release shown", () => text(release.draft.title));
    click(release.draft.title);
    click("Release videos");
    await waitFor("video visible from release", () => button("Glass artwork clip"));
    click("Library");
    run("click", "[data-track-row]");
    click("Related videos");
    await waitFor("video visible from the track and its file", () => button("Glass artwork clip"));

    const sourceClip = join(tracksPath, "source clip.mp4");
    ffmpeg("-f", "lavfi", "-i", "testsrc2=size=160x90:rate=15", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=44100",
      "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", sourceClip);
    const sourceBefore = readFileSync(sourceClip);
    utimesSync(sourceClip, new Date(0), new Date(Date.now() - 5000));
    invoke("start_scan", { rootId });
    await waitFor("video source indexed", () => !!row("source clip.mp4"));
    click("New video");
    setField("Video title", "Glass with source sound");
    click("Time lyrics");
    setField("Lyric line 1","First line");
    setField("Line 1 seconds","0.1");
    evaluate("document.querySelector('[title=\"Insert line below\"]').click()");
    setField("Lyric line 2","Second line");
    setField("Line 2 seconds","1.25");
    click("Back");
    await waitFor("lyric link",()=>button("Add lyrics"));
    click("Add lyrics");
    setField("Timeline playhead","1.5");
    assert.equal(evaluate("document.querySelector('[data-caption]')?.textContent"),"Second line");
    click("Expand preview");
    assert.ok(button("Back to editor"));
    click("Back to editor");
    setField("Timeline playhead","0");
    setField("Image or video", row("source clip.mp4").id);
    setField("Canvas", "square");
    setField("Length (s)", "2.5");
    evaluate("[...document.querySelectorAll('label')].find(label => label.textContent.includes('Mix source video audio')).querySelector('input').click()");
    click("Save project");
    await waitFor("clip mix project saved", () => invoke("list_videos").length === 2);
    setField("Visual effect","mono");
    setField("Fade seconds","0.1");
    setField("Video speed","1.25");
    click("Save project");
    await waitFor("video effects saved",()=>invoke("get_video",{id:invoke("list_videos")[0].id}).draft.timeline.studio?.speed===1.25);
    const mixed = exportProject(invoke("list_videos")[0].id);
    checkMp4(mixed, 720, 720, 2.5);
    const frame=ffmpeg("-ss","1.5","-i",mixed.path,"-frames:v","1","-vf","crop=220:56:250:604","-pix_fmt","rgb24","-f","rawvideo","-");
    assert.ok(frame.filter(b=>b>245).length>100,"burned lyric visible against caption plate");
    assert.ok(Math.abs(frame[0]-frame[2])<5,"monochrome output");
    console.log("Timed captions, video speed, expanded preview, monochrome and fade export passed");
    const pcm = ffmpeg("-i", mixed.path, "-map", "0:a:0", "-t", "0.75", "-ar", "8000", "-ac", "1", "-f", "f32le", "-");
    const tone = (frequency) => {
      let cosine = 0;
      let sine = 0;
      for (let i = 0; i < pcm.length / 4; i++) {
        const phase = 2 * Math.PI * frequency * i / 8000;
        const sample = pcm.readFloatLE(i * 4);
        cosine += Math.cos(phase) * sample;
        sine += Math.sin(phase) * sample;
      }
      return Math.hypot(cosine, sine) * 8 / pcm.length;
    };
    assert.ok(tone(0.16 * 8000 / (2 * Math.PI)) > 0.03, "music is audible in the mix");
    assert.ok(tone(330) > 0.008, "source video's original audio is audible in the mix");
    assert.deepEqual(readFileSync(sourceClip), sourceBefore);
    assert.deepEqual(readFileSync(wavPath), masterBefore);
    console.log("Image-to-MP4, video/music mix, project links, safe exports and desktop playback passed");

    if (process.env.VESTIGE_SMOKE_TIMELINE === "1") {
      const otherSong = join(tracksPath, "Afterimage.wav");
      ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100", "-t", "5", otherSong);
      utimesSync(otherSong, new Date(0), new Date(Date.now() - 5000));
      const replacementAudio = readFileSync(otherSong);
      invoke("start_scan", { rootId });
      await waitFor("replacement song indexed", () => !!row("Afterimage.wav"));
      click("New video");
      setField("Video title", "Glass timeline");
      setField("Canvas", "portrait");
      setField("Length (s)", "3");
      setField("Place music at (s)", "0.5");
      setField("End music at (s)", "2.2");
      run("drag", '[data-timeline-clip="Music"]', 0.05);
      assert.ok(evaluate(`Number([...document.querySelectorAll('label')].find(label => label.textContent.trim() === 'Place music at (s)').querySelector('input').value) >= 0.6`));
      setField("Place music at (s)", "0.5");
      setField("End music at (s)", "2.2");
      setField("Timeline playhead", "0.7");
      click("Add text");
      setField("Overlay text", "{{song}}: 100% 'live'");
      setField("Text size (px)", "64");
      setField("Text colour", "#ff00ff");
      setField("Text end (s)", "1.7");
      setField("Timeline playhead", "2.0");
      click("Add text");
      setField("Overlay text", "Second line");
      setField("Text end (s)", "2.7");
      setField("Timeline playhead", "1.25");
      click("Text 1");
      setField("Timeline playhead","1.25");
      click("Split at playhead");
      assert.ok(button("Text 3"));
      click("Undo");
      assert.ok(!button("Text 3"));
      setField("Timeline playhead","1.25");
      assert.ok(evaluate(`(() => {
        const stage=document.querySelector('[aria-label="Timeline preview"]').getBoundingClientRect();
        const text=document.querySelector('[data-preview-overlay]').getBoundingClientRect();
        return text.left>=stage.left && text.right<=stage.right;
      })()`), "dynamic portrait title fits the frame");
      if(process.env.SORYPHASE_SCREENSHOTS) run("layout","1320x850","true",join(process.env.SORYPHASE_SCREENSHOTS,"video-tools.png"));
      assert.ok(evaluate("document.querySelector('[data-preview-overlay]')?.textContent.includes(\"100% 'live'\")"));
      setField("Timeline playhead", "2.2");
      assert.equal(evaluate("document.querySelector('[data-preview-overlay]')?.textContent"), "Second line");
      setField("Timeline playhead", "0.1");
      assert.equal(evaluate("document.querySelectorAll('[data-preview-overlay]').length"), 0);
      click("Play timeline");
      await waitFor("timeline playback advances", () => evaluate("Number(document.querySelector('[aria-label=\"Timeline playhead\"]').value) > 0.2"));
      assert.ok(evaluate(`(() => {
        const pause = [...document.querySelectorAll("button")].find(button => button.textContent === "Pause preview");
        if (pause) { pause.click(); return true; }
        return Number(document.querySelector('[aria-label="Timeline playhead"]').value) >= 3;
      })()`), "preview paused or reached the end of the three-second timeline");
      click("Save project");
      await waitFor("timeline draft saved", () => invoke("list_videos").some((item) => item.title === "Glass timeline"));
      const timelineProject = invoke("list_videos").find((item) => item.title === "Glass timeline");
      const original = invoke("get_video", { id: timelineProject.id });
      assert.equal(original.draft.timeline.text.length, 2);
      assert.equal(original.draft.timeline.music_at, 0.5);
      assert.equal(original.draft.timeline.music_out, 2.2);
      const first = exportProject(timelineProject.id);
      checkMp4(first, 720, 1280, 3);
      const magenta = (path, at) => {
        const frame = ffmpeg("-ss", String(at), "-i", path, "-frames:v", "1", "-vf", "scale=180:320", "-pix_fmt", "rgb24", "-f", "rawvideo", "-");
        let count = 0;
        for (let i = 0; i < frame.length; i += 3) if (frame[i] > 130 && frame[i + 1] < 90 && frame[i + 2] > 130) count++;
        return count;
      };
      assert.ok(magenta(first.path, 1.25) > 30, "the exported frame has the selected text colour");
      assert.ok(magenta(first.path, 0.2) < 5 && magenta(first.path, 1.85) < 5, "the overlay is absent outside its clip");
      const volume = (path, at) => {
        const samples = ffmpeg("-ss", String(at), "-i", path, "-vn", "-t", "0.15", "-ar", "8000", "-ac", "1", "-f", "f32le", "-");
        let peak = 0;
        for (let i = 0; i < samples.length; i += 4) peak = Math.max(peak, Math.abs(samples.readFloatLE(i)));
        return peak;
      };
      assert.ok(volume(first.path, 0.1) < 0.01 && volume(first.path, 1.1) > 0.05 && volume(first.path, 2.5) < 0.01);

      click("Save as template…");
      run("type", "Portrait teaser");
      click("Save template");
      await waitFor("template visible", () => button("Portrait teaser"));
      click("Show all");
      click("Portrait teaser");
      setField("Video title", "Afterimage timeline");
      setField("Music", row("Afterimage.wav").id);
      setField("Image or video", release.draft.artwork_id);
      setField("Timeline playhead", "1.25");
      assert.equal(evaluate("document.querySelector('[data-preview-overlay]')?.textContent"), "Afterimage: 100% 'live'");
      click("Save project");
      await waitFor("second project saved", () => invoke("list_videos").some((item) => item.title === "Afterimage timeline"));
      const secondProject = invoke("list_videos").find((item) => item.title === "Afterimage timeline");
      const saved = invoke("get_video", { id: secondProject.id });
      assert.equal(saved.draft.duration, 3);
      assert.deepEqual(saved.draft.timeline, original.draft.timeline);
      assert.deepEqual(saved.draft.links, {
        track_id: row("Afterimage.wav").track_id, file_id: row("Afterimage.wav").id,
        release_id: null, collection_id: null,
      });
      const second = exportProject(secondProject.id);
      checkMp4(second, 720, 1280, 3);
      assert.ok(magenta(second.path, 1.25) > 30);
      assert.deepEqual(readFileSync(otherSong), replacementAudio);
      console.log("Timed text burned into frames, trimmed music, dynamic titles and the template export passed");
      if (process.env.SORYPHASE_SCREENSHOTS) {
        const poster = join(tracksPath, "Afterimage poster.png");
        writeFileSync(poster, demoCover());
        utimesSync(poster, new Date(0), new Date(Date.now() - 5000));
        invoke("start_scan", { rootId });
        await waitFor("demo poster available in the video editor", () => {
          const id = row("Afterimage poster.png")?.id;
          return id && evaluate(`[...document.querySelectorAll("option")].some(item => item.value === ${JSON.stringify(id)})`);
        });
        setField("Image or video", row("Afterimage poster.png").id);
        setField("Framing", "fill");
        click("Text 2");
        setField("Overlay text", "OUT NOW");
        click("Text 1");
        setField("Overlay text", "AFTERIMAGE");
        setField("Text colour", "#e4f9f3");
        setField("Vertical (%)", "79");
        setField("Timeline playhead", "1.25");
        await waitFor("poster and title visible", () => evaluate(
          "[...document.images].some(img => img.naturalHeight === 1280) && document.querySelector('[data-preview-overlay]')?.textContent === 'AFTERIMAGE'",
        ));
        screenshot("video-timeline.png");
      }

      click("New video");
      if (process.env.SORYPHASE_SCREENSHOTS) click("Discard edits");
      setField("Video title", "Signal laboratory");
      click("Visual Lab");
      await waitFor("procedural preview", () => evaluate("Boolean(document.querySelector('canvas[aria-label=\"Visual Lab preview\"]'))"));
      click("Back to video");
      assert.ok(!evaluate("document.querySelector('[aria-label=\"Visual Lab preview\"]') !== null"));
      click("Visual Lab");
      const visualPixels = () => evaluate("document.querySelector('canvas[aria-label=\"Visual Lab preview\"]').toDataURL()");
      const initialPixels = visualPixels();
      setField("Seed", "450");
      await waitFor("seed changes artwork", () => visualPixels() !== initialPixels);
      setField("Seed", "307");
      await waitFor("seed reproduces artwork", () => visualPixels() === initialPixels);
      setField("Artwork format", "thumbnail");
      setField("Pattern", "signal");
      setField("Artwork text", "SIGNAL LAB");
      click("Save artwork preset…");
      run("key", "Escape");
      await waitFor("Escape closes only the preset dialog", () => evaluate("document.querySelectorAll('[role=dialog]').length === 1")
        && text("Use artwork in video"));
      click("Save artwork preset…");
      run("type", "Broken signal thumbnail");
      click("Save preset");
      setField("Pattern", "halftone");
      setField("Artwork presets", "visual.lab.preset.Broken signal thumbnail");
      assert.equal(evaluate("[...document.querySelectorAll('label')].find(label => label.firstChild?.textContent === 'Pattern').querySelector('select').value"), "signal");
      click("Use artwork in video");
      await waitFor("thumbnail becomes the timeline visual", () => evaluate(
        "document.querySelector('img[alt=\"Video visual preview\"]')?.naturalWidth === 1280",
      ));
      click("Edit artwork…");
      await waitFor("selected video artwork opens in editor", () => text("Filters and adjustments"));
      setField("Image filter", "Black & white");
      setField("Crop zoom", "160");
      click("Use edited artwork in video");
      await waitFor("edited artwork returns to the video project", () => !evaluate("document.querySelector('[role=dialog]') !== null")
        && evaluate("document.querySelector('img[alt=\"Video visual preview\"]')?.naturalWidth === 1280"));
      setField("Music", row("Afterimage.wav").id);
      setField("Track", row("Afterimage.wav").track_id);
      setField("Length (s)", "1");
      setField("Music start (s)", "0.4");
      setField("Place music at (s)", "0.2");
      setField("End music at (s)", "0.8");
      await waitFor("full audio option available", () => button("Use full audio"));
      click("Use full audio");
      assert.ok(button("Export MP4"));
      click("Save project");
      await waitFor("visual lab project saved", () => invoke("list_videos").some((item) => item.title === "Signal laboratory"));
      const labProject = invoke("list_videos").find((item) => item.title === "Signal laboratory");
      const fullAudioDraft = invoke("get_video", { id: labProject.id }).draft;
      assert.equal(fullAudioDraft.audio_start, 0);
      assert.equal(fullAudioDraft.timeline.music_at, 0);
      assert.equal(fullAudioDraft.timeline.music_out, null);
      assert.ok(Math.abs(fullAudioDraft.duration - row("Afterimage.wav").duration_ms / 1000) < 0.05);
      const labOutput = exportProject(labProject.id);
      checkMp4(labOutput, 1280, 720, fullAudioDraft.duration);
      click("Library");
      click("Files");
      setField("Search library", "Afterimage");
      await waitFor("source track in library", () => text("Afterimage.wav"));
      select("Afterimage.wav");
      await waitFor("track shortcuts in inspector", () => button("Upload to YouTube…") && button("Open Visual Lab"));
      click("Upload to YouTube…");
      await waitFor("track shortcut finds the linked MP4", () => text("Choose Google OAuth JSON…"));
      assert.equal(invoke("youtube_connection"), null);
      assert.ok(text("Sign in with Google"));
      setField("YouTube title", "Signal Lab Visualiser");
      setField("Description", "A test description.");
      setField("Tags (comma-separated)", "visualiser, experimental");
      setField("Audience", "no");
      assert.ok(text("Connect the YouTube channel you want to upload to."));
      setField("YouTube title", "<broken>");
      assert.ok(text("Remove angle brackets from the title."));
      setField("YouTube title", "Signal Lab Visualiser");
      assert.equal(evaluate("document.querySelector('input[type=datetime-local]') !== null"), true);
      setField("Visibility", "unlisted");
      assert.equal(evaluate("document.querySelector('input[type=datetime-local]') !== null"), false);
      assert.equal(evaluate("[...document.querySelectorAll('button')].find(button => button.textContent === 'Review upload…').disabled"), true);
      assert.ok(text("Upload activity") && text("Video source"));
      click("Save upload draft");
      await waitFor("upload draft persisted", () => Object.entries(invoke("bootstrap").settings).some(([key, value]) =>
        key.startsWith("youtube.activity.") && JSON.parse(value).state === "draft"));
      click("Close");
      click("Signal Lab Visualiser");
      await waitFor("saved YouTube draft reopened", () => text("Choose Google OAuth JSON…"));
      assert.ok(evaluate("[...document.querySelectorAll('label')].some(el => el.firstChild?.textContent === 'YouTube title' && el.querySelector('input')?.value === 'Signal Lab Visualiser')"));
      click("Back to video project");
      await waitFor("upload centre returns to the exported project", () => button("Preview export") && button("Export MP4"));
      click("Preview export");
      await waitFor("export plays from the returned project", () => evaluate("document.querySelector('video[aria-label=\"Exported video\"]')?.videoWidth === 1280"));
      click("Show timeline preview");
      const invalidCredentials = join(root, "invalid-oauth.json");
      writeFileSync(invalidCredentials, "{}");
      const invalidRequest = {
        projectId: labProject.id, exportPath: labOutput.path, credentialsPath: invalidCredentials,
        title: "Signal Lab Visualiser", description: "A test description.", tags: ["visualiser", "experimental"],
        category: "10", visibility: "unlisted", madeForKids: false, synthetic: false, notify: false,
        embeddable: true, license: "youtube",
      };
      const invalidAuth = evaluate(`window.__TAURI_INTERNALS__.invoke("upload_youtube", { request: ${JSON.stringify(invalidRequest)} }).catch(String)`);
      assert.match(invalidAuth, /Choose a Google OAuth Desktop app credentials JSON file/);
      const invalidConnection = evaluate(`window.__TAURI_INTERNALS__.invoke("connect_youtube", { credentialsPath: ${JSON.stringify(invalidCredentials)} }).catch(String)`);
      assert.match(invalidConnection, /Choose a Google OAuth Desktop app credentials JSON file/);
      assert.equal(invoke("youtube_connection"), null);
      console.log("Visual Lab seed, indexed artwork, MP4 rendering and YouTube metadata form passed");

      const libraryTools = resolve(root, "..", "library-tools-fixture");
      mkdirSync(libraryTools);
      const extraCover = resolve(root, "..", "fixture-embedded.jpg");
      ffmpeg("-f", "lavfi", "-i", "color=yellow:s=72x72", "-frames:v", "1", "-threads", "1", extraCover);
      const mosaicName = "Mosaic Dmin 128.mp3";
      const fixtureMp3 = join(libraryTools, mosaicName);
      ffmpeg("-i", otherSong, "-i", extraCover, "-map", "0:a", "-map", "1:v", "-c:a", "libmp3lame",
        "-c:v", "copy", "-disposition:v", "attached_pic", "-id3v2_version", "3", "-metadata:s:v", "comment=Cover (front)", fixtureMp3);
      const fixtureWav = join(libraryTools, "Amber 137bpm Gmaj.wav");
      writeFileSync(fixtureWav, wav);
      const fixtureArt = ["Loose red.png", "Loose blue.png"];
      for (const [i, name] of fixtureArt.entries()) ffmpeg("-f", "lavfi", "-i", `color=${i ? "blue" : "red"}:s=40x40`, "-frames:v", "1", "-threads", "1", join(libraryTools, name));
      for (const file of readdirSync(libraryTools)) utimesSync(join(libraryTools, file), new Date(0), new Date(Date.now() - 5000));
      const fixtureRoot = invoke("add_root", { path: libraryTools, recursive: true, allowDrive: false });
      invoke("start_scan", { rootId: fixtureRoot });
      await waitFor("folder fixture indexed", () => !!row(mosaicName)?.cover_file_id && fixtureArt.every((file) => !!row(file)));
      const mosaic = row(mosaicName);
      assert.equal(mosaic.bpm, 128);
      const amber = row("Amber 137bpm Gmaj.wav");
      const cached = mosaic.cover_file_id;
      const mediaBefore = readFileSync(fixtureMp3);
      invoke("update_tracks", { trackIds: [mosaic.track_id, amber.track_id], field: "key", value: null });
      invoke("update_tracks", { trackIds: [amber.track_id], field: "bpm", value: 130 });
      run("click", '[aria-label="Show all library folders"]');
      click("library-tools-fixture");
      setField("Search library", "");
      click("Fill folder BPM/key");
      await waitFor("folder values filled", () => row(mosaicName).key === "D minor" && row("Amber 137bpm Gmaj.wav").key === "G major");
      assert.equal(row("Amber 137bpm Gmaj.wav").bpm, 130);
      invoke("update_tracks", { trackIds: [mosaic.track_id, amber.track_id], field: "key", value: null });
      run("click", `text=${mosaicName}`);
      run("click", "text=Amber 137bpm Gmaj.wav", "ctrl");
      click("Fill BPM/key");
      await waitFor("selection values filled", () => row(mosaicName).key === "D minor" && row("Amber 137bpm Gmaj.wav").key === "G major");
      click("Artwork");
      for (const [i, name] of fixtureArt.entries()) {
        run("click", `[data-artwork-card="${row(name).id}"]`, ...(i ? ["ctrl"] : []));
      }
      click("Remove from library");
      click("Remove entries");
      await waitFor("both art entries removed", () => fixtureArt.every((file) => !row(file)));
      assert.ok(fixtureArt.every((file) => readFileSync(join(libraryTools, file)).length > 0));
      run("click", '[aria-label="Show all library folders"]');
      click("library-tools-fixture");
      click("Remove folder");
      evaluate("[...document.querySelectorAll('label')].find(label => label.textContent.includes('Also remove unused embedded covers')).querySelector('input').click()");
      click("Remove folder");
      await waitFor("folder and unused cached cover removed", () => !invoke("list_roots").some((item) => item.id === fixtureRoot) && !rows().some((file) => file.id === cached));
      assert.deepEqual(readFileSync(fixtureMp3), mediaBefore);
      console.log("Bulk BPM/key fill, artwork selection removal and optional folder cover cleanup passed");
    }
  }
}

const analysisFolder = resolve(root, "..", "Demo recordings");
const subfolder = join(analysisFolder, "Folder batch");
mkdirSync(subfolder, { recursive: true });
const examples = [
  [analysisFolder, "Signal North.wav", chordLoop(120, 60)],
  [analysisFolder, "Signal South.wav", chordLoop(90, 62, true)],
  [subfolder, "Signal West.wav", chordLoop(138, 57, true)],
  [subfolder, "Silence.wav", Buffer.concat([wav.subarray(0, 44), Buffer.alloc(samples * 2)])],
];
for (const [folder, name, bytes] of examples) {
  const path = join(folder, name);
  writeFileSync(path, bytes);
  utimesSync(path, new Date(0), new Date(Date.now() - 5000));
}
const analysisRoot = invoke("add_root", { path: analysisFolder, recursive: true, allowDrive: false });
invoke("start_scan", { rootId: analysisRoot });
await waitFor("untagged test audio indexed", () => examples.every(([, name]) => !!row(name)));
assert.ok(examples.every(([, name]) => row(name).bpm === null && row(name).key === null));
click("Library");
setField("Search library", "Signal");
await waitFor("filtered audio rows", () => text("Signal North") && text("Signal South"));
click("Select visible");
const tableHeight = JSON.parse(run("layout", "1040x620", 'document.querySelector("[data-file-columns]").clientHeight'));
assert.ok(tableHeight > 150, "library list stays usable with bulk actions");
await waitFor("bulk audio action", () => button("Analyse audio"));
click("Analyse audio");
await waitFor("audio analysis finished", () => text("Added 3 BPM and 3 key estimates"), 25_000);
for (const [name, bpm, key] of [["Signal North.wav", 120, "C major"], ["Signal South.wav", 90, "D minor"], ["Signal West.wav", 138, "A minor"]]) {
  const result = row(name);
  assert.ok(Math.abs(result.bpm - bpm) <= 1, `${name}: expected ${bpm} BPM, got ${result.bpm}`);
  assert.equal(result.key, key);
  assert.equal(result.bpm_source, "audio");
  assert.equal(result.key_source, "audio");
}
click("Clear selection");
run("click", "text=Signal North");
await waitFor("inspector labels estimates", () => text("BPM · audio estimate"));
if (process.env.SORYPHASE_SCREENSHOTS) {
  setField("Search library", "");
  screenshot("library.png");
  setField("Search library", "Signal");
}
invoke("update_tracks", { trackIds: [row("Signal West.wav").track_id], field: "bpm", value: 137 });
invoke("update_tracks", { trackIds: [row("Signal West.wav").track_id], field: "key", value: null });
run("click", '[aria-label="Show all library folders"]');
click("Demo recordings");
evaluate(`(() => {
  const toggle = [...document.querySelectorAll('label')].find(label => label.textContent.includes('Include subfolders')).querySelector('input');
  if (!toggle.checked) toggle.click();
})()`);
click("Analyse folder audio");
await waitFor("folder analysed, including quiet audio", () => text("2 uncertain fields left blank"), 25_000);
const west = row("Signal West.wav");
assert.equal(west.bpm, 137);
assert.equal(west.bpm_source, "manual");
assert.equal(west.key, "A minor");
assert.equal(row("Silence.wav").bpm, null);
assert.equal(row("Silence.wav").key, null);
const recheck = invoke("analyse_audio_metadata", { fileIds: [west.id], field: "bpm" });
assert.equal(recheck.bpm, 1);
assert.equal(recheck.key, 0);
assert.equal(row("Signal West.wav").bpm_source, "audio");
assert.equal(row("Signal West.wav").key, "A minor");
for (const [folder, name, bytes] of examples) assert.deepEqual(readFileSync(join(folder, name)), bytes);
console.log("Selected and folder audio analysis passed for known keys and tempi, manual values, and silence");

click("Settings");
assert.equal(evaluate("document.title"), "Soryphase");
assert.equal(evaluate("[...document.images].some(img => img.naturalWidth === 32 && img.classList.contains('size-6'))"), true);
click("Slate");
await waitFor("Slate colours", () => evaluate(
  "getComputedStyle(document.body).backgroundColor === 'rgb(11, 16, 24)'",
));
click("Plum");
setField("Accent hex", "#ffffff"); // applies live
await waitFor("white accent has dark text", () => evaluate(
  "document.documentElement.style.getPropertyValue('--color-on-accent') === '#000000'",
));
run("click", '[aria-label="Reset accent to theme"]');
run("click", '[aria-label="Accent red"]');
run("key", "Home");
await waitFor("colour slider updates the hex field", () => evaluate("document.querySelector('[aria-label=\"Accent hex\"]').value") === "#006bb0");
await waitFor("custom accent applied", () => evaluate(
  "getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim() === '#006bb0'",
));
setField("Background hex", "#e9eef5"); // applies live
await waitFor("custom workspace colour applied", () => evaluate(
  "document.documentElement.dataset.background === 'light' && getComputedStyle(document.body).backgroundColor === 'rgb(233, 238, 245)'",
));
click("Keyboard");
run("click", '[aria-label="Remap Command palette"]');
run("key", "f", "ctrl");
await waitFor("shortcut collision explained", () => text("Ctrl+F is assigned to Search."));
run("key", "k", "ctrl", "shift");
await waitFor("palette shortcut saved", () => invoke("bootstrap").settings["ui.shortcut.palette"] === "Ctrl+Shift+K");
run("key", "k", "ctrl", "shift");
await waitFor("remapped palette opens", paletteOpen);
run("key", "Escape");
await waitFor("remapped palette closes", () => !paletteOpen());
for (const name of ["restart-watched", "restart-paused"]) {
  const path = resolve(root, "..", name);
  mkdirSync(path);
  const id = invoke("add_root", { path, recursive: true, allowDrive: false });
  if (name === "restart-watched") invoke("watch_root", { id, enabled: true });
}

if (process.env.SORYPHASE_SMOKE_BACKGROUND === "1") {
  click("Artist profiles");
  click("New artist");
  run("type", "Zenith Demo");
  click("Create");
  await waitFor("artist displayed", () => evaluate('!!document.querySelector(\'[aria-label="Favourite Zenith Demo"]\')'));
  run("click", '[aria-label="Favourite Zenith Demo"]');
  await waitFor("favourite artist sorted first", () => invoke("list_artists")[0]?.name === "Zenith Demo" && invoke("list_artists")[0].favourite);

  const hidden = join(backgroundFolder, "Private drafts");
  const sibling = join(backgroundFolder, "Private drafts shared");
  mkdirSync(hidden, { recursive: true });
  mkdirSync(sibling, { recursive: true });
  function writeAged(dir, name, data) {
    const path = join(dir, name);
    writeFileSync(path, data);
    utimesSync(path, new Date(0), new Date(Date.now() - 5000));
  }
  writeAged(backgroundFolder, "Favourite Loop.wav", wav);
  writeAged(backgroundFolder, "Favourite Notes.txt", "Demo notes");
  writeAged(hidden, "Already indexed.txt", "Existing index entry");
  const rootId = invoke("add_root", { path: backgroundFolder, recursive: true, allowDrive: false });
  invoke("start_scan", { rootId });
  await waitFor("fixtures indexed", () => !!row("Favourite Loop.wav") && !!row("Favourite Notes.txt") && !!row("Already indexed.txt"));
  const scrollTo = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:"center"})`);
  if (!evaluate("document.querySelector('[data-fold=\"find\"]')?.getAttribute('aria-expanded') === 'true'")) {
    scrollTo('[data-fold="find"]');
    run("click", '[data-fold="find"]');
    await waitFor("Find filters expanded",()=>evaluate("document.querySelector('[data-fold=\"find\"]')?.getAttribute('aria-expanded') === 'true'"));
  }
  click("Everything");
  setField("Search library", "Favourite");
  click("Select visible");
  click("Add to favourites");
  await waitFor("file favourites saved", () => row("Favourite Loop.wav").favourite && row("Favourite Notes.txt").favourite);
  setField("Rate selected files", "4");
  await waitFor("audio and text rated together", () => row("Favourite Loop.wav").rating === 4 && row("Favourite Notes.txt").rating === 4);
  click("Favourites");
  setField("Favourite file type", "text");
  await waitFor("text favourite filtered", () => text("Favourite Notes.txt") && !text("Favourite Loop"));
  run("click", "text=Favourite Notes.txt");
  setField("File rating", "unrated");
  await waitFor("text rating cleared", () => row("Favourite Notes.txt").rating === null);
  setField("File rating", "3");
  await waitFor("text rating changed", () => row("Favourite Notes.txt").rating === 3);
  setField("Favourite file type", "audio");
  await waitFor("audio favourite filtered", () => text("Favourite Loop") && !text("Favourite Notes.txt"));
  setField("Favourite file type", "");
  screenshot("favourites.png");

  scrollTo('[aria-label="Show all library folders"]');
  run("click", '[aria-label="Show all library folders"]');
  click("Background fixture");
  await waitFor("nested folder displayed", () => text("Private drafts"));
  evaluate(`[...document.querySelectorAll("button,span,div")].find(el=>el.textContent.trim()==="Private drafts").scrollIntoView({block:"center"})`);
  run("click", "text=Private drafts");
  click("Exclude from scans");
  await waitFor("exclusion saved", () => invoke("list_roots").find((r) => r.id === rootId).exclusions.includes("private drafts"));
  writeAged(hidden, "Excluded later.txt", "Must remain outside the scan");
  writeAged(sibling, "Included sibling.txt", "Similar name should remain in scope");
  invoke("start_scan", { rootId });
  await waitFor("included sibling indexed", () => !!row("Included sibling.txt"));
  assert.ok(!row("Excluded later.txt") && !row("Already indexed.txt").missing);
  click("Include in scans");
  await waitFor("exclusion removed", () => !invoke("list_roots").find((r) => r.id === rootId).exclusions.length);
  invoke("start_scan", { rootId });
  await waitFor("previously excluded file indexed", () => !!row("Excluded later.txt"));
  click("Exclude from scans");
  await waitFor("exclusion restored", () => invoke("list_roots").find((r) => r.id === rootId).exclusions.length === 1);

  click("Settings");
  checkLabel("Keep monitoring in the Windows tray when the window closes", true);
  checkLabel("Pause folder monitoring", true);
  await waitFor("monitor settings persisted", () => invoke("bootstrap").settings["monitor.paused"] === "on"
    && invoke("bootstrap").settings["monitor.tray"] === "on");
  invoke("watch_root", { id: rootId, enabled: true });
  writeAged(backgroundFolder, "Waiting for resume.wav", wav);
  await sleep(2200);
  assert.equal(row("Waiting for resume.wav"), undefined);
  checkLabel("Pause folder monitoring", false);
  await waitFor("resumed folder monitored", () => !!row("Waiting for resume.wav"));

  assert.equal(invoke("discord_status").configured, false);
  evaluate("[...document.querySelectorAll('summary')].find(el => el.textContent === 'Message templates').click()");
  setField("Media post", "**{title}**\n{filename}\n{metadata}");
  assert.equal(evaluate("document.querySelector('[aria-label=\"Sample message preview\"] strong')?.textContent"), "Signal Study");
  click("Save message templates");
  await waitFor("Discord media template saved", () => invoke("bootstrap").settings["discord.template.media"] === "**{title}**\n{filename}\n{metadata}");
  evaluate("[...document.querySelectorAll('summary')].find(el => el.textContent === 'Automatic sharing options').click()");
  setField("Preview length", "15");
  setField("Only share filenames containing", "master");
  checkLabel("Attach cover when available", false);
  click("Save automatic sharing options");
  await waitFor("Discord auto options saved", () => {
    const raw = invoke("bootstrap").settings["discord.autoShare"];
    return raw && JSON.parse(raw).previewSeconds === 15;
  });
  setField("What to upload", "full");
  setField("Attachment naming", "template");
  setField("Filename template", "{artist} - {title}");
  click("Save automatic sharing options");
  await waitFor("full automatic share options saved", () => {
    const config = JSON.parse(invoke("bootstrap").settings["discord.autoShare"]);
    return config.upload === "full" && config.naming === "template" && config.nameTemplate === "{artist} - {title}" && config.cover === false;
  });
  const secret = `https://discord.com/api/webhooks/${"1".repeat(18)}/${"a".repeat(40)}`;
  setField("Discord webhook URL", secret);
  click("Save webhook");
  await waitFor("protected webhook saved", () => invoke("discord_status").configured);
  await waitFor("webhook cleared from input", () => button("Remove webhook") && !evaluate('document.querySelector(\'[aria-label="Discord webhook URL"]\').value'));
  assert.equal(evaluate('document.querySelector(\'[aria-label="Discord webhook URL"]\').value'), "");
  checkLabel("Notify when watched folders add audio", true);
  await waitFor("watch notifications opt in", () => invoke("discord_status").notify_watch);
  checkLabel("Notify when watched folders add audio", false);
  await waitFor("watch notifications opt out", () => !invoke("discord_status").notify_watch);
  checkLabel("Automatically share new watched audio", true);
  click("Enable auto sharing");
  await waitFor("auto sharing enabled separately", () => invoke("discord_status").share_watch_media);
  assert.equal(invoke("discord_status").notify_watch, false);
  checkLabel("Automatically share new watched audio", false);
  await waitFor("auto sharing disabled separately", () => !invoke("discord_status").share_watch_media);
  click("Favourites");
  setField("Favourite file type", "audio");
  run("click", "text=Favourite Loop");
  click("Share to Discord…");
  await waitFor("manual Discord controls", () => button("Queue Discord post"));
  setField("What to upload", "full");
  setField("Attachment naming", "original");
  assert.ok(text("Full audio preserves the source bytes"));
  setField("What to upload", "message");
  assert.equal(evaluate("[...document.querySelectorAll('label')].some(label => label.textContent.startsWith('Attachment naming'))"), false);
  click("Cancel");
  assert.deepEqual(invoke("discord_status").deliveries, []);
  console.log("Favourite filters, file ratings, scan exclusions, monitor pause/resume and Discord settings passed in the app");
}
