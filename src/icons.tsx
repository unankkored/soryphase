// Icons come from Phosphor (MIT). One setting picks the style for every icon, or turns them off.
import { IconContext, type Icon, type IconWeight } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useStore } from "./store";

export type IconStyle = IconWeight | "off";

export const ICON_STYLES: [IconStyle, string][] = [
  ["regular", "Outline"],
  ["bold", "Bold"],
  ["fill", "Filled"],
  ["duotone", "Two-tone"],
  ["light", "Light"],
  ["off", "Off"],
];

export const iconStyleKey = "ui.icons";

export function useIconStyle(): IconStyle {
  const saved = useStore((s) => s.settings[iconStyleKey]);
  return ICON_STYLES.some(([id]) => id === saved) ? (saved as IconStyle) : "regular";
}

/** Mount once at the app root. */
export function IconProvider({ children }: { children: ReactNode }) {
  const style = useIconStyle();
  return <IconContext.Provider value={{ weight: style === "off" ? "regular" : style, size: 16, color: "currentColor", mirrored: false }}>
    {children}
  </IconContext.Provider>;
}

/** An icon in the chosen style, or nothing when icons are off. Always decorative: the text next to it names the thing. */
export function Ico({ icon: Glyph, size, className }: { icon: Icon; size?: number; className?: string }) {
  const style = useIconStyle();
  if (style === "off") return null;
  return <Glyph size={size} aria-hidden="true" className={`shrink-0 ${className ?? ""}`} />;
}
