// Settings, Account: who is signed in on this Mac, and signing in with an email (a guest too, and someone whose sign-in ran out).
import { useEffect, useState } from "react";
import { resetsAt } from "../../main/limitWords";
import { leftLine, monthLine, type Month } from "../../main/monthWords";

export type Acct = { signedIn: boolean; email: string; guest?: boolean; again?: string; restarting?: true; others?: true; /** `npm run dev:test`: not the real server */ test?: true };
/** Asked before Sign out, and what is said after. */
export const OUT_ASK = "Your things are put away on this Mac, safe and whole, and Milo starts fresh for whoever uses it next. Sign in again and everything comes back.";
export const OUT_DONE = "Signed out. Your things are put away. Milo is restarting.";
export const OUT_FAILED = "I couldn't put your things away, so you're still signed in. This Mac may be full. Free up some space and try again.";
export const NO_NET = "That didn't work. Check your internet and try again.";
type Bridge = Pick<Window["milo"], "account" | "accountSend" | "accountVerify" | "accountSignOut">;

export default function AccountCard({ M, acct, onAcct }: { M: Bridge; acct: Acct | null; onAcct: (a: Acct) => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [leave, setLeave] = useState(false); // Sign out was pressed once: it says what happens
  const real = !!acct?.signedIn && !acct.guest;
  // signed in from the link in the email: nothing left to type
  useEffect(() => {
    if (real) (setStep("email"), setCode(""), setMsg(""));
  }, [real, acct?.email]);
  useEffect(() => {
    if (acct?.again) setEmail((e) => e || acct.again!);
  }, [acct?.again]);
  const run = async (go: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMsg("");
    await go().catch(() => setMsg(NO_NET));
    setBusy(false);
  };
  const send = () => {
    const em = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(em)) return setMsg("That doesn't look like an email.");
    void run(async () => {
      const r = await M.accountSend(em);
      setMsg(r.text);
      if (r.ok) setStep("code");
    });
  };
  const verify = () =>
    void run(async () => {
      const r = await M.accountVerify(email.trim(), code.trim());
      if (r.ok) (setStep("email"), setCode(""), onAcct(await M.account()));
      setMsg(r.text);
    });

  const out = () =>
    void run(async () => {
      const now = await M.accountSignOut();
      setLeave(false);
      onAcct(now);
      if (now.signedIn && !now.guest) setMsg(OUT_FAILED);
      else setMsg(now.restarting ? OUT_DONE : "Signed out.");
    });

  return (
    <>
      {acct?.test && <p className="hb-muted"><b>Test server.</b> Nothing here touches your real Aevos.</p>}
      {acct?.signedIn && (
        <div className="hb-set">
          <div>
            <b>
              <i className="hb-dot ok" aria-hidden="true" />
              {acct.email || "This Mac"}
            </b>
            <span>{leave && real ? OUT_ASK : acct.guest ? "Your account lives on this Mac. Your memory, classes and plans are saved." : "Signed in. Your classes, notes, dates and plans are on every device you sign in on."}</span>
          </div>
          {!acct.guest && !leave && (
            <button className="hb-ghost hb-sm" disabled={busy} onClick={() => (setMsg(""), setLeave(true))}>
              Sign out
            </button>
          )}
          {!acct.guest && leave && (
            <>
              <button className="hb-primary hb-sm" disabled={busy} onClick={out}>
                {busy ? "Signing out…" : "Sign out"}
              </button>
              <button className="hb-ghost hb-sm" disabled={busy} onClick={() => setLeave(false)}>
                Stay signed in
              </button>
            </>
          )}
        </div>
      )}
      {!!acct && !real && !acct.restarting && (
        <form className="hb-signin" onSubmit={(e) => (e.preventDefault(), step === "email" ? send() : verify())}>
          <div>
            <b>{acct.again ? "Sign in again" : "Sign in to sync"}</b>
            <span>{acct.again ? "Your sign-in ran out. Everything on this Mac is still here." : `Sign in to see your chats on every device. Your files, classes and plans come along.${acct.others ? " Signed in here before? Your own things come back, and what's here now stays for when nobody is signed in. New here? It comes with you." : acct.guest ? " You keep everything you have here." : ""}`}</span>
          </div>
          <div className="hb-teach">
            {step === "email" ? (
              <>
                <label htmlFor="hb-email" className="hb-sr">
                  Email
                </label>
                <input id="hb-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@tcu.edu" />
                <button className="hb-primary hb-sm" type="submit" disabled={busy}>
                  {busy ? "Sending…" : "Email me a link"}
                </button>
              </>
            ) : (
              <>
                <label htmlFor="hb-code" className="hb-sr">
                  Code or link from the email
                </label>
                <input id="hb-code" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Or paste the link or code" />
                <button className="hb-primary hb-sm" type="submit" disabled={busy || !code.trim()}>
                  {busy ? "Checking…" : "Sign in"}
                </button>
                <button className="hb-ghost hb-sm" type="button" onClick={() => (setStep("email"), setMsg(""))}>
                  Back
                </button>
              </>
            )}
          </div>
        </form>
      )}
      {msg && (
        <p className="hb-muted" role="status">
          {msg}
        </p>
      )}
    </>
  );
}

