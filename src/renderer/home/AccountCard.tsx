// Settings, Account: who is signed in on this Mac, and signing in with an email (a guest too, and someone whose sign-in ran out).
import { useEffect, useState } from "react";

export type Acct = { signedIn: boolean; email: string; guest?: boolean; again?: string };
export const NO_NET = "That didn't work. Check your internet and try again.";
type Bridge = Pick<Window["milo"], "account" | "accountSend" | "accountVerify" | "accountSignOut">;

export default function AccountCard({ M, acct, onAcct }: { M: Bridge; acct: Acct | null; onAcct: (a: Acct) => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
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

  return (
    <>
      {acct?.signedIn && (
        <div className="hb-set">
          <div>
            <b>
              <i className="hb-dot ok" aria-hidden="true" />
              {acct.email || "This Mac"}
            </b>
            <span>{acct.guest ? "Your account lives on this Mac. Your memory, classes and plans are saved." : "Signed in. Your memory, classes and plans sync across your Macs."}</span>
          </div>
          {!acct.guest && (
            <button className="hb-ghost hb-sm" disabled={busy} onClick={() => void run(async () => onAcct(await M.accountSignOut()))}>
              Sign out
            </button>
          )}
        </div>
      )}
      {!!acct && !real && (
        <form className="hb-signin" onSubmit={(e) => (e.preventDefault(), step === "email" ? send() : verify())}>
          <div>
            <b>{acct.again ? "Sign in again" : "Sign in to sync"}</b>
            <span>{acct.again ? "Your sign-in ran out. Everything on this Mac is still here." : `Your memory, classes and plans follow you to any Mac.${acct.guest ? " You keep everything you have here." : ""}`}</span>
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

/** Connect Google, and say so when it didn't work: "" when it did. */
export async function connectGoogle(M: { google: Pick<Window["milo"]["google"], "connect"> }): Promise<string> {
  const r = await M.google.connect().catch(() => ({ ok: false, text: "" }));
  return r.ok ? "" : r.text || NO_NET;
}
