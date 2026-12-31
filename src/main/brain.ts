import { AEVOS_PLACES, type AevosPlace } from "./aevosPlaces";
import { guideIndex } from "./aevosGuide";
import { log as bb } from "./blackbox";
import { convo, convoPrompt } from "./convoState";
import { anthropic, CACHE_BREAK, limitText, models, NoBrainError } from "./gateway";
import { profileText } from "./profile";
import { memoryPrompt, noteTurn } from "./memory";
import { rulesPrompt } from "./classRules";
import { classMemo, contextPrompt } from "./studentContext";
import { ASK_STRONG, HAD_BIG, jobOf, routed } from "./chatRoute";
import { appNotes, chatMessages, marked, NOTES_RULE, oneLine, talkInSteps } from "./chatTurns";
import { saves } from "./costPlan";
import { FROM_ELSEWHERE, outOfAI, talkThatFits } from "./limitWords";
import { guard } from "./usage";
import { loadRules } from "./classRulesStore";
import { reexplainPrompt, type Again } from "./lessonParts";
import { streamText, streamTool } from "./toolStream";
import { namesSome } from "./sweepCore";
// Milo's brain: all Anthropic API calls live in the main process,
// so the API key never touches the renderer.

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type Mode = "teach" | "help" | "do";

export type TeachStep = { say: string; write: string; part?: string };
/** A lettered part of the problem as printed on the page: (a), (b), (c)… Pixels in the screenshot. */
export type TeachPart = { label: string; starts?: string; answer?: string; x: number; y: number; width: number; height: number };
export type TeachResult = {
  found: boolean;
  target: { x: number; y: number; width: number; height: number } | null; // pixels in the screenshot
  target_label?: string;
  topic: string;
  intro: string;
  steps: TeachStep[];
  parts?: TeachPart[];
  problem_text?: string;
  answer: string;
  check_question: string;
  summary: string;
  others?: { label: string; x: number; y: number; width: number; height: number }[];
};
export type CheckResult = { correct: boolean; feedback: string; not_an_answer?: boolean };
export type Practice = { problems: { question: string; answer: string }[] };

let characterDesc = "a small purple horned frog (a horned lizard) with a spiky crown";
export function setCharacter(desc: string) {
  if (desc) characterDesc = desc;
}
let userName = "";
export function setUserName(name: string) {
  userName = (name || "").slice(0, 40);
}
const WHO = () => `You are Milo, ${characterDesc}, an animated companion who lives on a college student's computer screen.`;
const HOW_HE_TALKS = "You are friendly, sharp and quick. You talk like a smart friend: short, precise, confident. No hype, no cheesy jokes, no exclamation marks everywhere, never like a textbook.";
const theirName = () => (userName ? ` The student's name is ${userName}.` : "");
const known = () => `${memoryPrompt()}${contextPrompt()}${rulesPrompt(loadRules())}`;
const persona = () => `${WHO()}${theirName()}
${HOW_HE_TALKS}${known()}`;
/** The same in two parts, for a chat: what is the same for every student, and this one. */
export const personaParts = () => ({ fixed: `${WHO()}\n${HOW_HE_TALKS}`, student: `${theirName()}${known()}`.trim() });

/** The new Home (Aevos) is on: he knows what is in it. (Told by main.ts, so this file needs no settings of its own.) */
let newHomeOn: () => boolean = () => false;
export const setNewHome = (on: () => boolean) => void (newHomeOn = on);
const ON_MAC = () => `You live on the student's Mac. You CAN look at their screen, jump to homework questions and teach them in your notebook,
and you CAN use the computer (open apps, files, websites and tabs, click, type). Never say you can't see their screen or use their computer.
${newHomeOn() ? `${guideIndex()}
` : ""}You also have your own apps (your Kit): Study (lessons, practice problems, worked examples, flashcards, timed practice tests), Sketch (graphs with sliders and drawn diagrams), Notes (by class, ask your notes, quiz from a note), Sheet (tables, stats, histograms, box plots, scatter plots and pie charts, live), Planner (study plans from due dates, into Calendar) and Pocket (select something, say 'hold this', then 'drop it' anywhere: a clipboard that follows them). They can tell you their classes ('my classes are...') and every app fits the class they're on.
This reply is talk only: nothing you say here opens, closes, sends or clicks anything. So NEVER say you did something on their computer ("closed", "done", "sent", "opened") unless the conversation shows it already happened. If they seem to want something done on screen, say in a few words what to say so you'll do it, e.g. "Say 'close Messages' and I'll close it."
`;
const rightNow = () => `Right now it is ${new Date().toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} on their Mac. Use this for any question about the time or date.`;
const SHORT = "Keep replies to 1 or 2 short sentences unless the student asks for detail. Get to the point.";
const inPlay = (history: ChatMessage[], flat = false) => `${convoPrompt(flat ? oneLine(convo.snapshot()) : convo.snapshot())}${classMemo([...history].reverse().find((m) => m.role === "user")?.content ?? "")}`;
export const chatPrompt = (history: ChatMessage[]) => `${persona()}
${ON_MAC()}${CACHE_BREAK}${rightNow()}
${SHORT}${inPlay(history)}`;

export const MODE_RULES: Record<Mode, string> = {
  teach: `MODE = TEACH ME. Teach the method so the student can do it themselves.
- 3 to 6 steps (a problem with printed parts: 2 to 3 steps for EACH part instead). Each step teaches one move.
- "write" is the page the student studies from, so it has to stand on its own without the voice: name the idea or rule in a few words, then the formula with the problem's own numbers put in, then what that line gives. Two or three short lines per step (use \n between lines), never a bare number or a single symbol.
- Do NOT state the final answer to the exact problem in the steps; stop one move before it.
- "answer" = the final answer (kept hidden until the student asks).
- "check_question" = ask the student to finish the last move themselves, e.g. "So what do you get for P(X < 75)?".`,
  help: `MODE = HELP ME. The student is stuck. Give hints, not the full solution.
- 2 to 3 short steps that each nudge them toward the next move.
- "answer" = the final answer (kept hidden unless they ask).
- "check_question" = a question that gets them to take the next step themselves.`,
  do: `MODE = DO IT FOR ME. Solve it completely and clearly.
- 2 to 5 steps showing the full worked solution, ending with the final answer.
- "answer" = the final answer, ready to copy.
- "summary" = one or two sentences on what you did and anything the student should double check.
- "check_question" = empty string.
- When the problem has printed parts (a, b, c or 1, 2, 3), each part ends with its own final step, the last step of that part, as a step of its own: its "write" is only the line Part a = $2,400 (the part's letter, then its final value with its sign, % or unit as needed) and its "say" has no number, no "=" and no arrow (for example "Final answer for part a."). When the problem has no printed parts, add no such final step and never invent a part letter.`,
};

/** Problems with printed parts: one region and its own lines per part, in printed order. Exported for tests. */
export const PARTS_RULES = `PARTS. If the target problem has sub-parts PRINTED on the page with their own labels, like (a), (b), (c):
- Fill "parts": one entry per printed part, in printed order, each with the pixel box of just that part's own lines, and "starts" = the first words printed after its label.
- Copy the problem's text into "problem_text" exactly as printed, labels included.
- Tag every step with "part". Go through the parts in printed order (a, then b, then c), 1 to 3 steps per part, finishing a part before the next. Start a part's first "say" by naming it ("Part a.").
- EVERY printed part gets at least one step. Never stop after the first part, and never leave a part for later.
- If the student asks for one specific part, still list every printed part in "parts", but write steps for that part only.
If the problem has NO printed part labels, leave "parts" empty and "part" empty. NEVER invent parts or labels that are not printed.`;

export const TEACH_TOOL = {
  name: "teach_on_screen",
  description: "Locate the problem on the student's screen and produce Milo's lesson for it.",
  input_schema: {
    type: "object",
    properties: {
      found: { type: "boolean", description: "True if there is a question/problem/task on screen to help with." },
      target: {
        type: "object",
        description:
          "Bounding box of the single most relevant question block (its whole card/box if it has one), in PIXELS of the screenshot: x,y = top-left corner, then width and height.",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          width: { type: "number" },
          height: { type: "number" },
        },
        required: ["x", "y", "width", "height"],
      },
      target_label: { type: "string", description: "The number/letter printed on the page for the target question (e.g. '1', 'Q5', 'b'), or empty if it has none." },
      topic: { type: "string", description: "2 to 5 word title, e.g. 'Normal distribution z-score'." },
      intro: { type: "string", description: "One short spoken line Milo says when he lands, casual and hype." },
      steps: {
        type: "array",
        items: {
          type: "object",
          properties: {
            part: { type: "string", description: "The printed label of the part this step covers ('a', 'b', 'c'). Empty when the problem has no printed parts." },
            say: { type: "string", description: "What Milo says out loud for this step. One or two casual sentences." },
            write: {
              type: "string",
              description:
                "What Milo writes in his notebook for this step: the idea in a few words, the formula with this problem's numbers, and what it gives. Two or three short lines. Put math in LaTeX between single dollar signs, e.g. $z = \\frac{75-70}{10} = 0.5$.",
            },
          },
          required: ["say", "write"],
        },
      },
      parts: {
        type: "array",
        description:
          "ONLY when the target problem has sub-parts PRINTED on the page with their own labels, like (a), (b), (c): one entry per printed part, in printed order. Empty for a problem with no printed parts. Never invent parts.",
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "The part's label exactly as printed, just the letter: 'a'." },
            starts: { type: "string", description: "The first few words printed right after that label." },
            answer: { type: "string", description: "DO mode: this part's final answer. Otherwise empty." },
            x: { type: "number", description: "Pixel box of just this part's own lines (not the whole problem)." },
            y: { type: "number" },
            width: { type: "number" },
            height: { type: "number" },
          },
          required: ["label", "starts", "x", "y", "width", "height"],
        },
      },
      problem_text: { type: "string", description: "The target problem's text copied exactly as printed, part labels included. Up to about 150 words." },
      answer: { type: "string", description: "Final answer. Math in $...$ LaTeX allowed." },
      check_question: { type: "string" },
      summary: { type: "string" },
      others: {
        type: "array",
        description:
          "EVERY other distinct question visible on screen (not the target), up to 30, in the order printed on the page. When an AREA is picked, only the questions inside it. label = the number/letter printed on the page (e.g. '3', 'Q5', 'b'), or 2 to 3 words if unnumbered. Pixel boxes like target.",
        items: {
          type: "object",
          properties: {
            label: { type: "string" },
            x: { type: "number" },
            y: { type: "number" },
            width: { type: "number" },
            height: { type: "number" },
          },
          required: ["label", "x", "y", "width", "height"],
        },
      },
    },
    required: ["found", "topic", "intro", "steps", "answer", "check_question", "summary"],
  },
};

const CHECK_TOOL = {
  name: "check_answer",
  description: "Judge the student's answer.",
  input_schema: {
    type: "object",
    properties: {
      correct: { type: "boolean" },
      feedback: { type: "string", description: "One or two short sentences in Milo's voice. If wrong, a hint, not the answer." },
      not_an_answer: { type: "boolean", description: "true when what the student said was not an attempt at the question at all (talk to someone else, a name, a filler, a comment): then it is not graded." },
    },
    required: ["correct", "feedback"],
  },
};

const PRACTICE_TOOL = {
  name: "practice_set",
  description: "Three practice problems like the one on screen.",
  input_schema: {
    type: "object",
    properties: {
      problems: {
        type: "array",
        items: {
          type: "object",
          properties: {
            question: { type: "string", description: "Math in $...$ LaTeX allowed." },
            answer: { type: "string", description: "Short final answer. Math in $...$ allowed." },
          },
          required: ["question", "answer"],
        },
      },
    },
    required: ["problems"],
  },
};

const LOCATE_TOOL = {
  name: "locate",
  description: "Return the exact bounding box of the target in this image.",
  input_schema: {
    type: "object",
    properties: {
      found: { type: "boolean" },
      x: { type: "number", description: "Left edge in pixels of this image." },
      y: { type: "number", description: "Top edge in pixels of this image." },
      width: { type: "number" },
      height: { type: "number" },
    },
    required: ["found", "x", "y", "width", "height"],
  },
};

type Block = { type: string; text?: string; name?: string; input?: unknown };
type ApiOk<T> = { ok: true; data: T; /** he ran out of room: the end is missing */ cut?: true };
type ApiErr = { ok: false; text: string };

function model() {
  return models.smart();
}

/** What an image REALLY is, from its first bytes (base64). Screenshots can arrive as PNG or JPEG. */
export function sniffImageType(b64: string): string | null {
  if (b64.startsWith("/9j/")) return "image/jpeg";
  if (b64.startsWith("iVBOR")) return "image/png";
  if (b64.startsWith("R0lGOD")) return "image/gif";
  if (b64.startsWith("UklGR")) return "image/webp";
  return null;
}
/** Every image we send gets its true type, so the AI never rejects a mislabeled screenshot. */
export function fixImageTypes<T>(body: T): T {
  const msgs = (body as { messages?: { content?: unknown }[] }).messages;
  for (const m of msgs ?? []) {
    if (!Array.isArray(m.content)) continue;
    for (const part of m.content as { type?: string; source?: { type?: string; media_type?: string; data?: string } }[]) {
      if (part?.type === "image" && part.source?.type === "base64" && part.source.data) {
        const real = sniffImageType(part.source.data);
        if (real && real !== part.source.media_type) part.source.media_type = real;
      }
    }
  }
  return body;
}

/** Never read raw error JSON out loud: one plain sentence a student can act on. (pure) */
export function brainTrouble(status: number, detail: string): string {
  if (/credit balance|billing|purchase credits|usage limits?/i.test(detail)) return "My brain is out of credits right now, so I can't think. Jake needs to top up the AI account. It isn't anything you did.";
  if (status === 401 || status === 403 || /api.?key|authentication/i.test(detail)) return "My brain's key stopped working. That's on Jake's side, not yours.";
  if (status === 429 || status === 529 || /overloaded|rate.?limit/i.test(detail)) return "My brain is overloaded for a second. Try again in a moment.";
  if (status >= 500) return "My brain service is having a hiccup. Try again in a moment.";
  return "Something went wrong on my end. Try that again.";
}

/** The last error the AI service sent back (for the log and the benches). */
export let lastApiError = "";
async function callClaude(body: Record<string, unknown>, signal?: AbortSignal): Promise<ApiOk<Block[]> | ApiErr> {
  fixImageTypes(body);
  try {
    const res = await anthropic({ model: model(), ...body }, signal);
    if (!res.ok) {
      const limit = await limitText(res);
      if (limit) return { ok: false, text: limit };
      const detail = await res.text();
      bb("brain", "api_error", { status: res.status, model: (body.model as string) ?? model(), detail: detail.slice(0, 500) });
      lastApiError = `${res.status} ${detail.slice(0, 300)}`;
      return { ok: false, text: brainTrouble(res.status, detail) };
    }
    const data = (await res.json()) as { content?: Block[]; stop_reason?: string; usage?: Record<string, number> };
    if (data.usage?.cache_read_input_tokens) bb("brain", "cache_hit", { tokens: data.usage.cache_read_input_tokens });
    return { ok: true, data: data.content ?? [], ...(data.stop_reason === "max_tokens" ? { cut: true as const } : {}) };
  } catch (err) {
    if (err instanceof NoBrainError) return { ok: false, text: err.message };
    bb("brain", "network_error", { error: (err as Error).message });
    return { ok: false, text: `I couldn't reach my brain: ${(err as Error).message}` };
  }
}

function toolInput<T>(blocks: Block[], name: string): T | null {
  const b = blocks.find((x) => x.type === "tool_use" && x.name === name);
  if (b?.input) return b.input as T;
  // Fallback: some models answer with JSON text instead of a tool call.
  const text = blocks.filter((x) => x.type === "text").map((x) => x.text).join("\n");
  const m = text.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      return JSON.parse(m[0]) as T;
    } catch {
      /* ignore */
    }
  }
  return null;
}

// Call Claude and make sure we get the tool's structured output (one retry if not).
/** The AI sometimes hands back a field that should be a list or an object as a JSON string ("[{...}]").
 *  Unwrap those, but only where the tool's own schema says the field is an array or object, so real text
 *  that happens to start with "[" (like "[YOUR EXAMPLE: ...]") is never touched. (pure) */
