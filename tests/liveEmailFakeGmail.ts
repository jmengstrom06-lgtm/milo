// A stand-in Gmail compose tab behind the Chrome helper, for the Dec 22 email tests. It answers the extension's own
// commands (snapshot, click, tabs, new_tab) the way extension/background.js shapes them. Nothing real is touched.
export const ME = "jake@tcu.edu";
export const TAB = 7;
/** Gmail's own label on the real button (with its direction marks). */
export const SEND_LABEL = "Send \u202a(\u2318Enter)\u202c";

type El = { id: string; tag: string; role?: string; type?: string; label: string; value?: string; inView: boolean; rect: { x: number; y: number; w: number; h: number } };
export type Compose = {
  to: string[]; // recipient chips
  typedTo: string; // still typed in the To box (no chip yet)
  chipStyle: "element" | "text" | "value";
  subject: string;
  body: string;
  /** buttons beside the compose, in page order; "" leaves Send out */
  buttons: string[];
  url: string;
  account: string;
  gone: boolean;
  /** what a click on Send does */
  after: "sent_text" | "inbox" | "closed" | "nothing" | "hang" | "slow_sent" | "click_throws";
};

export class FakeGmail {
  c: Compose;
  calls: { cmd: string; args: Record<string, unknown> }[] = [];
  private sentAt = 0;
  constructor(over: Partial<Compose> = {}) {
    this.c = {
      to: [ME], typedTo: "", chipStyle: "element", subject: "zebra budget", body: "test",
      buttons: ["More send options", "Schedule send", SEND_LABEL, "Discard draft"],
      url: `https://mail.google.com/mail/u/0/?view=cm&fs=1&to=${encodeURIComponent(ME)}&su=zebra%20budget`,
      account: ME, gone: false, after: "sent_text", ...over,
    };
  }
  /** The label of every element clicked. */
  clicked(): string[] {
    return this.calls.filter((x) => x.cmd === "click").map((x) => this.labelOf(String(x.args.id)));
  }
  private labelOf(id: string) {
    return this.elements().find((e) => e.id === id)?.label ?? this.c.buttons[Number(id) - 100] ?? "?";
  }
  private elements(): El[] {
    const el = (id: string, tag: string, label: string, extra: Partial<El> = {}): El => ({ id, tag, label, inView: true, rect: { x: 10, y: 10, w: 80, h: 20 }, ...extra });
    const c = this.c;
    return [
      el("1", "a", `Google Account: Jake E (${c.account})`),
      ...(c.chipStyle === "element" ? c.to.map((a, i) => el(String(20 + i), "div", a, { role: "option" })) : []),
      el("2", "input", "To recipients", { role: "combobox", value: c.chipStyle === "value" ? c.to.join(", ") : c.typedTo }),
      el("3", "input", "Subject", { value: c.subject }),
      el("4", "div", "Message Body", { role: "textbox", value: c.body }),
      ...c.buttons.map((b, i) => el(String(100 + i), "div", b, { role: "button" })),
    ];
  }
  private snapshot() {
    const c = this.c;
    const base = { tabId: TAB, total: 12, canvasHeavy: false, focused: null, scroll: { y: 0, max: 0 }, frame: { screenX: 0, screenY: 0, top: 80, zoom: 2 } };
    const done = this.sentAt && (c.after === "sent_text" || (c.after === "slow_sent" && Date.now() - this.sentAt >= 4000));
    if (this.sentAt && c.after === "inbox") return { ...base, url: "https://mail.google.com/mail/u/0/#inbox", title: "Inbox - Gmail", elements: [this.elements()[0]], text: "Primary\nSocial" };
    if (done) return { ...base, url: "https://mail.google.com/mail/u/0/#inbox", title: "Gmail", elements: [this.elements()[0]], text: "Message sent\nUndo\nView message" };
    const chips = c.chipStyle === "value" ? "" : c.to.join("\n");
    return { ...base, url: c.url, title: "Compose Mail - jake - Gmail", elements: this.elements(), text: `New Message\nTo\n${chips}\nSubject\n${c.body}` };
  }
  call = async (cmd: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    this.calls.push({ cmd, args });
    await new Promise((r) => setTimeout(r, 20));
    if (cmd === "new_tab") return { ok: true, tabId: TAB };
    if (cmd === "tabs") return this.c.gone ? [] : [{ id: TAB, title: "Compose Mail - Gmail", url: this.c.url, active: true }];
    if (this.c.gone) throw new Error(`No tab with id: ${TAB}.`);
    if (this.sentAt && this.c.after === "closed") throw new Error(`No tab with id: ${TAB}.`);
    if (this.sentAt && this.c.after === "hang") throw new Error("Chrome didn't answer (snapshot)");
    if (cmd === "snapshot") return this.snapshot();
    if (cmd === "click") {
      const label = this.c.buttons[Number(args.id) - 100];
      if (label?.startsWith("Send") && !/later|feedback/i.test(label)) this.sentAt = Date.now();
      if (this.c.after === "click_throws") throw new Error("Chrome didn't answer (click)");
      return { ok: true, navigates: false };
    }
    return { ok: true };
  };
}