export const DELETE_WORDS = "delete my account";
/** Delete my account: what goes, said plainly, and only after they typed the words. */
export function DeleteAccount({ M, email }: { M: Pick<Window["milo"], "accountDelete">; email: string }) {
  const [open, setOpen] = useState(false), [words, setWords] = useState(""), [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  const right = words.trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "") === DELETE_WORDS;
  const go = async () => {
    if (!right || busy) return;
    setBusy(true);
    setMsg("");
    const r = await M.accountDelete(words).catch(() => null);
    setBusy(false);
    setMsg(r?.text ?? NO_NET);
    if (r?.ok) (setOpen(false), setWords(""));
  };
  return (
    <>
      <div className="hb-set">
        <div>
          <b>Delete my account</b>
          <span>{open ? `This deletes ${email}, for good, on every device: your chats and the files in them, notes, cards, papers, homework, dates, what you put in study rooms, and what Milo learned about you. It clears them from this Mac too. Google Docs you made stay in your Google Drive. One number stays until the month is over: how much AI you used, without your name or email. Nobody can bring it back.` : "Everything in it goes, on every device."}</span>
        </div>
        {!open && <button className="hb-ghost hb-sm" onClick={() => (setMsg(""), setOpen(true))}>Delete</button>}
      </div>
      {open && (
        <form className="hb-teach" onSubmit={(e) => (e.preventDefault(), void go())}>
          <label htmlFor="hb-delete" className="hb-sr">Type: {DELETE_WORDS}</label>
          <input id="hb-delete" autoFocus autoComplete="off" value={words} onChange={(e) => setWords(e.target.value)} placeholder={`Type: ${DELETE_WORDS}`} />
          <button className="hb-ghost hb-sm hb-danger" type="submit" disabled={!right || busy}>{busy ? "Deleting. This can take a minute" : "Delete for good"}</button>
          <button className="hb-primary hb-sm" type="button" disabled={busy} onClick={() => (setOpen(false), setWords(""))}>Keep it</button>
        </form>
      )}
      {msg && <p className="hb-muted" role="status">{msg}</p>}
    </>
  );
}

/** This month's AI, as the server counts it. An older server, or none ever reached: nothing. */
export function MonthBar({ M, who }: { M: Partial<Pick<Window["milo"], "usage">>; who: string }) {
  const [m, setM] = useState<Parameters<typeof MonthRow>[0]["m"] | null>(null);
  useEffect(() => {
    let on = true;
    setM(null);
    void Promise.resolve(M.usage?.()).then((u) => on && setM(u?.month ?? null), () => {});
    return () => void (on = false);
  }, [who]);
  return m && <MonthRow m={m} />;
}
export function MonthRow({ m }: { m: Month }) {
  const day = new Date(`${m.resets}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
  return (
    <div className="hb-set">
      <div style={{ flex: 1 }}>
        <span>{`AI this month: ${m.percent}%, resets ${day}`}</span>
        <div role="progressbar" aria-label="AI this month" aria-valuemin={0} aria-valuemax={100} aria-valuenow={m.percent} style={{ height: 4, borderRadius: 2, background: "var(--line, #26262c)", overflow: "hidden" }}>
          <div style={{ width: `${m.percent}%`, height: "100%", background: "currentColor" }} />
        </div>
        {!!leftLine(m) && <span>{leftLine(m)}</span>}
        {m.percent >= 100 && m.everyday === "on" && <span>Quick questions still work. Photos, look-ups and big jobs start again {day}.</span>}
        {m.percent >= 100 && m.everyday === "day" && <span>Today's quick questions are used up too. They start again at {resetsAt()}.</span>}
      </div>
    </div>
  );
}

/** On Home: nothing until 75% of the month is used, then one quiet line with its bar. The words are the phone's too (monthWords.ts). */
export function MonthNote({ m }: { m: Month | null }) {
  if (!m || m.level === "ok") return null;
  return (
    <div className="bx-month" role="status" data-level={m.level}>
      <i aria-hidden="true"><b style={{ width: `${m.percent}%` }} /></i>
      <span>{monthLine(m)}</span>
    </div>
  );
}

/** Connect Google, and say so when it didn't work: "" when it did. */
export async function connectGoogle(M: { google: Pick<Window["milo"]["google"], "connect"> }): Promise<string> {
  const r = await M.google.connect().catch(() => ({ ok: false, text: "" }));
  return r.ok ? "" : r.text || NO_NET;
}