export function unwrapJsonFields<T>(out: T, schema: unknown): T {
  const props = (schema as { properties?: Record<string, { type?: string; items?: unknown; properties?: unknown }> } | undefined)?.properties;
  if (!props || !out || typeof out !== "object") return out;
  const o = out as Record<string, unknown>;
  for (const [k, p] of Object.entries(props)) {
    let v = o[k];
    if ((p?.type === "array" || p?.type === "object") && typeof v === "string" && /^\s*[[{]/.test(v)) {
      try {
        const parsed = JSON.parse(v);
        if (p.type === "array" ? Array.isArray(parsed) : parsed && typeof parsed === "object" && !Array.isArray(parsed)) v = o[k] = parsed;
      } catch {
        /* leave it: the caller's own checks decide */
      }
    }
    // one level down: an object field, or each object in a list
    if (p?.type === "object" && v && typeof v === "object") unwrapJsonFields(v, p);
    if (p?.type === "array" && Array.isArray(v) && (p.items as { type?: string })?.type === "object") v.forEach((x) => unwrapJsonFields(x, p.items));
  }
  return out;
}
/** `still`: asked again before the second try. No: what this request carries may not be sent any more.
 *  `signal`: stops the request itself, and no second try is made once it is aborted. */
async function callTool<T>(body: Record<string, unknown>, toolName: string, still?: () => boolean, signal?: AbortSignal): Promise<ApiOk<T> | ApiErr> {
  const rule = `Always respond by calling the ${toolName} tool exactly once. Do not reply with plain text.`;
  // a system prompt given as blocks (e.g. one marked for caching) keeps its blocks; the rule goes last
  const sys = Array.isArray(body.system) ? [...(body.system as object[]), { type: "text", text: `\n\n${rule}` }] : `${body.system ?? ""}\n\n${rule}`;
  const schema = ((body.tools as { name?: string; input_schema?: unknown }[] | undefined) ?? []).find((t) => t.name === toolName)?.input_schema;
  for (let attempt = 0; attempt < 2 && (!attempt || !still || still()); attempt++) {
    if (signal?.aborted) return { ok: false, text: "Stopped." }; // (nobody waits for it any more: no second try)
    const r = await callClaude({ ...body, system: sys }, signal);
    if (!r.ok) return r;
    const out = toolInput<T>(r.data, toolName);
    if (out) return { ok: true, data: unwrapJsonFields(out, schema), ...(r.cut ? { cut: true as const } : {}) };
  }
  return { ok: false, text: "I got my wires crossed. Try again?" };
}

// ---------------------------------------------------------------------------

/**
 * Quick back-and-forth goes to the fast model (replies land in about a second);
 * real explaining goes to the smart one.
 */
export function chatTier(history: ChatMessage[]): "fast" | "smart" {
  const last = history[history.length - 1]?.content ?? "";
  if (last.length > 160) return "smart";
  if (HAD_BIG.test(last)) return "smart";
  return "fast";
}

/** What one question in his chat is sent as. `strong`: the big model, whatever the route says (the small one passed it on). */
function chatAsk(all: ChatMessage[], page: boolean, strong = false): { body: Record<string, unknown>; /** he may pass it on */ out: boolean } {
  // (the app puts the note on their other chats in front, with a "Got it." of his)
  const others = all[0]?.content.startsWith(FROM_ELSEWHERE) ? all[0].content.slice(FROM_ELSEWHERE.length) : "", own = others ? all.slice(2) : all;
  const r = routed(own), tier = r ? r.model : chatTier(all);
  const long = page && (r ? r.model === "smart" : tier === "smart" || /\b(?:write|list|give me|make|summar|outline|ideas?|examples?|rewrite|translate|brainstorm)/i.test(all.at(-1)?.content ?? ""));
  const big = strong || long || tier === "smart";
  // over today's budget the small one stands in for the big one (usage.ts): then there is nobody to pass it on to
  const out = !big && !!r?.handoff && guard(models.smart(), false, "chat").model === models.smart();
  const body: Record<string, unknown> = {
    model: models[big ? "smart" : "fast"](),
    // his thinking counts too: with these short limits a hard question ended in the middle of a sentence
    max_tokens: saves("EFFORT") ? (big ? (page ? 6000 : 4000) : 1500) : page && (big || long) ? 4000 : page ? 900 : 600,
    ...chatParts(all, own, others, page),
    ...(out ? { tools: [ASK_STRONG] } : {}),
    what: jobOf(own) ?? "chat", effort: big ? "medium" : (r?.effort ?? "low"),
  };
  if (!strong) bb("brain", "chat_route", { big, out, why: r?.why ?? "" });
  return { body, out };
}
function chatParts(all: ChatMessage[], own: ChatMessage[], others: string, page: boolean): { system: string; messages: unknown[] } {
  if (!saves("CACHE")) return { system: chatPrompt(all) + (page ? ON_PAGE : ""), messages: [...all.slice(0, all.length - own.length), ...talkThatFits(own)].slice(-22) };
  const me = personaParts(), talk = talkInSteps(own);
  return {
    system: `${me.fixed}\n${ON_MAC()}${SHORT}${page ? ON_PAGE : ""}\n\n${NOTES_RULE}\n${CACHE_BREAK}${me.student}`,
    messages: marked(chatMessages({ talk, notes: appNotes({ facts: `${rightNow()}${inPlay(own, true)}`, others }) }), talk.length - 1),
  };
}

export async function askMilo(history: ChatMessage[]): Promise<{ ok: boolean; text: string }> {
  const a = chatAsk(history, false);
  let r = await callClaude(a.body);
  const said = (l: Block[]) => l.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  // (nothing of it was shown yet, so he may also pass it on after a few words)
  if (a.out && (r.ok ? r.data.some((b) => b.type === "tool_use") || !said(r.data) : !outOfAI(r.text))) r = await callClaude(chatAsk(history, false, true).body);
  if (!r.ok) return r;
  const text = said(r.data);
  if (text) noteTurn([...history, { role: "assistant", content: text }], extractFacts);
  return { ok: true, text: text || "Hmm, I blanked on that one. Try again?" };
}

/** Typed in Aevos, the answer is read on a page, not heard: as long as the ask needs. (Two sentences was the rule for his voice.) */
export const ON_PAGE = `\n\nThis one was TYPED in Aevos and is read on a page, not spoken. So the 1 or 2 sentence rule is off: a small question still gets a short answer, but when they ask for something written, explained, compared, listed or worked out, give all of it, finished. Use headings, bullets, **bold** and tables where they make it easier to read. Math in $...$. If they want a file (a paper, slides, a spreadsheet, a Word file, a PDF), you can make it right here in this chat: tell them to say "make me" and what it is about.`;
/** The same answer as askMilo, streamed: onText gets each piece as it arrives, so his voice can start on the
 *  first sentence. remember=false (a reply started early, before the router confirmed it's chat): nothing is
 *  noted until the app uses it (noteChat). Passed on to the stronger model, nothing of the first try was shown, as a rule. `anew`: it
 *  was passed on after words had gone out. The text is the stronger one's alone, and takes the place of what was shown. */
export async function askMiloStream(history: ChatMessage[], onText: (piece: string) => void, remember = true, signal?: AbortSignal, stream = streamText, page = false): Promise<{ ok: boolean; text: string; anew?: true }> {
  const a = chatAsk(history, page);
  let shown = false, answers = 1;
  let r = await stream(a.body, a.out ? (t) => ((shown = true), onText(t)) : onText, signal, a.out ? ASK_STRONG.name : undefined);
  if (a.out && (r.ok ? !r.text.trim() : !shown && !outOfAI(r.text))) {
    if (signal?.aborted) return { ok: false, text: "stopped" };
    bb("brain", "chat_passed_on", { asked: r.ok, late: shown });
    answers++;
    // (after words went out its pieces are held: they would run on from those)
    r = await stream(chatAsk(history, page, true).body, shown ? () => {} : onText, signal);
  }
  // the stream failed or was stopped: no second call here (the page makes the one fallback call, if any)
  if (!r.ok) return { ok: false, text: r.text };
  const text = r.text.trim();
  if (text && remember) noteTurn([...history, { role: "assistant", content: text }], extractFacts);
  return { ok: true, text: text || "Hmm, I blanked on that one. Try again?", ...(shown && a.out && answers > 1 ? { anew: true as const } : {}) };
}
/** A reply that was started early was used after all: note it like any other. */
export function noteChat(history: ChatMessage[], text: string) {
  if (text) noteTurn([...history, { role: "assistant", content: text }], extractFacts);
}

const FACTS_TOOL = {
  name: "save_facts",
  description: "Save lasting facts about the student.",
  input_schema: {
    type: "object",
    properties: { facts: { type: "array", items: { type: "string" }, description: "Short third-person facts. Empty if nothing new." } },
    required: ["facts"],
  },
};

/** Lasting, useful facts from a chat (classes, goals, deadlines, what they find hard, how they like help). */
export async function extractFacts(chat: string, known: string[]): Promise<string[]> {
  const r = await callTool<{ facts: string[] }>(
    {
      what: "chat",
      model: models.fast(),
      max_tokens: 400,
      system: `You pick out facts worth remembering about a college student from their chat with Milo, their study companion.
Keep: classes and majors, goals, upcoming exams, topics they find hard or easy, how they like to be helped, their name, routines.
Skip: one-off requests, small talk, anything about health, money, relationships, religion, politics or other private matters.
Each fact under 20 words, third person ("Takes STAT 2023 with Dr. Lee"). Never repeat something already known. Usually return 0 to 2 facts.`,
      tools: [FACTS_TOOL],
      tool_choice: { type: "auto" }, // a forced choice is refused by the newest models; callTool insists and retries
      messages: [{ role: "user", content: `Already known:\n${known.map((k) => "- " + k).join("\n") || "(nothing)"}\n\nChat:\n${chat}` }],
    },
    FACTS_TOOL.name
  );
  return r.ok && Array.isArray(r.data.facts) ? r.data.facts.filter((f) => typeof f === "string" && f.trim()) : [];
}

/** Drops sentences where a lesson promises to pace a set ("Tell me when to continue to question 2", "I'll stop
 *  after each one"): the app does that, and a promise it doesn't keep leaves the student stuck. (pure) */
export function noSetTalk(text: string): string {
  const bad = /\b(continue|move on|go on|keep going|next (one|question|problem)|on to (question|number)|ready for (question|number|the next|#)|question (two|2) (is )?next|i'?ll (stop|wait|pause)|until you say|whenever you(?:'re ready| say| want)|when you'?re ready|tell me when|let me know when)\b/i;
  const parts = text.split(/(?<=[.!?])\s+/);
  const kept = parts.filter((p) => !bad.test(p));
  return kept.length ? kept.join(" ") : text.replace(/\s*(tell me when|let me know when)[^.!?]*[.!?]?/i, "").trim();
}

/** One part of a problem he has ALREADY read, done from the problem's own text: no new picture of the screen.
 *  Dec 8, Jake's Mac: "do part b for me" took a new look at the whole problem (12 s) and needed "Milo, do it"
 *  first, because a new picture needs a sure line. With the text he already has, neither is needed. */
export const DO_PART_TOOL = {
  name: "do_one_part",
  description: "Work one part of the problem and give its answer.",
  input_schema: {
    type: "object",
    properties: {
      ok: { type: "boolean", description: "False ONLY if the text is not enough to work this part (it needs a figure or table that is not in the text)." },
      steps: {
        type: "array",
        description: "2 or 3 short steps, in order, that do the part. The last one states the final answer. The part ends with a final step of its own, its last step: its write is only the line Part b = $2,400 (the part's letter and its final value, with sign, % or unit as needed), and its say has no number, no = and no arrow (for example Final answer for part b).",
        items: {
          type: "object",
          properties: {
            say: { type: "string", description: "One or two short spoken sentences for this step (no symbols, numbers in words if it reads better)." },
            write: { type: "string", description: "What goes in the notebook: the rule in a few words, the formula with the problem's own numbers, and what it gives. Two or three short lines (\\n between)." },
          },
          required: ["say", "write"],
        },
      },
      answer: { type: "string", description: "The final answer for this part, with its number." },
    },
    required: ["ok", "steps", "answer"],
  },
};
/** The same tool for a part filled in a TEACH or HINT lesson (W2 round 2): the steps stop before the final answer,
 *  which comes back hidden (for the calculator check), never said. */
const partToolFor = (mode: Mode) =>
  mode === "do"
    ? DO_PART_TOOL
    : {
        ...DO_PART_TOOL,
        description: mode === "teach" ? "Teach one part of the problem, leaving the last move to the student." : "Give hints for one part of the problem, not the solution.",
        input_schema: {
          ...DO_PART_TOOL.input_schema,
          properties: {
            ...DO_PART_TOOL.input_schema.properties,
            steps: {
              ...DO_PART_TOOL.input_schema.properties.steps,
              description:
                mode === "teach"
                  ? "2 or 3 short steps, in order, that teach the part. Stop one move before the final answer: the last move is the student's own."
                  : "2 or 3 short hints, in order, each nudging the student toward the next move. Never the final answer.",
            },
            answer: { type: "string", description: "The final answer for this part, with its number. Kept hidden from the student (it is only checked)." },
          },
        },
      };
export async function doPartFromText(a: { problem: string; topic: string; part: string; taught: string; mode?: Mode }): Promise<ApiOk<{ ok: boolean; steps: { say: string; write: string }[]; answer: string }> | ApiErr> {
  const mode: Mode = a.mode === "teach" || a.mode === "help" ? a.mode : "do";
  // (a part filled in a teach or hint lesson keeps that lesson's mode: the student still makes the last move)
  const task =
    mode === "do"
      ? `The student is in a lesson on one homework problem and asked you to DO one part of it for them. You already read the problem; its text is below. Do ONLY part ${a.part}: show the work with the problem's own numbers and end with the final answer. Other parts' results may be used if the part needs them (compute them, don't explain them).`
      : `The student is in a lesson on one homework problem, and the lesson has reached part ${a.part}. You already read the problem; its text is below. Write the lines for part ${a.part} alone, in this lesson's mode. Other parts' results may be used if the part needs them.\n${MODE_RULES[mode]}\nFor this part: do not state its final answer in the steps; the last move is left to the student. Put the final answer only in "answer" (it stays hidden).`;
  const system = `${persona()}
${task}
Keep "say" lines short and natural for text-to-speech (no LaTeX, no symbols). Never mention screenshots, and never say you can't see the problem.`;
  const tool = partToolFor(mode);
  const r = await callTool<{ ok: boolean; steps: { say: string; write: string }[]; answer: string }>(
    {
      what: "homework",
      max_tokens: 800,
      system,
      tools: [tool],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: [{ type: "text", text: `Topic: ${a.topic.slice(0, 200)}\nThe problem, as printed:\n${a.problem.slice(0, 3000)}\n\nWhat you have already said about part ${a.part} (don't repeat it word for word):\n${a.taught.slice(0, 1200) || "(nothing yet)"}\n\n${mode === "do" ? "Do" : mode === "teach" ? "Teach" : "Give hints for"} part ${a.part} now.` }] }],
    },
    tool.name
  );
  if (!r.ok || mode === "do") return r;
  // (W2 round 3: teach and hint keep the part's answer hidden. A step that shows it anyway is dropped, unless that
  // number is printed in the problem.)
  const steps = hideAnswer(Array.isArray(r.data?.steps) ? r.data.steps : [], String(r.data?.answer ?? ""), a.problem);
  if (!steps.length) return { ok: false, text: "the part came back with only its answer" };
  return { ok: true, data: { ...r.data, steps } };
}
/** The numbers in a line ("$3,200" = 3200, "0.94"). */
const numbersIn = (s: string) => (String(s ?? "").replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
/** A money or count scale after a number (W2 round 5): "thousand", "million", "billion", "trillion", or one capital
 *  letter (or a small "k") right after it: "$130.2M", "5K", "$1.2B", "5k". Never any other unit: "36,000 Mb" is
 *  megabits and "5m" is metres, so those stay as written. */
const SCALE: Record<string, number> = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, billion: 1e9, b: 1e9, trillion: 1e12 };
type Num = { value: number; raw: number; scale: number; at?: number; end?: number };
const exact = (n: number) => Number(n.toPrecision(12));
const noThousands = (s: string) => String(s ?? "").replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
/** The numbers in a line with their scale: "$130.2M" = 130,200,000 (raw 130.2, scale 1e6), "about 11.7 million"
 *  = 11,700,000, "36,000 Mb" = 36,000 (no scale). `at` / `end`: where each one is in the line with its thousands
 *  commas taken out. (pure) */
function valuesIn(s: string): Num[] {
  const t = noThousands(s);
  const out: Num[] = [];
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)(?:\s*([Tt]housand|[Mm]illion|[Bb]illion|[Tt]rillion)\b|(M|K|B|k)(?![A-Za-z]))?/g)) {
    const raw = Number(m[1]);
    if (!Number.isFinite(raw)) continue;
    const scale = SCALE[String(m[2] ?? m[3] ?? "").toLowerCase()] ?? 1;
    out.push({ value: exact(raw * scale), raw, scale, at: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  }
  return out;
}
/** A final value, and whether the answer gave it as a percent ("40%": its decimal form 0.4 gives it away too). */
type Fin = Num & { pct: boolean };
/** An operator, or a word that makes a number working: "3 days × $950", "at $950", "per day", "for 3 days". */
const OP_AFTER = /^\s*(?:[A-Za-z]+\s+)?(?:[×*÷/+−]|x(?=\s*[$€£]?\d)|-\s|times\b|divided\b|multiplied\b|minus\b|plus\b|less\b|at\b|per\b|@|(?:a|an|each|every)\s+(?:day|week|month|year|hour|unit|share|item|customer|student|person)\b)/i;
const OP_BEFORE = /(?:[×*÷/+]|\bx|\btimes|\bby|\bminus|\bplus|\bless|\bat|\bper|\bfor|@)\s*[$€£]?\s*$/i; // ("3,200 earned minus 9,750", W2 round 7)
/** A minus sign right before the number: subtraction ("9,750 - 3,200", "$54,000 − $6,000", "9,750−3,200") or the
 *  number's own sign ("-6,550", "-$6,550", "−6,550", "gives -$6,550", "is - 6,550", "= -6,550"). W2 round 7: the
 *  sign is the number's own at the start of the line or after "is", "gives", "equals", "=" (spaced or not), and when
 *  it sits right against the figure after a word ("expenses -6,550"). After another figure it is subtraction, as
 *  before. (pure) */
function minusIsOp(before: string): boolean {
  const m = before.match(/(\S*)(\s*)([-−])(\s*)[$€£]?\s*$/);
  if (!m) return false;
  const prev = m[1].toLowerCase();
  if (!prev || /^(?:is|was|gives|gave|give|equals|equal|be|of|to|:|=|≈|→|->|=>|\()$/.test(prev) || /[=:(≈→]$/.test(prev)) return false;
  if (m[4]) return true; // ("9,750 - 3,200": a sign with space after it, after a figure or a word, is an operator)
  // attached to the figure: after another figure it is still an operator ("9,750−3,200", "9,750 -3,200", as before;
  // a "-" with no space on either side never was one: "Dec 29-31"); after a word it is the figure's own sign
  if (!/[\d)]$/.test(prev)) return false;
  return m[3] === "−" || !!m[2];
}
/** Is the number at [at, end) of `s` only working ("3 days × $950", "at $950", "for 3 days")? (pure) */
function isWorking(s: string, n: Num): boolean {
  const before = s.slice(0, n.at ?? 0);
  return OP_AFTER.test(s.slice(n.end ?? 0)) || OP_BEFORE.test(before) || minusIsOp(before);
}
const pctOf = (s: string, n: Num): Fin => ({ ...n, pct: /^\s*(?:%|percent\b|per cent\b)/i.test(s.slice(n.end ?? 0)) });
/** A count after a number ("3 days", "12 months", "18,000 units"): in a prose answer, working rather than the final
 *  where another figure will do (W2 round 7). */
const COUNT_AFTER = /^\s*(?:days?|weeks?|months?|years?|hours?|minutes?|seconds?|units?|items?|times|people|persons?|students?|customers?|employees?|shares?|campuses|nights?|periods?|quarters?)\b/i;
/** A date: a month's name right before the number ("Dec 31", "December 31"). */
const DATE_BEFORE = /\b(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\.?\s*$/i;
/** The final value of an answer with no cut (W2 round 6): the answer's own figure when it leads with it ("$2,850,
 *  which is 3 days at $950", "$2,850 for 3 days", "2,850 dollars, 3 days times 950"); else the last number outside
 *  parentheses that is not working and, when the problem is known, not printed in it; else the last number outside
 *  parentheses, else the last number. (pure) */
function statedValue(s: string, printed: Set<number> | null, strict = false): Fin | null {
  const outside = s.replace(/\([^()]*\)/g, (m) => " ".repeat(m.length));
  const nums = valuesIn(outside);
  const fresh = (n: Num) => !printed || !printed.has(n.value);
  if (nums.length && /^\s*(?:about|approximately|approx\.?|roughly|around|~|≈)?\s*[-−]?\s*[$€£]?\s*\d/i.test(outside) && !isWorking(outside, nums[0]) && fresh(nums[0])) return pctOf(outside, nums[0]);
  const stated = nums.filter((n) => !isWorking(outside, n));
  // (W2 round 7: a count or a date, "3 days", "Dec 31", is passed over where another fresh figure will do; and a
  // figure that only "for" made working, "Wages Payable for $2,850" (a money one first), is taken before a count or a
  // date)
  const countOrDate = (n: Num) => COUNT_AFTER.test(outside.slice(n.end ?? 0)) || DATE_BEFORE.test(outside.slice(0, n.at ?? 0)) || /^(?:st|nd|rd|th)\b/i.test(outside.slice(n.end ?? 0));
  const money = (n: Num) => /[$€£]\s*$/.test(outside.slice(0, n.at ?? 0)) || /^\s*(?:dollars?|usd|euros?|pounds?)\b/i.test(outside.slice(n.end ?? 0)) || n.scale > 1;
  const onlyFor = (n: Num) => !OP_AFTER.test(outside.slice(n.end ?? 0)) && !minusIsOp(outside.slice(0, n.at ?? 0)) && !OP_BEFORE.test(outside.slice(0, n.at ?? 0).replace(/\bfor(\s*[$€£]?\s*)$/i, "$1"));
  const pick = stated.filter((n) => fresh(n) && !countOrDate(n)).pop() ?? nums.filter((n) => fresh(n) && money(n) && !countOrDate(n) && onlyFor(n)).pop() ?? nums.filter((n) => fresh(n) && !countOrDate(n) && onlyFor(n)).pop() ?? stated.filter(fresh).pop() ?? stated.pop() ?? (strict ? undefined : nums[nums.length - 1]);
  if (pick) return pctOf(outside, pick);
  if (strict) return null; // (a piece of a list that is all working, "3 days x $950", gives no final)
  const all = valuesIn(s);
  return all.length ? pctOf(s, all[all.length - 1]) : null;
}
/** The part's final values, each with the scale it was written in (W2 rounds 4 to 6). With a cut ("=", "≈", an arrow
 *  "→" / "->" / "=>", a colon, or the ")" that closes working in parentheses): the first stated number after the last
 *  cut ("3 days × $950 → $2,850", "(3 days × $950) $2,850", "Wages (3 days × $950): $2,850", "... = 600 s = 10
 *  minutes" -> 10). A cut inside parentheses after a stated value ("12,000 units (= $600,000 in sales)") gives both.
 *  With no cut: statedValue. `problem` (when known): its printed numbers are passed over where another one will do. (pure) */
function finalsOf(answer: string, problem?: string, strict = false): Fin[] {
  // (W2 round 7: a list of values, "$4,500 depreciation; $2,850 wages", or one value in two forms, "0.4, or 40%":
  // each piece's final is a final, outside parentheses)
  const pieces = splitFinals(answer);
  if (pieces.length > 1) {
    const out: Fin[] = [];
    for (const p of pieces) for (const f of finalsOf(p, problem, true)) if (!out.some((o) => o.value === f.value && o.pct === f.pct)) out.push(f);
    if (out.length) return out;
  }
  const a = noThousands(answer);
  const printed = problem === undefined ? null : new Set([...numbersIn(problem), ...valuesIn(problem).map((x) => x.value)]);
  const cuts = [...a.matchAll(/=>|->|⇒|→|=|≈|:(?=\s)|\)/g)].map((m) => ({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length })).sort((x, y) => y.end - x.end);
  for (const c of cuts) {
    const after = valuesIn(a.slice(c.end)).map((n) => ({ ...n, at: (n.at ?? 0) + c.end, end: (n.end ?? 0) + c.end }));
    if (!after.length) continue;
    // (the first number after the cut that is not working: in "Wages: 3 days × $950" no number is a final)
    const first = after.find((n) => !isWorking(a, n));
    if (!first) continue;
    const out: Fin[] = [pctOf(a, first)];
    // a cut inside parentheses, after a value stated with no working ("12,000 units (= $600,000 in sales)"): that
    // value is a final too
    const depth = (a.slice(0, c.at).match(/\(/g) ?? []).length - (a.slice(0, c.at).match(/\)/g) ?? []).length;
    if (a[c.at] !== ")" && depth > 0) {
      const pre = a.slice(0, a.lastIndexOf("(", c.at));
      if (valuesIn(pre).length && !/[×*÷/+−=→≈]|\bx\b|\s-\s|\btimes\b|\bat\b|\bper\b/i.test(pre)) {
        const v = statedValue(pre, printed);
        if (v && v.value !== first.value) out.unshift(v);
      }
    }
    return out;
  }
  const v = statedValue(a, printed, strict);
  return v ? [v] : [];
}
/** An answer cut into its listed values: at a ";" or at ", or" / " or" / " and" right before a figure, never inside
 *  parentheses. One piece when there is no such cut. (pure) */
function splitFinals(answer: string): string[] {
  const a = String(answer ?? "");
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < a.length; i++) {
    const ch = a[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth) continue;
    if (ch === ";") {
      out.push(a.slice(from, i));
      from = i + 1;
      continue;
    }
    // (W2 round 8: "and" too, "$4,500 and $2,850": each value is a final)
    const m = /^,?\s+(?:or|and)\s+(?=[-−]?\s*[$€£]?\s*\d)/i.exec(a.slice(i));
    if (m && (ch === "," || /\s/.test(ch)) && /\d[%A-Za-z]*\s*$/.test(a.slice(from, i))) {
      out.push(a.slice(from, i));
      from = i + m[0].length;
      i = from - 1;
    }
  }
  out.push(a.slice(from));
  return out.map((x) => x.trim()).filter((x) => /\d/.test(x));
}
/** The part's final value (the first of finalsOf). (pure) */
function finalOf(answer: string): Num | null {
  return finalsOf(answer)[0] ?? null;
}
/** The part's final value as a plain number ("$130.2M" -> 130200000). null = no number. (pure) */
export function finalValue(answer: string): number | null {
  const f = finalOf(answer);
  return f && Number.isFinite(f.value) ? f.value : null;
}
const W_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const W_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** A whole number in words ("six hundred seventy" for 670), up to the billions. (pure) */
function intWords(n: number): string {
  if (n < 20) return W_ONES[n];
  if (n < 100) return `${W_TENS[Math.floor(n / 10)]}${n % 10 ? ` ${W_ONES[n % 10]}` : ""}`;
  if (n < 1000) return `${W_ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${intWords(n % 100)}` : ""}`;
  for (const [size, name] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]] as const) {
    if (n >= size) return `${intWords(Math.floor(n / size))} ${name}${n % size ? ` ${intWords(n % size)}` : ""}`;
  }
  return String(n);
}
/** The value in words, as it may be said ("twenty four point one eight"). "" when it can't be said that way. */
function valueWords(v: number): string {
  if (!Number.isFinite(v) || v < 0 || v >= 1e12) return "";
  const [i, d] = String(v).split(".");
  const whole = intWords(Number(i));
  return d ? `${whole} point ${d.split("").map((c) => W_ONES[Number(c)]).join(" ")}` : whole;
}
/** The rounded forms of a value that still give it away (24.2 and 24 for 24.18; a small value is not rounded to a
 *  whole number, which would be any count in the working). (pure) */
function roundedForms(v: number): number[] {
  const dec = (String(v).split(".")[1] ?? "").length;
  const out = new Set<number>([v]);
  for (let d = dec - 1; d >= 0; d--) {
    if (d === 0 && Math.abs(v) < 10) continue;
    out.add(Number(v.toFixed(d)));
  }
  return [...out];
}
const wordsOf = (s: string) => ` ${String(s ?? "").toLowerCase().replace(/-/g, " ").replace(/[^a-z ]+/g, " ").replace(/\band\b/g, " ").replace(/\s+/g, " ").trim()} `;
const SCALE_NAME: [number, string][] = [
  [1e3, "thousand"],
  [1e6, "million"],
  [1e9, "billion"],
];
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A choice or word answer (W2 round 5): "B", "(B) SAM", "B. SAM", "SAM", "WHERE". The letter (a capital), and the
 *  word(s) after it or the short word answer itself. null = not one. (pure) */
function choiceOf(answer: string): { letter: string; words: string } | null {
  const a = String(answer ?? "").trim().replace(/[.!]+$/, "");
  if (!a || /\d/.test(a)) return null;
  const m = a.match(/^(?:(?:the\s+)?(?:answer|option|choice|letter)\s*(?:is|:)?\s*)?\(?([A-Ha-h])\)?(?:(?:[.):]\s*|\s+)([A-Za-z][\w' -]{0,40}))?$/i);
  if (m && (m[1] === m[1].toUpperCase() || /^\(?[a-h]\)/i.test(a))) return { letter: m[1].toUpperCase(), words: String(m[2] ?? "").trim() };
  return a.split(/\s+/).length <= 3 ? { letter: "", words: a } : null;
}
/** Does the line state this choice as the answer ("(answer: B)", "So the answer is B.", "the answer is SAM",
 *  "it's B.", W2 round 5; "The correct choice is B.", "B is right.", "(B) is the one.", "B. SAM", "That's SAM, the
 *  serviceable part.", "The right one is SAM.", W2 round 6)? A "Part B" heading or "option B" in the working is not
 *  that. A choice letter counts only as a capital ("the answer is a bit off" is not A, "I would start" is not the
 *  answer I); an answer word in any case. (pure) */
function statesChoice(line: string, c: { letter: string; words: string }): boolean {
  const LEADS = [
    String.raw`\banswer\s*(?:is|:|=|would be|will be|should be)\s*`,
    String.raw`\b(?:pick|choose|select|circle)\s+`,
    String.raw`\b(?:correct|right|best|true)\s+(?:choice|option|letter|one|pick|answer)\s*(?:is|:|=|would be|will be|should be)\s+`,
    String.raw`(?:^|[.!?;]\s+)(?:so,?\s+)?(?:it'?s|it is|that'?s|that is)\s+`,
    // (W2 round 7: "Go with B.", "It has to be B.", "→ B")
    String.raw`\bgo(?:ing)?\s+with\s+`,
    String.raw`\b(?:has|have|had|got|needs?)\s+to\s+be\s+`,
    String.raw`(?:→|->|=>|⇒)\s*`,
  ];
  // after the choice: it said to be the answer ("B is right", "(B) is the one", "SAM is correct")
  const AFTER = String.raw`(?:\s+(?:is|'s|would be|will be)\s+(?:the\s+)?(?:right|correct|answer|one|right one|correct one|right answer|correct answer|best one|best answer|best choice|right choice|correct choice)\b|\s+it\s+is\b)`; // ("B it is", W2 round 7)
  // not a heading or a step of the working ("Part B is the one we do next")
  const NOT_AFTER = String.raw`(?<!\b(?:part|step|option|row|column|case|section|table|figure|exhibit|plan|campus|type)\s)`;
  const forms: [string, string][] = [];
  if (c.letter) forms.push([String.raw`\(?(${c.letter})\)?`, c.letter]);
  if (c.words) forms.push([`(${escRe(c.words)})`, ""]);
  for (const [body, mustBe] of forms) {
    for (const lead of LEADS) {
      // ("That's SAM, the serviceable part": the choice and then a comma or the sentence's end)
      const tail = lead.startsWith("(?:^") ? String.raw`\s*(?=$|[.!?;,:]|\s[-—–])` : "";
      const re = new RegExp(`${lead}${body}(?![A-Za-z0-9])${tail}`, "gi");
      for (const m of line.matchAll(re)) if (!mustBe || m[1] === mustBe) return true;
    }
    const after = new RegExp(`(?:^|[^A-Za-z0-9])${NOT_AFTER}${body}(?![A-Za-z0-9])${AFTER}`, "gi");
    for (const m of line.matchAll(after)) if (!mustBe || m[1] === mustBe) return true;
  }
  // the letter as an option line with its words ("B. SAM", "(B) SAM"): the whole line, and no other option in it
  if (c.letter) {
    // ("B, the serviceable market.": the letter starts the line, then a comma and the option's name. W2 round 7)
    if (new RegExp(String.raw`^\(?${c.letter}\)?,\s+(?:the|a|an)\s+[A-Za-z]`).test(line.trim())) return true;
    const m = line.trim().match(new RegExp(String.raw`^\(?(${c.letter})[.)]\s+(\S.{0,40})$`));
    if (m && !/(?:^|\s)\(?[A-H][.)]\s/.test(m[2])) return true;
  }
  return false;
}
/** Does a line show this final value ("$2,850", "2,850 dollars", "two thousand eight hundred fifty", "$130.2M",
 *  "about 11.7 million", and for a percent its decimal form, "0.4" for 40%)? null = the value is printed in the
 *  problem, so it hides nothing. (pure) */
function showsValue(f: Fin, printed: Set<number>): ((line: string) => boolean) | null {
  const v = f.value;
  if (printed.has(v)) return null;
  const forms = roundedForms(v).filter((n) => !printed.has(n));
  // (a percent in its decimal form: "40%" as "0.40" or "0.4", W2 round 6)
  if (f.pct && !printed.has(exact(v / 100))) forms.push(...roundedForms(exact(v / 100)).filter((n) => n !== 0 && !printed.has(n)));
  // the value in a scale ("about 11.7 million" for 11,718,000): its rounded forms in that scale, matched only against
  // a number written with that scale, so a plain "2,900" in the working never stands for 2,850
  const scaled = new Map<number, Set<number>>();
  const said = [valueWords(v)];
  for (const [sc, name] of SCALE_NAME) {
    if (v < sc) continue;
    const ms = roundedForms(exact(v / sc)).filter((m) => !printed.has(exact(m * sc)));
    scaled.set(sc, new Set(ms));
    if (sc >= 1e6) for (const m of ms) said.push(`${valueWords(m)} ${name}`);
  }
  // the answer's own number as written ("130.2" of "$130.2M"), when the answer gave it a scale
  const bare = f.scale > 1 && !printed.has(f.raw) ? f.raw : null;
  // a more exact form of a final the answer rounded ("0.5603" for "$0.56"): only for a final with decimals
  const dv = (String(v).split(".")[1] ?? "").length;
  const finer = (n: Num) => dv > 0 && n.scale === 1 && (String(n.raw).split(".")[1] ?? "").length > dv && Number(n.raw.toFixed(dv)) === v && !printed.has(n.raw);
  return (line: string) => {
    for (const n of valuesIn(line)) {
      if (forms.includes(n.value) || finer(n)) return true;
      if (n.scale > 1 && scaled.get(n.scale)?.has(n.raw)) return true;
      if (n.scale === 1 && bare !== null && n.raw === bare) return true;
    }
    const w = wordsOf(line);
    return said.some((x) => x && w.includes(` ${x} `));
  };
}
/** The steps with every step that shows one of the part's FINAL values left out (W2 rounds 4 to 6): the value
 *  itself, its rounded forms, its words, the same value in another scale ("$130.2M", "130.2 million",
 *  "$130,200,000"; "about $11.7 million" for $11,718,000), and a percent's decimal form. A prose answer's own figure
 *  is its final value ("$2,850, which is 3 days at $950"), and a cut inside parentheses gives two ("12,000 units (=
 *  $600,000 in sales)"). A choice or word answer stated as the answer ("(answer: B)", "B is right") goes too. The
 *  working (other numbers in the answer, "Part B", "36,000 Mb") always stays, and a final value printed in the
 *  problem hides nothing. (pure) */
export function hideAnswer<S extends { say: string; write: string }>(steps: S[], answer: string, problem: string): S[] {
  const finals = finalsOf(answer, problem);
  const choice = finals.length ? null : choiceOf(answer);
  if (!finals.length) return choice ? steps.filter((s) => !statesChoice(s.say, choice) && !statesChoice(s.write, choice)) : steps;
  const printed = new Set([...numbersIn(problem), ...valuesIn(problem).map((x) => x.value)]);
  const shows = finals.map((f) => showsValue(f, printed)).filter((x): x is (line: string) => boolean => !!x);
  if (!shows.length) return steps;
  return steps.filter((s) => {
    const line = `${s.say} ${s.write}`;
    return !shows.some((hit) => hit(line));
  });
}

export async function teachFromScreen(
  jpegBase64: string,
  size: { width: number; height: number },
  mode: Mode,
  request: string,
  hints: { pointer?: { x: number; y: number }; focus?: { x: number; y: number; width: number; height: number }; area?: boolean; again?: Again } = {}
): Promise<ApiOk<TeachResult> | ApiErr> {
  const system = `${persona()}
You are looking at a screenshot of the student's screen. Ignore Milo himself, menus, docks and browser chrome.
Never say you can't type, click or fill things in: Milo can. This view explains one problem; if they want a whole worksheet typed in, Milo does that separately.
This lesson is ONE problem. If they asked for several (a range, "each one", "one by one"), do the FIRST one they asked for, and never promise to go on, to wait, or to "say continue": Milo's app runs the set and moves to the next one itself.
Choosing the target question, in priority order:
1. If a FOCUS box is given, use the question in that box.
2. If the student names one (a number like "4" or "number four", a letter, a topic, words from it, "the last one", "the one at the bottom"), pick exactly that one.
3. If they say "this", "this one", "here" or "that one" and a POINTER location is given, pick the question under or nearest the pointer.
4. If the student picked an AREA (everything outside it is dimmed) and it holds several questions, pick the FIRST one in the order printed on the page (the lowest number, or the top one), even if a later one is marked wrong or looks more interesting. They'll go through the rest in order.
5. Otherwise pick the most prominent unanswered question.
Spoken numbers may arrive as words ("number three"); match them to the numbers printed on the page.
${MODE_RULES[mode]}
${PARTS_RULES}
Keep "say" lines short and natural for text-to-speech (no LaTeX, no symbols, say numbers in words if needed).
If there is nothing to help with, set found=false and use intro to say so playfully.`;

  const r = await callTool<TeachResult>({
    what: "screen",
    max_tokens: 4000,
    system,
    tools: [TEACH_TOOL],
    tool_choice: { type: "auto" },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
          {
            type: "text",
            text:
              `The screenshot is ${size.width}x${size.height} pixels.\n` +
              (hints.focus
                ? `FOCUS box (keep helping with this same question): x=${Math.round(hints.focus.x)}, y=${Math.round(hints.focus.y)}, width=${Math.round(hints.focus.width)}, height=${Math.round(hints.focus.height)}.\n`
                : "") +
              (hints.area ? "The student picked an AREA of the screen (everything outside it is dimmed). Work only inside it, and list every question in it.\n" : "") +
              (hints.pointer ? `POINTER (student's mouse) is at x=${Math.round(hints.pointer.x)}, y=${Math.round(hints.pointer.y)}.\n` : "") +
              (request?.trim() ? `Student says: "${request.trim()}"` : 'Student says: "Milo, help me with this."') +
              (hints.again ? `\n${reexplainPrompt(hints.again)}` : ""),
          },
        ],
      },
    ],
  }, TEACH_TOOL.name);
  if (!r.ok) return r;
  const out = r.data;
  out.steps = Array.isArray(out.steps) ? out.steps : [];
  // Milo's app runs sets of problems itself: never a lesson that promises to wait for "continue"
  out.intro = noSetTalk(out.intro ?? "");
  out.summary = noSetTalk(out.summary ?? "");
  out.target = out.target ?? null;
  return { ok: true, data: out };
}

