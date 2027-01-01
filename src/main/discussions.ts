// "Do my discussion post": read the real D2L prompt and classmates' posts, then draft the post (and the replies
// the prompt asks for) in the student's own voice. Nothing is posted until they say yes. Pure parts are tested.

import { ownVoice } from "./ownVoice";
import { callTool, persona } from "./brain";
import { models } from "./gateway";
import type { DPost, DTopic } from "./d2l";
import { words as saidWords } from "./classResolve";
import { checkPersonal, type PersonalCheck } from "./assignmentWork";
import { hasCheckMark, notCleared, OPEN_SPOT, openSpots } from "./paperFormat";
export { openSpots };

/** Which topic they mean: the one they named, else open and not done yet, due soonest. (pure) */
export function pickTopic(topics: DTopic[], mine: Set<number>, said = "", now = Date.now()): DTopic | null {
  const open = topics.filter((t) => !t.locked && (!t.end || Date.parse(t.end) > now));
  const words = said.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 3 && !/^(discussion|discussions|board|post|posts|reply|replies|respond|response|class|week|weeks|topic|forum|please|milo|this|that|these|with|about|write|answer|help|need|have|from|classmates?|peers?|other|today|tonight|tomorrow|before|due|can|you|for|the|and|mine)$/.test(w));
  const named = words.length ? open.find((t) => words.some((w) => `${t.name} ${t.forum}`.toLowerCase().includes(w))) : null;
  const wk = saidWords(said).join(" ").match(/\b(?:week|module|unit|chapter)\s*(\d+)\b/)?.[1]; // "week thirteen" too
  const byNum = wk ? open.find((t) => new RegExp(`\\b(week|module|unit|chapter)\\s*0?${wk}\\b`, "i").test(`${t.name} ${t.forum}`)) : null;
  if (byNum) return byNum;
  if (named) return named;
  const due = (t: DTopic) => Date.parse(t.due ?? t.end ?? "") || Infinity;
  const todo = open.filter((t) => !mine.has(t.topicId)).sort((a, b) => due(a) - due(b));
  return todo[0] ?? open.sort((a, b) => due(a) - due(b))[0] ?? null;
}

/** The topic to write for: one the student named (by name or "week 13", via the class resolver or their words),
 *  then the one open in Chrome, then the draft already open (a follow-up keeps it), then pickTopic. (pure) */
export function chooseTopic(topics: DTopic[], mine: Set<number>, said: string, at: { named?: string | null; tab?: number; draft?: number | null } = {}, now = Date.now()): DTopic | null {
  const open = topics.filter((t) => !t.locked);
  const named = at.named ? open.find((t) => t.name === at.named) : null;
  if (named) return named;
  const wk = saidWords(said).join(" ").match(/\b(?:week|module|unit|chapter)\s*(\d+)\b/)?.[1]; // "week thirteen" too
  const byNum = wk ? open.find((t) => new RegExp(`\\b(week|module|unit|chapter)\\s*0?${wk}\\b`, "i").test(`${t.name} ${t.forum}`)) : null;
  if (byNum) return byNum;
  const tab = at.tab ? topics.find((t) => t.topicId === at.tab) : null;
  if (tab) return tab;
  const draft = at.draft ? open.find((t) => t.topicId === at.draft) : null;
  return draft ?? pickTopic(topics, mine, said, now);
}

