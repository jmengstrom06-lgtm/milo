// Write Like Me: teach Milo how you sound (your papers, or five questions out loud), then hand him a draft.
import { useEffect, useRef, useState } from "react";
import type { Change, VoiceState } from "../../../main/ownVoice";
import type { Heard, Rewrite } from "../../../main/ownVoiceIpc";
import { encodeWav } from "../../lectureRecorder";

type Milo = Window["milo"];
/** Asked one at a time. Easy to answer, nothing private, and each brings out another side of how they talk. */
export const QUESTIONS = [
  "Tell me about something you learned this year, and why it matters.",
  "Pick one of your classes. What is it really about?",
  "Take something people argue about in school or sports. Which side are you on, and why?",
  "Explain something you're good at to someone who has never done it.",
  "What is one thing you would change about how college works? Make your case.",
];
export const MAX_SECONDS = 180;
/** What they said, pasted or got back and haven't used yet: still here when they look at another page (this window only). */
type Kept = { n: number; said: string; paper: string | null; draft: string; out: Extract<Rewrite, { ok: true }> | null; no: Set<number>; run: Promise<Rewrite> | null };
export const nothingKept = (): Kept => ({ n: 0, said: "", paper: null, draft: "", out: null, no: new Set(), run: null });
let kept = nothingKept();
/** A rewrite goes on when they leave the page, and what came of it is there when they come back. Asked twice, it is one. */
export function rewriteKept(k: Kept, ask: () => Promise<Rewrite>): Promise<Rewrite> {
  return (k.run ??= ask()
    .catch((): Rewrite => ({ ok: false, text: "That didn't work. Try again." }))
    .then((r) => {
      k.run = null;
      if (r.ok) ((k.out = r), (k.no = new Set()));
      return r;
    }));
}
const HEAR: Record<Exclude<Heard, { ok: true }>["why"], string> = {
  paused: "Milo is paused. Turn him back on first.",
  getting_ready: "I'm still getting ready to hear you on this Mac. Give me a few minutes, or type your answer.",
  quiet: "I couldn't hear you. Move closer and try again.",
  failed: "I couldn't make out the words. Try again, or type it.",
  bad: "That was too short. Try again.",
};
/** The draft with the changes they said yes to. */
export function applied(draft: string, changes: Change[], no: Set<number>): string {
  // paragraph by paragraph, counted the way paragraphs() counts them, so blank lines, indents and headings stay theirs
  let i = -1;
  return draft
    .split("\n")
    .map((l) => {
      const own = l.trim();
      if (!own) return l;
      i++;
      const c = no.has(i) ? undefined : changes.find((x) => x.i === i && x.before === own);
      return c ? l.replace(own, () => c.after) : l;
    })
    .join("\n");
}

/** The mic, for one answer at a time: open only between Record and Stop. */
export class Answer {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private frames: Float32Array[] = [];
  private dead = false;
  async start(onLevel: (v: number) => void) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    if (this.dead) return stream.getTracks().forEach((t) => t.stop()); // Stop was pressed while macOS was asking
    this.stream = stream;
    this.ctx = new AudioContext({ sampleRate: 16000 });
    this.node = this.ctx.createScriptProcessor(4096, 1, 1);
    this.node.onaudioprocess = (e) => {
      const f = new Float32Array(e.inputBuffer.getChannelData(0));
      this.frames.push(f);
      onLevel(Math.min(1, Math.sqrt(f.reduce((a, x) => a + x * x, 0) / f.length) * 9));
    };
    this.ctx.createMediaStreamSource(stream).connect(this.node);
    this.node.connect(this.ctx.destination); // (needed for it to run; it plays silence)
  }
  /** Closes the mic at once. The sound is returned once and not kept here. */
  stop(): ArrayBuffer {
    this.dead = true;
    if (this.node) this.node.onaudioprocess = null;
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close().catch(() => {});
    const wav = encodeWav(this.frames, 16000);
    this.frames = [];
    return wav;
  }
}