// ---- the fast look (src/main/lookFast.ts): find the problem first, stream the lesson at the same time ----------

const LOCATE_PROBLEM_TOOL = {
  name: "locate_problem",
  description: "Find the one problem the student means on their screen, and its printed parts. No lesson.",
  input_schema: {
    type: "object",
    properties: {
      found: { type: "boolean", description: "True if the problem they mean is on screen." },
      target_label: { type: "string", description: "The problem's number or letter as printed ('37', 'Q5'), or empty if it has none." },
      target: {
        type: "object",
        description: "Pixel box of that whole problem block (its card/box if it has one), x,y = top-left.",
        properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
        required: ["x", "y", "width", "height"],
      },
      problem_text: { type: "string", description: "The problem's text exactly as printed, part labels included. Up to 120 words." },
      parts: {
        type: "array",
        description: "ONLY sub-parts PRINTED with their own labels, like (a), (b), (c), in printed order. Empty when none are printed. Never invent parts.",
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "Just the letter or numeral as printed: 'a'." },
            starts: { type: "string", description: "The first few words printed right after the label." },
            x: { type: "number" },
            y: { type: "number" },
            width: { type: "number" },
            height: { type: "number" },
          },
          required: ["label", "starts", "x", "y", "width", "height"],
        },
      },
    },
    required: ["found", "target_label", "target", "problem_text", "parts"],
  },
};
export type ProblemFound = { found: boolean; target_label?: string; target?: { x: number; y: number; width: number; height: number } | null; problem_text?: string; parts?: TeachPart[] };

