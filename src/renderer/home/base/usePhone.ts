// Work the student sent from their iPhone, run here as if they had typed it (src/main/phoneIpc.ts hands it over, one at a time).
import { useEffect, useRef, useState } from "react";
import type { PhoneSaid } from "../../../main/phoneLink";
import type { StartBody } from "../../../main/phoneJobs";
import { answerWords, goOn, newRun, sayOf, STOP, type Now, type Run } from "./phoneRun";
import type { PastChat } from "./chats";

type Bridge = Pick<Window["milo"], "phone" | "onPhone">;
type Deps = {
  M: Bridge;
  /** the new Home, not the demo */
  on: boolean;
  chat: (id: string) => PastChat | undefined;
  /** bring what is new in the account here, now */
  fetch: () => Promise<void>;
  /** a chat the account doesn't have (yet): one with this very id */
  make: (b: StartBody) => void;
  /** show that chat and say this in it. `id`: the name of their message, the same on the phone */
  say: (chatId: string, text: string, id: string) => void;
  stop: () => void;
  /** from now on, what Milo on this Mac writes in that chat is kept apart (null: no more) */
  listen: (chatId: string | null) => void;
  /** and this is it */
  wrote: () => Now["wrote"];
  now: () => Omit<Now, "wrote" | "quiet" | "now">;
};
const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
/** The name their words go by in the chat, on both devices, so they are there once. */
export const saidId = (jobId: string) => `job-${jobId}`;
export function usePhone(deps: Deps): PhoneSaid | null {
  const d = useRef(deps);
  d.current = deps;
  const run = useRef<Run | null>(null), [said, setSaid] = useState<PhoneSaid | null>(null);
  useEffect(() => {
    if (!deps.on) return;
    const { M } = d.current;
    let gone = false, seen = "", since = Date.now(), told = "";
    const take = async () => {
      const got = await M.phone({ do: "take" }).catch(() => null), b = got?.start;
      if (!b || gone) return;
      const ready = (ok: true | string) => M.phone({ do: "ready", id: b.id, ok });
      // the chat it is for, with its files: this Mac may not have heard of them yet
      const has = () => { const c = d.current.chat(b.body.chatId); return !!c && b.body.files.every((f) => c.files?.some((x) => x.id === f)); };
      for (let i = 0; i < 8 && !has(); i++) (await d.current.fetch().catch(() => {}), has() || (await wait(d.current.chat(b.body.chatId) || b.body.files.length || i < 2 ? 1500 : 0)));
      if (gone) return;
      if (!has() && b.body.files.length) return void ready("The files didn't reach your Mac yet. Try again in a minute.");
      if (!d.current.chat(b.body.chatId)) d.current.make(b.body);
      run.current = newRun(b.id, b.body.chatId, b.body.text, Date.now());
      d.current.listen(b.body.chatId);
      (seen = ""), (since = Date.now()), (told = "");
      void ready(true);
      d.current.say(b.body.chatId, b.body.text, saidId(b.id));
    };
    const offDo = M.onPhone((a) => {
      const r = run.current;
      if (a.do === "start") return void take();
      if (a.do === "now") return setSaid(a.said);
      if (!r || r.over || r.id !== a.id) return;
      const go = (text: string) => ((r.from = Date.now()), (r.asked = null), (since = Date.now()), d.current.say(r.chatId, text, `${saidId(r.id)}-${Date.now().toString(36)}`));
      if (a.do === "stop") return (r.held = null), (r.stopped = true), (since = Date.now()), d.current.stop();
      if (a.do === "hold") return void (r.held || r.stopped || ((r.held = { id: `hold-${Date.now().toString(36)}`, text: a.text }), d.current.stop()));
      if (r.held?.id === a.to) {
        r.held = null;
        if (a.text === STOP || /^(?:no|stop)\b/i.test(a.text)) return void ((r.stopped = true), (since = Date.now()));
        const on = goOn(r, { wrote: d.current.wrote(), job: d.current.now().job });
        if ("end" in on) return void ((r.over = true), (run.current = null), d.current.listen(null), M.phone({ do: "say", id: r.id, onScreen: false, says: { state: "done", steps: r.steps.map((s) => ({ ...s, state: "done" as const })), question: null, end: on.end } }));
        return go(on.say);
      }
      if (r.asked?.id !== a.to) return; // (that question is gone: its answer is no answer to anything else)
      if (a.text === STOP) return (r.stopped = true), (since = Date.now()), d.current.stop();
      go(answerWords(r, a.text, Date.now()));
    });
    void M.phone({ do: "said" }).then((x) => !gone && setSaid(x.said), () => {});
    void take(); // (sent while Aevos was still opening)
    const t = window.setInterval(() => {
      const r = run.current;
      if (!r) return;
      const n = d.current.now(), wrote = d.current.wrote(), mark = JSON.stringify([n.busy, n.steps, n.sweep, n.job, wrote.length, wrote.at(-1)?.text.length]);
      if (mark !== seen) (seen = mark), (since = Date.now());
      const s = sayOf(r, { ...n, wrote, quiet: Date.now() - since, now: Date.now() }), words = JSON.stringify(s);
      if (words !== told) (told = words), void M.phone({ do: "say", id: r.id, says: s, onScreen: !r.held && !r.over && (!!n.sweep || !!n.job && ["planning", "running", "checking"].includes(n.job.status)) });
      if (r.over) (run.current = null), d.current.listen(null);
    }, 700);
    return () => ((gone = true), offDo(), window.clearInterval(t));
  }, [deps.on]);
  return said;
}
