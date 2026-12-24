export function imagePlacement(
  sourceWidth: number, sourceHeight: number, width: number, height: number,
  mode: "crop" | "fit", horizontal: number, vertical: number, zoom = 1,
) {
  const scale = (mode === "crop" ? Math.max : Math.min)(width / sourceWidth, height / sourceHeight) * (mode === "crop" ? zoom : 1);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  return {
    x: (width - drawWidth) * (mode === "crop" ? horizontal : 0.5),
    y: (height - drawHeight) * (mode === "crop" ? vertical : 0.5),
    width: drawWidth,
    height: drawHeight,
  };
}