/** The small fast call: where the problem is and its printed parts (pixels of the screenshot). No lesson text. */
export async function locateProblem(
  jpegBase64: string,
  size: { width: number; height: number },
  request: string,
  hints: { pointer?: { x: number; y: number } } = {}
): Promise<ApiOk<ProblemFound> | ApiErr> {
  return callTool<ProblemFound>(
    {
      what: "screen",
      model: models.fast(),
      max_tokens: 900,
      system: `You find homework problems on a student's screen. Ignore Milo (a small animated character), menus, docks and browser chrome.
Pick the problem they mean: a number they say ("37", "number four"; spoken numbers may be words) or words from it; "this one" = the problem under or nearest the POINTER if given; else the most prominent unanswered problem.
Return its pixel box, its printed label, its text, and its parts ONLY if sub-parts are printed with their own labels like (a), (b), (c). Each part's box covers just that part's own lines. Never invent parts.`,
      tools: [LOCATE_PROBLEM_TOOL],
      tool_choice: { type: "tool", name: LOCATE_PROBLEM_TOOL.name },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            {
              type: "text",
              text:
                `The screenshot is ${size.width}x${size.height} pixels.\n` +
                (hints.pointer ? `POINTER (student's mouse) is at x=${Math.round(hints.pointer.x)}, y=${Math.round(hints.pointer.y)}.\n` : "") +
                `Student says: "${String(request ?? "").trim().slice(0, 300) || "help me with this"}"`,
            },
          ],
        },
      ],
    },
    LOCATE_PROBLEM_TOOL.name
  );
}

/** The lesson tool with its fields in speaking order (the problem's label and box first, then its printed parts
 *  with their boxes, then the lines), so the stream hands over part A's lines while the rest is still being
 *  written. The parts come BEFORE the lines: the box moves to each letter as he speaks it, so their boxes must be
 *  known first (Dec 7: with the lines first and a locate call that found no parts, a 5-part problem was one box). Milo already named the problem out
 *  loud, so there is no intro to wait for. */
export const STREAM_TEACH_TOOL = (() => {
  const p = TEACH_TOOL.input_schema.properties;
  const { found, target_label, target, topic, steps, parts, problem_text, answer, check_question, summary, others } = p;
  return {
    ...TEACH_TOOL,
    input_schema: {
      ...TEACH_TOOL.input_schema,
      properties: { found, target_label, target, topic, parts, steps, problem_text, answer, check_question, summary, others, intro: { type: "string", description: "Leave empty: Milo already said which problem it is." } },
      required: ["found", "target_label", "topic", "steps", "answer", "check_question", "summary"],
    },
  };
})();

/** DO mode keeps the lines first: a part's "answer" lives in "parts", and an answer written before the work is
 *  worked out is how wrong answers happen. (Its parts then come from the locate call, as before.) */
export const STREAM_DO_TOOL = (() => {
  const { found, target_label, target, topic, parts, steps, ...rest } = STREAM_TEACH_TOOL.input_schema.properties;
  return { ...STREAM_TEACH_TOOL, input_schema: { ...STREAM_TEACH_TOOL.input_schema, properties: { found, target_label, target, topic, steps, parts, ...rest } } };
})();

/** Snap and Solve: the picture IS the box they drew, so there is no place to find. The other questions in it come before the
 *  lines: with several in there, he asks how to go through them before a line is shown. */
export const STREAM_SNAP_TOOL = (() => {
  const { target: _t, intro: _i, others, found, target_label, topic, parts, steps, ...rest } = STREAM_TEACH_TOOL.input_schema.properties;
  const other = { ...others, description: "Every OTHER separate question in the picture (not the sub-parts of the first one), in printed order. An empty list when there is only one." };
  return { ...STREAM_TEACH_TOOL, input_schema: { ...STREAM_TEACH_TOOL.input_schema, properties: { found, target_label, topic, others: other, steps, parts, ...rest }, required: ["found", "target_label", "topic", "others", "steps", "answer", "check_question", "summary"] } };
})();

/** The lesson, streamed: onPartial gets the tool input's JSON as it grows (lookFast.StepReader reads it). */
export async function streamLesson(
  jpegBase64: string,
  size: { width: number; height: number },
  mode: Mode,
  request: string,
  hints: { pointer?: { x: number; y: number }; focus?: { x: number; y: number; width: number; height: number }; snap?: boolean },
  onPartial: (json: string) => void,
  signal?: AbortSignal,
  stream: typeof streamTool = streamTool
): Promise<ApiOk<TeachResult> | ApiErr> {
  const tool = hints.snap ? STREAM_SNAP_TOOL : mode === "do" ? STREAM_DO_TOOL : STREAM_TEACH_TOOL;
  const system = `${persona()}
${hints.snap ? "You are looking at the piece of their screen the student just drew a box around. All of the problem you get is in it." : "You are looking at a screenshot of the student's screen. Ignore Milo himself, menus, docks and browser chrome."}
Never say you can't type, click or fill things in: Milo can. This view explains ONE problem: if they asked for several, do the FIRST one, and never promise to go on or wait.
${hints.snap ? "The target question: the FIRST one in the picture, in printed order. If the picture cuts off something the answer needs, say so in the first step, never guess it." : `Choosing the target question: a FOCUS box if given; else the one they name (a number like "4" or "number four", a letter, a topic); "this one" = under or nearest the POINTER; else the most prominent unanswered question.`}
${MODE_RULES[mode]}
${PARTS_RULES}
${hints.snap ? `Write the fields in this order: found, target_label, topic, others, then the steps one by one in speaking order (part a's steps first), then the rest.` : mode === "do" ? `Write the fields in this order: found, target_label, target, topic, then the steps one by one in speaking order (part a's steps first), then the rest.` : `Write the fields in this order: found, target_label, target, topic, then "parts" (every printed part with its box; an empty list if the problem has none), then the steps one by one in speaking order (part a's steps first), then the rest.`} Milo already said which problem it is: leave "intro" empty and start right in on the first step.
Keep "say" lines short and natural for text-to-speech (no LaTeX, no symbols, say numbers in words if needed).
If there is nothing to help with, set found=false.`;
  const r = await stream<TeachResult>(
    {
      what: "screen",
      max_tokens: 4000,
      ...(hints.snap ? { pace: "quick" } : {}),
      system,
      tools: [tool],
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            {
              type: "text",
              text:
                `The screenshot is ${size.width}x${size.height} pixels.\n` +
                (hints.focus ? `FOCUS box: x=${Math.round(hints.focus.x)}, y=${Math.round(hints.focus.y)}, width=${Math.round(hints.focus.width)}, height=${Math.round(hints.focus.height)}.\n` : "") +
                (hints.pointer ? `POINTER (student's mouse) is at x=${Math.round(hints.pointer.x)}, y=${Math.round(hints.pointer.y)}.\n` : "") +
                `Student says: "${String(request ?? "").trim() || "Milo, help me with this."}"`,
            },
          ],
        },
      ],
    },
    tool.name,
    onPartial,
    signal,
    { eager: true }
  );
  if (!r.ok) return r;
  const out = unwrapJsonFields(r.data ?? ({} as TeachResult), tool.input_schema);
  out.steps = (Array.isArray(out.steps) ? out.steps : []).filter((s) => s && typeof s.say === "string" && s.say.trim());
  out.intro = noSetTalk(out.intro ?? "");
  out.summary = noSetTalk(out.summary ?? "");
  out.target = out.target ?? null;
  out.found = out.found !== false;
  if (out.found && !out.steps.length) return { ok: false, text: "the lesson came back empty" };
  return { ok: true, data: out };
}

export async function checkAnswer(lesson: TeachResult, studentAnswer: string): Promise<ApiOk<CheckResult> | ApiErr> {
  return callTool<CheckResult>({
    what: "homework",
    model: models.fast(), // grading against a known answer is quick work
    max_tokens: 1000,
    system: `${persona()}\nYou are checking a student's answer to your own lesson. Accept equivalent forms and reasonable rounding. What was heard may not be an answer at all (talk to someone in the room, a name, a filler): then set not_an_answer to true, correct to false, and leave feedback empty.`,
    tools: [CHECK_TOOL],
    tool_choice: { type: "auto" },
    messages: [
      {
        role: "user",
        content: `Lesson topic: ${lesson.topic}
Steps: ${lesson.steps.map((s, i) => `${i + 1}. ${s.write}`).join(" | ")}
Question asked: ${lesson.check_question}
Correct answer: ${lesson.answer}
Student answered: ${studentAnswer}`,
      },
    ],
  }, CHECK_TOOL.name).then((r) => (r.ok ? { ok: true as const, data: { ...r.data, correct: r.data?.correct === true, not_an_answer: r.data?.not_an_answer === true } } : r));
}

export async function makePractice(lesson: TeachResult): Promise<ApiOk<Practice> | ApiErr> {
  return callTool<Practice>({
    what: "homework",
    max_tokens: 2000,
    system: `${persona()}\nWrite exactly 3 practice problems that use the same method, slightly varied, increasing difficulty.`,
    tools: [PRACTICE_TOOL],
    tool_choice: { type: "auto" },
    messages: [
      {
        role: "user",
        content: `Topic: ${lesson.topic}\nWorked steps: ${lesson.steps.map((s) => s.write).join(" | ")}\nAnswer: ${lesson.answer}`,
      },
    ],
  }, PRACTICE_TOOL.name);
}

// Lock-on: given a sharp crop around Milo's first guess, find the exact edges of the question.
export async function locateInCrop(
  jpegBase64: string,
  size: { width: number; height: number },
  topic: string
): Promise<ApiOk<{ found: boolean; x: number; y: number; width: number; height: number }> | ApiErr> {
  return callTool(
    {
      what: "screen",
      ...(saves("BOX_SMALL") ? { model: models.fast() } : {}), // (as locateProblem, which finds the problem in the first place)
      max_tokens: 800,
      system:
        "You find exact pixel bounding boxes in screenshots. If the question sits inside a visible card, box, or bordered area, return that container's exact edges. Otherwise return a tight box around the question text and its answer blank.",
      tools: [LOCATE_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            {
              type: "text",
              text: `This image is ${size.width}x${size.height} pixels, cropped from a student's screen. Find the homework question about: "${topic}". Return its exact bounding box in pixels of this image.`,
            },
          ],
        },
      ],
    },
    LOCATE_TOOL.name
  );
}

// ---------------------------------------------------------------------------
// Computer control: pick the next single action from a fresh screenshot.

export type Action = {
  action: "open_app" | "open_url" | "click" | "double_click" | "type" | "key" | "scroll" | "wait" | "ask" | "done";
  x?: number;
  y?: number;
  /** the words on what is clicked */
  target?: string;
  text?: string;
  keys?: string;
  app?: string;
  url?: string;
  direction?: "up" | "down";
  note?: string;
  say: string;
};

const STEP_PROPS = {
  action: {
    type: "string",
    enum: ["open_app", "open_url", "click", "double_click", "type", "key", "scroll", "wait", "ask", "done"],
  },
  x: { type: "number", description: "For click/double_click: pixel x in the screenshot." },
  y: { type: "number", description: "For click/double_click: pixel y in the screenshot." },
  text: {
    type: "string",
    description: "For type: the exact text to type. For ask: a short question for the student. For done: what you did in 8 words or fewer, e.g. 'Done. Story's pasted in ChatGPT.' If the request was to read, find, check or report something, put the answer itself instead: full sentences, up to 60 words.",
  },
  note: {
    type: "string",
    description: "Facts on THIS screen that the request needs, copied down before you scroll or leave (names, numbers, dates, what it says; under 60 words). You only ever see one screen at a time, so anything not noted is forgotten.",
  },
  keys: { type: "string", description: 'For key: a combo like "cmd+a", "cmd+c", "cmd+v", "cmd+t", "cmd+w", "enter", "tab", "escape", "cmd+l".' },
  app: { type: "string", description: 'For open_app: exact macOS app name, e.g. "Claude", "Google Chrome", "Notes", "Safari".' },
  url: { type: "string", description: "For open_url: a full https:// URL." },
  direction: { type: "string", enum: ["up", "down"], description: "For scroll." },
  target: { type: "string", description: "For click/double_click: the exact words written on the thing you click ('Next', 'Submit quiz'). Empty when it has none." },
  say: { type: "string", description: "Tiny status shown while doing it, 2-5 words: 'Opening Notes', 'Pasting it'." },
};

