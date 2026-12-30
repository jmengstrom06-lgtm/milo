// The Mac's own graphs (src/renderer/kit/Graph.tsx draws them), put on the phone's canvas: the same lines, the same numbers.
import { useState, Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { View } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text } from "react-native-svg";
import type { GraphSpec } from "../../../src/main/kit";
import { render } from "../../../src/renderer/kit/Graph";
import { C, FONT } from "./look";

/** What kit/draw.css says about each part. Letters are larger here: the same drawing is half as wide. */
const LOOK: Record<string, Record<string, unknown>> = {
  "gr-grid": { stroke: "rgba(255,255,255,0.09)" }, "gr-axis": { stroke: "rgba(255,255,255,0.35)" }, "gr-zero": { stroke: "rgba(255,255,255,0.26)", strokeDasharray: "3 4" }, "gr-label": { fill: C.text2 },
  "gr-line": { fill: "none", stroke: "#a78bfa", strokeWidth: 3, strokeLinejoin: "round", strokeLinecap: "round" }, "gr-shade": { fill: "rgba(56,189,248,0.32)" }, "gr-dash": { stroke: "rgba(255,255,255,0.4)", strokeDasharray: "4 4" }, "gr-area": { fill: "#67e8f9", fontSize: 19 },
  "gr-dot": { fill: "#a78bfa" }, "gr-bar": { fill: "#8b5cf6" }, "gr-mean": { stroke: "#fbbf24", strokeWidth: 2 }, "gr-median": { stroke: "#34d399", strokeWidth: 2, strokeDasharray: "5 4" }, "gr-key-mean": { fill: "#fbbf24" }, "gr-key-median": { fill: "#34d399" }, "gr-count": { fill: C.text2 }, "gr-box-med": { stroke: "#fbbf24", strokeWidth: 3 }, "gr-outlier": { fill: "#f472b6" }, "gr-slice-pct": { fill: "#120c1f" },
};
const INSIDE: Record<string, Record<string, Record<string, unknown>>> = { "gr-marker": { line: { stroke: "#38bdf8", strokeWidth: 2 }, text: { fill: "#7dd3fc" } }, "gr-point": { circle: { fill: "#f472b6" }, text: { fill: "#f9a8d4" } }, "gr-box": { line: { stroke: "#a78bfa", strokeWidth: 2 }, rect: { fill: "rgba(139,92,246,0.35)", stroke: "#a78bfa", strokeWidth: 2 } }, "gr-slice": { path: { stroke: C.panel, strokeWidth: 2 } }, "gr-bar": { rect: { fill: "#8b5cf6" }, text: { fill: C.text2 } } };
const TAG = { g: G, line: Line, path: Path, rect: Rect, circle: Circle, text: Text } as const;
const words = (n: ReactNode): string => Children.toArray(n).map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : isValidElement(c) ? words((c as ReactElement<{ children?: ReactNode }>).props.children) : "")).join("");
function native(n: ReactNode, key: string, group = ""): ReactNode {
  return Children.toArray(n).map((c, i) => {
    if (!isValidElement(c)) return null;
    const e = c as ReactElement<Record<string, unknown> & { children?: ReactNode; className?: string; style?: Record<string, unknown> }>, id = `${key}.${i}`;
    if (typeof e.type === "function") return native((e.type as (p: unknown) => ReactNode)(e.props), id, group);
    if (typeof e.type !== "string") return native(e.props.children, id, group);
    const T = TAG[e.type as keyof typeof TAG];
    if (!T) return null;
    const { children, className = "", style, pathLength: _p, ...rest } = e.props, names = className.split(" ");
    const own = Object.assign({}, INSIDE[group]?.[e.type], ...names.map((k) => LOOK[k])), more = style ? { ...(style.stroke ? { stroke: style.stroke } : {}), ...(style.fill ? { fill: style.fill } : {}) } : {};
    if (e.type === "g") return <G key={id} {...rest}>{native(children, id, names.find((k) => INSIDE[k]) ?? group)}</G>;
    if (e.type === "text") return <Text key={id} fontSize={17} fill={C.text2} fontFamily={FONT[5]} {...rest} {...own} {...more}>{words(children)}</Text>;
    const S = T as typeof Path;
    return <S key={id} {...(rest as object)} {...own} {...more} />;
  });
}
export default function Graph({ spec, label }: { spec: GraphSpec; label?: string }) {
  const body = render(spec), [w, set] = useState(0);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label ?? "A graph"} onLayout={(e) => set(Math.floor(e.nativeEvent.layout.width) - 6)} style={{ borderRadius: 7, backgroundColor: C.panel, paddingVertical: 10, minHeight: w ? (w * 314) / 570 + 20 : 180, alignSelf: "stretch" }}>
      {w > 0 && <Svg width={w} height={(w * 314) / 570} viewBox="-10 0 570 314">{body ? native(body, "g") : <Text x={280} y={150} textAnchor="middle" fontSize={20} fill={C.text2} fontFamily={FONT[4]}>This graph couldn't be drawn.</Text>}</Svg>}
    </View>
  );
}
