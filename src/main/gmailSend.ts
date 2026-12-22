// Who "myself" is, and the ONE place that clicks Gmail's Send button (Dec 22 live test, PR E). Pure: the Chrome
// helper is passed in as call(). A click that can't be taken back happens only when the compose, the recipient and
// the button are all certain; anything else says so and leaves it to the student.
// Logs carry labels only: never an address, a subject or a body.

import { log as bb } from "./blackbox";

/** `to` is one address or several as "a@x, b@y" (what he reads out); `draft` is Gmail's draft id at open time. */
export type OpenDraft = { to: string; subject: string; tabId: number; draft: string };
export type SendResult = { ok: boolean; text: string; needAddress?: string; changedTo?: string; askId?: string };
type Call = (cmd: string, args?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;

export const SENT_TEXT = "Sent.";
export const UNSURE_TEXT = "I clicked Send but I can't tell if it went. Check your Sent folder.";
export const GONE_TEXT = "That draft isn't open anymore.";
/** An extension from before gmail_compose: he can't check the draft, so he never clicks. */
export const OLD_EXTENSION_TEXT = "It's ready in Gmail. Hit Send when you like it.";
export const SENDING_TEXT = "Sending it now.";
/** More recipients than this are never asked about. */
export const MAX_READ_OUT = 5;
export const TOO_MANY_TEXT = "That's a lot of people. Check it and hit Send yourself.";
const NOTHING_TEXT = "I don't have an email ready to send. Who should I write to?";
const CANT_CHECK_TEXT = "I can't check who that's going to, so I didn't send it. Check it and hit Send yourself.";
const TYPING_TEXT = "There's a half typed address in Gmail, so I didn't send it. Finish it, then say send it.";
const NO_BUTTON_TEXT = "I can't find the Send button, so I didn't send it. Hit Send yourself.";
const NO_REACH_TEXT = "I couldn't reach that draft in Chrome, so I didn't send it. Hit Send yourself.";
const EMPTY_TO_TEXT = "There's no address on it yet. Add it in Gmail, then say send it.";

/** The student's own address: saved, else their account's (never a guest's), else their school one. "" = unknown. */
export function selfEmail(o: { profile: { email?: string; school_email?: string }; account: { email: string; guest: boolean } }): string {
  return o.profile.email?.trim() || (o.account.guest ? "" : o.account.email?.trim()) || o.profile.school_email?.trim() || "";
}

const SELF_WORD = /^(?:me|myself|self|my ?own (?:e-?mail|address))$/;
/** The front of the request, up to where the message itself starts. */
const headOf = (request: string) =>
  request
    .toLowerCase()
    .replace(/\(send it to [^()]*\)\s*$/, "")
    .split(/\b(?:saying|that says|that(?! (?:e-?mail|message|note|draft|list|reminder)\b)|about|telling|asking|to say|and (?:ask|tell|say|let|remind)|subject|because)\b|[;:!?](?:\s|$)|(?<!\b(?:dr|mr|ms|mrs|prof))\.(?:\s|$)/)[0];
/** Do the words that address the email name anybody besides the student? */
function othersNamed(request: string, to: string, name?: string): boolean {
  const head = headOf(request);
  if (/\b(?:cc|bcc|copy|reply|respond|write back)\b/.test(head) || /\bwith\b.+\bon (?:it|there|the (?:e-?mail|thread))\b/.test(head)) return true;
  if (/\b(?:me|myself)\b\s*(?:,|&|\+|\band\b|\bplus\b|\bas well as\b)\s*(?!(?:please|thanks|thank you|okay|ok|now|send|email|e-mail|write|draft|say|then)\b)[a-z0-9]/.test(head)) return true;
  if (/(?<!\b(?:hey|ok|okay|milo|please|yes|yeah))(?:\s*(?:,|&|\+)|\s+(?:and|plus))\s+(?:me|myself)\b/.test(head.replace(/^(?:(?:hey|ok|okay|milo|please|yes|yeah)\b[ ,]*)+/, ""))) return true;
  if (/\b(?:send|forward|give|mail|shoot)(?:\s+(?:it|this|that|them|one|a copy|the \w+))?\s+to\s+(?!(?:me|myself|my own)\b)\w/.test(head)) return true;
  const who = to.trim().toLowerCase();
  const mine = (name ?? "").trim().toLowerCase();
  if (!who || SELF_WORD.test(who) || (mine && (who === mine || who === mine.split(/\s+/)[0]))) return false;
  const short = who.replace(/^(?:professor|prof\.?|dr\.?|mr\.?|ms\.?|mrs\.?|my)\s+/, "");
  return !!short && head.includes(short);
}

/** Is the email to the student, and ONLY the student? Only the words that address it count, never what it says. */
export function toSelf(request: string, to: string, name?: string): boolean {
  if (othersNamed(request, to, name)) return false;
  const who = to.trim().toLowerCase();
  if (SELF_WORD.test(who)) return true;
  const head = headOf(request);
  if (/\be-?mail myself\b|\b(?:e-?mail|gmail|message|draft|note|reminder)(?: in (?:my )?gmail)? to (?:my ?self|me)\b|\bto my own (?:e-?mail|address|inbox|gmail|account)\b/.test(head)) return true;
  if (/^(?:(?:hey|ok|okay|milo|please|can you|could you)[ ,]+)*(?:e-?mail me|send me an? e-?mail)\b/.test(head)) return true;
  // looser forms only when no other person was named
  const mine = (name ?? "").trim().toLowerCase();
  const nobodyElse = !who || (!!mine && (who === mine || who === mine.split(/\s+/)[0]));
  return nobodyElse && /\b(?:to myself|(?:e-?mail|gmail|message|draft|note|reminder) for myself)\b/.test(head);
}

const ONE_ADDRESS = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
/** Did the student say or type this exact address ("weltman at tcu dot edu" counts)? */
function saidAddress(request: string, address: string): boolean {
  const low = request.toLowerCase();
  const spoken = low
    .replace(/\s+dot\s+/g, ".")
    .replace(/\s+(?:dash|hyphen)\s+/g, "-")
    .replace(/\s+underscore\s+/g, "_")
    .replace(/\b([a-z0-9]) (?=[a-z0-9]\b)/g, "$1")
    .replace(/\s+at\s+(?=[a-z0-9-]+\.[a-z])/g, "@");
  const esc = address.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const whole = new RegExp(`(?<![\\p{L}\\p{N}._%+'&!@-])${esc}(?![\\p{L}\\p{N}_%+@-]|\\.[\\p{L}\\p{N}])`, "u");
  return whole.test(low) || whole.test(spoken);
}
/** The person the request names, for asking their address. "" = no clear one. */
function nameAsked(request: string): string {
  const m = /\b(?:e-?mail|message)\s+(?:to\s+)?(.+?)(?=\s+(?:that|saying|about|and|telling|asking|to say|because|subject)\b|[,!?(]|\.(?:\s|$)|$)/i.exec(request);
  const name = m?.[1].trim() ?? "";
  return name.length > 40 || /@|^(?:me|myself|to|an?|the|for|in|saying)\b/i.test(name) ? "" : name;
}

export type Recipients = { ok: true; to: string } | { ok: false; needAddress: string; name: string };
/** Who a new draft may go to. An address is used only when the student said it, it is their own, or it came from
 *  their mail (`looked`): one the AI made up is asked for instead. */
export function whoTo(o: { request: string; to: string; name?: string; mine: string; own: (string | undefined)[]; looked: boolean }): Recipients {
  const ask = (name: string, needAddress = name || "the recipient"): Recipients => ({ ok: false, needAddress, name });
  const self = toSelf(o.request, o.to, o.name);
  if (self) {
    const said = /\(send it to ([^\s()]+@[^\s()]+)\)\s*$/.exec(o.request)?.[1] ?? /\b(?:myself|me|my own (?:e-?mail|address))\s*(?:at|,)?\s*([\w.+'-]+@[\w-]+(?:\.[\w-]+)+)/i.exec(o.request)?.[1];
    const to = said ?? o.mine;
    return to ? { ok: true, to } : ask("your own", "your own address");
  }
  const own = o.own.map((a) => a?.trim().toLowerCase()).filter(Boolean);
  const parts = o.to.split(/\s*(?:[,;&]|\band\b)\s*/i).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return ask(nameAsked(o.request));
  const out: string[] = [];
  for (const part of parts) {
    const a = /<([^<>]+)>/.exec(part)?.[1] ?? part;
    if (SELF_WORD.test(a.toLowerCase())) {
      if (!o.mine) return ask("your own", "your own address");
      out.push(o.mine);
    } else if (!a.includes("@")) return ask(a);
    else if (ONE_ADDRESS.test(a) && (own.includes(a.toLowerCase()) || saidAddress(o.request, a) || (o.looked && parts.length === 1))) out.push(a);
    else return ask(nameAsked(o.request));
  }
  // "email me and Bob" must never come down to the student alone
  if (othersNamed(o.request, "", o.name) && out.every((a) => own.includes(a.toLowerCase()) && !saidAddress(o.request, a))) return ask("the other person");
  return { ok: true, to: out.join(", ") };
}

/** What the extension's read-only "gmail_compose" answers. */
export type Compose = { ok: boolean; sent?: boolean; draft?: string; to?: string[]; cc?: string[]; bcc?: string[]; typed?: boolean; unknown?: number; subject?: string; sendId?: string };
const gone = (e: unknown) => /no tab/i.test(String((e as Error)?.message ?? e));
const old = (e: unknown) => /unknown command/i.test(String((e as Error)?.message ?? e));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Read the compose in a tab, giving a page that is still loading up to 6 s. null = no compose to read. */
export async function readCompose(call: Call, tabId: number): Promise<Compose | "old" | "gone" | null> {
  const until = Date.now() + 6000;
  for (;;) {
    try {
      const r = (await call("gmail_compose", { tabId }, 3000)) as Compose | undefined;
      if (r?.ok || r?.sent) return r;
    } catch (e) {
      if (old(e)) return "old";
      if (gone(e)) return "gone";
    }
    if (Date.now() >= until) return null;
    await sleep(500);
  }
}

const listOf = (to: string) => to.toLowerCase().split(/[,;\s]+/).filter(Boolean);
type Refusal = { result: string; reply: SendResult; to?: string };
/** May this read be sent as the draft he read out? null = yes. Anything that can't be verified is a no. */
function refusal(r: Compose, d: OpenDraft): Refusal | null {
  if (!r.ok || r.sent) return { result: "not_compose", reply: { ok: false, text: GONE_TEXT } };
  if (!d.draft || r.draft !== d.draft) return { result: "other_draft", reply: { ok: false, text: GONE_TEXT } };
  if (r.unknown !== 0 || !Array.isArray(r.to) || !Array.isArray(r.cc) || !Array.isArray(r.bcc)) return { result: "unsure_recipient", reply: { ok: false, text: CANT_CHECK_TEXT } };
  if (r.typed !== false) return { result: "half_typed", reply: { ok: false, text: TYPING_TEXT } };
  const all = [...new Set([...r.to, ...r.cc, ...r.bcc].map((a) => a.toLowerCase()))];
  if (!all.length) return { result: "empty_to", to: "", reply: { ok: false, needAddress: d.to || "the recipient", text: EMPTY_TO_TEXT } };
  if (all.length > MAX_READ_OUT) return { result: "too_many", reply: { ok: false, text: TOO_MANY_TEXT } };
  const approved = [...new Set(listOf(d.to))];
  if (approved.length !== all.length || !all.every((a) => approved.includes(a))) {
    const changedTo = all.join(", ");
    return { result: "changed", to: changedTo, reply: { ok: false, changedTo, text: `It's to ${changedTo} now. Want me to send it?` } };
  }
  if (!r.sendId) return { result: "no_button", reply: { ok: false, text: NO_BUTTON_TEXT } };
  return null;
}

let asks = 0;
const newAsk = () => `q${++asks}-${Date.now().toString(36)}`;

export function gmailSender({ call, sent }: { call: Call; sent: (d: OpenDraft) => void }) {
  let draft: (OpenDraft & { askId: string }) | null = null;
  let busy = false;
  const done = (result: string, r: SendResult): SendResult => (bb("gmail", "send", { result }), r);

  async function attempt(d: OpenDraft & { askId: string }): Promise<SendResult> {
    const drop = () => {
      if (draft === d) draft = null;
    };
    // nothing was clicked: the draft stays, under a new question id (one attempt per id)
    const keep = (x: Refusal): SendResult => {
      if (draft !== d) return done(x.result, x.reply);
      draft = { ...d, to: x.to ?? d.to, askId: newAsk() };
      return done(x.result, { ...x.reply, askId: draft.askId });
    };
    const lost = (result: string) => (drop(), done(result, { ok: false, text: GONE_TEXT }));
    try {
      await call("switch_tab", { tabId: d.tabId }, 5000);
    } catch (e) {
      return gone(e) ? lost("gone") : keep({ result: "unreachable", reply: { ok: false, text: NO_REACH_TEXT } });
    }
    const first = await readCompose(call, d.tabId);
    if (first === "gone") return lost("gone");
    if (first === "old") return keep({ result: "old_extension", reply: { ok: false, text: OLD_EXTENSION_TEXT } });
    if (!first) return keep({ result: "not_compose", reply: { ok: false, text: GONE_TEXT } });
    if (first.sent) return lost("already_sent");
    const no = refusal(first, d);
    const refuse = (x: Refusal) => (x.result === "too_many" ? (drop(), done(x.result, x.reply)) : keep(x));
    if (no) return refuse(no);
    // read it once more, right before the click: the click follows this answer with nothing in between
    let now: Compose;
    try {
      now = (await call("gmail_compose", { tabId: d.tabId }, 3000)) as Compose;
    } catch (e) {
      return gone(e) ? lost("gone") : keep({ result: "unreachable", reply: { ok: false, text: NO_REACH_TEXT } });
    }
    const still = now ? refusal(now, d) : { result: "not_compose", reply: { ok: false, text: GONE_TEXT } };
    if (still) return refuse(still);
    if (draft !== d) return done("replaced", { ok: false, text: NOTHING_TEXT }); // (another draft came meanwhile)
    drop(); // the approval is used up here, before the click, whatever happens next
    try {
      await call("click", { tabId: d.tabId, id: now.sendId }, 12000);
    } catch {
      return done("unconfirmed", { ok: false, text: UNSURE_TEXT }); // (it may have landed: never click again)
    }
    // only a click that returned AND Gmail's own "Message sent" notice counts as sent
    const until = Date.now() + 6000;
    let went = false;
    while (!went && Date.now() < until) {
      try {
        went = ((await call("gmail_compose", { tabId: d.tabId }, 3000)) as Compose | undefined)?.sent === true;
      } catch (e) {
        if (gone(e)) break; // (closed with no notice: unsure)
      }
      if (!went) await sleep(500);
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
    /** A new draft he can ask about. Returns the id of that question. */
    remember(d: OpenDraft): string {
      draft = { ...d, askId: newAsk() };
      return draft.askId;
    },
    open: () => (draft ? { ...draft } : null),
    forget: () => void (draft = null),
    /** askId: the question the student said yes to. A stale, used or missing one clicks nothing. */
    async send(askId?: string): Promise<SendResult> {
      if (busy) return { ok: false, text: SENDING_TEXT };
      if (!draft || !askId || askId !== draft.askId) return { ok: false, text: NOTHING_TEXT };
      busy = true;
      try {
        return await attempt(draft);
      } finally {
        busy = false;
      }
    },
  };
}
