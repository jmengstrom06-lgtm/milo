// Milo's longer answers, readable: headings, bullets, bold, numbered sources and links. Text only: nothing in it can run.
import type { ReactNode } from "react";
import katex from "katex";
import { splitMath } from "../../MathText";

const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|(?<![*\w])\*[^*\s](?:[^*\n]*[^*\s])?\*(?![*\w])|\[[^\]\n]{1,300}\]\(https?:\/\/[^\s()]+\)|\[\d{1,2}\])/g;
const tex = (s: string, big = false) => <span className={big ? "bx-tex" : undefined} dangerouslySetInnerHTML={{ __html: katex.renderToString(s, { throwOnError: false, displayMode: big }) }} />;
function inline(s: string, go: (url: string) => void, refs: Map<string, string>): ReactNode[] {
  // math first: nothing inside a formula is bold or a link
  if (s.includes("$")) {
    const cut = splitMath(s);
    if (cut.some((x) => x.math)) return cut.map((x, i) => (x.math ? <span key={i}>{tex(x.s)}</span> : <span key={i}>{inline(x.s.replace(/\$/g, "\uE000"), go, refs)}</span>));
  }
  return s.replace(/\uE000/g, "$").split(INLINE).map((p, i) => {
    if (!p) return null;
    if (/^`[^`]+`$/.test(p)) return <code key={i}>{p.slice(1, -1)}</code>;
    if (/^\*[^*].*\*$/.test(p) && !p.startsWith("**")) return <i key={i}>{p.slice(1, -1)}</i>;
    if (/^\*\*[^*]+\*\*$/.test(p)) return <b key={i}>{inline(p.slice(2, -2), go, refs)}</b>;
    const link = p.match(/^\[([^\]]+)\]\((https?:\/\/[^\s()]+)\)$/);
    if (link)
      return (
        <button key={i} type="button" className="bx-a" title={link[2]} onClick={() => go(link[2])}>
          {link[1]}
          <small>{link[2].replace(/^https?:\/\/(?:www\.)?/i, "").split(/[/?#:]/)[0]}</small>
        </button>
      );
    const n = p.match(/^\[(\d{1,2})\]$/)?.[1];
    if (n && refs.has(n))
      return (
        <button key={i} type="button" className="bx-ref" aria-label={`Open source ${n}`} onClick={() => go(refs.get(n)!)}>
          {n}
        </button>
      );
    return p;
  });
}
/** Is there anything here a plain paragraph would show as symbols? */
export const isRich = (t: string) => /\n|\*[^*\s][^*]*\*|`[^`]+`|\$|\\[([]|\]\(https?:/.test(t);

/** Does it hold a table? */
export const isTable = (t: string) => /(?:^|\n)\|.*\|\n\|[ |-]+\|/.test(t);

export default function Rich({ text, onLink }: { text: string; onLink: (url: string) => void }) {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .replace(/\\\(([^\n]+?)\\\)/g, (_, m: string) => `$${m.trim()}$`)
    .replace(/\\\[([^]+?)\\\]/g, (_, m: string) => `\n$$${m.replace(/\s+/g, " ").trim()}$$\n`)
    .replace(/\$\$([^$]+?)\$\$/g, (_, m: string) => `\n$$${m.replace(/\s+/g, " ").trim()}$$\n`)
    .split("\n");
  // "3. [title](url)" under Sources: what [3] in the text opens
  const refs = new Map<string, string>();
  const from = lines.findIndex((l) => /^#{1,4}\s*sources\s*$/i.test(l.trim()));
  if (from >= 0) for (const l of lines.slice(from)) {
    const m = l.match(/^\s*(\d{1,2})\.\s+\[[^\]]+\]\((https?:\/\/[^\s()]+)\)/);
    if (m) refs.set(m[1], m[2]);
  }
  const out: ReactNode[] = [];
  let list: { n: boolean; items: { t: string; v?: number }[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((x, i) => <li key={i} value={x.v}>{inline(x.t, onLink, refs)}</li>);
    out.push(list.n ? <ol key={out.length}>{items}</ol> : <ul key={out.length}>{items}</ul>);
    list = null;
  };
  for (let at = 0; at < lines.length; at++) {
    const l = lines[at].trim();
    if (/^```/.test(l)) {
      flush();
      const code: string[] = [];
      while (++at < lines.length && !/^\s*```/.test(lines[at])) code.push(lines[at]);
      out.push(<pre key={out.length}><code>{code.join("\n")}</code></pre>);
      continue;
    }
    const big = l.match(/^\$\$(.+)\$\$$/);
    if (big) {
      flush();
      out.push(<div key={out.length}>{tex(big[1], true)}</div>);
      continue;
    }
    if (l.startsWith("|") && /^\|?[\s:|-]+\|?$/.test(lines[at + 1]?.trim() ?? "") && lines[at + 1].includes("-")) {
      flush();
      const cells = (x: string) => x.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(l), rows: string[][] = [];
      for (at += 2; at < lines.length && lines[at].trim().startsWith("|"); at++) rows.push(cells(lines[at]));
      at--;
      out.push(
        <div key={out.length} className="bx-table">
          <table>
            <thead><tr>{head.map((c, i) => <th key={i}>{inline(c, onLink, refs)}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}>{head.map((_, j) => <td key={j}>{inline(r[j] ?? "", onLink, refs)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
      continue;
    }
    const b = l.match(/^(?:[-*•]|(\d{1,2})[.)])\s+(.*)$/);
    if (b) {
      const n = !!b[1];
      if (list && (list as { n: boolean }).n !== n) flush();
      (list ??= { n, items: [] }).items.push({ t: b[2], v: n ? Number(b[1]) : undefined });
      continue;
    }
    flush();
    const h = l.match(/^(#{1,4})\s+(.*)$/);
    if (h) out.push(h[1].length <= 2 ? <h2 key={out.length}>{inline(h[2], onLink, refs)}</h2> : <h3 key={out.length}>{inline(h[2], onLink, refs)}</h3>);
    else if (l && !/^-{3,}$/.test(l)) out.push(<p key={out.length}>{inline(l, onLink, refs)}</p>);
  }
  flush();
  return <div className="bx-rich">{out}</div>;
}
