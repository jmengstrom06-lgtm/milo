// Milo's research, done properly: a short plan, real searches, the pages themselves opened and read, then a report where every
// claim points at a source the student can open. What he couldn't open is said. Quotes are checked against the page's own words.
// The network and the AI come in from outside (tests run it with neither).

export type Src = { title: string; url: string; author?: string; site?: string; date?: string; notes: string; /** the search itself returned this address (false = only the AI says so) */ seen?: boolean };
export type Read = Src & { text: string; /** the page itself was read, not only what the search showed */ opened: boolean };
export type ReportStep = { step: string } | { sources: { url: string; title: string }[] };
export type Report = { title: string; lead: string; body: string; sources: { n: number; title: string; url: string; opened: boolean }[]; opened: number };
export type Plan = { title: string; questions: { ask: string; search: string }[] };

export type Deps = {
  plan(question: string, course: string): Promise<Plan>;
  search(question: string, plan: Plan): Promise<Src[]>;
  open(url: string): Promise<{ type: string; body: Uint8Array } | null>;
  pdf(body: Uint8Array): Promise<string>;
  write(question: string, plan: Plan, material: string): Promise<{ title: string; answer: string; report: string }>;
};

export const LIMITS = { sources: 8, page: 9000, bytes: 6e6, enough: 400 };

/** Only the open web: never this Mac, the home network or a login's own address. */
export function openWeb(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || (u.port && u.port !== "80" && u.port !== "443")) return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  return /\.[a-z][a-z0-9-]+$/.test(h) && !/\.(?:local|localhost|internal|lan|home|arpa|test)$/.test(h); // (a bare number address never ends in letters)
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", mdash: "—", ndash: "–", hellip: "…", sect: "§", copy: "©" };
const chr = (n: number) => (n > 31 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : " ");
export const unescape = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (m, d, x, n) => (d ? chr(+d) : x ? chr(parseInt(x, 16)) : (ENT[String(n).toLowerCase()] ?? m)));
const SKIP = new Set(["script", "style", "noscript", "svg", "nav", "header", "footer", "aside", "form", "template", "iframe", "select", "button", "head"]);
const BLOCK = new Set(["p", "div", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "table", "section", "article", "main", "blockquote", "br"]);
const lines = (t: string) =>
  t
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 25)
    .join("\n")
    .slice(0, 60000);
/** A web page as plain paragraphs: no menus, scripts or hidden parts. One pass, never back over the same text: a page made
 *  to be slow (Dec 26 review: 200 KB of "<" froze the app for 18 s) costs no more than any other. */
