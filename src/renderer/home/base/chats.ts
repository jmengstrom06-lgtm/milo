// Past chats: which class each belongs to, and finding one again. Pure (tests/chats.test.ts).
import { IS_IT_REAL, testReply } from "../../../main/testWord";
import { nowId } from "../../../main/classMerge";
import { placeOf, type Chat, type Msg } from "../../../main/chatShape";
// (what a chat is, on every device: src/main/chatShape.ts)
export type ChatMsg = Msg;
export type PastChat = Chat;
type Cls = { id: string; name: string };
const plain = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
// words many class names share: one of these alone says nothing about which class it is
const COMMON = new Set("introduction intro principles fundamentals advanced general honors seminar studies topics college university survey foundations applied basic elementary intermediate modern history science sciences business analysis theory methods skills class course section spring fall summer lab lecture writing reading research design systems management".split(" "));
// words that are in every question: sharing one says nothing
const SMALL = new Set("what when where which while with that this these those there their them they then than have does doing about explain help tell give make need want know like just from into your mine some more much many please could would should will really again show find work homework question answer problem milo".split(" "));
/** The class these words name, or null: the whole name, or one word only that class has. Two classes that fit is no class. */
export function classIn(text: string, classes: Cls[]): string | null {
  const t = plain(text);
  const whole = classes.filter((c) => plain(c.name).trim() && t.includes(plain(c.name)));
  if (whole.length) return whole.sort((a, b) => b.name.length - a.name.length)[0].id;
  const words = (c: Cls) => new Set(plain(c.name).trim().split(" ").filter((w) => w.length >= 5 && !COMMON.has(w)));
  const hit = classes.filter((c) => [...words(c)].some((w) => t.includes(` ${w} `) && classes.every((o) => o === c || !words(o).has(w))));
  return hit.length === 1 ? hit[0].id : null;
}
/** Two ids turned out to be one class: its chats go along to the one that stays. And a class was removed (`off`,
 *  exactly those: one that isn't in the list yet may be on its way): its chats stay, with no class. A class they chose for a chat later still counts. (pure) */
export function followClasses(l: PastChat[], aka: Record<string, string>, off: string[] = []): PastChat[] {
  let same = true;
  const out = l.map((c) => {
    const id = c.classId ? nowId(aka, c.classId) : null, to = id && (off.includes(id) || off.includes(c.classId!)) ? null : id;
    return to === c.classId ? c : ((same = false), { ...c, classId: to, ...(to ? {} : { set: true as const }), classAt: (c.classAt ?? 0) + 1 });
  });
  return same ? l : out;
}
/** The class a chat sits under: where it was started or put, else what its first message names. */
export function classOfChat(c: PastChat, classes: Cls[]): string | null {
  if (c.set || (c.classId && classes.some((k) => k.id === c.classId))) return c.classId;
  return classIn(`${c.title} ${c.messages.find((m) => m.role === "user")?.text.slice(0, 400) ?? ""}`, classes);
}
export const newest = <T extends { at: number }>(l: T[]): T[] => [...l].sort((a, b) => b.at - a.at);

export type Found = { chat: PastChat; /** the words around what matched, split so the match can be lit */ before: string; hit: string; after: string };
/** Every word they typed is somewhere in the chat. Title matches come first, then the newest. */
export function findChats(chats: PastChat[], q: string, nameOf: (id: string | null) => string = () => ""): Found[] {
  const words = plain(q).trim().split(" ").filter(Boolean);
  if (!words.length) return [];
  const out: (Found & { top: boolean })[] = [];
  for (const c of chats) {
    const title = `${c.title} ${nameOf(c.classId)}`, all = plain([title, ...c.messages.filter((m) => m.role !== "work").map((m) => m.text)].join(" "));
    if (!words.every((w) => all.includes(` ${w}`))) continue;
    // the line that has the most of them
    const best = c.messages.filter((m) => m.role !== "work").map((m) => ({ m, n: words.filter((w) => plain(m.text).includes(` ${w}`)).length })).sort((a, b) => b.n - a.n)[0];
    const text = best?.n ? best.m.text.replace(/\s+/g, " ") : "";
    const at = Math.min(...words.map((w) => text.toLowerCase().indexOf(w)).filter((i) => i >= 0), text.length), w = words.find((x) => text.toLowerCase().startsWith(x, at)) ?? "";
    const from = Math.max(0, at - 40);
    out.push({ chat: c, before: `${from ? "…" : ""}${text.slice(from, at)}`, hit: text.slice(at, at + w.length), after: text.slice(at + w.length, at + 110), top: words.every((x) => plain(title).includes(` ${x}`)) });
  }
  return out.sort((a, b) => Number(b.top) - Number(a.top) || b.chat.at - a.chat.at).map(({ top: _top, ...f }) => f);
}
/** Does this title or text have every word they typed? (the rest of the Library) */
export const has = (text: string, q: string) => plain(q).trim().split(" ").every((w) => !w || plain(text).includes(` ${w}`));
/** What they typed, without the class the box on a class page adds for him. (pure) */
export const ownWords = (text: string, classes: { name: string }[]): string => {
  const c = classes.find((k) => text.endsWith(` (for ${k.name})`));
  return c ? text.slice(0, -(c.name.length + 7)) : text;
};
/** His whole answer to the last thing they asked, in place of the first lines of it that were shown while he wrote. (pure) */
export function whole(l: ChatMsg[], text: string, at: number): ChatMsg[] {
  const from = l.map((m) => m.role).lastIndexOf("user") + 1;
  if (!from) return l;
  return [...l.filter((m, i) => i < from || m.role !== "milo" || !!m.made || !text.includes(m.text.trim())), { role: "milo", text, at }];
}
/** Do these words answer "Is it practice, or does your teacher allow AI on it?", asked just above them? Then they are for him, also
 *  in a chat with files (they went to the file reader, and he never heard the answer). (pure) */
