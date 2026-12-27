// Milo's longer answers, readable: headings, bullets, bold, numbered sources and links. Text only: nothing in it can run.
import type { ReactNode } from "react";

const INLINE = /(\*\*[^*\n]+\*\*|\[[^\]\n]{1,300}\]\(https?:\/\/[^\s()]+\)|\[\d{1,2}\])/g;
function inline(s: string, go: (url: string) => void, refs: Map<string, string>): ReactNode[] {
  return s.split(INLINE).map((p, i) => {
    if (!p) return null;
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
export const isRich = (t: string) => /\n|\*\*[^*]+\*\*|\]\(https?:/.test(t);

export default function Rich({ text, onLink }: { text: string; onLink: (url: string) => void }) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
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
  for (const raw of lines) {
    const l = raw.trim();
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
