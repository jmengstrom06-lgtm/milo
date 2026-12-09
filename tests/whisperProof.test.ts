// Dec 8 overnight review: the "quick name check is proven on this Mac" file was a bare "1", kept for good.
// With it trusted, a quick run that comes back with no words is believed (the double-check is skipped). So after
// an update whose quick settings hear nothing on this Mac, "Milo" would never be heard again, on every launch.
// (It fails closed: deaf, nothing leaves the Mac. But deaf for good.) The proof now belongs to one app version:
// a new version proves itself again.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { quickProof, quickProofOk } from "../src/main/whisper";

describe("the whisper-quick proof belongs to one app version", () => {
  it("only this version's own proof is trusted", () => {
    expect(quickProofOk(quickProof("0.1.0"), "0.1.0")).toBe(true);
    expect(quickProofOk(quickProof("0.1.0") + "\n", "0.1.0")).toBe(true);
    expect(quickProofOk(quickProof("0.1.0"), "0.2.0")).toBe(false); // (an update: prove it again)
    expect(quickProofOk("1", "0.1.0")).toBe(false); // (the old file)
    expect(quickProofOk("", "0.1.0")).toBe(false);
    expect(quickProofOk(null, "0.1.0")).toBe(false);
  });
  it("the proof holds nothing but the version", () => {
    expect(quickProof("0.1.0")).toBe("quick-ok 0.1.0");
  });
  it("main.ts reads and writes it that way", () => {
    const main = readFileSync(join(__dirname, "..", "src", "main", "main.ts"), "utf8");
    const part = main.slice(main.indexOf("const quickOkFile = "), main.indexOf('ipcMain.handle("milo:wake-prepare"'));
    expect(part).toContain("quickProofOk(");
    expect(part).toContain("quickProof(app.getVersion())");
    expect(part).not.toContain('writeFileSync(quickOkFile(), "1")');
    expect(part).not.toMatch(/existsSync\(quickOkFile\(\)\)\) quickState\.trust\(\)/);
  });
});
