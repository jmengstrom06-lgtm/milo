// Settings, "Your iPhone": connect it with a square code (or the letters under it), see that it is there, turn it off. And the line
// that shows while something the phone sent is going.
import { useEffect, useState } from "react";
import type { PhoneSaid } from "../../../main/phoneLink";
import { QR_BOX, qrOf, qrPath } from "./qr";

type Bridge = Pick<Window["milo"], "phone" | "onPhone">;
const ago = (t: number, now: number) => { const d = new Date(t), days = Math.round((new Date(new Date(now).toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400e3); return days <= 0 ? "today" : days === 1 ? "yesterday" : d.toLocaleDateString("en-US", { month: "long", day: "numeric" }); };
export default function PhoneCard({ M, email, said }: { M: Bridge; /** signed in with an email */ email: boolean; said: PhoneSaid | null }) {
  const [s, setS] = useState(said), [now, setNow] = useState(Date.now()), [off, setOff] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => void (said && setS(said)), [said]);
  useEffect(() => {
    void M.phone({ do: "said" }).then((x) => setS(x.said), () => {});
    return () => void M.phone({ do: "cancel" }).catch(() => {}); // (they left: the code is no good any more)
  }, [M]);
  useEffect(() => {
    if (!s?.code) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [s?.code]);
  const go = async (a: { do: "connect" | "cancel" | "off" }) => {
    setBusy(true);
    const r = await M.phone(a).catch(() => null);
    setBusy(false);
    setOff(false);
    if (r) setS(r.said);
  };
  const code = s?.code, grid = code && qrOf(code.qr), left = code ? Math.max(0, Math.ceil((code.until - now) / 1000)) : 0;
  return (
    <section className="hb-card bx-phone" aria-label="Your iPhone">
      <div className="hb-set">
        <div>
          <b>{s?.linked ? <><i className="hb-dot ok" aria-hidden="true" />{s.linked.name}</> : "Your iPhone"}</b>
          <span>
            {s?.linked
              ? off
                ? "Your phone can't send work to this Mac any more until you connect it again. Your chats stay on both."
                : `Connected ${ago(s.linked.since, now)}. Send Milo work from Aevos on your phone and he does it here. He asks you on your phone, and you turn things in yourself.`
              : email
                ? "Connect it, and you can send Milo work from your phone. He does it on this Mac while it's on."
                : "Sign in with your email first. Then your iPhone and this Mac are on the same account."}
          </span>
        </div>
        {s?.linked && !off && <button className="hb-ghost hb-sm" onClick={() => setOff(true)}>Turn off</button>}
        {s?.linked && off && <><button className="hb-primary hb-sm" disabled={busy} onClick={() => void go({ do: "off" })}>Turn off</button><button className="hb-ghost hb-sm" onClick={() => setOff(false)}>Keep it</button></>}
        {!s?.linked && !code && email && <button className="hb-primary hb-sm" disabled={busy} onClick={() => void go({ do: "connect" })}>{busy ? "One moment" : "Connect"}</button>}
      </div>
      {code && (
        <div className="bx-code">
          {grid && <svg viewBox={`0 0 ${QR_BOX} ${QR_BOX}`} role="img" aria-label="The code for your iPhone" shapeRendering="crispEdges"><rect width={QR_BOX} height={QR_BOX} fill="#fff" /><path d={qrPath(grid)} fill="#000" /></svg>}
          <div>
            <p>On your iPhone, open Aevos, then Settings, My Mac, and point the camera at this. Only your own phone should see it.</p>
            <p>Or type these letters:</p>
            <code>{code.letters}</code>
            <p>Good for {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}, for one phone.</p>
            <button className="hb-ghost hb-sm" onClick={() => void go({ do: "cancel" })}>Close</button>
          </div>
        </div>
      )}
      {s?.why && <p className="hb-muted" role="status">{s.why}</p>}
    </section>
  );
}
/** While something from the phone is going: what it is, and Stop. */
export function FromPhone({ M, said }: { M: Bridge; said: PhoneSaid | null }) {
  if (!said?.job) return null;
  const id = said.job.id;
  return (
    <div className="bx-fromphone" role="status">
      <span>From your iPhone</span>
      <b title={said.job.text}>{said.job.text}</b>
      <button onClick={() => void M.phone({ do: "stop", id })}>Stop</button>
    </div>
  );
}
