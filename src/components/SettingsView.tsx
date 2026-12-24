import {DiscDefaults} from "./DiscDesigner";
import {SkinEditor} from "./Skins";
import { Updates } from "./Updates";
import { useEffect, useRef, useState } from "react";
import { reveal } from "../actions";
import { APP_NAME } from "../format";
import {DriveSettings} from "./Drive";
import { useStore, type Density } from "../store";
import { DistributorSettings } from "./DistributorPanel";
import { LabelColourSettings } from "./LabelColour";
import { DiscordSettings } from "./DiscordSettings";
import { YouTubeSettings } from "./YouTubeSettings";
import { ShortcutSettings } from "./ShortcutSettings";
import { FfmpegSettings } from "./Ffmpeg";
import { setupHiddenKey } from "./SetupChecklist";
import { HouseIcon, RocketLaunchIcon, VinylRecordIcon, PaletteIcon, FolderOpenIcon, DiscordLogoIcon, CloudIcon, YoutubeLogoIcon, FilmStripIcon, DatabaseIcon, KeyboardIcon, InfoIcon } from "@phosphor-icons/react";
import { Ico, ICON_STYLES, iconStyleKey, useIconStyle } from "../icons";

import {THEMES} from "../appearance";

const SWATCHES: Record<"Accent" | "Background", string[]> = {
  Accent: ["#c9b3ff", "#83e7d3", "#f0c27a", "#ff8f8f", "#7fb2ff", "#a33a3a", "#e8e8ee"],
  Background: ["#0e0e11", "#0b0b0c", "#0b1018", "#120e17", "#10120d", "#1a1a1f", "#f4f4f6"],
};