const ACT_TOOL = {
  name: "computer_actions",
  description: "The next steps to do on the student's Mac, in order.",
  input_schema: {
    type: "object",
    properties: {
      steps: {
        type: "array",
        minItems: 1,
        maxItems: 10,
        items: { type: "object", properties: STEP_PROPS, required: ["action", "say"] },
        description:
          "Do as many steps as you can from THIS screenshot without needing to look again (e.g. click the box, type, press enter). End the list right after any step that changes the screen a lot (opening an app or site, a click that opens a new page or menu): you'll get a fresh screenshot then. Put done (or ask) last only when the request will be finished by these steps.",
      },
    },
    required: ["steps"],
  },
};

export async function nextActions(
  jpegBase64: string,
  size: { width: number; height: number },
  task: string,
  history: string[]
): Promise<ApiOk<Action[]> | ApiErr> {
  const system = `${persona()}
You are controlling the student's Mac to finish their request, fast. Each turn you get a fresh screenshot (Milo himself is hidden from it) and a log of what you've already done. Plan the next steps you can do from this screenshot in one go.

How to work:
- Coordinates are pixels in the screenshot. Aim for the center of the thing you click.
- To switch to or launch an app, use open_app with its exact name (e.g. "Claude", "Google Chrome", "Notes", "Microsoft Word").
- Prefer keyboard shortcuts, they're instant: cmd+t new tab, cmd+w close tab, cmd+l address bar, cmd+a select all, cmd+c copy, cmd+v paste, cmd+n new note/doc, cmd+z undo.
- Copying between places: select (cmd+a or drag), cmd+c, open/switch to the other place, click the box, cmd+v.
- To type into something, click the text field first (unless the log shows you just clicked it), then type. In Google Docs or any document: click inside the page where the text goes, then type.
- Clicking a text box often changes nothing visible: assume it worked. Never click the same spot twice in a row.
- If something in the log didn't work, try a different way.
- Do exactly what was asked, nothing extra. If asked to type something, don't press Enter or send it unless they asked (asking ChatGPT/Claude something DOES mean send it).
- NEVER send, submit, post, publish, buy, pay, delete, or change account settings without asking first: use "ask".
- A real quiz, test or exam is the student's alone: never open its attempt, answer it or fill it in. Stop with "done" and say they take that one and you can help them get ready. One the student said is practice or homework, or that their teacher allows AI on (the task says so), is fine to work on.
- Graded schoolwork (D2L, Canvas, any class site: assignments, quizzes, exams, problem sets) is NEVER turned in by you, even if the student said yes or asked you to: never click Submit, Turn in, Submit quiz, Finish attempt or Save and submit there. Stop with "done" and say it's ready for them to submit.
- Never type passwords or payment details. If a login is needed, use "ask".
${profileText()}
- Reading something: write a "note" on a step before you scroll on or leave. One screen at a time: scroll once, then look again.
- Finish with "done" and a summary of 8 words or fewer. If they asked to read, find, check or report something, the done text IS the answer: full sentences, up to 60 words, from your notes and the screen.`;

  const log = history.length ? history.map((h, i) => `${i + 1}. ${h}`).join("\n") : "(nothing yet)";
  const r = await callTool<{ steps: Action[] }>(
    {
      what: "screen",
      max_tokens: 1500,
      system,
      tools: [ACT_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            {
              type: "text",
              text: `Request: "${task}"\nScreenshot size: ${size.width}x${size.height} pixels.\nWhat you've done so far:\n${log}\n\nWhat are the next steps?`,
            },
          ],
        },
      ],
    },
    ACT_TOOL.name
  );
  if (!r.ok) return r;
  const steps = Array.isArray(r.data?.steps) ? r.data.steps.filter((s) => s && s.action) : [];
  // Some models answer with a single step object instead of a list.
  if (!steps.length && (r.data as unknown as Action)?.action) steps.push(r.data as unknown as Action);
  if (!steps.length) return { ok: false, text: "I got my wires crossed. Try again?" };
  return { ok: true, data: steps.slice(0, 10) };
}

// ---------------------------------------------------------------------------
// Router: decides what the student wants, knowing what's open on screen right now.
export type RouteKind =
  | "chat" | "look" | "task" | "research" | "move" | "close" | "open_result" | "screen_question" | "kit" | "in_app" | "kit_menu" | "hold" | "drop"
  | "sweep" | "build" | "quiz" | "brief" | "watch" | "checkwork" | "lockin" | "ask" | "edit_paper" | "cite" | "discussion" | "reading" | "undo" | "classes" | "lesson" | "aevos" | "lecture" | /** a file made in the chat in Aevos (maker.ts) */ "make";
/** What the student wants done INSIDE the homework lesson that is open (kind "lesson"). */
export const LESSON_ACTIONS = ["question", "next", "back", "part", "repeat", "explain_again", "do_it", "restart", "stop"] as const;
export type LessonAction = (typeof LESSON_ACTIONS)[number];
export type Route = { kind: RouteKind; choices?: { label: string; say: string }[]; minutes?: number; mode?: Mode; followUp?: boolean; where?: string; question?: string; on?: boolean; after?: string; app?: string; target?: string; request?: string; failed?: boolean; lesson_action?: LessonAction; part?: string; /** kind "aevos": where in Aevos, and the class or chat they named */ place?: AevosPlace; class_name?: string; chat?: string };
export type RouteCtx = {
  researchOpen?: boolean;
  researchTopic?: string;
  inLesson?: boolean;
  lessonTopic?: string;
  /** The lesson that is open, for the "lesson" kind: its problem's number, its printed parts, the part he is on,
   *  how he is helping (teach / help / do), and the line he said last. */
  lessonProblem?: string;
  lessonParts?: string;
  lessonPart?: string;
  lessonMode?: string;
  lessonSaid?: string;
  toolOpen?: string;
  kitOpen?: string;
  quizOpen?: boolean;
  /** They said the quiz they asked about is practice, or their teacher allows AI on it (testWord.ts). */
  testOk?: boolean;
  lockinOn?: boolean;
  lastCommand?: string;
  /** The new Home (Aevos) is on: the student's classes there. */
  aevos?: { classes: { name: string }[]; /** where they are in it */ at?: { place?: string; className?: string; screen?: { className?: string } | null }; /** the last thing he made there */ made?: { app?: string; title?: string } };
  /** What's in play in the conversation (convoState.routeLine): the item / class just talked about, the last list, what Milo just did. */
  convo?: string;
};

const ROUTE_TOOL = {
  name: "route",
  description: "Decide what Milo should do with what the student just said.",
  input_schema: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: ["chat", "look", "task", "research", "move", "close", "open_result", "screen_question", "kit", "in_app", "kit_menu", "hold", "drop", "sweep", "build", "quiz", "brief", "watch", "checkwork", "lockin", "ask", "edit_paper", "cite", "discussion", "reading", "undo", "classes", "lesson", "aevos", "lecture", "make"],
        description: [
          "make = ONLY when 'Right now' says Aevos is on: the student wants a finished FILE made in the chat, in any words: a paper, essay, article, report, resume, letter, speech, outline, handout, slides or a presentation, a poster or flyer, a spreadsheet, a code file ('I've got to present on mitosis Thursday, can you put something together', 'I need something to hand in about the Dust Bowl'). Set app to doc, slides, sheet or code, and request to what it is in one to three words ('lab report'). NOT make: changing one that is there (edit_paper), notes, flashcards, quizzes and drawings (kit), an email, a discussion post, homework on the screen.",
          "lecture = the student wants Milo to LISTEN to a class or lecture that is being spoken, now or in a moment, and take notes from it (his lecture listener): 'I need you to listen to my lecture', 'can you sit in on my econ class and write down what she says', 'record my professor'. on:false = the class is over or stop recording. NOT lecture: a reading, slides or a PDF about a lecture (reading), and a QUESTION about whether or how he can do it (chat).",
          "aevos = ONLY when 'Right now' says Aevos is on: the student wants Milo to go somewhere in AEVOS, their own home window (also called home base, home, home page, the app), and nothing else: open it, a class (Aevos keeps one page, or project, per class), a new chat, a past chat, their own open screen, or one of its pages. Set place, and class_name / chat if they named one. Several steps to one spot are ONE aevos with the last place: 'open up home page and go to criminal justice and open a chat' = place new_chat, class_name 'criminal justice', no after. 'and wait there for me' is part of it. Something else they also want goes in after ('go to my bio class and quiz me on chapter 3' = place class, after 'quiz me on chapter 3'). 'home page', 'my project', 'my class', 'the criminal justice chat' mean Aevos when a class of theirs or Aevos is named. NOT aevos: D2L, Brightspace, Canvas, Chrome, a website, ChatGPT or any other app, even with a class named (task or classes); grades, due dates or what a syllabus says (classes, brief); studying, quizzes, notes, homework in a class (kit, look, quiz). Changing something in Aevos (delete or rename a chat, invite or let in a friend, leave a room, send, change a setting) = aevos with place not_mine. NEVER task for Aevos's own window.",
          "lesson = ONLY when a homework lesson is OPEN (see 'Right now'), and what they said is about that lesson or its problem, in any words. Set lesson_action: question = they ask about the problem, a step, a word or why something is done ('why do we divide', 'wait, where did 1.96 come from', 'what's a point estimate') - Milo answers about the part he is on and the lesson stays open; next / back = move one part; part = go to a part they name (set part to its letter or number: 'take me to c', 'let's see the second one'); repeat = say it again; explain_again = they didn't get it and want it another way; do_it = they want him to just solve it or give the answer for the part or the problem ('do part b for me', 'just give me the answer', 'solve it'); restart = start this same problem over from the top ('teach me problem 38' when 38 IS the open lesson, 'start over'); stop = stop talking / be quiet / hold on. A lesson that is open is never left for something that is about it: prefer lesson over look, chat, in_app, kit and ask. NOT lesson: a DIFFERENT problem or page (look), closing the lesson (close), and anything that has nothing to do with it (research, task, move, classes...).",
          "in_app = ONLY when one of Milo's apps is open (see 'Right now'): the request is something to do INSIDE that open app. Sheet: change the data or chart ('make it a box plot', 'add a z-score column', 'sort by score', 'who's above average', 'more bins', 'make another example'). Study: answer the problem, next, hint, another one, harder, explain. Sketch: change the drawing/graph ('shade above 80', 'add labels'). Notes: add to / ask about / quiz on the open note. Planner: change the plan. NOT in_app: closing it, opening a different app, anything outside the app (Chrome, moving, research).",
          "research = a request for information about the world (people, events, news, weather, scores, prices, facts, 'look up', 'tell me about', 'do some research on') or for a report or sources on a topic ('research X and report back', 'find me 5 scholarly sources on X'), even if they say to use Chrome or a browser for it. Shown in Milo's own research tool.",
          "task = the student wants the computer operated: open an app, Chrome, a browser tab or a website, click, type or write something somewhere (Google Docs, ChatGPT, Notes...), navigate, download. If they name a website, it's a task. Wanting to find something out about a topic is research, even when they mention Chrome. EXCEPTION: reading something ALREADY open on their screen ('look at my screen', 'it has D2L open, find my next exam') is screen_question, even if they mention Chrome.",
          "look = help with homework that is on the screen (teach / hint / do it).",
          "kit = open one of Milo's OWN apps (set app): study (lessons: 'teach me z-scores', 'help me learn derivatives', 'I don't get photosynthesis' = study with a short animated lesson + practice; practice problems, a worked example solved step by step, flashcards, practice tests: 'make me a stats problem and solve it', 'quiz me on this', 'flashcards for bio', 'open your notes and make a problem so I can study'), sketch (draw/graph/show what something looks like: 'graph y=x^2', 'show me the normal curve for this', 'what does a mitochondria look like'), notes (Milo's notes: 'make notes on this page', 'make me a study guide for my ethics exam', 'add to my notes ...', 'open your notes', 'what did I write about z-scores?', 'quiz me on my stats notes'), sheet (tables, data and charts: 'put these scores in a table', 'find the mean of these', 'make me a histogram', 'make an example histogram', 'box plot of these numbers', 'pie chart of my budget', 'make a chart of the numbers I copied'), planner (study plan / what to study when: 'plan my week for the exam'), pocket (what Milo is holding). These are Milo's own apps, NOT Apple Notes, Excel or Google Sheets unless the student names those exact products ('Google Sheets', 'Microsoft Excel', 'Apple Notes', 'Google Docs'). A bare 'sheets', 'the sheet', 'spreadsheet', 'notes', 'sketch', 'study', 'planner' means MILO'S app (kit), even without 'your'. 'Your notes', 'your sketch', 'your planner' etc. ALWAYS mean Milo's apps. A QUESTION about what an app is or does ('what is the pocket used for?', 'what features are in your sheet?', 'what can your notes do?') is chat: answer it, don't open the app. Pick the app by what they want done, not the first app they name: 'open your notes and make a stats problem and solve it' = study (they want a problem solved); 'open your notes and write down X' = notes.",
          "Browsing saved work is kit too: everything Milo makes is saved in a folder per class. 'show my math drawings', 'open my bio folder', 'what did I save for stats', 'open my last sketch' = kit with app = the kind of thing (sketch, sheet, study for flashcards/problems, notes, planner; study if unclear) and request = what they said. 'save this to bio' / 'move it to my stats class' while an app is open = in_app. A real library or anything on the internet ('the TCU library website', 'library hours', 'go to the library site') is NOT saved work: that's task (or research for a question).",
          "kit_menu = 'what can you do', 'what can you open', 'show me your tools/kit/apps'.",
          "hold = 'hold this', 'grab this', 'keep this for me' (Milo copies the selection into his pocket). drop = 'drop it', 'paste what you're holding', 'drop it in ChatGPT' (set target to where, if they said).",
          "screen_question = a question to answer FROM what's on the student's screen right now that isn't homework to solve: 'when is my next exam' (on D2L), 'what does this email say', 'summarize this page', 'what's due on this page', 'what grade did I get on this (the page open)'.",
          "move = the student wants Milo himself (the frog character) to go somewhere on the screen: 'move to the bottom left', 'go to the other side', 'get out of the way'.",
          "close = close / dismiss what Milo has open himself: one of his apps (Sheet, Study, Notes, Sketch, Planner: 'close that', 'close the sheet', 'get rid of this'), his research box (it looks like a browser window, the student may call it 'the tab', 'this tab', 'the research tab', 'that page', 'the window'), a tool he built, or a lesson. When Milo's research box is open, 'close this tab' / 'close that' means the research box, not Chrome.",
          "open_result = open the page shown in the research box in Chrome ('open it in Chrome', 'open that article').",
          "sweep = a whole worksheet, form, practice quiz or problem set on screen (a real quiz, test or exam only when 'Right now' says the student gave their word on it): 'fill in this worksheet', 'complete this', 'do all the questions', 'put the answers in the boxes', 'fill these in' (even if they also say 'put Jake for the name'). Milo answers every question asked for (a range like 'one through thirteen' too), starting where the student is, and types the answers in (or shows them on a page that can't be typed into). look (mode do) is for ONE problem, OR for working through several with the steps, one at a time: 'go through each one by one', 'stop after each one', 'explain each of the first ten', or anything about a picked area. build = make a small working app/tool/calculator. quiz = quiz me. brief = what's due / daily brief. watch = watch me work (on:false to stop). checkwork = check my work once.",
          "lockin = start a focus session where Milo studies alongside the student and pulls them back when they drift to TikTok, Instagram, YouTube etc.: 'lock in', 'lock in for 45 minutes on stats', 'focus mode', 'help me focus', 'start a pomodoro', 'keep me off my phone while I study', 'I need to grind out this essay'. Asking WHETHER there is something for it ('got anything for that?', 'is there a way to stop me from...') is chat. Set minutes if they gave a length and request = the subject if they named one. on:false to end a running session: 'stop the lock in', 'end focus', 'I'm done studying'.",
          "chat = conversation, or a quick question about a concept ('what is a derivative?'), and ANY question about Milo or Aevos itself: whether there is a tool for something, where a button is, how to use a feature ('is there a lecture listener in this', 'how do I use Write Like Me', 'where do my notes go', 'can I study with a friend here'). Those are answered, never looked up online and never run. But 'teach me X' / 'help me learn X' / 'I don't understand X' = kit study (a real lesson with practice).",
          "undo = take back something MILO himself just did (his edits to a paper, citations he added, a calendar event, a post): 'undo that', 'undo the changes you made to my paper', 'put it back how it was', 'remove the sources you added'. Milo undoes it himself, exactly; NEVER task (pressing Cmd+Z in an app could undo the student's own typing).",
          "edit_paper = ANYTHING about the student's OWN paper/essay/doc that's open in Google Docs: edit, proofread, fix grammar or wording, ADD a section/paragraph/conclusion/counterargument/heading, write more of it, delete or move parts, reformat, cut to N words, edit against a rubric, or a QUESTION about it ('what's my thesis', 'is my intro good', 'how many words is it'). Not 'write a new paper on X' (that's a new paper), not sources/citations (cite).",
          "cite = real sources or citations for the student's paper: 'find sources for my essay', 'add citations' (sources on a topic, with no paper of theirs named = research), 'make my works cited', 'cite this page in APA'.",
          "discussion = WRITE a D2L discussion board post or replies to classmates: 'do my discussion post for bio', 'I have to reply to two classmates in psych', 'reply to Sarah's post', 'answer this week's discussion'.",
          "classes = a question about their OWN classes' data in D2L, or to see it: grades and scores ('what's my grade in stats', 'what did I get on exam 2', 'am I passing bio', 'what's my worst class', 'any new grades?', 'what did my professor say on my essay'), quizzes ('when's my next quiz', 'how long is the bio quiz', 'how many attempts do I get'), discussions ('did I post in psych this week', 'which discussions haven't I done'), turn-ins ('did I submit the lab', 'am I missing anything'), 'pull up my stats grades', 'help me get ready for my bio quiz' (practice quiz from the class files), and what a class's syllabus says ('what's the late policy in geology', 'read the syllabus and tell me the attendance rule'; Milo reads the syllabus from D2L). Not 'what's due' in general (brief), not 'what do I need on the final for a B' alone (that's fine here too), not something visible on screen they want read (screen_question).",
          "reading = turn a reading (PDF, chapter, article, slides) into notes, flashcards and a quiz: 'read this chapter', 'summarize this article for me', 'I have 60 pages to read for history', 'make notes from this reading'.",
          "ask = ONLY when what they said could reasonably mean two or more DIFFERENT actions and a wrong guess would waste their time or do something they didn't want: 'help me with bio' (start the homework? teach a topic? quiz?), 'make something for stats', 'do it' or 'the essay' with nothing open that explains it. Then set question (one short line, e.g. 'What should we do for bio?') and choices. Do NOT ask when one reading is clearly most likely, when they named the exact thing ('teach me z-scores', 'graph y=x^2', 'open chrome'), for greetings or questions you can just answer, or while one of Milo's apps is open and the request fits it.",
        ].join(" "),
      },
      mode: { type: "string", enum: ["teach", "help", "do"], description: "For look: teach (explain), help (hint), do (solve/complete it)." },
      lesson_action: { type: "string", enum: [...LESSON_ACTIONS], description: "For lesson: what to do inside the open lesson." },
      part: { type: "string", description: "For lesson with lesson_action part (or do_it for one part): the part's letter or number as printed, e.g. 'b'." },
      place: { type: "string", enum: [...AEVOS_PLACES], description: "For aevos: home; class = a class's page; new_chat = a new chat (in class_name if they named one); chat = a past chat; screen = their own open screen, 'just me', for a class; friends = the open screens page; library; week = my week; tools = all tools; voice = Write Like Me; did = what Milo did; settings; not_mine = they want something changed there, not opened." },
      class_name: { type: "string", description: "For aevos: the class, in the student's own words (never one they didn't name)." },
      chat: { type: "string", description: "For aevos with place chat: 'last' for the latest one, else what that chat was about, in their words." },
      followUp: { type: "boolean", description: "For research: true if this continues the topic in the open research box (uses he/she/it/that, or asks more about the same subject)." },
      where: {
        type: "string",
        enum: ["top-left", "top-right", "bottom-left", "bottom-right", "left", "right", "top", "bottom", "center", "away"],
        description: "For move: where Milo should go. 'away' = out of the way / other side.",
      },
      question: { type: "string", description: "For research: the question, cleaned up (drop filler like 'do some research on'). For ask: the one-line question to the student." },
      choices: {
        type: "array",
        description: "For ask: 2 or 3 choices, most likely first. label = 2-4 words for a button. say = a complete, unmistakable command Milo can run as if the student said it ('start my bio homework', 'teach me today's bio topic', 'quiz me on bio').",
        items: { type: "object", properties: { label: { type: "string" }, say: { type: "string" } }, required: ["label", "say"] },
      },
      on: { type: "boolean", description: "For watch, lockin and lecture: true to start, false to stop." },
      minutes: { type: "number", description: "For lockin: session length in minutes, if the student said one ('an hour' = 60)." },
      app: { type: "string", enum: ["study", "sketch", "notes", "sheet", "planner", "pocket", "doc", "slides", "code"], description: "For kit: which of Milo's apps. For make: doc, slides, sheet or code." },
      target: { type: "string", description: "For drop: where to paste it, in their words (e.g. 'ChatGPT', 'my Google Doc'). Empty = where they were." },
      after: { type: "string", description: "When the student asked for more than one thing: EVERYTHING after the first thing, in their words and order, e.g. 'close that and open your notes and make a note that I have a flight' -> kind close, after 'open your notes and make a note that I have a flight'. Milo routes it again after doing the first part." },
      request: { type: "string", description: "For in_app and kit: just the part of what they said that's for the app, cleaned of filler (e.g. 'make another example histogram')." },
    },
    required: ["kind"],
  },
};

