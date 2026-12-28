// Talk into the message box, the way ChatGPT and Claude do it: press the mic, speak, press the check, and your words are in
// the box to fix or send. Milo isn't asked anything until you send. (Talking WITH Milo is the other button.)
import { useEffect, useRef, useState } from "react";
import type { Heard } from "../../../main/ownVoiceIpc";
import { Icon } from "./Shell";
import { Answer, MAX_SECONDS } from "./VoicePage";

type Milo = Window["milo"];
const WHY: Record<string, string> = {
  paused: "Milo is paused. Turn him back on first.",
  getting_ready: "Getting ready to hear you on this Mac. The first time takes a few minutes.",
  quiet: "I couldn't hear you. Move closer and try again.",
  failed: "I couldn't make out the words. Try again.",
  bad: "That was too short. Try again.",
  mic: "I can't use the microphone. Allow it in System Settings.",
};
export type Dictation = { on: boolean; busy: boolean; secs: number; levels: number[]; note: string; start: () => void; done: () => void; cancel: () => void };
/** `onWords` gets the text once. `onRecording`: the wake listener looks away while this is true. */
export function useDictation(M: Milo, paused: boolean, onWords: (t: string) => void, onRecording?: (on: boolean) => void): Dictation {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const rec = useRef<Answer | null>(null), live = useRef(true);
  const say = useRef(onWords), tell = useRef(onRecording);
  say.current = onWords;
  tell.current = onRecording;
  const close = () => {
    const r = rec.current;
    rec.current = null;
    setOn(false);
    tell.current?.(false);
    return r?.stop() ?? null;
  };
  const shut = useRef(close);
  shut.current = close;
  useEffect(() => {
    live.current = true;
    return () => ((live.current = false), void shut.current()); // leaving closes the mic
  }, []);
  useEffect(() => {
    if (paused && rec.current) (shut.current(), setNote(WHY.paused));
  }, [paused]);
  const done = async () => {
    if (!rec.current) return;
    const wav = close();
    if (!wav) return;
    setBusy(true);
    const ears = await M.ownVoice.ask<{ ready: boolean; can: boolean }>({ do: "ears" }).catch(() => null);
    let h: Heard = await M.ownVoice.hear(wav).catch((): Heard => ({ ok: false, why: "failed" }));
    // a Mac that can't turn speech into words by itself uses the same service as talking to Milo
    if (!h.ok && h.why === "getting_ready" && ears && !ears.can) h = await M.stt(wav).then((r): Heard => (r.ok && r.text.trim() ? { ok: true, text: r.text.trim() } : { ok: false, why: "failed" }), (): Heard => ({ ok: false, why: "failed" }));
    if (!live.current) return;
    setBusy(false);
    if (h.ok) say.current(h.text);
    else setNote(WHY[h.why]);
  };
  const doneRef = useRef(done);
  doneRef.current = done;
  const start = async () => {
    if (rec.current || busy) return;
    if (paused) return setNote(WHY.paused);
    setNote("");
    const r = new Answer();
    rec.current = r;
    tell.current?.(true);
    try {
      const ears = await M.ownVoice.ask<{ ready: boolean; can: boolean }>({ do: "ears" }).catch(() => null);
      if (ears && !ears.ready && ears.can) throw new Error("getting_ready"); // said before they talk, not after
      if (!(await M.micAccess())) throw new Error("mic");
      if (rec.current !== r) return void r.stop();
      await r.start((v) => live.current && setLevels((l) => [...l.slice(-39), v]));
      if (rec.current !== r) return void r.stop();
      setSecs(0);
      setLevels([]);
      setOn(true);
    } catch (e) {
      if (rec.current === r) close();
      else r.stop();
      if (live.current) setNote(WHY[(e as Error).message] ?? WHY.mic);
    }
  };
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setSecs((s) => s + 1), 1000);
    const away = () => document.hidden && void doneRef.current(); // never recording from a window nobody can see
    document.addEventListener("visibilitychange", away);
    return () => (window.clearInterval(t), document.removeEventListener("visibilitychange", away));
  }, [on]);
  useEffect(() => {
    if (on && secs >= MAX_SECONDS) void doneRef.current();
  }, [on, secs]);
  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(""), 8000);
    return () => window.clearTimeout(t);
  }, [note]);
  return { on, busy, secs, levels, note, start: () => void start(), done: () => void done(), cancel: () => void close() };
}
/** What the message box shows while they talk. */
export function Speaking({ d }: { d: Dictation }) {
  return (
    <div className="bx-speak" role="group" aria-label="Speaking into the message box">
      <button type="button" className="bx-ic" aria-label="Throw it away" title="Throw it away" disabled={d.busy} onClick={d.cancel}>
        <Icon k="x" size={19} />
      </button>
      <div className="bx-wave" aria-hidden="true">
        {Array.from({ length: 40 }, (_, i) => (
          <i key={i} style={{ height: `${Math.max(8, Math.min(100, (d.levels[d.levels.length - 40 + i] ?? 0) * 100))}%` }} />
        ))}
      </div>
      <span role="status">{d.busy ? "Writing it down" : `${Math.floor(d.secs / 60)}:${String(d.secs % 60).padStart(2, "0")}`}</span>
      <button type="button" className="bx-ic bx-send" autoFocus aria-label="Done, write it down" title="Done" disabled={d.busy} onClick={d.done}>
        <Icon k="check" size={19} />
      </button>
    </div>
  );
}
/** Words that were spoken go after the ones already there. */
export const joined = (had: string, said: string) => (had.trim() ? `${had.trimEnd()} ${said}` : said);