/** What the prompt asks for, counted so Milo can show ✓ for each. (pure) */
export function requirementsOf(prompt: string): { minWords: number; replies: number } {
  const p = prompt.toLowerCase().replace(/-/g, " ");
  const num = (s: string) => ({ one: 1, two: 2, three: 3, four: 4, five: 5, a: 1 } as Record<string, number>)[s] ?? Number(s);
  const w = p.match(/(?:at least|minimum(?: of)?|min\.?|no fewer than)?\s*(\d{2,4})(?:\s*(?:to\s*)?\d{2,4})?\s*words?/);
  const r = p.match(/(?:respond|reply|comment)\w*\s+(?:(?:to|on)\s+)?(?:at least\s+)?(one|two|three|four|five|a|\d)\s+(?:of your\s+)?(?:classmates?|peers?|other students?|posts?)/) ?? p.match(/(one|two|three|four|five|\d)\s+(?:classmates?|peers?)['’]?\s*(?:posts?|responses?)/);
  return { minWords: w ? Number(w[1]) : 0, replies: r ? num(r[1]) : 0 };
}

const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, a: 1, an: 1, another: 1 };
export type DiscPlan = { mode: "post" | "replies" | "done"; replies: number; target: string | null; named: string | null; posted: boolean; repliedTo: number[] };
/** What this request needs, given what's already in the topic: the main post (+ replies the prompt asks for),
 *  only the replies still owed, a reply to one named classmate, or nothing (already done). (pure) */
export function discussionPlan(ask: string, prompt: string, posts: DPost[], me: number | null): DiscPlan {
  const a = ask.toLowerCase();
  const req = requirementsOf(prompt);
  const mine = me ? posts.filter((p) => p.userId === me) : [];
  const posted = mine.some((p) => !p.parentId);
  const repliedTo = mine.filter((p) => p.parentId).map((p) => p.parentId!) as number[];
  // "reply to Sarah", "respond to Marcus's post"
  const others = posts.filter((p) => p.userId !== me && !p.parentId);
  const named = a.match(/\b(?:reply|respond|answer|comment)(?:ing)?\s+(?:back\s+)?(?:to|on)\s+([a-z][a-z'’-]+)(?:'s|’s)?\b/);
  const who = named && !/^(my|the|a|an|two|three|one|four|five|some|classmates?|peers?|people|everyone|others?|this|that|their|posts?|discussions?|it|him|her|them)$/.test(named[1]) ? named[1].replace(/['’]s$/, "") : null;
  const target = who ? others.find((p) => p.who.toLowerCase().split(/\s+/).some((n) => n === who || n.startsWith(who)))?.who ?? null : null;
  const askedN = a.match(/\b(?:reply|respond|comment)\w*\s+(?:back\s+)?(?:to|on)\s+(\d|one|two|three|four|five|a|an|another)\s+(?:more\s+)?(?:of\s+)?(?:my\s+)?(?:classmates?|peers?|people|posts?|students?|others?)/);
  const n = askedN ? NUM[askedN[1]] ?? Number(askedN[1]) : 0;
  const repliesOnly = !!target || !!askedN || (/\b(reply|replies|respond|responses|comment on)\b/.test(a) && !/\b(main|initial|first|original)\s+post\b|\bmy post\b|\bdiscussion post\b/.test(a));
  const owed = Math.max(0, req.replies - repliedTo.length);
  if (target) return { mode: "replies", replies: 1, target, named: who, posted, repliedTo };
  if (repliesOnly || posted) {
    const want = n || owed || (repliesOnly ? 1 : 0);
    return { mode: want ? "replies" : "done", replies: want, target: null, named: who, posted, repliedTo };
  }
  return { mode: "post", replies: req.replies, target: null, named: who, posted, repliedTo };
}

const DRAFT_TOOL = {
  name: "discussion_draft",
  description: "The student's discussion post and replies.",
  input_schema: {
    type: "object",
    properties: {
      subject: { type: "string", description: "A short, natural subject line (or 'Re: ...' style if the forum uses that)." },
      body: { type: "string", description: "The main post, plain text with blank lines between paragraphs." },
      replies: {
        type: "array",
        description: "Replies to classmates, only as many as the prompt asks for (0 if it doesn't).",
        items: {
          type: "object",
          properties: { post: { type: "number", description: "Index of the classmate's post you're replying to." }, body: { type: "string" } },
          required: ["post", "body"],
        },
      },
      checklist: { type: "array", description: "Each thing the prompt requires, and how the post covers it.", items: { type: "string" } },
    },
    required: ["subject", "body", "replies", "checklist"],
  },
};

export type Draft = { subject: string; body: string; replies: { parentId: number; to: string; excerpt: string; body: string }[]; checklist: string[]; /** how many spots are left for the student (openSpots) */ spots: number };

/** Why it isn't posted yet. (pure) */
export const spotsText = (n: number) => `There ${n === 1 ? "is still 1 spot" : `are still ${n} spots`} in [brackets] for you. Fill ${n === 1 ? "it in and take the brackets off, or delete it" : "them in and take the brackets off, or delete them"}, then post.`;

const plain = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** (Nearly) the same text: nine of ten words are in both. */
function sameText(a: string, b: string): boolean {
  const x = plain(a), y = plain(b), left = new Map<string, number>();
  for (const w of x) left.set(w, (left.get(w) ?? 0) + 1);
  let both = 0;
  for (const w of y) if (left.get(w)) left.set(w, left.get(w)! - 1), both++;
  return both > 0 && (2 * both) / (x.length + y.length) >= 0.9;
}
type Written = { body: string; replies: { post: number; body: string }[] };
type Want = { mode: "post" | "replies"; minWords: number; replies: number; others: number; /** a change the student asked for: as short as they like */ anyLength?: boolean };
/** The replies that can go up: to a classmate who is there, not empty, one for each. (pure) */
function usable(replies: Written["replies"], others: number) {
  const seen = new Set<number>();
  return replies.filter((r) => Number.isInteger(r.post) && r.post >= 0 && r.post < others && r.body.trim() && !seen.has(r.post) && !!seen.add(r.post));
}
const isReply = (d: Written) => d.replies.some((r) => sameText(d.body, r.body));
/** `part` of the length asked for, or `few` words when none was. */
const tooShort = (d: Written, w: Want, part: number, few: number) => !w.anyLength && plain(d.body).length < (w.minWords ? part * w.minWords : few);
/** What is wrong with a draft, for the second ask; null = it is all there. (pure) */
export function draftProblem(d: Written, want: Want): string | null {
  const need = Math.min(want.replies, want.others), got = usable(d.replies, want.others).length;
  if (want.mode === "post") {
    if (!d.body.trim()) return "The main post is missing: body was empty.";
    if (isReply(d)) return "body held a reply to a classmate, not the main post. body is the student's own answer to the prompt.";
    if (tooShort(d, want, 0.6, 25)) return `The main post is far too short (${plain(d.body).length} words${want.minWords ? `, it needs ${want.minWords}` : ""}).`;
  }
  return got < need ? `${need} repl${need === 1 ? "y is" : "ies are"} needed in replies, each to a different classmate by index, and only ${got} could be used.` : null;
}
/** Is there something to give the student at all? (A post that is there, or for replies only: one reply.) */
const isThere = (d: Written, w: Want) => (w.mode === "replies" ? usable(d.replies, w.others).length > 0 : !!d.body.trim() && !isReply(d) && !tooShort(d, w, 0.3, 10));
/** The better of two drafts: one that is there, then a post of full length, then more replies. */
function better<T extends Written>(a: T, b: T, w: Want): T {
  const worth = (d: T) => (isThere(d, w) ? 100 : 0) + (w.mode === "post" && !tooShort(d, w, 0.6, 25) ? 50 : 0) + Math.min(w.replies, usable(d.replies, w.others).length);
  return worth(a) > worth(b) ? a : b;
}

/** The whole last draft, as the student left it on the card. */
const draftText = (d: Draft) => [d.body, ...d.replies.map((r) => `Reply to ${r.to}:\n${r.body}`)].filter(Boolean).join("\n\n");
/** What counts as a detail the student has to have given: the writer adds none, the check lists one. */
const DETAIL = `whether a person is a he or a she (unless the student's word for them says it, like "a guy" or "my grandma"), what was said, how somebody reacted or felt, when, where, how many, how it ended`;
const DISCUSSION: PersonalCheck = {
  what: "paper",
  log: "discussion",
  system: "You check a college discussion post, and replies to classmates, that an AI wrote for a student. About the student the AI knows only what the student gave. Any other event or fact it states about the student's own life is made up.",
  asked: "WHAT THE STUDENT GAVE, AND THE PROMPT",
  written: "POST AND REPLIES",
  find:
    `Each sentence copied EXACTLY, word for word, from the POST AND REPLIES, that does one of these two things. (1) It states as fact something about the student's own life that the student did not give: an event or experience, a person they know, a job, something that happened in class, a habit, a plan. (2) It adds a detail the student did not give to something they gave: ${DETAIL}. NOT made up, so never list it: opinions and views about the topic, reactions to a classmate's post (agreeing, liking a point, asking), saying they did the reading or what they took from it, anything the student gave (also in other words), reasoning about what they gave (what it shows, why it matters), a sentence that only leads into a spot in [square brackets] and says nothing itself ("Here is a specific moment that shows it:"), hypothetical examples, general facts, or anything inside [square brackets]. Empty list if none.`,
};

export async function draftDiscussion(o: { course: string; topic: DTopic; posts: DPost[]; me: number | null; voice: string[]; ask: string; name?: string; change?: string; previous?: Draft; plan?: DiscPlan }): Promise<Draft | { error: string }> {
  const plan = o.plan ?? discussionPlan(o.ask, o.topic.prompt, o.posts, o.me);
  const req = { ...requirementsOf(o.topic.prompt), replies: plan.replies };
  const onlyReplies = plan.mode === "replies";
  // classmates to reply to: the one they named, else people they haven't replied to yet
  const others = o.posts
    .filter((p) => p.userId !== o.me && !p.parentId && p.text.length > 40)
    .filter((p) => (plan.target ? p.who === plan.target : !plan.repliedTo.includes(p.id)))
    .slice(0, 12);
  const own = o.me ? o.posts.find((p) => p.userId === o.me && !p.parentId) : null;
  const want: Want = { mode: onlyReplies ? "replies" : "post", minWords: req.minWords, replies: req.replies, others: others.length, anyLength: !!o.change };
  type Raw = { subject: string; body: string; replies: { post: number; body: string }[]; checklist: string[] };
  const write = (wrong = "") => callTool<Raw>(
    {
      what: "paper",
      model: models.smart(),
      max_tokens: 5000,
      system: `${persona()}
You draft a college student's discussion post for ${o.course}, in THEIR voice: first person, natural, specific, like a real student who did the reading. Not stiff, not AI-sounding (no "delve", "tapestry", "in today's world", no bullet lists unless the prompt wants them).
${onlyReplies ? `They already handled the main post (or only asked for replies): leave body EMPTY ("") and write exactly ${req.replies} repl${req.replies > 1 ? "ies" : "y"}${plan.target ? ` to ${plan.target}` : " to different classmates"}: each responds to something specific they said, adds a thought or a question, ~80-150 words.${own ? ` Their own post, so replies stay consistent with it:\n---\n${own.text.slice(0, 1500)}\n---` : ""}` : `Answer every part of the prompt.${req.minWords ? ` The main post must be at least ${req.minWords} words (aim ~10% over).` : ""}${req.replies ? ` Write exactly ${req.replies} replies to different classmates: each responds to something specific they said, adds a thought or a question, ~80-150 words.` : " Write no replies unless the prompt asks."}`}
NEVER invent anything about the student: their life, experiences, past events, family, friends, job, school, plans, or feelings about themselves. Not in the post and not in a reply. What the student told you (their words, their change, their own text in the last draft) is true: use it faithfully and add no details to it. A detail is: ${DETAIL}. If their words do not say he or she, write "they" or name the role ("my manager"). What their story shows and why it matters is still yours to write. Where the prompt asks for something about them that they did not tell you, write a spot that starts with "[YOUR EXAMPLE:" and ends with "]" and says exactly what to write there, and write the rest around it. Opinions on the topic, reactions to a classmate and having done the reading need no spot. What stands in [CHECK: ...] in the last draft is not confirmed by them: keep it in its brackets or leave it out.
How they write, wherever you are shown it, is for the voice only, never facts for this post.
Never invent quotes, page numbers or statistics. Only cite readings the prompt or posts name, and only generally.${o.voice.length ? `\nHow this student writes (their past posts, match the voice, not the content):\n${o.voice.map((v) => `---\n${v.slice(0, 900)}`).join("\n")}` : ""}${o.name ? `\nThe student's name is ${o.name}.` : ""}${ownVoice()}`,
      tools: [DRAFT_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: `Topic: ${o.topic.name}\nPrompt:\n${o.topic.prompt.slice(0, 6000) || "(no prompt text: answer the topic title thoughtfully)"}\n\nClassmates' posts:\n${others.map((p, i) => `[${i}] ${p.who}: ${p.text.slice(0, 1200)}`).join("\n\n") || "(none yet)"}${o.previous ? `\n\nYour last draft:\n${draftText(o.previous)}\n\nChange it: ${o.change}` : o.ask ? `\n\nThe student said: "${o.ask}"` : ""}${wrong && `\n\nYour last try was not right. ${wrong} Give all of it again: the main post in body${onlyReplies ? ' (empty here: "")' : ""}, and each reply in replies.`}`,
        },
      ],
    },
    DRAFT_TOOL.name
  );
  // lists sometimes come back as JSON text: accept both
  const asList = <T,>(x: unknown): T[] => (Array.isArray(x) ? x : typeof x === "string" ? (() => { try { const v = JSON.parse(x); return Array.isArray(v) ? v : []; } catch { return []; } })() : []);
  const tidy = (d: Raw): Raw => ({
    subject: String(d.subject || o.topic.name).slice(0, 150),
    body: onlyReplies ? "" : String(d.body ?? "").trim(),
    replies: asList<Raw["replies"][number]>(d.replies).filter(Boolean).map((x) => ({ post: Number(x.post), body: String(x.body ?? "").trim() })),
    checklist: asList<string>(d.checklist).slice(0, 6),
  });
  const r = await write();
  if (!r.ok) return { error: r.text };
  let d = tidy(r.data);
  const wrong = draftProblem(d, want);
  if (wrong) {
    // asked once more, with the reason; the better of the two is used
    const again = await write(wrong);
    if (again.ok) d = better(d, tidy(again.data), want);
  }
  if (!isThere(d, want)) return { error: "It didn't come out right twice." };
  const wantsReplies = onlyReplies || req.replies > 0 || /\b(reply|respond|comment on)\b/i.test(o.topic.prompt);
  const to = wantsReplies ? usable(d.replies, others.length).slice(0, Math.max(req.replies, 0) || 3) : [];
  // what the student gave is theirs. (What is still in a spot of the last draft is not: a rewrite may have taken the brackets off.
  // And nothing of a last draft the check never cleared, in the post or any reply: they may not have read it yet.)
  // A last draft with any of Milo's CHECK marks is always checked again: the change may have taken only the mark off.
  const last = o.previous && draftText(o.previous), open = !!last && notCleared(last);
  const gave = [o.name && `Their name: ${o.name}`, `They are in ${o.course}.`, o.ask && `They said: "${o.ask}"`, o.change && `The change they asked for: "${o.change}"`, last && !open && `Their last draft:\n${last.replace(OPEN_SPOT, " ").slice(0, 7000)}`, own && `Their own post in this discussion:\n${own.text.slice(0, 1500)}`].filter(Boolean).join("\n");
  const [body, ...said] = await checkPersonal(`${gave}\n\nPROMPT:\n${o.topic.prompt.slice(0, 3000)}`, [d.body, ...to.map((x) => x.body)], { ...DISCUSSION, always: !!last && hasCheckMark(last) });
  const replies = to.map((x, i) => ({ parentId: others[x.post].id, to: others[x.post].who, excerpt: others[x.post].text.slice(0, 160), body: said[i] }));
  return { subject: d.subject, body, replies, checklist: d.checklist, spots: openSpots({ body, replies }) };
}

/** Plain text -> the simple HTML D2L shows (paragraphs, escaped). (pure) */
export const toHtml = (t: string) =>
  t
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`)
    .join("");
