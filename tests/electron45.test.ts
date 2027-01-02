// Two things Electron does differently since 33: the file window no longer remembers the last folder by itself (43), and a notice
// that macOS won't show says so (42).
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ asked: [] as any[], pick: { canceled: false, filePaths: [] as string[] }, notices: [] as any[], log: [] as any[] }));
vi.mock("electron", () => ({
  dialog: { showOpenDialog: async (...a: any[]) => (h.asked.push(a), h.pick) },
  Notification: class {
    on: Record<string, any> & ((e: string, f: any) => void);
    shown = 0;
    constructor(public o: any) {
      const on: any = (e: string, f: any) => void (on[e] = f);
      this.on = on;
      h.notices.push(this);
    }
    show() { this.shown++; }
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: (...a: any[]) => void h.log.push(a) }));
beforeEach(() => (Object.assign(h, { asked: [], notices: [], log: [] }), void vi.resetModules()));

describe("picking a file", () => {
  it("starts where the student last picked; a cancel changes nothing", async () => {
    const { pickFiles } = await import("../src/main/openFile");
    const win = {} as any;
    h.pick = { canceled: false, filePaths: ["/Users/s/School/Bio/a.pdf", "/Users/s/School/Bio/b.pdf"] };
    expect(await pickFiles({ title: "one" })).toBe(h.pick);
    h.pick = { canceled: true, filePaths: [] };
    await pickFiles({ title: "two" }, win);
    await pickFiles({ title: "three" }, null);
    expect(h.asked).toEqual([[{ title: "one" }], [win, { title: "two", defaultPath: "/Users/s/School/Bio" }], [{ title: "three", defaultPath: "/Users/s/School/Bio" }]]);
  });
});

describe("a notice", () => {
  it("is shown, and a click does what it should", async () => {
    const { notice } = await import("../src/main/notice"), click = vi.fn();
    notice({ title: "Milo finished", body: "x" }, click);
    expect(h.notices[0].shown).toBe(1);
    h.notices[0].on.click();
    expect(click).toHaveBeenCalledOnce();
    expect(h.log).toEqual([]);
  });
  it("that macOS won't show is in the log, without its words", async () => {
    const { notice } = await import("../src/main/notice");
    notice({ title: "Milo", body: "private words" });
    h.notices[0].on.failed({}, "Notifications are not allowed for this application");
    expect(h.log).toEqual([["app", "notice_failed", { error: "Notifications are not allowed for this application" }]]);
  });
});
