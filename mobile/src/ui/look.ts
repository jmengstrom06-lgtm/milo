// The look of the Mac app (src/renderer/home/base/look.css), as numbers the phone can use: night purple, crisp edges lit from above.
import { Platform } from "react-native";

export const C = {
  bg: "#0b0910", side: "#08060d", panel: "#100c1a", panel2: "#151022", raise: "#1f1637", lead: "#2a1c57", lead2: "#35256c",
  line: "#261e39", line2: "#3a2f56", rim: "#40345e", hot: "#9a75ff", go: "#6a3bdb",
  text: "#f3f0f9", text2: "#cbc3d9", muted: "#a99fbb", link: "#dccfff", lilac: "#cdb6ff", eye: "#b99bff",
  good: "#8ee0b4", warn: "#ffcf9e", bad: "#ffb3bd", badBg: "#2a1720", badLine: "#6b3447", stop: "#c23a40",
};
/** Fonts loaded in app/_layout.tsx (the Mac's Instrument Sans, one file a weight). */
export const FONT = { 4: "AevosSans", 5: "AevosSans-Medium", 6: "AevosSans-Semi" } as const;
export type Weight = keyof typeof FONT;
export const MONO = Platform.select({ ios: "Menlo", default: "ui-monospace, Menlo, monospace" })!;
/** How far the phone's own text size may grow things. Past this a word no longer fits on a line. */
export const GROW = 1.6;
/** Pictures only: a browser has no text size setting, so ?scale=1.4 stands in for it. */
export const webScale = Platform.OS === "web" && typeof location !== "undefined" ? Number(new URLSearchParams(location.search).get("scale")) || Number((globalThis as { aevosScale?: number }).aevosScale) || 1 : 1;
export const px = (n: number) => n * webScale;
/** Edges: a 1 px rim, and light from above. */
export const edge = (rim = C.line2, top = 0.07) => ({ boxShadow: `0 0 0 1px ${rim}, inset 0 1px 0 rgba(255,255,255,${top})` });
export const T44 = 44;