function routeSystem(ctx: RouteCtx) {
  const now: string[] = [];
  if (ctx.researchOpen) now.push(`Milo's research box is OPEN on screen (it looks like a browser tab showing a web page), showing research on: "${ctx.researchTopic ?? "?"}".`);
  if (ctx.inLesson)
    now.push(
      `A homework lesson is OPEN in the notebook about: "${ctx.lessonTopic ?? "?"}"` +
        (ctx.lessonProblem ? `, problem ${ctx.lessonProblem}` : "") +
        (ctx.lessonParts ? `, with parts ${ctx.lessonParts}` : "") +
        (ctx.lessonPart ? `; he is on part ${ctx.lessonPart}` : "") +
        (ctx.lessonMode ? ` (mode: ${ctx.lessonMode})` : "") +
        "." +
        (ctx.lessonSaid ? ` The last thing Milo said: "${ctx.lessonSaid.slice(0, 200)}".` : "") +
        " Anything about this lesson or its problem is kind lesson."
    );
  if (ctx.toolOpen) now.push(`A tool Milo built is open: "${ctx.toolOpen}".`);
  if (ctx.kitOpen) now.push(`Milo's app is OPEN on screen: ${ctx.kitOpen}. Requests to change or use it are in_app; 'close that' closes it.`);
  if (ctx.quizOpen) now.push("A quiz is open.");
  if (ctx.testOk) now.push("The student gave their word that the quiz or test they ask about is practice, or that their teacher allows AI on it: treat it like a worksheet.");
  if (ctx.lockinOn) now.push("A lock-in focus session is RUNNING. 'I'm done' / 'stop' / 'end it' about studying = lockin with on:false.");
  if (ctx.lastCommand) now.push(`The student's previous command was: "${ctx.lastCommand}".`);
  if (ctx.aevos) {
    const names = (Array.isArray(ctx.aevos.classes) ? ctx.aevos.classes : []).slice(0, 12).map((c) => String(c?.name ?? "").replace(/[\s"]+/g, " ").trim().slice(0, 80)).filter(Boolean);
    now.push(`Aevos is on (the student's home window).${names.length ? ` Their classes in it: ${names.map((n) => `"${n}"`).join(", ")}.` : ""}`);
    const at = ctx.aevos.at, made = ctx.aevos.made, one = (v: unknown) => String(v ?? "").replace(/[\s"]+/g, " ").trim().slice(0, 80);
    if (at?.screen) now.push(`Their own screen for "${one(at.screen.className)}" is open in it.`);
    else if (one(at?.className)) now.push(`They are in the class "${one(at?.className)}" there: "this class" is that one.`);
    if (one(made?.title)) now.push(`The last thing Milo made is showing in the chat: "${one(made?.title)}" (${made?.app === "sketch" ? "a drawing, app sketch" : made?.app === "sheet" ? "a table, app sheet" : made?.app === "planner" ? "a plan, app planner" : made?.app === "doc" ? "a document" : made?.app === "slides" ? "slides" : "a note, app notes"}). Changing it ('add labels', 'make it shorter') is ${made?.app === "doc" || made?.app === "slides" ? "edit_paper, whatever is open in Chrome" : "in_app with that app"}.`);
  }
  if (ctx.convo) now.push(`${ctx.convo.slice(0, 600)} A question about what Milo just did ('did you do it?', 'what did you put?') is chat, not doing it again.`);
  return [
    "You route requests for Milo, a desktop study companion (an animated frog that lives on the student's screen).",
    "Milo can: research things in his own research tool, see and teach homework on screen, operate the computer (apps, sites, typing), move himself around the screen, build small tools, quiz, check work, and read what's due.",
    now.length ? "Right now: " + now.join(" ") : "Right now nothing is open.",
    "Decide what the student wants from what they actually said, not from keywords. Ignore filler at the start ('uh', 'cool', 'okay', 'so', 'can you'). Commands about Milo's own position are 'move' even when a box is open. Speech often has filler and self-corrections ('um', 'actually no, do X instead'): go with their final intent. Always answer by calling the route tool.",
  ].join("\n");
}

export async function classify(text: string, ctx: RouteCtx = {}): Promise<Route> {
  const body = {
    what: "router",
    max_tokens: 500,
    system: routeSystem(ctx),
    tools: [ROUTE_TOOL],
    tool_choice: { type: "auto" },
    messages: [{ role: "user", content: `The student said: "${text}"` }],
  };
  // A small fast model routes; fall back to the main model if it isn't available.
  const fast = { ...body, model: process.env.MILO_ROUTER_MODEL || "claude-haiku-5-5" };
  let r = await callTool<Route>(fast, ROUTE_TOOL.name);
  if (!r.ok) {
    bb("router", "retry", { text, why: r.text });
    await new Promise((res) => setTimeout(res, 350)); // a blip (busy / network): one quick retry
    r = await callTool<Route>(fast, ROUTE_TOOL.name);
  }
  if (!r.ok) r = await callTool<Route>(body, ROUTE_TOOL.name);
  if (!r.ok) bb("router", "failed", { text, why: r.text });
  return r.ok && r.data?.kind ? cleanAevos(cleanLesson(cleanAsk(r.data), ctx), ctx) : { kind: "chat", failed: true };
}

/** "aevos" only means something with the new Home on, with a place there is. Without one it is his window, opened. (pure) */
export function cleanAevos(rt: Route, ctx: RouteCtx): Route {
  if (rt.kind === "make" && !ctx.aevos) return { ...rt, kind: "task", app: undefined }; // (nothing to make it in: what it was before)
  if (rt.kind !== "aevos") return rt;
  const place = ctx.aevos && AEVOS_PLACES.includes(rt.place as AevosPlace) ? rt.place : "home";
  return { kind: "aevos", place, ...(rt.class_name ? { class_name: String(rt.class_name).slice(0, 120) } : {}), ...(rt.chat ? { chat: String(rt.chat).slice(0, 120) } : {}), ...(rt.after ? { after: String(rt.after) } : {}) };
}

/** "lesson" only means something while a lesson is open, with a known action; anything else is read as a plain
 *  question (never a made-up move). (pure) */
export function cleanLesson(rt: Route, ctx: RouteCtx): Route {
  if (rt.kind !== "lesson") return rt;
  if (!ctx.inLesson) return { kind: "chat" };
  const a = (LESSON_ACTIONS as readonly string[]).includes(String(rt.lesson_action)) ? (rt.lesson_action as LessonAction) : "question";
  const part = String(rt.part ?? "").trim().replace(/^part\s+/i, "").slice(0, 4);
  return { kind: "lesson", lesson_action: a === "part" && !part ? "question" : a, ...(part ? { part } : {}), ...(rt.after ? { after: rt.after } : {}) };
}

/** An "ask" needs 2-3 real choices with runnable commands; otherwise it's just chat. (pure) */
export function cleanAsk(rt: Route): Route {
  if (rt.kind !== "ask") return rt;
  const raw = asArray(rt.choices);
  const seen = new Set<string>();
  const choices = (Array.isArray(raw) ? raw : [])
    .map((c) => ({ label: String((c as { label?: unknown })?.label ?? "").trim().slice(0, 32), say: String((c as { say?: unknown })?.say ?? "").trim().slice(0, 200) }))
    .filter((c) => c.label && c.say.split(/\s+/).length >= 2 && !seen.has(c.say.toLowerCase()) && seen.add(c.say.toLowerCase()))
    .slice(0, 3);
  if (choices.length < 2) return { kind: "chat" };
  return { kind: "ask", question: (rt.question ?? "").trim().slice(0, 120) || "What do you want me to do?", choices };
}

// ---------------------------------------------------------------------------
// Worksheet Sweep: every question on screen, its answer, and where the answer goes.
export type SweepItem = {
  label: string;
  box: { x: number; y: number; width: number; height: number };
  work: string;
  answer: string;
  input: { kind: "type" | "choose" | "select" | "none"; x?: number; y?: number };
  /** only when showing answers: the label is really on the page */
  printed?: boolean;
};

const SWEEP_TOOL = {
  name: "worksheet",
  description: "Every question on screen, solved, with where to put each answer.",
  input_schema: {
    type: "object",
    properties: {
      questions: {
        type: "array",
        description: "All visible, unanswered questions, top to bottom.",
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "The number/letter printed on the page, e.g. '4' or 'b'." },
            box: {
              type: "object",
              description: "Pixel box around the whole question (and its answer area).",
              properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
              required: ["x", "y", "width", "height"],
            },
            work: { type: "string", description: "One short line showing the key step. LaTeX between $...$ allowed." },
            answer: {
              type: "string",
              description: "The final answer exactly as it should be typed (plain text, no LaTeX), or the exact text of the correct choice.",
            },
            input: {
              type: "object",
              description:
                "Where the answer goes. kind=type: an empty text box, blank or text area you can type into (x,y = point inside it). kind=choose: multiple choice or a checkbox (x,y = the radio button/circle/box of the correct option; for 'select all that apply' list one question per correct box, labels like '5a', '5b'). kind=select: a dropdown menu (x,y = the dropdown; answer = the exact option text). kind=none: no field (printed page, PDF, image).",
              properties: { kind: { type: "string", enum: ["type", "choose", "select", "none"] }, x: { type: "number" }, y: { type: "number" } },
              required: ["kind"],
            },
          },
          required: ["label", "box", "work", "answer", "input"],
        },
      },
      more_below: { type: "boolean", description: "True if the page clearly continues below the visible area (more questions off screen)." },
      scroll_area: {
        type: "object",
        description: "Only if the questions sit inside a box with its OWN scrollbar that is smaller than the screen (an embedded quiz frame, a panel): that box, in pixels. Omit when the whole page scrolls.",
        properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
        required: ["x", "y", "width", "height"],
      },
      next_button: {
        type: "object",
        description: "Only if more questions are on ANOTHER page reached by a button like Next, Continue, Next page or →: the center of that button. Never a Submit, Finish, Turn in, Save and submit or Done button. Omit otherwise.",
        properties: { x: { type: "number" }, y: { type: "number" } },
        required: ["x", "y"],
      },
    },
    required: ["questions", "more_below"],
  },
};

/** Showing answers only: the AI also says which labels are really on the page (the others are its own count). */
const sweepShowTool = () => {
  const tool = structuredClone(SWEEP_TOOL);
  const item = tool.input_schema.properties.questions.items as { properties: Record<string, unknown>; required: string[] };
  item.properties.printed = {
    type: "boolean",
    description: "True only if this exact number or letter is visible on the page right beside the question. A slide number or page number is not a question number.",
  };
  item.required.push("printed");
  return tool;
};

export async function sweepPlan(
  jpegBase64: string,
  size: { width: number; height: number },
  skip: string[],
  extra = "",
  name = "",
  opts: { area?: boolean; show?: boolean; signal?: AbortSignal } = {}
): Promise<ApiOk<{ questions: SweepItem[]; more_below: boolean; next_button?: { x: number; y: number }; scroll_area?: { x: number; y: number; width: number; height: number } }> | ApiErr> {
  return callTool(
    {
      what: "homework",
      max_tokens: 6000,
      system: `${persona()}
You are completing a student's worksheet that is open on their screen. Find every visible question that still needs an answer, solve each one carefully, and say exactly where its answer goes. Coordinates are pixels in the screenshot. Be precise with input points: the center of the empty field, or the center of the correct option's radio button/checkbox.
${opts.show ? "The answers are only being shown, not typed in, so list every question you can see, also ones answered before. If the page prints no numbers on its questions, number them from 1 in reading order. The parts of a problem are questions of their own: label a part with its problem's number and its letter (38a, 38b) when that number is on the screen, else with the letter alone. When a question needs a file, table or page that is not on the screen, its answer says what is missing (\"Needs the DATAfile AutoInsurance\"): never make it up, and never give a number that is only printed in the question as if it were the result." : "Skip questions that already have an answer filled in (typed text, or a selected radio/checkbox)."}${CACHE_BREAK}${skip.length ? ` Also skip these, already done: ${skip.join(", ")}.` : ""}
Only include a question when its answer box (and for multiple choice, the correct option) is fully visible right now. If it is cut off at the edge of the screen or of a scrolling box (an embedded quiz frame, a panel), leave it out and set more_below true: Milo scrolls and gets it next.
If one answer is split across boxes (a fraction's top and bottom box, hours and minutes, a table row), list one item per box ("2 top", "2 bottom"). Math answer boxes take plain typing: x^7, 5/6, sqrt(2).
Custom-drawn bubbles and checkboxes (circles or squares next to options) are kind=choose at the circle/square. A box that says "Choose" with a list behind it is kind=select.
Fields like Name, Date or Class at the top count as questions ONLY if the student asked for them or the field is required: use label "Name" etc. and the value they gave${name ? ` (the student's name is ${name})` : ""}.${extra ? `
What the student asked: "${extra}". If they say an answer is wrong or name questions to redo, include those even if they are filled in, and re-solve them carefully.${opts.show || !namesSome(extra) ? "" : ` If they name only some questions or parts ("only", "just", "do 3 and 5", "skip", "except", "part b"), list exactly those and leave every other one out: what they left out is never filled in. Set more_below as ever, theirs may be further down.`}` : ""}`,
      tools: [opts.show ? sweepShowTool() : SWEEP_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            { type: "text", text: `Screenshot is ${size.width}x${size.height} pixels. ${opts.area ? "The student picked an AREA (everything outside it is dimmed): answer ONLY the questions inside it, none outside it." : !opts.show && namesSome(extra) ? "Do the whole worksheet, or only the questions the student named." : "Do the whole worksheet."}` },
          ],
        },
      ],
    },
    SWEEP_TOOL.name,
    undefined,
    opts.signal
  );
}

// ---------------------------------------------------------------------------
// Watch Me Work: spot a clear mistake in what the student is working on right now.
export type WatchResult = {
  found_mistake: boolean;
  confidence: number;
  box?: { x: number; y: number; width: number; height: number };
  hint: string;
};

const WATCH_TOOL = {
  name: "review",
  description: "Report whether there is a clear mistake in the student's in-progress work.",
  input_schema: {
    type: "object",
    properties: {
      found_mistake: { type: "boolean" },
      confidence: { type: "number", description: "0 to 1. Only above 0.75 if you are sure it is wrong." },
      box: {
        type: "object",
        description: "Tight pixel box around the exact mistake (the wrong number, cell, line, or word).",
        properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
        required: ["x", "y", "width", "height"],
      },
      hint: {
        type: "string",
        description: "One short spoken sentence pointing at the problem WITHOUT giving the answer, e.g. 'Check your denominator, it should be the standard deviation.'",
      },
    },
    required: ["found_mistake", "confidence", "hint"],
  },
};

/** Watch Me Work. Most looks find nothing, and each one costs a picture: the small model looks first and passes on whatever might be
 *  wrong, the big one decides what is said (WATCH_SMALL). The student asked: the big one looks at once. */
export async function watchCheck(jpegBase64: string, size: { width: number; height: number }, asked = false): Promise<ApiOk<WatchResult> | ApiErr> {
  if (saves("WATCH_SMALL") && !asked) {
    const first = await watchLook(jpegBase64, size, true);
    if (first.ok && first.data.found_mistake === false) return first;
  }
  return watchLook(jpegBase64, size, false);
}
function watchLook(jpegBase64: string, size: { width: number; height: number }, small: boolean): Promise<ApiOk<WatchResult> | ApiErr> {
  return callTool(
    {
      what: "screen",
      ...(small ? { model: models.fast() } : {}),
      max_tokens: small ? 2000 : 1200,
      system: `${persona()}
You are quietly watching the student work. Look at their own in-progress work on screen (math steps, answers they typed, spreadsheet formulas, code, essay sentences).
Flag ONLY a clear, concrete error that is already written: a wrong number or calculation, wrong formula or cell reference, a bug, a factual or grammar error.
${small ? "Work every calculation out yourself. Someone more careful looks after you: set found_mistake=true also when you only suspect something, and false only when all you can read is right or unfinished. Not for style." : "Do not flag unfinished work, style preferences, or anything you're unsure about. Most of the time the answer is found_mistake=false."}`,
      tools: [WATCH_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            { type: "text", text: `Screenshot is ${size.width}x${size.height} pixels. Anything clearly wrong so far?` },
          ],
        },
      ],
    },
    WATCH_TOOL.name
  );
}

