// Who "myself" is, and the ONE place that clicks Gmail's Send button (Dec 22 live test, PR E). Pure: the Chrome
// helper is passed in as call(). A click that can't be taken back happens only when the compose, the recipient and
// the button are all certain; anything else says so and leaves it to the student.
// Logs carry labels only: never an address, a subject or a body.

import { log as bb } from "./blackbox";

export type OpenDraft = { to: string; subject: string; tabId: number };
export type SendResult = { ok: boolean; text: string; needAddress?: string; changedTo?: string };
type Call = (cmd: string, args?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;

export const SENT_TEXT = "Sent.";
export const UNSURE_TEXT = "I clicked Send but I can't tell if it went. Check your Sent folder.";
export const GONE_TEXT = "That draft isn't open anymore.";
const NOTHING_TEXT = "I don't have an email ready to send. Who should I write to?";
const CANT_CHECK_TEXT = "I can't check who that's going to, so I didn't send it. Check it and hit Send yourself.";
const NO_BUTTON_TEXT = "I can't find the Send button, so I didn't send it. Hit Send yourself.";
const NO_REACH_TEXT = "I couldn't reach that draft in Chrome, so I didn't send it. Hit Send yourself.";
const EMPTY_TO_TEXT = "There's no address on it yet. Add it in Gmail, then say send it.";

/** The student's own address: saved, else their account's (never a guest's), else their school one. "" = unknown. */
export function selfEmail(o: { profile: { email?: string; school_email?: string }; account: { email: string; guest: boolean } }): string {
  return o.profile.email?.trim() || (o.account.guest ? "" : o.account.email?.trim()) || o.profile.school_email?.trim() || "";
}

/** Is the email to the student themselves? Only the words that address it count, never what the message says. */
export function toSelf(request: string, to: string, name?: string): boolean {
  const who = to.trim().toLowerCase();
  if (/^(?:me|myself|self)$/.test(who)) return true;
  // the front of the request, up to where the message itself starts
  const head = request.toLowerCase().split(/\b(?:saying|that says|that(?! e-?mail| message)|about|telling|asking|to say|and (?:ask|tell|say|let|remind)|subject|because)\b|[,;:!?.](?:\s|$)/)[0];
  if (/\be-?mail myself\b|\b(?:e-?mail|gmail|message|draft|note|reminder)(?: in (?:my )?gmail)? to (?:my ?self|me)\b|\bto my own (?:e-?mail|address|inbox|gmail|account)\b/.test(head)) return true;
  if (/^(?:(?:hey|ok|okay|milo|please|can you|could you)[ ,]+)*(?:e-?mail me|send me an? e-?mail)\b/.test(head)) return true;
  // looser forms only when no other person was named
  const mine = (name ?? "").trim().toLowerCase();
  const nobodyElse = !who || (!!mine && (who === mine || who === mine.split(/\s+/)[0]));
  return nobodyElse && /\b(?:to myself|(?:e-?mail|gmail|message|draft|note|reminder) for myself)\b/.test(head);
}

type El = { id: string; tag: string; role?: string; label?: string; value?: string; disabled?: boolean };
type Snap = { url?: string; text?: string; elements?: El[] };

/** Gmail puts invisible direction marks in its labels. */
const clean = (s: unknown) => String(s ?? "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
const ADDRESS = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const addresses = (s: string) => (s.match(ADDRESS) ?? []).map((a) => a.toLowerCase());
const leftover = (s: string) => s.replace(ADDRESS, "").replace(/[<>(),;×"'\s]+/g, " ").trim();
const SEND_BUTTON = /^send(?:\s*\([^()]*\))?$/i; // never "Send later", "Send feedback", "Schedule send", "More send options"

function onGmail(url: string | undefined): URL | null {
  try {
    const u = new URL(url ?? "");
    return u.protocol === "https:" && u.hostname === "mail.google.com" ? u : null;
  } catch {
    return null;
  }
}
const composeAddress = (u: URL) => u.searchParams.get("view") === "cm" || u.searchParams.get("tf") === "cm" || u.searchParams.get("fs") === "1";
const sendButtons = (s: Snap) => (s.elements ?? []).filter((e) => (e.role === "button" || e.tag === "button") && !e.disabled && SEND_BUTTON.test(clean(e.label)));
const hasSubject = (s: Snap) => (s.elements ?? []).some((e) => /^subject$/i.test(clean(e.label)));
const sentLines = (s: Snap) => (s.text ?? "").split("\n").filter((l) => /^(?:message sent|your message has been sent)\.?(?:\s|$)/i.test(clean(l))).length;

/** Who the compose on screen is going to, from its chips, its To / Cc / Bcc boxes and the text above the subject.
 *  Never from the page's address, the account button or the message itself. unsure = someone there has no address
 *  we can read. looked = we saw the recipient area, so "nobody" means nobody. */
function recipients(s: Snap): { list: string[]; unsure: boolean; looked: boolean } {
  const list = new Set<string>();
  let unsure = false;
  let looked = false;
  const chips: string[] = [];
  for (const e of s.elements ?? []) {
    const label = clean(e.label);
    if (e.role === "option") {
      const found = addresses(label);
      if (!found.length) unsure = true;
      else chips.push(label);
      found.forEach((a) => list.add(a));
    } else if ((e.tag === "input" || e.tag === "textarea" || e.role === "combobox") && /^(?:to|cc|bcc)(?: recipients)?$/i.test(label)) {
      const value = clean(e.value);
      addresses(value).forEach((a) => list.add(a));
      if (value.length >= 120 || leftover(value)) unsure = true; // (cut off by the snapshot, or half typed)
    }
  }
  const lines = (s.text ?? "").split("\n").map(clean).filter(Boolean);
  const from = lines.findIndex((l) => /^(?:to:?|recipients)$/i.test(l));
  const end = from < 0 ? -1 : lines.findIndex((l, i) => i > from && /^subject:?$/i.test(l));
  if (end > from) {
    looked = true;
    for (let i = from + 1; i < end; i++) {
      if (/^from:?$/i.test(lines[i])) {
        i++;
        continue;
      }
      if (/^(?:cc|bcc|cc bcc|[,;×])$/i.test(lines[i])) continue;
      addresses(lines[i]).forEach((a) => list.add(a));
      const rest = leftover(lines[i]);
      if (rest && !(rest.length > 2 && chips.some((c) => c.includes(rest)))) unsure = true; // (a name with no address)
    }
  }
  return { list: [...list], unsure, looked };
}

export function gmailSender({ call, sent }: { call: Call; sent: (d: OpenDraft) => void }) {
  let draft: OpenDraft | null = null;
  let busy = false;
  const done = (result: string, r: SendResult): SendResult => (bb("gmail", "send", { result }), r);
  const gone = (e: unknown) => /no tab/i.test(String((e as Error)?.message ?? e));

  async function attempt(d: OpenDraft): Promise<SendResult> {
    const drop = () => {
      if (draft === d) draft = null;
    };
    let snap: Snap;
    try {
      await call("switch_tab", { tabId: d.tabId }, 5000);
      snap = (await call("snapshot", { tabId: d.tabId, max: 1000 }, 8000)) as Snap;
    } catch (e) {
      drop();
      return gone(e) ? done("gone", { ok: false, text: GONE_TEXT }) : done("unreachable", { ok: false, text: NO_REACH_TEXT });
    }
    const url = onGmail(snap?.url);
    if (!url || !composeAddress(url) || !hasSubject(snap)) {
      drop();
      return done("not_compose", { ok: false, text: GONE_TEXT });
    }
    const who = recipients(snap);
    if (who.unsure || (!who.list.length && !who.looked)) {
      drop();
      return done("unsure_recipient", { ok: false, text: CANT_CHECK_TEXT });
    }
    if (!who.list.length) {
      // (nothing was clicked: the draft stays, so whoever they add is read out before a send)
      if (draft === d) draft = { ...d, to: "" };
      return done("empty_to", { ok: false, needAddress: d.to || "the recipient", text: EMPTY_TO_TEXT });
    }
    const approved = d.to.toLowerCase().split(/[,;\s]+/).filter(Boolean);
    if (approved.length !== who.list.length || !who.list.every((a) => approved.includes(a))) {
      const changedTo = who.list.join(", ");
      if (draft === d) draft = { ...d, to: changedTo };
      return done("changed", { ok: false, changedTo, text: `It's to ${changedTo} now. Want me to send it?` });
    }
    const buttons = sendButtons(snap);
    drop(); // the approval is used up here, before the click, whatever happens next
    if (buttons.length !== 1) return done("no_button", { ok: false, text: NO_BUTTON_TEXT });
    const before = sentLines(snap);
    try {
      await call("click", { tabId: d.tabId, id: buttons[0].id }, 12000);
    } catch {
      /* it may still have landed: look, never click again */
    }
    const until = Date.now() + 6000;
    let went = false;
    while (!went && Date.now() < until) {
      try {
        const s = (await call("snapshot", { tabId: d.tabId, max: 1000 }, 3000)) as Snap;
        const u = onGmail(s?.url);
        went = !!u && (sentLines(s) > before || (!composeAddress(u) && !hasSubject(s) && !sendButtons(s).length));
      } catch (e) {
        went = gone(e); // the compose closed itself
      }
      if (!went) await new Promise((r) => setTimeout(r, 500));
    }
    if (!went) return done("unconfirmed", { ok: false, text: UNSURE_TEXT });
    try {
      sent(d);
    } catch {
      /* the activity entry never changes what happened */
    }
    return done("sent", { ok: true, text: SENT_TEXT });
  }

  return {
    remember: (d: OpenDraft) => void (draft = { ...d }),
    open: (): OpenDraft | null => (draft ? { ...draft } : null),
    forget: () => void (draft = null),
    async send(): Promise<SendResult> {
      if (busy) return { ok: false, text: "I'm already on it." };
      if (!draft) return { ok: false, text: NOTHING_TEXT };
      busy = true;
      try {
        return await attempt(draft);
      } finally {
        busy = false;
      }
    },
  };
}
