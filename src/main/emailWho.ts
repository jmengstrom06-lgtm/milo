// Email for launch: Milo writes, the student presses Send. Who an email may go to, and what Milo says about it.
// Pure (no imports): main and the renderer both use it.

/** "Send it", or anything else that asks Milo to send: the one answer. */
export const SEND_IS_YOURS = "I leave sending to you, so nothing goes out by mistake. It's ready in Gmail: just press Send.";
/** "Send it" while the email is still being written. */
export const STILL_WRITING_LINE = "I'm still writing it. When it opens, look it over and press Send.";
export const NO_DRAFT_LINE = "I don't have an email ready. Tell me who it's for and what to say.";
export const OPEN_BLANK_LINE = "Your email is open in Gmail. Add the address, look it over, then press Send when you're happy with it.";
/** `who` = "you" or the address(es). */
export const readyLine = (who: string) => `Your email to ${who} is ready in Gmail. Look it over, then press Send when you're happy with it.`;
export const draftsLine = (who: string) => `Your email to ${who} is in your Gmail drafts. Look it over, then press Send when you're happy with it.`;
/** "your mom's", "Professor Weltman's". "" = not a name to say back. */
function whose(name: string): string {
  const mine = /^my\s+([a-z]+(?: [a-z]+)?)$/i.exec(name);
  if (mine) return `your ${mine[1].toLowerCase()}'s`;
  const plain = /^(?:(?:professor|prof\.?|dr\.?|mr\.?|ms\.?|mrs\.?|coach)\s+)?[\p{L}'\u2019-]+(?: [\p{L}'\u2019-]+)?$/iu.test(name);
  return plain && !/^(?:the|an?|about|regarding|with|for|in|to|saying|that|someone|somebody|him|her|them|it|this|recipient|unknown)\b/i.test(name) ? `${name}'s` : "";
}
export function askAddressLine(who: { needAddress: string; name: string }): string {
  if (who.needAddress === "your own address") return "What's your email? Or say open it blank.";
  const name = whose(who.name);
  return name ? `What's ${name} email? Or say open it blank.` : "What's their email address? Or say open it blank.";
}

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
  return name.length > 40 || /@|^(?:me|myself|to|an?|the|for|in|saying|about|regarding|with)\b/i.test(name) ? "" : name;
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
  const meToo = parts.length > 1 && /\b(?:me|myself)\b/i.test(headOf(o.request));
  for (const part of parts) {
    const a = /<([^<>]+)>/.exec(part)?.[1] ?? part;
    if (SELF_WORD.test(a.toLowerCase())) {
      if (!o.mine) return ask("your own", "your own address");
      out.push(o.mine);
    } else if (!a.includes("@")) return ask(a);
    // (the AI's or a lookup's answer for someone else is never the student's own address)
    else if (own.includes(a.toLowerCase()) && !meToo && !saidAddress(o.request, a)) return ask(nameAsked(o.request));
    else if (ONE_ADDRESS.test(a) && (own.includes(a.toLowerCase()) || saidAddress(o.request, a) || (o.looked && parts.length === 1))) out.push(a);
    else return ask(nameAsked(o.request));
  }
  // "email me and Bob" must never come down to the student alone
  if (othersNamed(o.request, "", o.name) && out.every((a) => own.includes(a.toLowerCase()) && !saidAddress(o.request, a))) return ask("the other person");
  return { ok: true, to: out.join(", ") };
}
