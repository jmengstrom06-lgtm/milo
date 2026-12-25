// TEST ONLY. Makes tagPairs.bin.gz (tests/homeworkFast2Tags.test.ts): pairs of made-up questions rendered by a real
// Chrome, at 1x and 2x, light and dark. Run by hand: node tests/fixtures/makeTagPairs.cjs <path to playwright> <chrome>
const fs = require("node:fs"), path = require("node:path"), zlib = require("node:zlib");
const { chromium } = require(process.argv[2] ?? "playwright");

// [the question, the same question with one number, letter or sign changed (or all its numbers)]
const PAIRS = [
  ["3. What is 12 x 7?", "3. What is 12 x 9?"], ["3. What is 12 x 7?", "4. What is 19 x 8?"], ["3. What is 12 x 7?", "8. What is 12 x 7?"], ["3. What is 12 x 7?", "3. What is 72 x 7?"],
  ["Solve 3x + 5 = 20.", "Solve 4x + 7 = 31."], ["Solve 3x + 5 = 20.", "Solve 3x - 5 = 20."], ["Solve 3x + 5 = 20.", "Solve 3y + 5 = 20."], ["Solve 3x + 5 = 20.", "Solve 3x + 6 = 20."],
  ["Find the derivative of f(x) = 3x^2 + 5x.", "Find the derivative of f(x) = 7x^3 - 2x."], ["Find the derivative of f(x) = 3x^2 + 5x.", "Find the derivative of f(x) = 3x^2 - 5x."],
  ["Find the derivative of f(x) = 3x^2 + 5x.", "Find the derivative of f(x) = 8x^2 + 5x."], ["Find the derivative of f(x) = 3x^2 + 5x.", "Find the derivative of g(x) = 3x^2 + 5x."],
  ["A bakery sells 120 loaves a day at $4 each. Find the revenue.", "A bakery sells 150 loaves a day at $3 each. Find the revenue."], ["A bakery sells 120 loaves a day at $4 each. Find the revenue.", "A bakery sells 120 loaves a day at $6 each. Find the revenue."],
  ["A sample of 400 students has 260 who own a car.", "A sample of 900 students has 410 who own a car."], ["A sample of 400 students has 260 who own a car.", "A sample of 400 students has 280 who own a car."],
  ["True or false: the mean is 14.", "True or false: the mean is 41."], ["True or false: the mean is 14.", "True or false: the mean is 19."],
  ["Is 5 < 8 or not? Explain.", "Is 5 > 8 or not? Explain."], ["Compute 48 + 16 by hand.", "Compute 48 - 16 by hand."], ["Compute 48 + 16 by hand.", "Compute 48 x 16 by hand."],
  ["Compute 48 + 16 by hand.", "Compute 43 + 16 by hand."], ["Which is prime: 51 or 53?", "Which is prime: 57 or 59?"], ["Simplify (x + 2)(x - 3).", "Simplify (x - 2)(x - 3)."],
  ["Simplify (x + 2)(x - 3).", "Simplify (x + 2)(x + 3)."], ["If P(A) = 0.6, find P(not A).", "If P(B) = 0.6, find P(not B)."], ["If P(A) = 0.6, find P(not A).", "If P(A) = 0.8, find P(not A)."],
  ["Round 3,456 to the nearest ten.", "Round 8,456 to the nearest ten."], ["Name choice A from the list above.", "Name choice B from the list above."], ["Name choice C from the list above.", "Name choice D from the list above."],
  ["What is 15% of 80?", "What is 25% of 80?"], ["What is 15% of 80?", "What is 15% of 60?"], ["Solve: y ≤ 4 and y > 1.", "Solve: y ≥ 4 and y > 1."],
  ["Write 7/8 as a decimal.", "Write 1/8 as a decimal."], ["A car goes 60 miles in 2 hours.", "A car goes 90 miles in 2 hours."], ["A car goes 60 miles in 2 hours.", "A car goes 60 miles in 5 hours."],
  ["The angle is 35 degrees. Find sin.", "The angle is 55 degrees. Find sin."], ["The angle is 35 degrees. Find sin.", "The angle is 35 degrees. Find cos."],
  ["12) 9 + 6 =", "12) 9 + 8 ="], ["12) 9 + 6 =", "13) 9 + 6 ="], ["b. Find the standard error.", "c. Find the standard error."], ["b. Find the standard error.", "h. Find the standard error."],
  ["A sample of 400 has 260.<br>Find the sample proportion.", "A sample of 900 has 410.<br>Find the sample proportion."], ["Rent is $1,350 a show.<br>What do 3 shows cost?", "Rent is $1,850 a show.<br>What do 3 shows cost?"],
  ["Rent is $1,350 a show.<br>What do 3 shows cost?", "Rent is $1,350 a show.<br>What do 9 shows cost?"], ["Let n = 25 and s = 6.<br>Find the margin of error.", "Let n = 23 and s = 6.<br>Find the margin of error."],
  ["Find the area: r = 5 cm.", "Find the area: r = 6 cm."], ["Find the area: r = 5 cm.", "Find the area: d = 5 cm."], ["Add -4 to 11.", "Add +4 to 11."], ["How many ways to seat 6?", "How many ways to seat 8?"],
  ["The line y = 2x + 1 has slope?", "The line y = 2x - 1 has slope?"], ["The line y = 2x + 1 has slope?", "The line y = 7x + 1 has slope?"],
];
(async () => {
  const b = await chromium.launch({ executablePath: process.argv[3] ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const index = [], pixels = [];
  for (const scale of [1, 2])
    for (const dark of [false, true]) {
      const pg = await b.newPage({ viewport: { width: 700, height: 200 }, deviceScaleFactor: scale });
      const html = (t) => `<!doctype html><body style="margin:0;font:16px/1.4 Arial;background:${dark ? "#1f2024" : "#fff"};color:${dark ? "#e8e8ea" : "#111"}"><div id=q style="display:inline-block;margin:20px;padding:3px 4px;white-space:nowrap">${t}</div>`;
      const box = async (t) => (await pg.setContent(html(t)), pg.locator("#q").boundingBox());
      const shot = async (t, clip) => {
        await pg.setContent(html(t));
        const png = await pg.screenshot({ clip });
        // (decoded by the browser itself; kept in 16 grays)
        return pg.evaluate(async (data) => {
          const img = new Image();
          img.src = "data:image/png;base64," + data;
          await img.decode();
          const c = document.createElement("canvas");
          (c.width = img.width), (c.height = img.height);
          const x = c.getContext("2d");
          x.drawImage(img, 0, 0);
          const d = x.getImageData(0, 0, c.width, c.height).data, out = [];
          for (let i = 0; i < d.length; i += 4) out.push(Math.round(((d[i] + 5 * d[i + 1] + 2 * d[i + 2]) >> 3) / 17));
          return { w: c.width, h: c.height, d: out };
        }, png.toString("base64"));
      };
      for (const [a, c] of PAIRS) {
        const p = await box(a), q = await box(c);
        // (the box as the AI gives it: around the words, with some blank at the right)
        const clip = { x: p.x, y: p.y, width: Math.ceil(Math.max(p.width, q.width)) + 90, height: Math.ceil(p.height) };
        const A = await shot(a, clip), B = await shot(c, clip);
        index.push({ scale, dark, a, b: c, w: A.w, h: A.h });
        pixels.push(Buffer.from(A.d), Buffer.from(B.d));
      }
      await pg.close();
    }
  await b.close();
  const head = Buffer.from(JSON.stringify(index) + "\n");
  const out = zlib.gzipSync(Buffer.concat([head, ...pixels]), { level: 9 });
  fs.writeFileSync(path.join(__dirname, "tagPairs.bin.gz"), out);
  console.log(index.length, "pairs,", out.length, "bytes");
})();
