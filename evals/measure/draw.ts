// Every page a bench shows the AI, drawn once in a real browser before the first cent is spent.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { problemPage, SCREEN, type Box, type Pair, type Problem } from "./screens";
import type { Pics } from "./steps";

export async function draw(pairs: Pair[], probs: Problem[]): Promise<Pics> {
  const chrome = process.env.PW_CHROME || process.env.CHROMIUM_PATH, browser = await chromium.launch(chrome ? { executablePath: chrome } : {});
  try {
    const wide = await browser.newPage({ viewport: { width: SCREEN.width, height: SCREEN.height }, deviceScaleFactor: SCREEN.scale }), small = await browser.newPage({ viewport: { width: 760, height: 600 }, deviceScaleFactor: 2 });
    const size = (jpg: Buffer) => { for (let i = 2; i < jpg.length; ) { const m = jpg[i + 1], n = jpg.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc3) return { height: jpg.readUInt16BE(i + 5), width: jpg.readUInt16BE(i + 7) }; i += 2 + n; } throw new Error("not a jpeg"); };
    const screens = new Map<string, ReturnType<Pics["screen"]>>(), problems = new Map<string, ReturnType<Pics["problem"]>>(), keep = process.env.MEASURE_SHOTS;
    for (const p of pairs) for (const bad of [true, false]) {
      await wide.setContent(p.page(bad));
      // (a font that didn't load would quietly turn handwriting into print)
      if (!(await wide.evaluate(() => document.fonts.ready.then((f) => [...f].every((x) => x.status === "loaded"))))) throw new Error(`${p.id}: its font didn't load`);
      const jpg = await wide.screenshot({ type: "jpeg", quality: 85 }), k = SCREEN.scale;
      const planted = await wide.$$eval("[data-at]", (l) => l.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }));
      if (!planted.length) throw new Error(`${p.id}: nothing planted`);
      screens.set(`${p.id}|${bad}`, { b64: jpg.toString("base64"), size: size(jpg), planted: planted.map((b): Box => ({ x: b.x * k, y: b.y * k, width: b.width * k, height: b.height * k })) });
      if (keep) fs.writeFileSync(path.join(keep, `${p.id}-${bad ? "mistake" : "clean"}.jpg`), jpg);
    }
    for (const p of probs) {
      await small.setContent(problemPage(p));
      const jpg = await small.locator("body > div").screenshot({ type: "jpeg", quality: 85 });
      problems.set(p.id, { b64: jpg.toString("base64"), size: size(jpg) });
      if (keep) fs.writeFileSync(path.join(keep, `problem-${p.id}.jpg`), jpg);
    }
    return { screen: (id, bad) => screens.get(`${id}|${bad}`)!, problem: (id) => problems.get(id)! };
  } finally {
    await browser.close();
  }
}