function Talk({ M, paused, onRecording, onDone, onState }: { M: Milo; paused: boolean; /** the wake listener looks away while this is true */ onRecording: (on: boolean) => void; onDone: () => void; onState: (s: VoiceState) => void }) {
  const [n, setN] = useState(kept.n);
  const [on, setOn] = useState(false);
  const [starting, setStarting] = useState(false);
  const [ears, setEars] = useState<{ ready: boolean; can: boolean } | null>(null);
  useEffect(() => {
    let gone = false, t = 0;
    const look = () =>
      void M.ownVoice.ask<{ ready: boolean; can: boolean }>({ do: "ears" }).then(
        (e) => {
          if (gone) return;
          setEars(e);
          if (!e.ready && e.can) t = window.setTimeout(look, 3000);
        },
        () => !gone && setEars({ ready: false, can: false })
      );
    look();
    return () => ((gone = true), window.clearTimeout(t));
  }, [M]);
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState(0);
  const [level, setLevel] = useState(0);
  const [text, setText] = useState(kept.said);
  useEffect(() => void ((kept.n = n), (kept.said = text)), [n, text]);
  const [note, setNote] = useState("");
  const [refused, setRefused] = useState(""); // the answer that couldn't be kept, when they were leaving: a second press leaves it
  const rec = useRef<Answer | null>(null);
  const tell = useRef(onRecording);
  tell.current = onRecording;
  useEffect(() => tell.current(on || starting), [on, starting]);
  useEffect(() => () => (rec.current?.stop(), (rec.current = null), tell.current(false)), []); // leaving the page closes the mic
  const stop = async () => {
    const r = rec.current;
    rec.current = null;
    if (!r) return;
    const wav = r.stop();
    setOn(false);
    setLevel(0);
    setBusy(true);
    const h = await M.ownVoice.hear(wav).catch((): Heard => ({ ok: false, why: "failed" }));
    setBusy(false);
    if (h.ok) ((kept.said = kept.said ? `${kept.said} ${h.text}` : h.text), setText((t) => (t ? `${t} ${h.text}` : h.text)));
    else setNote(HEAR[h.why]);
  };
  useEffect(() => {
    if (!paused || !rec.current) return;
    rec.current.stop(); // paused means paused: the mic closes and what it heard is dropped
    rec.current = null;
    setOn(false);
    setStarting(false);
    setNote(HEAR.paused);
  }, [paused]);
  const stopRef = useRef(stop);
  stopRef.current = stop;
  const start = async () => {
    if (rec.current) return; // one at a time, however fast they click
    setNote("");
    setSecs(0);
    const r = new Answer();
    rec.current = r;
    setStarting(true);
    try {
      if (!(await M.micAccess())) throw new Error("no");
      if (rec.current !== r) return;
      await r.start(setLevel);
      if (rec.current === r) setOn(true);
      else r.stop(); // they left or paused while the mic was opening
    } catch {
      r.stop();
      if (rec.current === r) rec.current = null;
      setNote("I can't use the microphone. Allow it in System Settings, or type your answer.");
    } finally {
      setStarting(false);
    }
  };
  useEffect(() => {
    if (!on) return;
    if (document.hidden) return void stopRef.current(); // hidden while macOS was asking
    const t = window.setInterval(() => setSecs((s) => s + 1), 1000);
    const away = () => document.hidden && void stopRef.current(); // never recording from a window nobody can see
    document.addEventListener("visibilitychange", away);
    return () => (window.clearInterval(t), document.removeEventListener("visibilitychange", away));
  }, [on]);
  useEffect(() => {
    if (on && secs >= MAX_SECONDS) void stopRef.current();
  }, [on, secs]);
  /** `leaving`: they are done talking. What they said last is kept first. */
  const keep = async (leaving = false) => {
    if (leaving && (!text.trim() || refused === text)) return setText(""), (kept.said = ""), onDone();
    if (leaving) setRefused(text);
    const r = await M.ownVoice.ask<{ state: VoiceState; problems: { why: string }[] }>({ do: "talk", title: QUESTIONS[n], text }).catch(() => null);
    if (!r) return setNote("I couldn't save that. Try again.");
    if (r.problems[0]) return setNote(r.problems[0].why);
    onState(r.state);
    setText("");
    setNote("");
    ((kept.said = ""), (kept.n = n + 1 >= QUESTIONS.length ? 0 : n + 1));
    if (leaving || n + 1 >= QUESTIONS.length) onDone();
    else setN(n + 1);
  };
  return (
    <section className="bx-work bx-talk" aria-label="Talk to Milo">
      <p className="bx-sub">
        Question {n + 1} of {QUESTIONS.length}. Answer like you're explaining it to your professor.
      </p>
      <h2 aria-live="polite">{QUESTIONS[n]}</h2>
      <div className="bx-rec">
        {on ? (
          <button className="bx-go stop" onClick={() => void stop()}>
            Stop
          </button>
        ) : (
          <button className="bx-go" disabled={busy || paused || starting || !ears?.ready} onClick={() => void start()}>
            {busy ? "Writing it down" : text ? "Say more" : "Record"}
          </button>
        )}
        {on ? (
          <span className="live">
            <i style={{ transform: `scale(${0.7 + level * 0.8})` }} aria-hidden="true" /> <span role="status">Recording</span>
            <span aria-hidden="true">
              {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}
            </span>
          </span>
        ) : (
          <span role="status">
            {ears && !ears.can
              ? "This Mac can't turn your speech into words on its own, so type your answers."
              : ears && !ears.ready
                ? "Getting ready to hear you on this Mac. You can type while you wait."
                : "The mic is on only while you record. I keep the words, never the sound."}
          </span>
        )}
      </div>
      <label htmlFor="bx-said" className="hb-sr">
        What you said
      </label>
      <textarea id="bx-said" value={text} rows={5} placeholder="Your words show up here. You can fix them, or just type." onChange={(e) => setText(e.target.value)} />
      {note && <p className="bx-problem" role="alert">{note}</p>}
      <footer>
        <button className="bx-go" disabled={!text.trim() || on || busy} onClick={() => void keep()}>
          {n + 1 === QUESTIONS.length ? "Finish" : "Next question"}
        </button>
        {n + 1 < QUESTIONS.length && (
          <button className="bx-link" disabled={on || busy || starting} onClick={() => (setN(n + 1), setText(""), setNote(""))}>
            Skip this one
          </button>
        )}
        <button className="bx-link" disabled={on || busy || starting} onClick={() => void keep(true)}>
          {refused && refused === text ? "Leave without this answer" : "I'm done talking"}
        </button>
      </footer>
    </section>
  );
}