export const answersTest = (l: ChatMsg[], text: string): boolean =>
  !!testReply(text) && l.filter((m) => m.role !== "work").slice(-2).some((m) => m.role === "milo" && m.text.includes(IS_IT_REAL.split(". ")[1]));
/** Do the three answers go under this line? Under his question while it is the last thing said (a line of what he did may come
 *  after it), and only as long as he still waits for it (App.tsx testAsked: 3 minutes; `now` here can be half a minute old). */
export const asksTest = (l: ChatMsg[], i: number, now: number): boolean =>
  l[i]?.role === "milo" && l[i].text.includes(IS_IT_REAL.split(". ")[1]) && now - l[i].at < 2.5 * 60e3 && l.slice(i + 1).every((m) => m.role === "work");
/** "Forget everything": the chats stay in their list, but he doesn't look back at what was said before it. The moment travels
 *  with the chats, so it counts on every device: it is the server's time, never this Mac's own (which can be wrong). */
const FORGOT = "milo.forgot.at", RAW = "milo.forgot.raw", AHEAD = "milo.clock.ahead";
const numAt = (k: string): number => {
  try {
    return Number(localStorage.getItem(k)) || 0;
  } catch {
    return 0;
  }
};
const put = (k: string, n: number | null) => {
  try {
    if (n === null) localStorage.removeItem(k);
    else localStorage.setItem(k, String(n));
  } catch {
    /* (nothing to write to) */
  }
};
/** How far the server's clock is ahead of this Mac's, as last seen. */
export const clockAhead = (): number => numAt(AHEAD);
export const setForgot = (at: number) => put(FORGOT, at);
export const forgotNow = (now = Date.now()) => (put(FORGOT, now + clockAhead()), put(RAW, now)); // (put right by the server's next answer)
/** The server has answered: this is how its clock stands to this one. */
export const setClock = (ahead: number) => {
  const raw = numAt(RAW);
  put(AHEAD, ahead || null);
  if (raw) put(FORGOT, raw + ahead), put(RAW, null);
};
/** Said, and not put right yet: it isn't told to anyone until then. */
export const forgotWaits = () => numAt(RAW) > 0;
export const forgotAt = (): number => numAt(FORGOT);
/** What they talked about in their other chats, for a question asked in this one: the ones that share its words first, then the
 *  newest. Short (about 1,000 words at most), so it costs next to nothing. "" when there is nothing. (pure) */
export function elsewhere(chats: PastChat[], here: string | null, asked: string, nameOf: (id: string | null) => string = () => "", most = 5000, since = forgotAt()): string {
  const words = [...new Set(plain(asked).trim().split(" ").filter((w) => w.length >= 4 && !COMMON.has(w) && !SMALL.has(w)))];
  const short = (t: string, n: number) => ((s) => (s.length > n ? `${s.slice(0, n)}…` : s))(t.replace(/\s+/g, " ").trim());
  const l = chats
    .filter((c) => c.id !== here)
    .map((c) => ({ c, said: c.messages.filter((m) => m.role !== "work" && m.text.trim() && placeOf(m) > since) }))
    .filter((x) => x.said.length)
    .map((x) => ({ ...x, hits: words.filter((w) => plain([x.c.title, nameOf(x.c.classId), ...x.said.map((m) => m.text)].join(" ")).includes(` ${w} `)).length }))
    .sort((a, b) => b.hits - a.hits || b.c.at - a.c.at)
    .slice(0, 6);
  let out = "";
  for (const { c, said, hits } of l) {
    // the lines about the same thing, else the last ones
    const near = hits ? said.map((m, i) => ({ i, n: words.filter((w) => plain(m.text).includes(` ${w} `)).length })).sort((a, b) => b.n - a.n || b.i - a.i)[0].i : said.length - 1;
    const from = said[near].role === "user" ? near : Math.max(0, near - 1), part = said.slice(from, from + (hits ? 4 : 2));
    const cls = short(nameOf(c.classId), 80);
    const title = c.messages[0] && placeOf(c.messages[0]) > since ? `"${short(c.title, 80)}"` : "a chat"; // (a chat is named by its first words: forgotten ones aren't told again)
    const block = `\n- ${title}${cls ? ` (${cls})` : ""}: ${part.map((m) => `${m.role === "user" ? "student" : "you"}: ${short(m.text, hits ? 400 : 200)}`).join(" | ")}`;
    if (out.length + block.length > most) break;
    out += block;
  }
  return out;
}
