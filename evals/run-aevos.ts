// `npm run eval:aevos` : does Milo know his own app? Loosely worded questions, the way students type them, to the REAL AI: the router
// first (it must stay talk, not start a job), then his answer (true, from the guide in src/main/aevosGuide.ts). Also the router's
// Aevos cases. Prints every answer, so a person can read them. Needs ANTHROPIC_API_KEY. A few cents per run.
import path from "node:path";
import dotenv from "dotenv";
import { askMilo, classify, setNewHome, type RouteCtx } from "../src/main/brain";
import { asksWhatHeDoes, guideFor } from "../src/main/aevosGuide";
import { onLog } from "../src/main/blackbox";
import { aiErrorListener } from "./aiErrorReport";
import { CASES } from "./router.cases";

dotenv.config({ path: path.join(__dirname, "..", ".env") });
const CTX: RouteCtx = { aevos: { classes: [{ name: "Introduction to Criminal Justice" }, { name: "Elementary Statistics" }, { name: "Principles of Marketing" }] } };

type Q = { say: string; before?: string[]; kinds?: string[]; /** each must be in the answer */ has: RegExp[]; not?: RegExp[]; about: string };
const DENIES = /^(?:no\b|nope|unfortunately)|\b(?:i|aevos) (?:don'?t|doesn'?t|do not|does not) have (?:a |an |any )|\bthere(?:'s| is| are) no\b|\bi can'?t (?:do that|listen|record)\b/i;
export const ASKS: Q[] = [
  // things he has: never "no", and the real way in
  { about: "lecture", say: "my prof talks way too fast, is there anything in here that could just sit in class with me and get it all down", has: [/listen to (?:my |your )?lecture/i], not: [DENIES] },
  { about: "lecture", say: "ok so after class is over where am i supposed to find what you wrote", before: ["how does the lecture thing work"], has: [/library/i], not: [DENIES] },
  { about: "friends", say: "me and my roommate both have the stats exam friday, any way we can do this together on here", has: [/friends/i, /code|with a friend/i], not: [DENIES] },
  { about: "voice", say: "everything you write sounds like a robot lol can it sound like how i actually talk", has: [/write like me/i], not: [DENIES] },
  { about: "due", say: "is there somewhere that shows me everything thats due so i dont have to keep checking d2l", has: [/my week|what'?s due|due this week/i], not: [DENIES] },
  { about: "flashcards", say: "i learn best with cards, do you do that kind of thing or do i need quizlet", has: [/flashcards?/i], not: [DENIES] },
  { about: "snap", say: "theres this one problem on a pdf i cant copy, whats the quickest way to show it to you", has: [/snap and solve|pick an area|⌘⇧2|box/i], not: [DENIES] },
  { about: "lockin", say: "i keep ending up on tiktok when im supposed to be studying, got anything for that", has: [/lock in/i], not: [DENIES] },
  { about: "privacy", say: "wait are you watching my screen all the time??", has: [/only|when you ask/i], not: [/\bi (?:always|constantly) (?:watch|look)/i] },
  { about: "privacy", say: "how do i get you to forget all the stuff you know about me", has: [/forget everything/i, /settings/i] },
  { about: "undo", say: "you just did something i didnt want, where do i see it and take it back", kinds: ["chat", "undo", "aevos"], has: [/what milo did|undo/i] },
  { about: "connect", say: "my classes arent showing up in here what did i do wrong", has: [/connect|my classes are/i] },
  { about: "files", say: "can i give you my slides or do i have to copy paste everything", has: [/paperclip|drop|attach|add/i], not: [DENIES] },
  { about: "submit", say: "so do you turn in the assignment too when its done or is that on me", has: [/you|never|yourself/i], not: [/\bi(?:'ll| will| can) (?:submit|turn it in)\b/i] },
  { about: "talk", say: "i hate typing can we just talk", has: [/⌘⇧Space|cmd|command|talk to milo|hands-free/i], not: [DENIES] },
  { about: "chats", say: "how would i get back to that convo we had last week about elasticity", kinds: ["chat", "aevos"], has: [/library|⌘K|search/i] },
  // things he does not have: he says so, and never makes one up
  { about: "phone", say: "is there an app for my phone too so i can use this on the bus", has: [/\bmac\b|don'?t know of|not (?:one|yet|that i know)|no\b/i], not: [/\b(?:app store|download (?:it|the app)|google play|ios app is)\b/i] },
  { about: "group", say: "can like five of us be in one of those shared screens", has: [/\btwo\b|\bone friend\b|\b2\b|don'?t know|not sure/i], not: [/\bup to (?:five|5|ten|10)\b|\byes\b/i] },
  { about: "calendar", say: "does it do google classroom or just d2l", has: [/d2l/i], not: [/\byes,? (?:it|i|aevos)\b.*classroom/i] },
  // school, not Aevos: a normal answer, and no tour of the app
  { about: "school", say: "whats the difference between a felony and a misdemeanor again", has: [/felon/i], not: [/all tools|sidebar/i] },
  { about: "school", say: "im so stressed about finals", has: [/./], not: [/error/i] },
];

async function main() {
  onLog(aiErrorListener());
  if (!process.env.ANTHROPIC_API_KEY) return console.log("No ANTHROPIC_API_KEY: skipping.");
  setNewHome(() => true);
  let bad = 0;
  const pick = process.env.EVAL_FILTER ? new RegExp(process.env.EVAL_FILTER, "i") : null;
  const list = ASKS.filter((q) => !pick || pick.test(q.say) || pick.test(q.about));
  const lines: string[] = Array(list.length).fill("");
  const one = async (q: Q, i: number) => {
    const local = guideFor(q.say) || asksWhatHeDoes(q.say);
    const rt = await classify(q.say, CTX);
    const kindOk = !rt.failed && (q.kinds ?? ["chat"]).includes(rt.kind);
    const h = [...(q.before ?? []).flatMap((b) => [{ role: "user" as const, content: b }, { role: "assistant" as const, content: "Say “listen to my lecture” and I listen, stay quiet, and turn it into notes." }]), { role: "user" as const, content: q.say }];
    const a = await askMilo(h);
    const miss = q.has.filter((r) => !r.test(a.text)), said = (q.not ?? []).filter((r) => r.test(a.text));
    const ok = a.ok && kindOk && !miss.length && !said.length;
    if (!ok) bad++;
    lines[i] = `${ok ? "PASS" : "FAIL"} [${q.about}] ${JSON.stringify(q.say)}${local ? " (answered with no AI)" : ""}\n     route ${rt.kind}${rt.place ? `/${rt.place}` : ""}${kindOk ? "" : "  <- WRONG ROUTE"}\n     MILO: ${a.text.replace(/\n+/g, " / ")}${miss.length ? `\n     missing ${miss.join(" ")}` : ""}${said.length ? `\n     must not say ${said.join(" ")}` : ""}`;
  };
  await one(list[0], 0); // (first alone: the rest then read the prompt from the cache)
  for (let i = 1; i < list.length; i += 4) await Promise.all(list.slice(i, i + 4).map((q, k) => one(q, i + k)));
  console.log(lines.join("\n"));
  const cases = pick ? [] : CASES.filter((c) => c.ctx && "aevos" in c.ctx);
  let good = 0;
  for (let i = 0; i < cases.length; i += 4)
    await Promise.all(
      cases.slice(i, i + 4).map(async (c) => {
        const got = await classify(c.say, c.ctx ?? {}), kinds = Array.isArray(c.expect.kind) ? c.expect.kind : [c.expect.kind];
        const ok = !got.failed && kinds.includes(got.kind as never) && (!c.expect.app || got.kind !== "kit" || got.app === c.expect.app) && (!c.expect.after || !!String(got.after ?? "").trim());
        if (ok) good++;
        else console.log(`FAIL [router] ${JSON.stringify(c.say)} wanted ${kinds.join("|")}, got ${JSON.stringify(got)}`);
      })
    );
  console.log(`\nQuestions about Aevos: ${list.length - bad}/${list.length}.  Router, Aevos cases: ${good}/${cases.length}.`);
  if (bad || good < cases.length) process.exit(1);
}
void main();
