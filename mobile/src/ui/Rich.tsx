// Milo's answers, drawn natively: headings, lists, bold, links, code, tables that scroll, formulas. While an answer grows only
// its last block is drawn again. The rules for what is math and what is money are the Mac app's own (MathText.tsx).
import { memo, useMemo, useState, type ReactNode } from "react";
import { ScrollView, View, type LayoutChangeEvent } from "react-native";
import Svg, { Path } from "react-native-svg";
import * as Clipboard from "expo-clipboard";
import * as WebBrowser from "expo-web-browser";
import { speakMath, splitMath } from "../../../src/renderer/MathText";
import { drawMath } from "./math";
import { Icon } from "./Icon";
import { C, edge, MONO, px, type Weight } from "./look";
import { Press, say, Txt } from "./kit";

export const openLink = (url: string) => {
  if (/^https?:\/\//i.test(url)) void WebBrowser.openBrowserAsync(url, { toolbarColor: C.bg, controlsColor: C.link }).catch(() => say("I couldn't open that page."));
};

// ---------- words ----------
type Bit = { t: "text" | "b" | "i" | "code" | "link" | "math"; s: string; url?: string };
const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|(?<![*\w])\*[^*\s](?:[^*\n]*[^*\s])?\*(?![*\w])|\[[^\]\n]{1,300}\]\(https?:\/\/[^\s()]+(?:\([^\s()]*\))?[^\s()]*\)|\[\d{1,2}\])/g;
function bits(text: string, refs?: Map<string, string>): Bit[] {
  const out: Bit[] = [];
  for (const part of splitMath(text)) {
    if (part.math) { out.push({ t: "math", s: part.s }); continue; }
    for (const p of part.s.split(INLINE)) {
      if (!p) continue;
      const link = p.match(/^\[([^\]]+)\]\((https?:\/\/.+)\)$/), n = p.match(/^\[(\d{1,2})\]$/)?.[1];
      if (/^`[^`]+`$/.test(p)) out.push({ t: "code", s: p.slice(1, -1) });
      else if (/^\*\*[^*]+\*\*$/.test(p)) out.push({ t: "b", s: p.slice(2, -2) });
      else if (/^\*[^*].*\*$/.test(p)) out.push({ t: "i", s: p.slice(1, -1) });
      else if (link) out.push({ t: "link", s: link[1], url: link[2] });
      else if (n && refs?.has(n)) out.push({ t: "link", s: `[${n}]`, url: refs.get(n) });
      else out.push({ t: "text", s: p });
    }
  }
  return out;
}
/** What VoiceOver reads: "x squared over 2", not symbols. */
export const spoken = (t: string) => speakMath(t.replace(/\\\[|\\\]|\\\(|\\\)|\$\$/g, "$")).replace(/\*\*|`|^#+\s*/gm, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

type Look = { s?: number; w?: Weight; c?: string; lh?: number };
const styled = (b: Bit, k: number, l: Look): ReactNode => (
  <Txt key={k} {...l} w={b.t === "b" ? 6 : l.w} c={b.t === "link" ? C.lilac : l.c} onPress={b.url ? () => openLink(b.url!) : undefined} accessibilityRole={b.url ? "link" : undefined}
    style={b.t === "code" ? { fontFamily: MONO, fontSize: px((l.s ?? 16.5) - 2), backgroundColor: "#1f1637" } : b.t === "i" ? { fontStyle: "italic" } : b.url ? { textDecorationLine: "underline" } : undefined}>{b.s}</Txt>
);
export function Formula({ tex, big, s = 16.5, c = C.text }: { tex: string; big?: boolean; s?: number; c?: string }) {
  const m = drawMath(tex, big), k = (px(s) * 1.06) / 1000, pad = 40;
  if (!m) return <Txt s={s - 1} c={c} style={{ fontFamily: MONO }}>{tex}</Txt>;
  return <Svg width={(m.w + pad * 2) * k} height={(m.up + m.down + pad * 2) * k} viewBox={`${-pad} ${-m.up - pad} ${m.w + pad * 2} ${m.up + m.down + pad * 2}`}><Path d={m.d} fill={c} /></Svg>;
}
/** A line of words. With a formula in it the words flow one by one around it, each standing on the same line. */
export const Words = memo(function Words({ text, refs, width, center, ...l }: { text: string; refs?: Map<string, string>; width?: number; center?: boolean } & Look) {
  const s = l.s ?? 16.5, look = { ...l, s, lh: l.lh ?? Math.round(s * 1.52) }, list = useMemo(() => bits(text, refs), [text, refs]);
  if (!list.some((b) => b.t === "math")) return <Txt {...look} center={center}>{list.map((b, i) => (b.t === "text" ? b.s : styled(b, i, look)))}</Txt>;
  // pieces that belong together ("$x$," or "($y$)") stay together
  const groups: { items: Bit[]; gap: boolean }[] = [{ items: [], gap: false }];
  for (const b of list) {
    if (b.t === "math" || b.t === "code") { groups.at(-1)!.items.push(b); continue; }
    b.s.split(/(\s+)/).forEach((w) => {
      if (!w) return;
      if (/^\s+$/.test(w)) (groups.at(-1)!.gap = true), groups.push({ items: [], gap: false });
      else groups.at(-1)!.items.push({ ...b, s: w });
    });
  }
  const k = (px(s) * 1.06) / 1000, line = px(look.lh);
  return (
    <View accessible accessibilityLabel={spoken(text)} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: center ? "center" : "flex-start" }}>
      {groups.filter((g) => g.items.length).map((g, i) => (
        <View key={i} style={{ flexDirection: "row", alignItems: "baseline", marginRight: g.gap ? px(s) * 0.27 : 0, maxWidth: "100%" }}>
          {g.items.map((b, j) => {
            const m = b.t === "math" ? drawMath(b.s) : null;
            if (!m) return styled(b.t === "math" ? { ...b, t: "code" } : b, j, look);
            const pad = 40, w = (m.w + pad * 2) * k, fit = width && w > width ? width / w : 1, up = (m.up + pad) * k * fit, down = (m.down + pad) * k * fit;
            // its line: an empty block as tall as what stands above it
            return (
              <View key={j} style={{ width: w * fit, height: Math.max(up + 3, line * 0.74) + Math.max(down, line * 0.26), alignItems: "baseline", flexDirection: "row" }}>
                <View style={{ width: 0, height: Math.max(up + 3, line * 0.74) }} />
                <View style={{ position: "absolute", left: 0, top: Math.max(up + 3, line * 0.74) - up }}>
                  <Svg width={w * fit} height={up + down} viewBox={`${-pad} ${-m.up - pad} ${m.w + pad * 2} ${m.up + m.down + pad * 2}`}><Path d={m.d} fill={l.c ?? C.text} /></Svg>
                </View>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
});

// ---------- blocks ----------
type Block = { k: "p" | "h2" | "h3" | "li" | "math" | "code" | "table" | "rule"; s: string; n?: string; deep?: number; rows?: string[][] };
export function blocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").replace(/!\[([^\]\n]*)\]\((https?:)/g, (_, a: string, u: string) => `[${a || "Picture"}](${u}`).replace(/\\\(([^\n]+?)\\\)/g, (_, m: string) => `$${m.trim()}$`).replace(/\\\[([^]+?)\\\]/g, (_, m: string) => `\n$$${m.replace(/\s+/g, " ").trim()}$$\n`).replace(/\$\$([^$]+?)\$\$/g, (_, m: string) => `\n$$${m.replace(/\s+/g, " ").trim()}$$\n`).split("\n");
  const out: Block[] = [], cells = (x: string) => x.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
  for (let at = 0; at < lines.length; at++) {
    const raw = lines[at], l = raw.trim();
    if (/^```/.test(l)) {
      const code: string[] = [];
      while (++at < lines.length && !/^\s*```/.test(lines[at])) code.push(lines[at]);
      out.push({ k: "code", s: code.join("\n"), n: l.slice(3).trim() });
    } else if (/^\$\$.+\$\$$/.test(l)) out.push({ k: "math", s: l.slice(2, -2) });
    else if (l.startsWith("|") && /^\|?[\s:|-]+\|?$/.test(lines[at + 1]?.trim() ?? "") && lines[at + 1].includes("-")) {
      const rows = [cells(l)], from = at;
      for (at += 2; at < lines.length && lines[at].trim().startsWith("|"); at++) rows.push(cells(lines[at]));
      at--;
      out.push({ k: "table", s: lines.slice(from, at + 1).join("\n"), rows });
    } else {
      const li = raw.match(/^(\s*)(?:[-*•]|(\d{1,3})[.)])\s+(.*)$/), h = l.match(/^(#{1,4})\s+(.*)$/);
      if (li) out.push({ k: "li", s: li[3], n: li[2], deep: Math.min(3, Math.floor(li[1].replace(/\t/g, "  ").length / 2)) });
      else if (h) out.push({ k: h[1].length <= 2 ? "h2" : "h3", s: h[2] });
      else if (/^-{3,}$/.test(l)) out.push({ k: "rule", s: "" });
      else if (l) {
        const last = out.at(-1);
        // (words that go on under a list line belong to it)
        if (/^\s{2,}/.test(raw) && last?.k === "li") last.s += ` ${l}`;
        else out.push({ k: "p", s: l });
      }
    }
  }
  return out;
}
/** While words still come: a formula, bold or table that isn't whole yet waits, so no symbols flash by. */
export function whole(t: string): string {
  const cut = t.lastIndexOf("\n") + 1, fences = (t.match(/^```/gm) ?? []).length;
  if (fences % 2) return t;
  if ((t.match(/\$\$/g) ?? []).length % 2) return t.slice(0, t.lastIndexOf("$$"));
  const open = t.lastIndexOf("\\["); if (open > t.lastIndexOf("\\]")) return t.slice(0, open);
  let last = t.slice(cut);
  const signs = [...last.matchAll(/(?<!\\)\$/g)];
  if (signs.length % 2 && !/^\$\d[\d,.]*(?:\s|$)/.test(last.slice(signs.at(-1)!.index))) last = last.slice(0, signs.at(-1)!.index);
  if ((last.match(/\*\*/g) ?? []).length % 2) last = last.replace(/\*\*([^*]*)$/, "$1");
  if (/^\|/.test(last) && !/\|\s*$/.test(last)) last = "";
  return t.slice(0, cut) + last.replace(/\[[^\]]*\]?\(?[^)\s]*$/, (m) => (/\]\(/.test(m) ? "" : m));
}

function Code({ s, lang }: { s: string; lang?: string }) {
  return (
    <View style={[{ borderRadius: 6, backgroundColor: "#0e0a17", overflow: "hidden" }, edge(C.line2)]}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 14, borderBottomWidth: 1, borderBottomColor: C.line }}>
        <Txt s={13.5} c={C.text2} style={{ flex: 1 }}>{lang || "Code"}</Txt>
        <Press id="code-copy" label="Copy the code" onPress={() => void Clipboard.setStringAsync(s).then(() => say("Copied"))} style={{ minHeight: 44, paddingHorizontal: 14, flexDirection: "row", gap: 7, alignItems: "center" }}><Icon k="copy" size={16} c={C.lilac} /><Txt s={14} w={5} c={C.link}>Copy</Txt></Press>
      </View>
      <ScrollView horizontal contentContainerStyle={{ padding: 14 }}><Txt s={14} lh={21} style={{ fontFamily: MONO }}>{s}</Txt></ScrollView>
    </View>
  );
}
export function Table({ rows, width, head = true, refs }: { rows: string[][]; width: number; head?: boolean; refs?: Map<string, string> }) {
  const cols = Math.max(...rows.map((r) => r.length)), long = (t: string) => Math.max(...t.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").split("\n").map((l) => l.length));
  const want = Array.from({ length: cols }, (_, c) => Math.min(px(210), Math.max(px(58), Math.max(...rows.map((r) => Math.min(30, long(r[c] ?? "")))) * px(7.9) + 26)));
  const all = want.reduce((a, b) => a + b, 0), grow = all < width - 2 ? (width - 2) / all : 1;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={all > width} bounces={all > width} scrollEnabled={all > width} style={[{ borderRadius: 6, flexGrow: 0, backgroundColor: C.panel }, edge(C.line2)]}>
      <View>
        {rows.map((r, i) => (
          <View key={i} style={{ flexDirection: "row", backgroundColor: head && !i ? C.raise : undefined, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
            {want.map((w, c) => {
              const t = r[c] ?? "", num = /^[-+$(]*\$?[\d.,]+%?\)?$/.test(t) && i > 0;
              return <View key={c} style={{ width: w * grow, paddingHorizontal: 12, paddingVertical: 9, borderLeftWidth: c ? 1 : 0, borderLeftColor: C.line, alignItems: num ? "flex-end" : "flex-start" }}><Words text={t} refs={refs} s={14.5} w={head && !i ? 6 : 4} width={w * grow - 24} /></View>;
            })}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}
const One = memo(function One({ b, width, refs, first }: { b: Block; width: number; refs: Map<string, string>; first: boolean }) {
  const top = first ? 0 : { p: 12, h2: 22, h3: 18, li: 7, math: 12, code: 14, table: 14, rule: 18 }[b.k];
  return (
    <View style={{ marginTop: top }}>
      {b.k === "p" ? <Words text={b.s} refs={refs} width={width} />
      : b.k === "h2" ? <View accessibilityRole="header"><Words text={b.s} s={20} w={6} lh={26} width={width} /></View>
      : b.k === "h3" ? <View accessibilityRole="header"><Words text={b.s} s={17} w={6} lh={24} width={width} /></View>
      : b.k === "li" ? (
        <View style={{ flexDirection: "row", paddingLeft: (b.deep ?? 0) * 18 }}>
          <View style={{ minWidth: b.n ? px(24) : 18 }}>{b.n ? <Txt s={16.5} lh={25} c={C.lilac} style={{ fontVariant: ["tabular-nums"] }}>{b.n}.</Txt> : <View style={{ width: 5, height: 5, marginTop: px(10), backgroundColor: C.lilac, transform: [{ rotate: "45deg" }] }} />}</View>
          <View style={{ flex: 1 }}><Words text={b.s} refs={refs} width={width - 24 - (b.deep ?? 0) * 18} /></View>
        </View>)
      : b.k === "math" ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingVertical: 4, minWidth: "100%", justifyContent: "center" }}><View accessible accessibilityLabel={spoken(`$${b.s}$`)}><Formula tex={b.s} big s={17} /></View></ScrollView>
      : b.k === "code" ? <Code s={b.s} lang={b.n} />
      : b.k === "table" ? <Table rows={b.rows!} width={width} refs={refs} />
      : <View style={{ height: 1, backgroundColor: C.line2 }} />}
    </View>
  );
}, (a, b) => a.b.k === b.b.k && a.b.s === b.b.s && a.b.n === b.b.n && a.width === b.width && a.first === b.first && a.refs.size === b.refs.size);

export default memo(function Rich({ text, live }: { text: string; live?: boolean }) {
  const [width, set] = useState(0), list = useMemo(() => blocks(live ? whole(text) : text), [text, live]);
  // "3. [title](url)" under Sources: what [3] in the text opens
  const refs = useMemo(() => {
    const m = new Map<string, string>(), from = text.search(/^#{1,4}\s*sources\s*$/im);
    if (from >= 0) for (const [, n, url] of text.slice(from).matchAll(/^\s*(\d{1,2})\.\s+\[[^\]]+\]\((https?:\/\/[^\s()]+)\)/gm)) m.set(n, url);
    return m;
  }, [text]);
  const measure = (e: LayoutChangeEvent) => { const w = Math.floor(e.nativeEvent.layout.width); if (w !== width) set(w); };
  return <View onLayout={measure} style={{ alignSelf: "stretch" }}>{width > 0 && list.map((b, i) => <One key={i} b={b} width={width} refs={refs} first={!i} />)}</View>;
});
