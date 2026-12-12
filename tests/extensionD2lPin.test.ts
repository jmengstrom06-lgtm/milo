import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Pull the real host check out of the shipped extension so this tests exactly what students run.
const src = fs.readFileSync(path.join(__dirname, "..", "extension", "background.js"), "utf8");
const start = src.indexOf("const D2L_HOSTS");
const end = src.indexOf("async function run(");
const { d2lUrlOk, d2lHostOk, isAllowedD2lUrl } = new Function(`${src.slice(start, end)}; return { d2lUrlOk, d2lHostOk, isAllowedD2lUrl };`)() as {
  d2lUrlOk: (h: unknown) => URL | null;
  d2lHostOk: (h: unknown) => boolean;
  isAllowedD2lUrl: (h: unknown) => boolean;
};

describe("extension d2l_fetch only reads D2L", () => {
  it.each([
    "https://tcu.brightspace.com/d2l/api/lp/1.30/enrollments/myenrollments/",
    "https://tcu.brightspace.com/content/enforced/123-ABC/syllabus.pdf",
    "https://school.desire2learn.com/d2l/home",
    "https://x.d2l.com/d2l/le/content/1/viewContent/2/View",
    "https://TCU.Brightspace.com/d2l/home",
    "https://xn--tc-0ja.brightspace.com/d2l/home",
  ])("allows %s", (u) => expect(d2lUrlOk(u)).not.toBeNull());

  it.each([
    "https://evil.com/d2l/api/x",
    "https://brightspace.com/d2l/home",
    "https://evilbrightspace.com/d2l/home",
    "https://tcu.brightspace.com.evil.com/d2l/home",
    "https://evil.com/?h=tcu.brightspace.com/d2l/",
    "http://tcu.brightspace.com/d2l/home",
    "https://tcu.brightspace.com:8443/d2l/home",
    "https://user:pw@tcu.brightspace.com/d2l/home",
    "https://tcu.brightspace.com/api/x",
    "https://169.254.169.254/d2l/latest",
    "https://localhost/d2l/home",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "https://tcu.brightspace.com./d2l/home",
    "https://evil.com%2f.brightspace.com/d2l/home",
    "https://tcu.brightspace.com\\@evil.com/d2l/home",
    "https://[::1]/d2l/home",
    "not a url",
    "",
    null,
    undefined,
  ])("refuses %s", (u) => expect(d2lUrlOk(u)).toBeNull());

  it("redirect targets: D2L hosts yes, sign-in or other sites no", () => {
    expect(d2lHostOk("tcu.brightspace.com")).toBe(true);
    expect(d2lHostOk("tcu.okta.com")).toBe(false);
    expect(d2lHostOk("login.microsoftonline.com")).toBe(false);
    expect(d2lHostOk("brightspace.com.evil.com")).toBe(false);
  });

  it("the yes/no check agrees with the full check on every address above and more", () => {
    for (const u of [
      "https://tcu.brightspace.com/d2l/home", "https://school.desire2learn.com/d2l/home", "https://x.d2l.com/content/a.pdf",
      "https://evil.com/d2l/api/x", "https://brightspace.com/d2l/home", "https://tcu.brightspace.com.evil.com/d2l/home",
      "http://tcu.brightspace.com/d2l/home", "https://user:pw@tcu.brightspace.com/d2l/home", "https://tcu.brightspace.com:8443/d2l/home",
      "https://tcu.brightspace.com/api/x", "", "not a url", null, undefined, 42,
    ]) expect(isAllowedD2lUrl(u), String(u)).toBe(d2lUrlOk(u) !== null);
  });
  it("d2l_fetch uses the check and never returns an off-site page", () => {
    const body = src.slice(src.indexOf('case "d2l_fetch"'), src.indexOf('case "tabs"'));
    // (Dec 11: a plain yes/no check right before the fetch, on the exact string fetched, so code scanning sees it)
    expect(body).toMatch(/const href = String\(args\.url \|\| ""\);\s*if \(!isAllowedD2lUrl\(href\)\) throw new Error\("Only D2L pages"\);\s*(?:\/\/[^\n]*\n\s*)*const r = await fetch\(href, \{ method: "GET"/);
    expect(body).toMatch(/d2lHostOk\(new URL\(r\.url\)\.hostname\)\) return \{ s: 401, t: "", b: null/);
  });
});