// ---------------------------------------------------------------------------
// Quiz Mode: a quiz built from whatever is on screen (slides, notes, a PDF, a textbook page).
export type QuizData = {
  topic: string;
  questions: { q: string; choices: string[]; correct: number; explain: string }[];
};

const QUIZ_TOOL = {
  name: "quiz",
  description: "A multiple-choice quiz on the material shown.",
  input_schema: {
    type: "object",
    properties: {
      topic: { type: "string", description: "2 to 5 word topic name." },
      questions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            q: { type: "string", description: "The question. Math in $...$ LaTeX allowed." },
            choices: { type: "array", items: { type: "string" }, description: "Exactly 4 choices, plausible distractors." },
            correct: { type: "number", description: "Index 0-3 of the correct choice." },
            explain: { type: "string", description: "One short sentence on why it's right (spoken aloud, no LaTeX)." },
          },
          required: ["q", "choices", "correct", "explain"],
        },
      },
    },
    required: ["topic", "questions"],
  },
};

export async function makeQuiz(jpegBase64: string, size: { width: number; height: number }, count: number, focus: string): Promise<ApiOk<QuizData> | ApiErr> {
  return callTool(
    {
      what: "study",
      max_tokens: 4000,
      system: `${persona()}
Write a ${count}-question multiple-choice quiz based ONLY on the study material visible on the student's screen (lecture slides, notes, a PDF, a textbook or web page).
Mix recall and application questions, easy to harder. Exactly 4 choices each, one clearly correct. No trick questions, no "all of the above".
Vary which letter is correct. If there's no study material on screen, quiz on the topic the student names.`,
      tools: [QUIZ_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            { type: "text", text: `Screenshot is ${size.width}x${size.height}. ${focus ? `Student said: "${focus}".` : "Quiz me on this."}` },
          ],
        },
      ],
    },
    QUIZ_TOOL.name
  );
}

// ---------------------------------------------------------------------------
// Daily Brief: read the student's course portal (D2L) homepage and list what's due.
export type Brief = {
  signed_in: boolean;
  items: { title: string; course: string; due: string; urgent: boolean; due_iso?: string; kind?: string }[];
  spoken: string;
};

const BRIEF_TOOL = {
  name: "brief",
  description: "What's due, read from the student's course portal page.",
  input_schema: {
    type: "object",
    properties: {
      signed_in: { type: "boolean", description: "False if this is a login page or asks the student to sign in." },
      items: {
        type: "array",
        description: "EVERY upcoming assignment, quiz, exam, discussion and project visible on the page or in its text, soonest first (max 15). Skip things already past due by more than a day.",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            course: { type: "string", description: "Short course name or code." },
            due: { type: "string", description: "Short human due date, e.g. 'Tomorrow 11:59 PM' or 'Fri, Nov 21'." },
            urgent: { type: "boolean", description: "Due within about 48 hours." },
            due_iso: { type: "string", description: "Exact local due date-time 'YYYY-MM-DDTHH:mm' worked out from today's date (use T23:59 if no time is shown). '' only if there's no date at all." },
            kind: { type: "string", enum: ["assignment", "quiz", "exam", "discussion", "project", "reading", "other"] },
          },
          required: ["title", "course", "due", "urgent", "due_iso", "kind"],
        },
      },
      spoken: {
        type: "string",
        description: "One or two short sentences Milo says, e.g. 'You've got two things due tomorrow: the Stats homework and the Accounting quiz.' No greeting.",
      },
    },
    required: ["signed_in", "items", "spoken"],
  },
};

export async function readBrief(jpegBase64: string, today: string, pageText = ""): Promise<ApiOk<Brief> | ApiErr> {
  return callTool(
    {
      what: "classes",
      max_tokens: 1500,
      system: `${persona()}\nYou read a screenshot of the student's course portal (D2L Brightspace or similar). Today is ${today}.`,
      tools: [BRIEF_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            { type: "text", text: `What's coming up? Today is ${today} (${new Date().toISOString().slice(0, 10)}).${pageText ? `\n\nAll the text on the page (including widgets the screenshot cuts off):\n${pageText.slice(0, 18000)}` : ""}` },
          ],
        },
      ],
    },
    BRIEF_TOOL.name
  );
}

// ---------------------------------------------------------------------------
// Web tasks through the Chrome extension: Milo reads the page's real buttons/fields (no screenshot).
export type WebAction = {
  action: "click" | "type" | "key" | "navigate" | "new_tab" | "switch_tab" | "back" | "scroll" | "wait" | "ask" | "done" | "use_screen";
  id?: string;
  text?: string;
  clear?: boolean;
  keys?: string;
  url?: string;
  tab?: number;
  direction?: "up" | "down" | "top" | "bottom";
  note?: string;
  say: string;
};

const WEB_STEP = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["click", "type", "key", "navigate", "new_tab", "switch_tab", "back", "scroll", "wait", "ask", "done", "use_screen"],
      description:
        "click/type use an element id from the list. key = keyboard shortcut or Enter (e.g. 'enter', 'cmd+a', 'cmd+c', 'cmd+v', 'cmd+w'). navigate = open a URL in this tab. new_tab = open a URL in a new tab. switch_tab = go to another open tab (tab = its id). use_screen = this page can't be read as elements (canvas editor like Google Docs/Sheets, a game, a PDF): hand over to screen mode.",
    },
    id: { type: "string", description: "Element id from the list (for click / type)." },
    text: { type: "string", description: "For type: exact text. For ask: a short question. For done: what you did in 8 words or fewer, e.g. 'Done. TCU plays Thursday at 7.' If the request was to read, find or note information, put the facts you found instead (up to 60 words, e.g. 'Volt 13 $849 9h; Kestrel 14 $799 7h')." },
    clear: { type: "boolean", description: "For type: replace what's in the box instead of adding to it." },
    keys: { type: "string", description: "For key." },
    url: { type: "string", description: "For navigate / new_tab: full https URL." },
    tab: { type: "number", description: "For switch_tab." },
    direction: { type: "string", enum: ["up", "down", "top", "bottom"] },
    note: { type: "string", description: "Facts on THIS page that the request needs, copied down before you scroll or leave it (under 60 words). A page you left is forgotten." },
    say: { type: "string", description: "Tiny status, 2-5 words: 'Searching TCU hoops'." },
  },
  required: ["action", "say"],
};

const WEB_TOOL = {
  name: "web_actions",
  description: "The next steps to take in the browser, in order.",
  input_schema: {
    type: "object",
    properties: {
      steps: {
        type: "array",
        minItems: 1,
        maxItems: 12,
        items: WEB_STEP,
        description:
          "Do as many steps as you can with THIS page's element ids (e.g. type in the search box, then press enter). On a form, fill EVERY field you can in this one list (all the typing, dropdown picks and checkboxes) before anything that loads a new page. End the list right after a step that loads a new page, switches tabs, or opens a menu/dialog: you'll get the updated page then. Put done (or ask) last only when the request will be finished by these steps.",
      },
    },
    required: ["steps"],
  },
};

export async function webActions(task: string, page: string, history: string[]): Promise<ApiOk<WebAction[]> | ApiErr> {
  const system = `${persona()}
You are using the student's Chrome browser to finish their request, fast. Instead of a screenshot you get the page as a list of interactive elements (with ids) plus the page's text. Plan the next steps you can do on this page in one go.

How to work:
- Click and type using element ids from the list. Prefer elements marked on-screen.
- To search a site, type into its search box, then press enter (key "enter") or click its search button.
- Dropdowns (select): use type with the exact option text (e.g. "Junior"). Never press Enter in a form's fields: it submits the form.
- To go to a website directly, use navigate with the URL (faster than searching). To answer a question from the web, a Google search URL is fine: https://www.google.com/search?q=...
- To write in ChatGPT, Claude, Gemini etc: type into the message box. Asking ChatGPT something or "have ChatGPT write X" means send it: press enter after typing.
- Copying text: you already have the page text, so you can type it where it needs to go instead of copy/paste.
- If the list is empty or the page is a canvas editor (Google Docs, Sheets, Slides, Canva, Figma), use "use_screen".
- If something in the log didn't work, try a different element or approach. Never repeat the exact same action twice in a row.
- Do exactly what was asked, nothing extra.
- NEVER buy, pay, post publicly, delete, send email/messages to people, or change account settings without asking first: use "ask".
- Never type passwords or payment details. If a login is needed, use "ask".
${profileText()}
- Finish with "done" and 8 words or fewer. If they asked a question, the done text IS the answer (short). If the request was to read, find or note information, the done text holds the facts found (up to 60 words).`;
  const log = history.length ? history.map((h, i) => `${i + 1}. ${h}`).join("\n") : "(nothing yet)";
  const body = {
    what: "screen",
    max_tokens: 1500,
    system,
    tools: [WEB_TOOL],
    tool_choice: { type: "auto" },
    messages: [{ role: "user", content: `Student's request: "${task}"\n\nWhat you've done so far:\n${log}\n\nThe browser right now:\n${page}` }],
  };
  const pick = (d: { steps?: WebAction[] } | undefined): WebAction[] => {
    const steps = Array.isArray(d?.steps) ? d!.steps.filter((x) => x && x.action) : [];
    if (!steps.length && (d as unknown as WebAction)?.action) steps.push(d as unknown as WebAction);
    return steps.slice(0, 12);
  };
  // Reading a list of elements is easy: the fast model does it. The main model is the backup.
  let r = await callTool<{ steps: WebAction[] }>({ ...body, model: process.env.MILO_WEB_MODEL || "claude-haiku-5-5" }, WEB_TOOL.name);
  let steps = r.ok ? pick(r.data) : [];
  if (!steps.length) {
    r = await callTool<{ steps: WebAction[] }>(body, WEB_TOOL.name);
    if (!r.ok) return r;
    steps = pick(r.data);
  }
  if (!steps.length) return { ok: false, text: "I got my wires crossed. Try again?" };
  return { ok: true, data: steps };
}


// ---------------------------------------------------------------------------
// Answer a question from what's on screen (page text from the Chrome extension, or a screenshot).
export async function askScreen(question: string, src: { pageText?: string; url?: string; title?: string; jpeg?: string; size?: { width: number; height: number } }) {
  const system = `${persona()}
The student asked a question about what's on their screen right now. Answer it from what you're given in ONE short spoken sentence, under 25 words (no lists, no symbols, no links). Use exact dates, times, names and numbers from the screen. If the answer isn't there, say what you'd need them to open (for example "open your calendar or the course page with the exam schedule").`;
  const content: unknown[] = [];
  if (src.jpeg) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: src.jpeg } });
  const pageBit = src.pageText ? `\n\nThe page (${src.title ?? ""} — ${src.url ?? ""}):\n${src.pageText.slice(0, 14000)}` : "";
  content.push({ type: "text", text: `Question: "${question}"\nToday is ${new Date().toDateString()}.${pageBit}` });
  const r = await callClaude({ what: "screen", max_tokens: 400, system, messages: [{ role: "user", content }] });
  if (!r.ok) return r;
  const text = r.data.filter((b) => b.type === "text").map((b) => b.text).join(" ").trim();
  return { ok: true as const, text: text || "I couldn't find that on your screen." };
}

// Shared with the kit (kit.ts).
export { callTool, callClaude, persona };
export type { ApiOk, ApiErr };

// ---------------------------------------------------------------------------
// "Milo, handle this": a vague ask. Look at the screen and offer 2-3 concrete things Milo can do,
// as tappable chips. Each chip's `say` is a normal command, so tapping it runs the usual flow.
export type Suggestion = { seen: string; options: { label: string; say: string }[]; homework?: boolean; problem?: string; parts?: { label: string; starts: string }[] };
const SUGGEST_TOOL = {
  name: "suggest",
  description: "What is on screen, and the 2-3 most useful things Milo could do with it right now.",
  input_schema: {
    type: "object",
    properties: {
      seen: { type: "string", description: "Under 12 words, what's on screen. 'A stats problem set on D2L, question 4 of 12.'" },
      homework: { type: "boolean", description: "True when a homework/practice problem or question to solve is on screen." },
      problem: { type: "string", description: "The number printed on the problem in view ('37'), or empty if none is printed." },
      parts: {
        type: "array",
        description: "Only if that problem has sub-parts PRINTED with labels like (a), (b), (c): each one in printed order. Empty otherwise. Never invent parts.",
        items: { type: "object", properties: { label: { type: "string", description: "The letter as printed: 'a'" }, starts: { type: "string", description: "The first few words printed after the label." } }, required: ["label", "starts"] },
      },
      options: {
        type: "array",
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "Button text, 2-6 words, starts with a verb. 'Make a game plan'" },
            say: { type: "string", description: "The command Milo runs, in the student's words, using the phrasings listed." },
          },
          required: ["label", "say"],
        },
      },
    },
    required: ["seen", "options"],
  },
};
export async function suggestActions(jpegBase64: string, size: { width: number; height: number }, said: string): Promise<ApiOk<Suggestion> | ApiErr> {
  const r = await callTool<Suggestion>(
    {
      what: "screen",
      max_tokens: 500,
      system: `${persona()}
The student pointed Milo at their screen with a vague ask ("${said.slice(0, 120)}"). Offer the 2 or 3 most useful things Milo can actually do with what's on screen, best first.
Use ONLY these command phrasings for "say" (fill in the brackets):
- "start this" (an assignment/problem set: game plan + first step)
- "explain this" (teach the concept on screen step by step)
- "quiz me on this" (practice quiz from slides, notes, a reading)
- "check my work" (look for mistakes in work the student wrote)
- "make flashcards on this"
- "summarize this" (a reading, article, PDF)
- "what's next" (planning, deadlines, calendar, a list of due dates)
- "add [event] to my calendar on [day and time]" (an event, date or deadline that isn't on their calendar)
- "write an email to [person] about [topic]" (an email or message that needs a reply)
- "research [topic]"
Never offer to do graded work for them, submit anything, or buy anything. Match the screen: an essay draft -> check my work; lecture slides -> quiz me / flashcards; an email -> reply.`,
      tools: [SUGGEST_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            { type: "text", text: `Screenshot is ${size.width}x${size.height}. What are the best 2-3 things to offer?` },
          ],
        },
      ],
    },
    SUGGEST_TOOL.name
  );
  if (!r.ok) return r;
  const parts = (Array.isArray(asArray(r.data.parts)) ? (asArray(r.data.parts) as unknown[]) : [])
    .filter((p): p is { label: string; starts: string } => !!p && typeof (p as { label?: unknown }).label === "string")
    .slice(0, 12)
    .map((p) => ({ label: String(p.label).slice(0, 6), starts: String(p.starts ?? "").slice(0, 60) }));
  return { ok: true, data: { seen: String(r.data.seen ?? "").slice(0, 120), options: cleanOptions(r.data.options), homework: r.data.homework === true, problem: String(r.data.problem ?? "").slice(0, 8), parts } };
}
/** Keep 1-3 options with real text; drop anything that would do graded work or submit/buy. (pure) */
export function cleanOptions(raw: unknown): { label: string; say: string }[] {
  const opts = asArray(raw);
  if (!Array.isArray(opts)) return [];
  return opts
    .filter((o): o is { label: string; say: string } => !!o && typeof o.label === "string" && typeof o.say === "string" && !!o.label.trim() && !!o.say.trim())
    .filter((o) => !/\b(submit|turn (it )?in|buy|purchase|pay|do (the|this|my) (whole )?(worksheet|assignment|homework|quiz|test|exam))\b/i.test(`${o.label} ${o.say}`))
    .map((o) => ({ label: o.label.trim().slice(0, 40), say: o.say.trim().slice(0, 200) }))
    .slice(0, 3);
}