export default function VoicePage({ M, paused, onRecording }: { M: Milo; paused: boolean; onRecording: (on: boolean) => void }) {
  const [v, setV] = useState<VoiceState | null>(null);
  const [talk, setTalk] = useState(false);
  const [busy, setBusy] = useState<"" | "learn" | "rewrite" | "files">("");
  const [problems, setProblems] = useState<string[]>([]);
  const [draft, setDraft] = useState(kept.draft);
  const [out, setOut] = useState<Extract<Rewrite, { ok: true }> | null>(kept.out);
  const [no, setNo] = useState<Set<number>>(kept.no);
  const [copied, setCopied] = useState(false);
  const [paper, setPaper] = useState<string | null>(kept.paper); // one they paste in
  const here = useRef(true);
  useEffect(() => void ((kept.draft = draft), (kept.no = no), (kept.paper = paper)), [draft, no, paper]);
  useEffect(() => {
    here.current = true;
    if (kept.run) void rewrite(); // (asked before they looked at another page)
    return () => void (here.current = false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [card, setCard] = useState<string | null>(null);
  useEffect(() => void M.ownVoice.ask({ do: "get" }).then((r) => setV(r.state)).catch(() => setProblems(["I couldn't open what I know about your writing."])), []);
  if (!v) return <div className="bx-page">{problems[0] && <p className="bx-problem">{problems[0]}</p>}</div>;
  const words = v.samples.reduce((a, s) => a + s.words, 0);
  const fresh = v.samples.some((s) => s.at > v.learned);
  /** One change (on or off, take out, forget, the card). True when it was really saved. */
  const change = async (a: Parameters<Milo["ownVoice"]["ask"]>[0]): Promise<boolean> => {
    const r = await M.ownVoice.ask(a).catch(() => null);
    if (r) setV(r.state);
    const p = r ? r.problems.map((x) => x.why) : ["That didn't work. Try again."];
    setProblems(p);
    return !p.length;
  };
  const learn = async () => {
    setBusy("learn");
    const r = await M.ownVoice.ask<{ ok: boolean; state?: VoiceState; text?: string }>({ do: "learn" }).catch(() => ({ ok: false, text: "That didn't work. Try again.", state: undefined }));
    setBusy("");
    if (r.ok && r.state) (setV(r.state), setCard(null), setProblems([]));
    else setProblems([r.text ?? "That didn't work. Try again."]);
  };
  const files = async () => {
    setBusy("files");
    const r = await M.ownVoice.ask<{ state: VoiceState; problems: { name: string; why: string }[] }>({ do: "files" }).catch(() => null);
    setBusy("");
    if (!r) return setProblems(["I couldn't open those."]);
    setV(r.state);
    setProblems(r.problems.map((p) => (p.name ? `${p.name}: ${p.why}` : p.why)));
  };
  const paste = async () => {
    const r = await M.ownVoice.ask<{ state: VoiceState; problems: { why: string }[] }>({ do: "paste", text: paper ?? "" }).catch(() => null);
    if (!r) return setProblems(["I couldn't save that."]);
    setProblems(r.problems.map((p) => p.why));
    if (!r.problems.length) (setV(r.state), setPaper(null));
  };
  async function rewrite() {
    setBusy("rewrite");
    setOut((kept.out = null));
    const r = await rewriteKept(kept, () => M.ownVoice.ask<Rewrite>({ do: "rewrite", text: draft }));
    if (!here.current) return;
    setBusy("");
    if (r.ok) (setOut(r), setNo(new Set()), setProblems([]));
    else setProblems([r.text]);
  }
  return (
    <div className="bx-page bx-voice">
      <p className="bx-sub">{v.samples.length ? "Milo uses this when he writes papers, posts and edits for you." : "Show Milo how you sound. He'll write that way."}</p>

      {talk ? (
        <Talk M={M} paused={paused} onRecording={onRecording} onState={setV} onDone={() => setTalk(false)} />
      ) : (
        <div className="bx-ways">
          <button onClick={() => setTalk(true)}>
            <b>Answer five questions out loud</b>
            <small>About 5 minutes</small>
          </button>
          <button disabled={!!busy} onClick={() => void files()}>
            <b>Add your papers</b>
            <small>3 to 5 you wrote yourself, without AI</small>
          </button>
          {paper === null && (
            <button className="bx-link" onClick={() => setPaper("")}>
              Or paste one
            </button>
          )}
        </div>
      )}
      {paper !== null && !talk && (
        <section className="bx-work" aria-label="Paste a paper">
          <label htmlFor="bx-paper" className="hb-sr">
            Your paper
          </label>
          <textarea id="bx-paper" autoFocus rows={8} value={paper} placeholder="Paste something you wrote yourself" onChange={(e) => setPaper(e.target.value)} />
          <footer>
            <button className="bx-go" disabled={!paper.trim()} onClick={() => void paste()}>
              Add it
            </button>
            <button className="bx-link" onClick={() => setPaper(null)}>
              Cancel
            </button>
          </footer>
        </section>
      )}
      {problems.map((p) => (
        <p key={p} className="bx-problem" role="alert">
          {p}
        </p>
      ))}

      {v.samples.length > 0 && !talk && (
        <section className="bx-work" aria-label="How you sound">
          <header>
            <div>
              <h2>How you sound</h2>
              <p className="bx-sub">
                From {v.samples.length === 1 ? "1 piece" : `${v.samples.length} pieces`}, {words.toLocaleString("en-US")} words
              </p>
            </div>
            <label className="bx-switch">
              <input type="checkbox" checked={v.on} onChange={(e) => void change({ do: "set", on: e.target.checked })} /> Use it when Milo writes
            </label>
          </header>
          {card !== null ? (
            <>
              <label htmlFor="bx-card" className="hb-sr">
                How you sound, one habit a line
              </label>
              <textarea id="bx-card" rows={8} value={card} onChange={(e) => setCard(e.target.value)} />
            </>
          ) : (
            v.card.length > 0 && (
              <ul>
                {v.card.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )
          )}
          <footer>
            {card !== null ? (
              <>
                <button className="bx-go" onClick={() => void change({ do: "set", card: card.split("\n") }).then((ok) => ok && setCard(null))}>
                  Save
                </button>
                <button className="bx-link" onClick={() => setCard(null)}>
                  Cancel
                </button>
              </>
            ) : (
              <>
                {(!v.card.length || fresh) && (
                  <button className="bx-go" disabled={!!busy} onClick={() => void learn()}>
                    {busy === "learn" ? "Reading how you write" : v.card.length ? "Learn again" : "Learn how I sound"}
                  </button>
                )}
                {v.card.length > 0 && (
                  <button className="bx-link" onClick={() => setCard(v.card.join("\n"))}>
                    Fix it
                  </button>
                )}
                {v.edited && fresh && <span>Learning again replaces what you typed.</span>}
              </>
            )}
          </footer>
          <details>
            <summary>What Milo learned from</summary>
            {v.samples.map((s) => (
              <div key={s.id} className="bx-sample">
                <span>
                  {s.title}
                  <small>
                    {s.kind === "talk" ? "You talking" : "Paper"}, {s.words.toLocaleString("en-US")} words
                  </small>
                </span>
                <button className="bx-link" aria-label={`Take out ${s.title}`} onClick={() => void change({ do: "remove", id: s.id })}>
                  Take out
                </button>
              </div>
            ))}
            <button className="bx-link" onClick={() => window.confirm("Forget everything about how you write? What you added goes too. This can't be undone.") && void change({ do: "forget" }).then((ok) => ok && (setOut((kept.out = null))))}>
              Forget everything about how I write
            </button>
          </details>
        </section>
      )}

      {v.samples.length > 0 && !talk && (
        <section className="bx-work" aria-label="A draft in your voice">
          <h2>Put a draft in your voice</h2>
          {!out ? (
            <>
              <label htmlFor="bx-draft" className="hb-sr">
                Your draft
              </label>
              <textarea id="bx-draft" rows={8} value={draft} placeholder="Paste your draft here" disabled={busy === "rewrite"} onChange={(e) => setDraft(e.target.value)} />
              <footer>
                <button className="bx-go" disabled={!!busy || !draft.trim()} onClick={() => void rewrite()}>
                  {busy === "rewrite" ? "Rewriting" : "Make it sound like me"}
                </button>
                <span>If a number, quote, citation or name changes, I keep your paragraph.</span>
              </footer>
            </>
          ) : (
            <>
              <p className="bx-sub" aria-live="polite">
                {out.changes.length ? `${out.changes.length} of ${out.paragraphs.length} paragraphs changed. You pick.` : "It already sounds like you. Nothing changed."}
                {out.kept > 0 && ` I left ${out.kept} alone because the rewrite changed more than the sound.`}
              </p>
              {out.changes.map((c) => (
                <div key={c.i} className="bx-pair" data-no={no.has(c.i) ? "" : undefined}>
                  <p>
                    <small>Before</small>
                    {c.before}
                  </p>
                  <p>
                    <small>Sounds like you</small>
                    {c.after}
                  </p>
                  <div>
                    <span>{c.why}</span>
                    <button className="bx-quiet" onClick={() => setNo((s) => (s.has(c.i) ? new Set([...s].filter((x) => x !== c.i)) : new Set([...s, c.i])))}>
                      {no.has(c.i) ? "Use the new one" : "Keep mine"}
                    </button>
                  </div>
                </div>
              ))}
              <footer>
                <button
                  className="bx-go"
                  onClick={() =>
                    void navigator.clipboard.writeText(applied(draft, out.changes, no)).then(
                      () => (setProblems([]), setCopied(true), window.setTimeout(() => setCopied(false), 1800)),
                      () => (setCopied(false), setProblems(["I couldn't copy it."]))
                    )
                  }
                >
                  {copied ? "Copied" : "Copy the draft"}
                </button>
                <button className="bx-link" onClick={() => (setOut((kept.out = null)), setDraft(""))}>
                  Another draft
                </button>
              </footer>
            </>
          )}
        </section>
      )}
      <p className="bx-fine">Kept on this Mac, and in your account once you sign in with your email, so it works on your phone too. Milo's AI reads your pieces when you press Learn, and a few passages each time he writes for you. Read every change before you use it, and follow your class's rules on AI.</p>
    </div>
  );
}
