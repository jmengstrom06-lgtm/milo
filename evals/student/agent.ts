// The fake student: a small model playing a TCU student with one goal. Each turn it sees what Milo said and
// showed, and the page in front of it, and types the next thing a real student would. It knows nothing about
// how Milo works inside.
import type { MiloTurn, ModelCall, PageView, Scenario, StudentAction, TurnRecord } from "./types";

export const BASE_PERSONA = `You are a sophomore at TCU (Texas Christian University) using Milo, a study companion app that lives on your Mac (an animated frog). Your school uses D2L Brightspace.
You talk to Milo like a real college student: casual, short, lowercase, sometimes vague, sometimes with typos or voice-to-text mistakes (missing punctuation, a misheard word now and then). Never formal. Never explain how an app should work. You don't know anything about how Milo works inside.
You only know what's on your screen and what Milo tells you. Never invent facts about your classes.
Before typing you may do ONE thing on the page, like a real student: scroll, or click a link or button by its visible text (for example to open the syllabus or get back to the top of a worksheet). You never press Submit, Post, Start Quiz or anything that turns work in yourself.`;

const STUDENT_TOOL = {
  name: "student_turn",
  description: "What the student types to Milo next, or that they're done.",
  input_schema: {
    type: "object",
    properties: {
      done: { type: "boolean", description: "True if you got what you wanted, or you'd give up and close Milo now. Then message is empty." },
      action: { type: "string", enum: ["none", "scroll_down", "scroll_up", "scroll_top", "click"], description: "One thing you do on the page before typing (usually none)." },
      click_text: { type: "string", description: "For click: the visible text of the link or button, exactly as on the page." },
      message: { type: "string", description: "Exactly what you type next, in your own voice. Under 30 words." },
      why: { type: "string", description: "A few words on why (not shown to Milo)." },
    },
    required: ["done", "message"],
  },
};

/** What the AI's answer was like, for the error when it can't be used. (pure) */
export const cameBack = (stop: string | undefined, usage: { output_tokens?: number }) => `(stop_reason ${stop}, output_tokens ${usage.output_tokens})`;

/** Milo's reply the way it looks on screen. (pure) */
export function showMilo(m: MiloTurn | null): string {
  if (!m) return "(nothing yet)";
  if (m.error) return `(Milo showed an error: ${m.error})`;
  const parts = [m.said ? `Milo said: "${m.said}"` : "Milo said nothing."];
  const shown = [...m.shown, ...m.artifacts.map((a) => `[${a.kind}] ${a.text}`)].filter((x) => x.trim());
  if (shown.length) parts.push(`On Milo's card:\n${shown.join("\n").slice(0, 2500)}`);
  return parts.join("\n");
}

/** The whole chat so far, plain. (pure) */
export function chatSoFar(turns: TurnRecord[]): string {
  if (!turns.length) return "(no messages yet)";
  return turns.map((t, i) => `${i + 1}. ${t.did ? `(You ${t.did}.) ` : ""}You: ${t.student}\n   ${showMilo(t.milo).replace(/\n/g, "\n   ")}`).join("\n");
}

/** `did` = the student just scrolled or clicked: now it only types, looking at the page as it is after that. */
export function studentPrompt(s: Scenario, turns: TurnRecord[], page: PageView, turn: number, maxTurns: number, did?: string): { system: string; user: string } {
  const system = `${BASE_PERSONA}${s.persona ? `\n${s.persona}` : ""}
Your goal right now: ${s.goal}
Keep going until you have it, then say done. If Milo asks you something, answer it like a student would. If Milo gets it wrong, say so the way a student would. If you've clearly hit a dead end, say done.`;
  const steer = s.steer?.[turn];
  const user = [
    `Your screen: ${page.title || "(no title)"} (${page.url})`,
    `What the page shows (start):\n${page.text.slice(0, 1800) || "(empty)"}`,
    `The chat so far:\n${chatSoFar(turns)}`,
    steer ? `Do this now: ${steer}` : "",
    did ? `You just ${did}. The screen above is how it looks now. Type your message (no more scrolling or clicking this turn).` : "",
    `This is message ${turn + 1} of at most ${maxTurns}. What do you type next?`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system, user };
}

export type StudentMove = { done: boolean; message: string; why: string; usd: number; inTok: number; outTok: number; action?: StudentAction };
const ACTIONS = ["scroll_down", "scroll_up", "scroll_top", "click"];

/** One student turn: the opener is fixed, every later one comes from the model. */
export async function studentTurn(model: ModelCall, s: Scenario, turns: TurnRecord[], page: PageView, turn: number, maxTurns: number, did?: string): Promise<StudentMove> {
  if (turn === 0) return { done: false, message: s.opener, why: "opener", usd: 0, inTok: 0, outTok: 0 };
  const { system, user } = studentPrompt(s, turns, page, turn, maxTurns, did);
  const r = await model({ system, user, tool: STUDENT_TOOL, maxTokens: 1000 });
  const message = String(r.input.message ?? "").trim().slice(0, 400);
  if (r.input.message == null && r.input.done !== true) throw new Error(`no message and no done:true in the student's answer ${cameBack(r.stop, r.usage)}`);
  const done = r.input.done === true || !message;
  const kind = String(r.input.action ?? "none");
  const text = String(r.input.click_text ?? "").trim().slice(0, 120);
  const action = !did && !done && ACTIONS.includes(kind) && (kind !== "click" || text) ? ({ kind, ...(kind === "click" ? { text } : {}) } as StudentAction) : undefined;
  return { done, action, message: done ? "" : message, why: String(r.input.why ?? ""), usd: r.usd, inTok: (r.usage.input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0), outTok: r.usage.output_tokens ?? 0 };
}