export function pageText(html: string): string {
  const t = html.slice(0, 1.5e6), low = t.toLowerCase();
  const out: string[] = [];
  const noEnd = new Set<string>(); // tags that never close: looked for once
  let n = 0, i = 0, from = -1, to = -1;
  const put = (x: string) => void (out.push(x), (n += x.length));
  while (i < t.length) {
    const a = t.indexOf("<", i);
    if (a < 0) {
      put(t.slice(i));
      break;
    }
    put(t.slice(i, a));
    if (t.startsWith("<!--", a)) {
      const e = t.indexOf("-->", a + 4);
      if (e < 0) break;
      i = e + 3;
      continue;
    }
    if (!/[a-z/!?]/.test(low[a + 1] ?? "")) {
      put("<");
      i = a + 1;
      continue;
    }
    const e = t.indexOf(">", a);
    if (e < 0) break;
    const [, shut, name] = low.slice(a + 1, a + 14).match(/^(\/?)([a-z][a-z0-9]*)/) ?? [];
    i = e + 1;
    if (!name) continue;
    if (!shut && !noEnd.has(name) && (SKIP.has(name) || /\shidden\b|display:\s*none|aria-hidden="true"/.test(low.slice(a, Math.min(e, a + 600))))) {
      const c = low.indexOf(`</${name}`, e);
      if (c >= 0) {
        const z = t.indexOf(">", c);
        i = z < 0 ? t.length : z + 1;
        put(" ");
        continue;
      }
      noEnd.add(name);
      if (name === "script" || name === "style") break;
    }
    if (name === "article" || name === "main") {
      if (!shut && from < 0) from = n;
      if (shut) to = n;
    }
    put(BLOCK.has(name) ? "\n" : " ");
  }
  const all = out.join("");
  const main = from >= 0 && to > from ? all.slice(from, to) : "";
  return lines(unescape(main.length > LIMITS.enough * 2 ? main : all));
}
/** The bytes as text, in the page's own alphabet. */
export function decode(body: Uint8Array, type: string): string {
  const head = new TextDecoder("latin1").decode(body.slice(0, 2048));
  const set = type.match(/charset=["']?([\w-]{2,30})/i)?.[1] ?? head.match(/<meta[^>]{0,200}charset=["']?([\w-]{2,30})/i)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(set).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}
/** The parts of a long page that are about the question: its beginning, then the paragraphs that share the most words with it. */
export function relevant(text: string, question: string, most = LIMITS.page): string {
  if (text.length <= most) return text;
  const words = new Set((question.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []).map((w) => w.slice(0, 7)));
  const p = text.split("\n").map((t, i) => ({ t: t.slice(0, 1500), i, s: i < 4 ? 99 - i : (t.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []).filter((w) => words.has(w.slice(0, 7))).length / Math.sqrt(1 + t.length / 200) }));
  const keep = new Set<number>();
  let n = 0;
  for (const x of [...p].sort((a, b) => b.s - a.s)) if (n + x.t.length < most) keep.add(x.i), (n += x.t.length + 1);
  return p.filter((x) => keep.has(x.i)).map((x) => x.t).join("\n");
}

const flat = (s: string) => s.toLowerCase().replace(/[“”"‘’']/g, "").replace(/[^\p{L}\d]+/gu, " ").trim();
/** Quotation marks are a promise. A quote of 4 words or more that is on none of the pages he read loses its marks. */
export function honestQuotes(report: string, read: Pick<Read, "text" | "notes">[]): { text: string; fixed: number } {
  const all = read.map((r) => ` ${flat(`${r.text} ${r.notes}`)} `);
  let fixed = 0;
  // quotes are paired in order, whatever their length, so a closing mark is never taken for an opening one
  const text = report
    .split("\n")
    .map((l) =>
      l.replace(/[“"]([^“”"]*)[”"]/g, (m, q: string) => {
        const f = flat(q);
        if (f.split(" ").length < 4 || all.some((a) => a.includes(` ${f} `))) return m;
        fixed++;
        return q;
      })
    )
    .join("\n");
  return { text, fixed };
}
/** [3] stays only if there is a source 3; the sources are numbered again in the order they are first used, and only those listed. */
export function cited(report: string, read: Read[]): { text: string; sources: Report["sources"] } {
  const order: number[] = [];
  const text = report
    .replace(/\[(\d{1,2})\s*[-–]\s*(\d{1,2})\]/g, (m, a: string, b: string) => (+b > +a && +b - +a < 9 ? Array.from({ length: +b - +a + 1 }, (_, k) => `[${+a + k}]`).join("") : m))
    .replace(/\[(\d{1,2}(?:\s*[,;]\s*\d{1,2})+)\]/g, (_m, l: string) => l.split(/[,;]/).map((x) => `[${x.trim()}]`).join(""))
    .replace(/\s?\[(\d{1,2})\](?!\()/g, (m, d: string) => {
      const i = Number(d) - 1;
      if (!read[i]) return "";
      if (!order.includes(i)) order.push(i);
      return `${m.startsWith(" ") ? " " : ""}[${order.indexOf(i) + 1}]`;
    });
  return { text: text.trim(), sources: order.map((i, k) => ({ n: k + 1, title: read[i].title, url: read[i].url, opened: read[i].opened })) };
}

const clean = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
export async function makeReport(question: string, course: string, d: Deps, on: (s: ReportStep) => void, stopped: () => boolean): Promise<Report | { error: string } | null> {
  on({ step: "Making a plan" });
  const p = await d.plan(question, course);
  const plan: Plan = { title: clean(p.title, 90) || clean(question, 90), questions: (p.questions ?? []).filter((q) => q?.search).slice(0, 5).map((q) => ({ ask: clean(q.ask, 200), search: clean(q.search, 160) })) };
  if (!plan.questions.length) plan.questions = [{ ask: question.slice(0, 200), search: question.slice(0, 160) }];
  if (stopped()) return null;
  on({ step: `Looking into ${plan.questions.length} ${plan.questions.length === 1 ? "question" : "questions"}` });
  const seen = new Set<string>();
  const found = (await d.search(question, plan)).filter((s) => openWeb(s.url) && !seen.has(s.url.replace(/[#?].*$/, "")) && seen.add(s.url.replace(/[#?].*$/, ""))).slice(0, LIMITS.sources);
  if (stopped()) return null;
  if (!found.length) return { error: "I couldn't find any sources for that just now. Try again, or word it another way." };
  on({ sources: found.map((s) => ({ url: s.url, title: s.title })) });
  on({ step: `Reading ${found.length} ${found.length === 1 ? "source" : "sources"}` });
  const tried: Read[] = await Promise.all(
    found.map(async (s) => {
      let text = "";
      try {
        const r = await d.open(s.url);
        if (r) text = /pdf/i.test(r.type) ? await d.pdf(r.body) : /html/i.test(r.type) ? pageText(decode(r.body, r.type)) : /text\/plain/i.test(r.type) ? lines(decode(r.body.slice(0, 5e5), r.type)) : "";
      } catch {
        /* it won't open: only what the search showed is used, and the report says so */
      }
      const opened = text.length >= LIMITS.enough;
      return { ...s, title: clean(s.title, 200) || s.url, notes: clean(s.notes, 1200), text: opened ? relevant(text, `${question} ${plan.questions.map((q) => q.ask).join(" ")}`) : "", opened };
    })
  );
  if (stopped()) return null;
  // an address the search never showed and that doesn't open may not exist: it is never a source
  const read = tried.filter((x) => x.opened || x.seen !== false);
  if (!read.length) return { error: "I couldn't open any real sources for that just now. Try again, or word it another way." };
  // the ones he really read come first
  read.sort((a, b) => Number(b.opened) - Number(a.opened));
  const opened = read.filter((r) => r.opened).length;
  on({ step: "Writing your report" });
  const safe = (t: string) => t.replace(/<\/?source/gi, "");
  const w = await d.write(question, plan, read.map((r, i) => `<source n="${i + 1}" read="${r.opened ? "the page itself" : "only the search summary"}">\n${safe([r.title, r.author, r.site, r.date].filter(Boolean).join(", "))}\n${safe(r.opened ? r.text : r.notes)}\n</source>`).join("\n"));
  if (stopped()) return null;
  const c = cited(w.report ?? "", read);
  if (c.text.split(/\s+/).length < 40) return { error: "I read the sources but the report came back empty. Try again in a moment." };
  const q = honestQuotes(c.text, read);
  const lead = cited(honestQuotes(clean(w.answer, 500), read).text, []).text;
  return { title: clean(w.title, 90) || plan.title, lead, body: q.text, sources: c.sources, opened };
}

/** An address that can sit inside [text](address). */
export const linkable = (u: string) => u.replace(/\s/g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");

/** The whole report as text: for the chat, the library and Copy. */
export function reportText(r: Report): string {
  const only = r.sources.filter((s) => !s.opened).length;
  const link = (s: string) => s.replace(/[[\]]/g, "");
  return `## ${r.title}\n\n**${r.lead}**\n\n${r.body}\n\n### Sources\n${r.sources.map((s) => `${s.n}. [${link(s.title)}](${linkable(s.url)})${s.opened ? "" : " (I only saw the search summary)"}`).join("\n") || "None of the sources backed a claim here, so check this before you use it."}${only ? `\n\nI couldn't open ${only === 1 ? "one of these pages" : `${only} of these pages`}. Read ${only === 1 ? "it" : "them"} yourself before you rely on ${only === 1 ? "it" : "them"}.` : ""}`;
}