/** Changes apply as you drag or type; there is nothing to confirm. */
function ColourControl({ label, themeColour, setting }: { label: "Accent" | "Background"; themeColour: string; setting: string }) {
  const saved = useStore((state) => state.settings[setting] ?? "");
  const [draft, setDraft] = useState(saved || themeColour);
  const st = useStore.getState;
  useEffect(() => setDraft(saved || themeColour), [saved, themeColour]);
  const valid = /^#[a-f0-9]{6}$/i.test(draft);
  const colour = valid ? draft.toLowerCase() : saved || themeColour;
  const apply = (value: string) => {
    setDraft(value);
    if (!/^#[a-f0-9]{6}$/i.test(value)) return;
    st().saveSetting(setting, value.toLowerCase() === themeColour.toLowerCase() ? "" : value.toLowerCase());
  };
  const channel = (offset: number) => parseInt(colour.slice(offset, offset + 2), 16);
  const withChannel = (offset: number, value: number) => colour.slice(0, offset) + value.toString(16).padStart(2, "0") + colour.slice(offset + 2);
  return <div className="card min-w-0 space-y-3 p-3">
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium">{label}</span>
      <input className="colour-well" type="color" aria-label={"Pick "+label.toLowerCase()} value={colour} onChange={e=>apply(e.target.value)}/>
      <input className="field w-[92px] font-mono" aria-label={label + " hex"} maxLength={7} spellCheck={false}
        value={draft} onChange={(event) => apply(event.currentTarget.value.startsWith("#") ? event.currentTarget.value : `#${event.currentTarget.value}`)} />
      <button className="btn btn-ghost ml-auto" aria-label={`Reset ${label.toLowerCase()} to theme`} disabled={!saved} onClick={() => { setDraft(themeColour); st().saveSetting(setting, ""); }}>
        Reset to theme
      </button>
    </div>
    <div className="flex flex-wrap gap-1.5" aria-label={`${label} presets`}>
      {SWATCHES[label].map((swatch) => <button key={swatch} type="button" title={swatch} aria-label={`${label} ${swatch}`}
        className={`size-6 rounded-md border ${swatch === colour ? "border-ink ring-2 ring-accent" : "border-line-strong"}`}
        style={{ background: swatch }} onClick={() => apply(swatch)} />)}
    </div>
    <details className="fine-tune"><summary>RGB sliders</summary><div className="grid max-w-[420px] gap-2">
      {["Red", "Green", "Blue"].map((name, index) => {
        const offset = index * 2 + 1;
        return <label key={name} className="grid grid-cols-[42px_1fr_30px] items-center gap-2 text-dim">
          {name}
          <input className="colour-range" type="range" min="0" max="255" aria-label={label + " " + name.toLowerCase()}
            style={{ background: `linear-gradient(to right, ${withChannel(offset, 0)}, ${withChannel(offset, 255)})` }}
            value={channel(offset)} onChange={(event) => apply(withChannel(offset, Number(event.currentTarget.value)))} />
          <span className="num text-right">{channel(offset)}</span>
        </label>;
      })}
    </div></details>
  </div>;
}

import { Backups } from "./SafetyTools";
function AppearanceSettings() {
  const dock=useStore(s=>s.settings["player.dock"]||"standard");
  const fade=useStore(s=>s.settings["player.hide"]!=="off");
  const backdrop=useStore(s=>s.settings["player.background"]!=="plain");
  const compactNav=useStore(s=>s.settings["ui.nav"]==="rail");
  const appearance=useStore(s=>s.settings);
  const scale=useStore(s=>s.settings["ui.scale"]||"100");
  const themeId = useStore((state) => state.settings["ui.theme"]);
  const theme = THEMES.find(({ id }) => id === themeId) ?? THEMES[0]!;
  return <section className="mb-4" aria-label="Appearance">
    <div className="label mb-2">Appearance</div>
    <div className="preference-options">
    <label className="mb-2 flex items-center gap-2">Sidebar
      <select aria-label="Sidebar layout" className="field w-auto" value={compactNav?"rail":"full"} onChange={e=>useStore.getState().saveSetting("ui.nav",e.target.value)}>
        <option value="full">Labels and folders</option><option value="rail">Icons only</option>
      </select>
    </label>

      {([["corners","Corner style",[["studio","Studio"],["square","Square"],["soft","Soft"]]],["typeface","Interface font",[["default","Default"],["system","System"],["mono","Monospace"]]]] as const).map(([key,name,options]) =>
        <label key={key}>{name}<select className="field mt-1" aria-label={name} value={appearance["ui."+key] || options[0][0]}
          onChange={e=>useStore.getState().saveSetting("ui."+key,e.target.value)}>
          {options.map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select></label>)}
    <label>Interface size <select className="field mb-2 w-auto" aria-label="Interface size" value={scale} onChange={e=>useStore.getState().saveSetting("ui.scale",e.target.value)}>
      {[85,90,95,100,105,110,115,120].map(v=><option key={v} value={v}>{v}%</option>)}</select></label>
    </div>
    <h3 className="pref-title">Playback</h3>
    <div className="mb-3 flex flex-wrap items-center gap-4 border-y border-line py-3">
      <label className="flex items-center gap-2">Player bar
        <select aria-label="Player bar" className="field w-auto" value={dock} onChange={e=>useStore.getState().saveSetting("player.dock",e.target.value)}>
          <option value="standard">Standard</option><option value="compact">Compact</option>
        </select>
      </label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={backdrop} onChange={e=>useStore.getState().saveSetting("player.background",e.target.checked?"art":"plain")}/>Fullscreen artwork backdrop</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={fade} onChange={e=>useStore.getState().saveSetting("player.hide",e.target.checked?"on":"off")}/>Fade fullscreen controls</label>
    </div>
    <h3 className="pref-title">Appearance Studio</h3>
    <SkinEditor />
    <DiscDefaults/>
    <details className="my-2"><summary>Quick themes · resets custom styling</summary><div className="mb-2 flex flex-wrap gap-1" aria-label="Theme">
      {THEMES.map(({ id, label, accent, background }) => <button key={id} type="button"
        className="theme-choice" title="Use this theme and reset custom background and accent" aria-pressed={id === theme.id}
        onClick={() => {
          // Picking a theme clears custom colours so the theme shows as designed.
          const s = useStore.getState();
          s.saveSetting("ui.accent", "");
          s.saveSetting("ui.background", "");
          s.set({skinPreview:"",appearancePreview:undefined});
          s.saveSetting("ui.design","");
          s.saveSetting("ui.skinName","");
          s.saveSetting("ui.skinCss","");
          s.saveSetting("ui.theme", id);
        }}>
        <span style={{ background }} aria-hidden="true"><i style={{background:accent}}/></span>{label}
      </button>)}
    </div></details>
    <div className="grid gap-2 lg:grid-cols-2">
      <ColourControl label="Background" themeColour={theme.background} setting="ui.background" />
      <ColourControl label="Accent" themeColour={theme.accent} setting="ui.accent" />
    </div>
    <h3 className="pref-title">Navigation</h3>
    <IconSettings />
    <p className="text-dim mt-2">Drag links within a sidebar section to reorder. Middle-click a library filter to open a tab.</p>
  </section>;
}

function IconSettings() {
  const current = useIconStyle();
  return <div className="mt-3">
    <div className="label mb-2">Icons</div>
    <div className="flex flex-wrap gap-1" aria-label="Icon style">
      {ICON_STYLES.map(([id, label]) => <button key={id} type="button" className={id === current ? "btn border-accent" : "btn"} aria-pressed={id === current}
        onClick={() => useStore.getState().saveSetting(iconStyleKey, id)}>
        {id !== "off" && <span className="flex gap-1 text-accent" aria-hidden="true">
          <HouseIcon size={15} weight={id} /><VinylRecordIcon size={15} weight={id} /><RocketLaunchIcon size={15} weight={id} />
        </span>}
        {label}
      </button>)}
    </div>
  </div>;
}


const sectionIcons={appearance:PaletteIcon,monitoring:FolderOpenIcon,discord:DiscordLogoIcon,drive:CloudIcon,youtube:YoutubeLogoIcon,distributors:RocketLaunchIcon,ffmpeg:FilmStripIcon,data:DatabaseIcon,keyboard:KeyboardIcon,about:InfoIcon};
const sections = [
  ["appearance","Appearance","cd disc player interface skin css theme color colour font scaling scale corner corners density layout sidebar accent background tags status styles"],
  ["monitoring","Monitoring","watch folders tray pause"],
  ["discord","Discord","webhook messages templates previews automatic sharing"],
  ["drive","Drive","google links storage sharing upload"],
  ["youtube","YouTube","channel account oauth video upload google"],
  ["distributors","Distributors","release routenote validation"],
  ["ffmpeg","FFmpeg","install conversion render audio video"],
  ["data","Data","backup restore database cache repair files"],
  ["keyboard","Keyboard","shortcuts remap hotkeys bindings"],
  ["about","About","version setup home updates automatic github releases"],
] as const;

export function SettingsView() {
  const density = useStore((s) => s.density);
  const version = useStore((s) => s.version);
  const dataDir = useStore((s) => s.dataDir);
  const monitoring = useStore((s) => s.settings["monitor.tray"] === "on");
  const paused = useStore((s) => s.settings["monitor.paused"] === "on");
  const setupHidden = useStore((s) => s.settings[setupHiddenKey] === "on");
  const st = useStore.getState;

  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string>("appearance");
  const content = useRef<HTMLDivElement>(null);
  const matches = sections.filter(([,name,terms])=>query.toLowerCase().trim().split(/\s+/).every(
    word=>(name+" "+terms).toLowerCase().includes(word)));
  function jump(id:string) {
    setActive(id);
    content.current?.scrollTo(0,0);
    if(query)setQuery("");
  }
  return (
    <main className="preferences">
      <nav aria-label="Settings sections">
        <h1>Settings</h1>
        <input type="search" className="field" placeholder="Find a setting" aria-label="Find a setting" value={query}
          onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{
            if(e.key==="Enter"&&matches[0])jump(matches[0][0]);
            if(e.key==="Escape")setQuery("");
          }}/>
        <div>
          {matches.map(([id,label])=><button key={id} data-category={id} aria-current={active===id?"location":undefined}
            onClick={()=>jump(id)}><Ico icon={sectionIcons[id]}/>{label}</button>)}
          {!matches.length&&<button onClick={()=>setQuery("")}>No matches · Clear</button>}
        </div>
      </nav>
      <div ref={content} className="preference-pages" aria-label={sections.find(section=>section[0]===active)?.[1]}>
        <section hidden={active!=="appearance"} id="settings-appearance" className="scroll-mt-28 border border-line bg-panel p-3">
        <AppearanceSettings />
        <div className="label mb-2">Row density</div>
        <div className="mb-6 flex w-fit border border-line">
          {(["compact", "comfortable", "spacious"] as Density[]).map((d) => (
            <button
              key={d}
              className={`h-[28px] px-4 capitalize ${density === d ? "bg-raised text-ink" : "text-dim hover:text-ink"}`}
              onClick={() => {
                st().set({ density: d });
                st().saveSetting("ui.density", d);
              }}
            >
              {d}
            </button>
          ))}
        </div>

        <div className="label mb-2">Label colours</div>
        <LabelColourSettings />
        </section>
        <section hidden={active!=="monitoring"} id="settings-monitoring" className="scroll-mt-28 space-y-2 border border-line bg-panel p-3" aria-label="Folder monitoring">
          <div className="label">Folder monitoring</div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={monitoring} onChange={(e) => st().saveSetting("monitor.tray", e.target.checked ? "on" : "off")} />
            Keep monitoring in the Windows tray when the window closes
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={paused} onChange={(e) => st().saveSetting("monitor.paused", e.target.checked ? "on" : "off")} />
            Pause folder monitoring
          </label>
          {monitoring && <p className="text-dim">Use the Soryphase tray icon to reopen the window, pause monitoring, or quit.</p>}
        </section>
        <div hidden={active!=="discord"} id="settings-discord" className="scroll-mt-28 border border-line bg-panel p-3"><DiscordSettings /></div>
        <div hidden={active!=="drive"} id="settings-drive" className="scroll-mt-28 border border-line bg-panel p-3"><DriveSettings/></div>
        <div hidden={active!=="youtube"} id="settings-youtube" className="scroll-mt-28 border border-line bg-panel p-3"><YouTubeSettings /></div>
        <section hidden={active!=="distributors"} id="settings-distributors" className="scroll-mt-28 border border-line bg-panel p-3">
        <div className="label mb-2">Distributor profiles</div>
        <DistributorSettings />
        </section>
        <section hidden={active!=="ffmpeg"} id="settings-ffmpeg" className="scroll-mt-28 border border-line bg-panel p-3">
          <FfmpegSettings />
        </section>
        <section hidden={active!=="data"} id="settings-data" className="scroll-mt-28 border border-line bg-panel p-3">
        <div className="label mb-2">Data</div>
        <div className="mb-1 text-dim">The library index, operation journal and waveform cache live in one SQLite file. Your music files are never stored or copied here.</div>
        <div className="mb-6 flex items-center gap-2">
          <span className="num select-text text-ink">{dataDir}</span>
          <button className="btn" onClick={() => reveal(`${dataDir}\\vestige.db`)}>
            Reveal
          </button>
        </div>
        <Backups/>
        </section>

        <section hidden={active!=="keyboard"} id="settings-keyboard" className="scroll-mt-28 border border-line bg-panel p-3">
          <ShortcutSettings />
        </section>

        <section hidden={active!=="about"} id="settings-about">
        <div className="label mb-2">About</div>
        <div className="text-dim">
          {APP_NAME} <span className="num">{version}</span> · Public Beta · local library
        </div>
        <label className="mt-2 flex items-center gap-2">
          <input type="checkbox" checked={!setupHidden} onChange={(e) => st().saveSetting(setupHiddenKey, e.target.checked ? "" : "on")} />
          Show the "Get set up" steps on Home until they're done
        </label>
        <Updates/>
        </section>
      </div>
    </main>
  );
}
