import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";

// Dec 7 real logs: a lesson asked `say` for several parts in the same millisecond. They shared one temp
// file, so one part read another part's audio (wrong words spoken) and the next found it deleted:
// "mac_say_failed ENOENT ... milo-say-71233-1796663992293.wav" and that part had no voice.
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("node:child_process", () => ({
  execFile: (cmd: string, args: string[], _opts: unknown, cb: (err: Error | null, out: string) => void) => {
    if (args.includes("?")) return setTimeout(() => cb(null, "Samantha            en_US    # Hello\n"), 0);
    const file = args[args.indexOf("-o") + 1];
    const text = args[args.length - 1];
    // `say` writes its file, then takes a moment to exit; the parts overlap like they do in a lesson
    setTimeout(() => fs.writeFileSync(file, text), text.length % 5);
    setTimeout(() => cb(null, ""), 20);
  },
}));

describe("Mac voice", () => {
  const platform = process.platform;
  beforeEach(() => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    vi.spyOn(Date, "now").mockReturnValue(1796663992293); // every call in the same millisecond
  });
  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
    vi.restoreAllMocks();
  });

  it("parts asked for at the same moment each get their own audio", async () => {
    const { macSpeak } = await import("../src/main/macvoice");
    const parts = ["Part a. The point estimate.", "Part b. Margin of error.", "Part c. The interval.", "Part d. The No count."];
    const out = await Promise.all(parts.map((p) => macSpeak(p)));
    out.forEach((r, i) => {
      expect(r.ok).toBe(true);
      if (r.ok) expect(Buffer.from(r.audio, "base64").toString()).toBe(parts[i]);
    });
  });
});
