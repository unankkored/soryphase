import {Slider} from "./Slider";
import { save } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";
import { Modal } from "../ui";
import { defaultRecipe, drawVisual, visualFormats, type VisualRecipe } from "../visualLab";

const presetPrefix = "visual.lab.preset.";

export function VisualLab({ title, onUse, disabled, onClose }: {
  title: string; onUse: (id: string) => void; disabled: boolean; onClose: () => void;
}) {
  const [recipe, setRecipe] = useState(defaultRecipe);
  const [format, setFormat] = useState<keyof typeof visualFormats>("cover");
  const [image, setImage] = useState<HTMLImageElement>();
  const [busy, setBusy] = useState(false);
  const settings = useStore((state) => state.settings);
  const presets = Object.keys(settings).filter((key) => key.startsWith(presetPrefix)).sort();
  const preview = useRef<HTMLCanvasElement>(null);
  const dimensions = visualFormats[format];
  const scale = 900 / Math.max(dimensions.width, dimensions.height);
  const patch = (changes: Partial<VisualRecipe>) => setRecipe((current) => ({ ...current, ...changes }));
  const colorsValid = [recipe.background, recipe.foreground].every((color) => /^#[0-9a-f]{6}$/i.test(color));

  useEffect(() => {
    if (preview.current && colorsValid) drawVisual(preview.current, recipe, image);
  }, [recipe, image, dimensions, colorsValid]);

  function savePreset() {
    const store = useStore.getState();
    store.set({ dialog: {
      type: "prompt", title: "Save artwork preset", label: "Preset name", initial: "", confirm: "Save preset",
      onSubmit: (name) => {
        const label = name.trim();
        if (!label) throw new Error("Enter a preset name.");
        const key = presetPrefix + label;
        if (useStore.getState().settings[key]) throw new Error("There is already a preset with that name.");
        store.saveSetting(key, JSON.stringify({ recipe, format }));
        store.toast("Artwork preset saved", "ok");
      },
    } });
  }

  function loadPreset(key: string) {
    if (!key) return;
    try {
      const preset: { recipe: VisualRecipe; format: typeof format } = JSON.parse(settings[key] ?? "");
      if (!Object.hasOwn(visualFormats, preset.format) || !preset.recipe) throw new Error("Invalid artwork preset.");
      setRecipe(preset.recipe);
      setFormat(preset.format);
    } catch (error) { useStore.getState().fail(error); }
  }

  async function load(file?: File) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const next = new Image();
    try {
      next.src = url;
      await next.decode();
      setImage(next);
    } catch {
      useStore.getState().fail("Could not decode the source image.");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function output(useInVideo: boolean) {
    setBusy(true);
    try {
      const extension = format === "thumbnail" ? "jpg" : "png";
      const path = useInVideo ? null : await save({
        title: "Export artwork", defaultPath: `artwork-${recipe.seed}.${extension}`,
        filters: [{ name: extension === "jpg" ? "JPEG" : "PNG", extensions: [extension] }],
      });
      if (!useInVideo && !path) return;
      const canvas = document.createElement("canvas");
      Object.assign(canvas, { width: dimensions.width, height: dimensions.height });
      drawVisual(canvas, recipe, image);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
        (result) => result ? resolve(result) : reject(new Error("Could not encode artwork.")),
        extension === "jpg" ? "image/jpeg" : "image/png", 0.88,
      ));
      const bytes = await blob.arrayBuffer();
      if (path) await api.exportCover(path, bytes);
      else {
        const id = await api.importCover(bytes);
        await useStore.getState().refresh();
        onUse(id);
      }
      useStore.getState().toast(path ? "Artwork exported" : "Artwork added to timeline", "ok");
    } catch (error) {
      useStore.getState().fail(error);
    } finally {
      setBusy(false);
    }
  }

  return <Modal title="Visual Lab" workspace onClose={() => { if (!busy) onClose(); }} footer={<>
    <button className="btn mr-auto" disabled={busy} onClick={onClose}>Back to video</button>
    <button className="btn" disabled={busy || disabled || !colorsValid} onClick={() => void output(false)}>Export artwork…</button>
    <button className="btn btn-primary" disabled={busy || disabled || !colorsValid} onClick={() => void output(true)}>Use artwork in video</button>
  </>}>
    <div className="grid min-h-full gap-4 p-4 md:grid-cols-[minmax(0,1fr)_minmax(270px,340px)]">
      <div className="sticky top-0 z-10 flex items-center justify-center self-start border border-line bg-bg p-3 max-md:static">
        <canvas ref={preview} width={Math.round(dimensions.width * scale)} height={Math.round(dimensions.height * scale)}
          className="block h-auto max-h-[calc(100dvh-9rem)] w-auto max-w-full object-contain" aria-label="Visual Lab preview" />
      </div>
      <fieldset className="min-w-0 space-y-3" disabled={busy || disabled}>
        <h2 className="font-semibold">Generate artwork</h2>
        <div className="grid grid-cols-2 gap-2">
          <label>Artwork format<select className="field" value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
            {Object.entries(visualFormats).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
          </select></label>
          <label>Pattern<select className="field" value={recipe.pattern} onChange={(e) => patch({ pattern: e.target.value as VisualRecipe["pattern"] })}>
            <option value="etching">Etching</option><option value="signal">Broken signal</option><option value="halftone">Halftone</option>
          </select></label>
          <label>Seed<input className="field" type="number" step="1" value={recipe.seed}
            onChange={(e) => patch({ seed: Number(e.target.value) | 0 })} /></label>
          <button className="btn self-end" onClick={() => patch({ seed: crypto.getRandomValues(new Int32Array(1)).at(0) ?? 0 })}>Random seed</button>
          <label>Density<Slider aria-label="Density" className="block w-full" min="0" max="100" value={recipe.density} onChange={(e) => patch({ density: +e.target.value })} /></label>
          <label>Grain<Slider aria-label="Grain" className="block w-full" min="0" max="100" value={recipe.grain} onChange={(e) => patch({ grain: +e.target.value })} /></label>
          <label>Background<input className="field" value={recipe.background} maxLength={7} onChange={(e) => patch({ background: e.target.value })} /></label>
          <label>Ink<input className="field" value={recipe.foreground} maxLength={7} onChange={(e) => patch({ foreground: e.target.value })} /></label>
        </div>
        <label>Artwork text<input className="field" maxLength={120} value={recipe.title} onChange={(e) => patch({ title: e.target.value })} /></label>
        <div className="flex flex-wrap gap-2">
          {title && <button className="btn" onClick={() => patch({ title })}>Use video title</button>}
          <label className="btn">Choose background image<input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp"
            onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} /></label>
          {image && <button className="btn" onClick={() => setImage(undefined)}>Remove background image</button>}
        </div>
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1">Artwork presets<select className="field" value="" onChange={(e) => loadPreset(e.target.value)}>
            <option value="">{presets.length ? "Load a preset" : "No saved presets"}</option>
            {presets.map((key) => <option key={key} value={key}>{key.slice(presetPrefix.length)}</option>)}
          </select></label>
          <button className="btn" disabled={!colorsValid} onClick={savePreset}>Save artwork preset…</button>
        </div>
        {!colorsValid && <p role="status">Enter both colours as six-digit hex values.</p>}
      </fieldset>
    </div>
  </Modal>;
}