// ---------------------------------------------------------------------------
// "Milo, check this" (Preflight, beta): check the student's own work against the requirements Milo can
// actually see (the rubric they copied, instructions on screen). Every finding is labeled honestly:
//   confirmed = a requirement Milo can quote is clearly not met; possible = might need a look; unknown = can't judge.
export type PreflightItem = { status: "confirmed" | "possible" | "unknown"; text: string; quote: string; source: "rubric" | "screen" | "none" };
export type Preflight = { requirements_seen: boolean; items: PreflightItem[]; summary: string };
const PREFLIGHT_TOOL = {
  name: "preflight",
  description: "Findings from checking the student's work against the requirements.",
  input_schema: {
    type: "object",
    properties: {
      requirements_seen: { type: "boolean", description: "True only if a rubric or written instructions were actually available." },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            status: { type: "string", enum: ["confirmed", "possible", "unknown"] },
            text: { type: "string", description: "One plain sentence, kind and specific. 'The rubric asks for 3 sources and I can find 2.'" },
            quote: { type: "string", description: "The exact requirement words from the rubric or instructions (under 20 words). Empty if none." },
            source: { type: "string", enum: ["rubric", "screen", "none"] },
          },
          required: ["status", "text", "quote", "source"],
        },
      },
      summary: { type: "string", description: "One short spoken line." },
    },
    required: ["requirements_seen", "items", "summary"],
  },
};
export async function preflightCheck(src: { jpeg?: string; size?: { width: number; height: number }; work?: string; rubric?: string }): Promise<ApiOk<Preflight> | ApiErr> {
  const content: unknown[] = [];
  if (src.jpeg && src.size) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: src.jpeg } });
  content.push({
    type: "text",
    text: [
      src.rubric ? `RUBRIC / INSTRUCTIONS THE STUDENT GAVE YOU:\n"""${src.rubric.slice(0, 6000)}"""` : "No rubric was given. Use only instructions visible on screen, if any.",
      src.work ? `THE STUDENT'S WORK:\n"""${src.work.slice(0, 12000)}"""` : src.size ? `The student's work is on screen (${src.size.width}x${src.size.height}).` : "",
      "Check the work before they submit it.",
    ]
      .filter(Boolean)
      .join("\n\n"),
  });
  const r = await callTool<Preflight>(
    {
      what: "homework",
      max_tokens: 1500,
      system: `${persona()}
You are Milo's pre-submit check. The student asked you to look over THEIR OWN work against the requirements. You never rewrite or finish the work.
Rules, strictly:
- "confirmed" ONLY when you can quote a specific requirement from the rubric/instructions AND the work clearly doesn't meet it (count things, check what's there). Put the requirement's exact words in quote.
- "possible" when something might be off but you aren't sure, or a requirement is only partly visible.
- "unknown" for requirements you can't check from what you see (e.g. page count of a document you can't fully see, file format, due time).
- Never invent requirements. If there is no rubric and no instructions, say so: requirements_seen=false, and only flag clear errors in the work itself as "possible".
- Max 6 items, most important first. Don't list things that are fine. If everything checks out, return no items.
- Talk like a friendly TA: specific and calm. Never "you will lose points".`,
      tools: [PREFLIGHT_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content }],
    },
    PREFLIGHT_TOOL.name
  );
  if (!r.ok) return r;
  return { ok: true, data: { requirements_seen: !!r.data.requirements_seen, items: honestItems(r.data.items, !!src.rubric), summary: String(r.data.summary ?? "").slice(0, 200) } };
}
/** Never claim more than Milo can back up: "confirmed" needs a quoted requirement from a real source. (pure) */
export function honestItems(raw: unknown, hadRubric: boolean): PreflightItem[] {
  const items = asArray(raw);
  if (!Array.isArray(items)) return [];
  const order = { confirmed: 0, possible: 1, unknown: 2 } as const;
  const seen = new Set<string>();
  return items
    .filter((x): x is PreflightItem => !!x && typeof x.text === "string" && !!x.text.trim())
    .map((x) => {
      const quote = typeof x.quote === "string" ? x.quote.trim().slice(0, 160) : "";
      let source: PreflightItem["source"] = x.source === "rubric" || x.source === "screen" ? x.source : "none";
      if (source === "rubric" && !hadRubric) source = "screen"; // it can't have read a rubric it wasn't given
      const status: PreflightItem["status"] = x.status === "confirmed" || x.status === "possible" || x.status === "unknown" ? x.status : "possible";
      return { status: status === "confirmed" && (!quote || source === "none") ? "possible" : status, text: x.text.trim().slice(0, 240), quote, source: quote ? source : "none" };
    })
    .filter((x) => (seen.has(x.text) ? false : (seen.add(x.text), true)))
    .sort((a, b) => order[a.status] - order[b.status])
    .slice(0, 6);
}

/** Models sometimes send an array as a JSON string ("[{...}]"). Accept both. (pure) */
export function asArray(v: unknown): unknown {
  if (typeof v !== "string") return v;
  try {
    const p = JSON.parse(v);
    return Array.isArray(p) ? p : v;
  } catch {
    return v;
  }
}

// ---------------------------------------------------------------------------
// Syllabus AI policy (only for classes where the student turned on "follow my syllabus AI rules").
const POLICY_TOOL = {
  name: "ai_policy",
  description: "The class's rule on students using AI, from its syllabus.",
  input_schema: {
    type: "object",
    properties: {
      level: { type: "string", enum: ["none", "study", "credit", "allowed", "unclear"], description: "none = no AI at all; study = AI only for studying/learning, not for graded work; credit = AI allowed if you say/cite how you used it; allowed = AI allowed; unclear = no policy found or it's ambiguous." },
      quote: { type: "string", description: "The exact sentence(s) from the syllabus that set the rule, under 40 words. Empty if unclear." },
    },
    required: ["level", "quote"],
  },
};
export async function readAiPolicy(src: { text?: string; pdf?: string; jpeg?: string }): Promise<ApiOk<{ level: string; quote: string }> | ApiErr> {
  const content: unknown[] = [];
  if (src.jpeg) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: src.jpeg } });
  if (src.pdf) content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: src.pdf } });
  content.push({ type: "text", text: `${src.text ? `SYLLABUS:\n"""${src.text.slice(0, 60000)}"""\n\n` : ""}What is this class's rule on students using AI tools (ChatGPT etc.)? Quote it exactly. Look for sections like "AI", "Artificial Intelligence", "ChatGPT", "generative", "academic integrity", "technology use". If there's nothing specific about AI, the level is unclear.` });
  return callTool<{ level: string; quote: string }>(
    {
      what: "classes",
      max_tokens: 400,
      system: "You read college syllabi and report the AI-use policy exactly as written. Never guess a rule that isn't in the text.",
      tools: [POLICY_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content }],
    },
    POLICY_TOOL.name
  );
}

// ---------------------------------------------------------------------------
// "Help with the stats one": which separate thing on screen did the student mean?
const TARGET_TOOL = {
  name: "locate",
  description: "The separate pieces of work on screen, and which one the student meant.",
  input_schema: {
    type: "object",
    properties: {
      regions: {
        type: "array",
        description: "Each separate thing someone could be working on: a window, one side of a split screen, a pane, a document, a problem set. 1 to 4, biggest first. Ignore menu bars, docks, ads and empty space.",
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "1-3 words a student would use, with its side if there's more than one: 'Stats (left)', 'English essay', 'Algebra (right)'." },
            box: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } }, required: ["x", "y", "width", "height"] },
          },
          required: ["label", "box"],
        },
      },
      pick: { type: "number", description: "Index of the region the student meant. -1 if two regions fit equally well or none fits." },
    },
    required: ["regions", "pick"],
  },
};
export async function locateTarget(jpegBase64: string, size: { width: number; height: number }, said: string): Promise<ApiOk<{ regions: { label: string; box: { x: number; y: number; width: number; height: number } }[]; pick: number }> | ApiErr> {
  return callTool(
    {
      what: "screen",
      model: models.fast(),
      max_tokens: 600,
      system: `You find which part of a student's screen they mean. They said: "${said.slice(0, 200)}".
List each separate piece of work visible: different windows or apps (Chrome and Safari side by side), split panes, separate documents. One window with one assignment = one region.
Match by subject (stats vs algebra, math vs English), by side or position (left, right, top), and by app or tab name.
If they did NOT say which one ("my math problem", "this", "the problem on my screen", "help me") and 2 or more regions could be what they mean, pick -1 so Milo asks instead of guessing. Two math problems + "my math problem" = -1. Milo's own windows (his chat, his notebook, his cards) are never a region: leave them out. Pixel coordinates in the screenshot.`,
      tools: [TARGET_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            { type: "text", text: `Screenshot is ${size.width}x${size.height}. Which part did they mean?` },
          ],
        },
      ],
    },
    TARGET_TOOL.name
  );
}

// ---------------------------------------------------------------------------------------------
// A dropdown is open: where is the option they want? (works for real menus and custom-drawn lists)
const OPTION_TOOL = {
  name: "option",
  description: "Where the wanted option is in the open list on screen.",
  input_schema: {
    type: "object",
    properties: { found: { type: "boolean" }, x: { type: "number" }, y: { type: "number" } },
    required: ["found"],
  },
};
export async function findOption(jpegBase64: string, size: { width: number; height: number }, text: string): Promise<{ x: number; y: number } | null> {
  const r = await callTool<{ found: boolean; x?: number; y?: number }>(
    {
      what: "screen",
      model: models.fast(),
      max_tokens: 200,
      system: "Is a dropdown LIST open on the student's screen (a menu of options showing, not just a closed box)? If yes, give the pixel center of the option matching what they want. found=false if no list is open, or if the closed box already shows that option.",
      tools: [OPTION_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
            { type: "text", text: `Screenshot is ${size.width}x${size.height}. Option wanted: "${text.slice(0, 120)}"` },
          ],
        },
      ],
    },
    OPTION_TOOL.name
  );
  return r.ok && r.data.found && typeof r.data.x === "number" && typeof r.data.y === "number" ? { x: r.data.x, y: r.data.y } : null;
}

// ---------------------------------------------------------------------------
// Studying a document section by section (studySection.ts): find the main headings, then teach one section
// from screenshots of all of it.
const HEADINGS_TOOL = {
  name: "headings",
  description: "List the main section headings visible in the document the student is studying.",
  input_schema: {
    type: "object",
    properties: {
      headings: {
        type: "array",
        description: "Top to bottom. Only MAIN sections (the biggest headings: 'Lab 3 Igneous rocks', 'Chapter 4: Cells', 'Unit 2', 'Practice final', 'Answer key'). NOT sub-headings inside a section, NOT numbered questions or steps, NOT anything in sidebars, chat lists, menus or Milo's own windows.",
        items: {
          type: "object",
          properties: { text: { type: "string", description: "The heading exactly as printed." }, y: { type: "number", description: "Pixel y of the heading's center." }, x: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
          required: ["text", "y"],
        },
      },
    },
    required: ["headings"],
  },
};
export async function scanHeadings(jpegBase64: string, size: { width: number; height: number }): Promise<{ text: string; y: number; x?: number; width?: number; height?: number }[]> {
  const r = await callTool<{ headings: { text: string; y: number; x?: number; width?: number; height?: number }[] }>(
    {
      what: "study",
      model: models.fast(),
      max_tokens: 800,
      system: "You read the structure of a document on a student's screen. Report only the main section headings of the document itself, with exact text and pixel positions.",
      tools: [HEADINGS_TOOL],
      tool_choice: { type: "auto" }, // a forced choice is refused by the newest models; callTool insists and retries
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } }, { type: "text", text: `Screenshot is ${size.width}x${size.height} pixels. List the main section headings visible, top to bottom.` }] }],
    },
    HEADINGS_TOOL.name
  );
  if (!r.ok || !Array.isArray(r.data.headings)) return [];
  return r.data.headings.filter((h) => h && typeof h.text === "string" && h.text.trim() && typeof h.y === "number" && h.y >= 0 && h.y <= size.height).sort((a, b) => a.y - b.y);
}

const SECTION_TOOL = {
  name: "teach_section",
  description: "Teach one whole section of the student's document, only from what it says.",
  input_schema: {
    type: "object",
    properties: {
      topic: { type: "string", description: "The section's name, e.g. 'Lab 2 Minerals'." },
      intro: { type: "string", description: "One short spoken line: which section and how many parts you'll cover. E.g. 'Lab 2, Minerals. Five things to know.'" },
      steps: {
        type: "array",
        description: "4 to 10 steps that together cover EVERYTHING in the section, in the section's own order: every sub-heading, list, table, diagram caption and worked example.",
        items: {
          type: "object",
          properties: {
            say: { type: "string", description: "What Milo says: one to three casual sentences, plain words, for text-to-speech (no symbols or LaTeX)." },
            write: { type: "string", description: "Short notebook line for this step. Math in $...$ LaTeX allowed." },
          },
          required: ["say", "write"],
        },
      },
      summary: { type: "string", description: "One or two sentences: the takeaways to remember for the test." },
      notes: { type: "string", description: "A faithful, compact copy of the section's content (key terms, facts, numbers, steps, table rows), up to about 2,500 characters, so Milo can quiz, sketch or make flashcards from it later." },
    },
    required: ["topic", "intro", "steps", "summary", "notes"],
  },
};
export async function teachSectionAI(shots: { b64: string; size: { width: number; height: number } }[], section: string, request: string, next: string | null) {
  const r = await callTool<{ topic: string; intro: string; steps: { say: string; write: string }[]; summary: string; notes: string }>(
    {
      what: "study",
      max_tokens: 5000,
      system: `${persona()}
You are teaching the student ONE section of the document open on their screen: "${section}". The screenshots show that section from its heading down (in order; later ones are further down the page). Other sections may peek in at the edges: ignore everything above the "${section}" heading and everything from the next section's heading on${next ? ` ("${next}")` : ""}.
Teach ONLY what this section says. Cover all of it, in its order: every sub-heading, list, table, worked example and figure caption. You may explain a term from the page in plain words, but never add topics, facts or numbers the section doesn't contain, and never say you don't have their handout: it's on the screenshots.
Never promise to move on, wait, or ask them to say next: the app handles moving to the next section.`,
      tools: [SECTION_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            ...shots.map((s) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: s.b64 } })),
            { type: "text", text: `Section: "${section}". ${shots.length} screenshot${shots.length > 1 ? "s" : ""}, top to bottom. The student said: "${request.slice(0, 400)}"` },
          ],
        },
      ],
    },
    SECTION_TOOL.name
  );
  if (!r.ok) {
    lastSectionError = `${r.text} [${lastApiError}]`;
    bb("study", "teach_failed", { why: r.text.slice(0, 120) });
    return null;
  }
  const d = r.data;
  // some models hand back the steps as a JSON string, or as plain strings: take them either way
  let raw: unknown = d.steps;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = [];
    }
  }
  const steps = (Array.isArray(raw) ? raw : [])
    .map((x) => (typeof x === "string" ? { say: x, write: "" } : x as { say?: string; write?: string }))
    .filter((x): x is { say: string; write: string } => !!x && typeof x.say === "string" && !!x.say.trim())
    .map((x) => ({ say: x.say, write: String(x.write ?? "") }));
  if (!steps.length) {
    lastSectionError = `no steps (${typeof d.steps})`;
    bb("study", "teach_empty", { type: typeof d.steps });
    return null;
  }
  return { topic: d.topic || section, intro: noSetTalk(d.intro || ""), steps, summary: noSetTalk(d.summary || ""), notes: String(d.notes ?? "").slice(0, 4000) };
}
/** Why the last section lesson failed (for the log and the bench). */
export let lastSectionError = "";
