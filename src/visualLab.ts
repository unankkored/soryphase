export const visualFormats = {
  cover: { label: "Square cover · 3000 × 3000", width: 3000, height: 3000 },
  thumbnail: { label: "YouTube thumbnail · 1280 × 720", width: 1280, height: 720 },
  portrait: { label: "Vertical artwork · 1080 × 1920", width: 1080, height: 1920 },
};

export interface VisualRecipe {
  seed: number;
  pattern: "etching" | "signal" | "halftone";
  background: string;
  foreground: string;
  density: number;
  grain: number;
  title: string;
}

export const defaultRecipe: VisualRecipe = {
  seed: 307, pattern: "etching", background: "#101215", foreground: "#c1c6c4",
  density: 60, grain: 25, title: "",
};

function seededRandom(seed: number) {
  let state = seed | 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return (state >>> 0) / 4294967296;
  };
}

export function drawVisual(canvas: HTMLCanvasElement, recipe: VisualRecipe, image?: HTMLImageElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas drawing is unavailable.");
  const { width, height } = canvas;
  const unit = Math.min(width, height);
  const random = seededRandom(recipe.seed);
  ctx.save();
  ctx.fillStyle = recipe.background;
  ctx.fillRect(0, 0, width, height);
  if (image) {
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  }

  ctx.fillStyle = ctx.strokeStyle = recipe.foreground;
  ctx.globalAlpha = image ? 0.28 : 0.70;
  const count = Math.round(recipe.density * 1.8);
  const phase = random() * Math.PI * 2;
  if (recipe.pattern === "etching") {
    for (let row = 0; row < count; row++) {
      const y = height * (0.16 + 0.68 * row / count);
      ctx.lineWidth = unit * (0.0004 + random() * 0.0016);
      ctx.beginPath();
      for (let step = 0; step <= 100; step++) {
        const t = step / 100;
        const swell = Math.sin(Math.PI * t) ** 2;
        const wave = Math.sin(t * 18 + row * 0.093 + phase) * swell * unit * 0.08;
        const x = width * (0.08 + 0.84 * t);
        if (step === 0) ctx.moveTo(x, y + wave);
        else ctx.lineTo(x, y + wave);
      }
      ctx.stroke();
    }
  } else if (recipe.pattern === "signal") {
    for (let row = 0; row < count; row++) {
      const y = random() * height;
      const w = width * (0.05 + random() ** 2 * 0.58);
      ctx.fillRect(random() * (width - w), y, w, unit * (0.001 + random() ** 3 * 0.035));
    }
  } else {
    const gap = unit / (8 + recipe.density * 0.45);
    for (let y = gap; y < height; y += gap) {
      for (let x = gap; x < width; x += gap) {
        const radius = gap * (0.09 + 0.34 * (Math.sin(x / unit * 18 + y / unit * 14 + phase) + 1) / 2);
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
  }
  const flecks = Math.round(recipe.grain * 160);
  for (let i = 0; i < flecks; i++) {
    ctx.fillStyle = i % 2 === 0 ? recipe.foreground : recipe.background;
    ctx.globalAlpha = 0.1 + random() * 0.28;
    ctx.fillRect(random() * width, random() * height, unit * (0.001 + random() * 0.003), unit * 0.0013);
  }
  if (recipe.title.trim()) {
    ctx.globalAlpha = 0.88;
    ctx.fillStyle = recipe.background;
    ctx.fillRect(width * 0.06, height * 0.79, width * 0.88, unit * 0.14);
    ctx.globalAlpha = 1;
    ctx.fillStyle = recipe.foreground;
    ctx.font = `600 ${Math.round(unit * 0.055)}px "Courier New", monospace`;
    ctx.textBaseline = "middle";
    ctx.fillText(recipe.title.trim(), width * 0.08, height * 0.79 + unit * 0.07, width * 0.84);
  }
  ctx.restore();
}
