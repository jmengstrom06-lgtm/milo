// Which LMS, which host, supported or waitlist (lms/registry.ts), and the Chrome extension's copy of the host rules.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { checkSetting, chooseLms, cleanHost, detectKind, lmsUrlOk, LMS_INFO, waitlistLine, type LmsSetting } from "../src/main/lms/registry";

describe("detecting the LMS from the school address", () => {
  it.each([
    ["https://tcu.brightspace.com/d2l/home", "d2l"],
    ["d2l.school.edu", "d2l"],
    ["https://learn.school.edu/d2l/login", "d2l"],
    ["https://school.instructure.com", "canvas"],
    ["canvas.school.edu", "canvas"],
    ["https://school.blackboard.com/ultra/course", "blackboard"],
    ["https://learn.school.edu/webapps/login/", "blackboard"],
    ["https://bb.school.edu", "blackboard"],
    ["https://moodle.school.edu/my/", "moodle"],
    ["https://elearn.school.edu/login/index.php", "moodle"],
    ["https://school.moodlecloud.com", "moodle"],
  ])("%s -> %s", (url, kind) => expect(detectKind(new URL(/^https/.test(url) ? url : `https://${url}`))).toBe(kind));

  it("unknown, Schoology, Sakai, Google Classroom: null (waitlist)", () => {
    for (const u of ["https://portal.school.edu", "https://app.schoology.com", "https://sakai.school.edu", "https://classroom.google.com"]) expect(detectKind(new URL(u))).toBeNull();
  });
});

describe("first-run choice: D2L goes on; everything else is the friendly waitlist until it's ready", () => {
  it("D2L is ready, unchanged", () => expect(chooseLms("tcu.brightspace.com")).toEqual({ ok: true, kind: "d2l", host: "tcu.brightspace.com", name: "D2L Brightspace" }));
  it("Canvas, Blackboard, Moodle are previews: waitlist unless previews are on", () => {
    expect(chooseLms("https://school.instructure.com")).toMatchObject({ ok: false, reason: "waitlist", kind: "canvas", host: "school.instructure.com" });
    expect(chooseLms("https://school.instructure.com", true)).toMatchObject({ ok: true, kind: "canvas" });
    expect(chooseLms("moodle.school.edu", true)).toMatchObject({ ok: true, kind: "moodle", host: "moodle.school.edu" });
  });
  it("unknown systems: waitlist, named when we know the name", () => {
    expect(chooseLms("https://app.schoology.com/home")).toMatchObject({ ok: false, reason: "waitlist", kind: null, name: "Schoology" });
    expect(chooseLms("portal.school.edu", true)).toMatchObject({ ok: false, reason: "waitlist", kind: null, name: null });
  });
  it("bad addresses are 'check the address', never an error", () => {
    for (const u of ["", "not a url", "http://canvas.school.edu", "https://user:pw@canvas.school.edu", "https://canvas.school.edu:8443", "https://localhost", "https://10.0.0.1", "javascript:alert(1)", "file:///etc/passwd"]) expect(chooseLms(u)).toEqual({ ok: false, reason: "address" });
  });
  it("every waitlist line is friendly and 15 words or fewer", () => {
    for (const u of ["https://school.instructure.com", "https://bb.school.edu", "https://moodle.x.edu", "https://app.schoology.com", "https://portal.school.edu", "nope"]) {
      const line = waitlistLine(chooseLms(u));
      expect(line.length).toBeGreaterThan(0);
      expect(line.split(/\s+/).length).toBeLessThanOrEqual(15);
      expect(line).not.toMatch(/error|fail|—/i);
    }
  });
});

describe("the saved setting and Milo's own host check", () => {
  it("a saved setting is checked again (a hand-edited file can't widen what Milo reads)", () => {
    expect(checkSetting({ kind: "canvas", host: "School.Instructure.com" })).toEqual({ kind: "canvas", host: "school.instructure.com" });
    for (const bad of [null, {}, { kind: "canvas" }, { kind: "sakai", host: "x.edu" }, { kind: "canvas", host: "localhost" }, { kind: "canvas", host: "x.edu:443" }, { kind: "canvas", host: "1.2.3.4" }, { kind: "canvas", host: "*.edu" }]) expect(checkSetting(bad)).toBeNull();
  });
  it("cleanHost refuses IPs, single labels, trailing dots and odd characters", () => {
    expect(cleanHost("canvas.school.edu")).toBe("canvas.school.edu");
    for (const h of ["localhost", "10.0.0.1", "school.edu.", "a_b.edu", "evil.com%2f.x.edu", "", "x.local", "-a.edu"]) expect(cleanHost(h)).toBeNull();
  });
  const canvas: LmsSetting = { kind: "canvas", host: "canvas.school.edu" };
  it("only the student's exact host, https, no port or credentials, and the LMS's data paths", () => {
    expect(lmsUrlOk(canvas, "https://canvas.school.edu/api/v1/courses?per_page=100")).not.toBeNull();
    expect(lmsUrlOk(canvas, "https://canvas.school.edu/files/12/download?verifier=x")).not.toBeNull();
    for (const u of ["https://other.instructure.com/api/v1/courses", "https://canvas.school.edu.evil.com/api/v1/x", "http://canvas.school.edu/api/v1/x", "https://canvas.school.edu:8443/api/v1/x", "https://u:p@canvas.school.edu/api/v1/x", "https://canvas.school.edu/courses/1/assignments", "https://canvas.school.edu/login", "https://evil.com/?h=canvas.school.edu/api/v1/"]) expect(lmsUrlOk(canvas, u)).toBeNull();
    expect(lmsUrlOk({ kind: "blackboard", host: "bb.school.edu" }, "https://bb.school.edu/learn/api/public/v1/users/me")).not.toBeNull();
    expect(lmsUrlOk({ kind: "blackboard", host: "bb.school.edu" }, "https://bb.school.edu/webapps/portal")).toBeNull();
    expect(lmsUrlOk({ kind: "moodle", host: "m.school.edu" }, "https://m.school.edu/webservice/rest/server.php?wsfunction=x")).not.toBeNull();
    expect(lmsUrlOk({ kind: "moodle", host: "m.school.edu" }, "https://m.school.edu/webservice/rest/server.php/../../admin")).toBeNull();
    expect(lmsUrlOk({ kind: "moodle", host: "m.school.edu" }, "https://m.school.edu/login/token.php?username=a&password=b")).toBeNull();
  });
});

// Pull the real check out of the shipped extension so this tests exactly what students run.
const src = fs.readFileSync(path.join(__dirname, "..", "extension", "background.js"), "utf8");
const ext = new Function(`${src.slice(src.indexOf("const LMS_PATHS"), src.indexOf("async function run("))}; return { lmsUrlOk, LMS_PATHS };`)() as {
  lmsUrlOk: (kind: unknown, pin: unknown, href: unknown) => URL | null;
  LMS_PATHS: Record<string, RegExp>;
};

describe("extension lms_fetch: only the student's exact school host", () => {
  it("allows the pinned host on its data paths", () => {
    expect(ext.lmsUrlOk("canvas", "school.instructure.com", "https://school.instructure.com/api/v1/courses")).not.toBeNull();
    expect(ext.lmsUrlOk("canvas", "canvas.school.edu", "https://CANVAS.school.edu/api/v1/courses")).not.toBeNull(); // custom domain
    expect(ext.lmsUrlOk("blackboard", "school.blackboard.com", "https://school.blackboard.com/learn/api/public/v2/courses/_1_1/gradebook/columns")).not.toBeNull();
    expect(ext.lmsUrlOk("moodle", "moodle.school.edu", "https://moodle.school.edu/webservice/pluginfile.php/1/mod_resource/content/1/s.pdf")).not.toBeNull();
  });
  it.each([
    ["canvas", "school.instructure.com", "https://other.instructure.com/api/v1/courses"], // another school on the same vendor
    ["canvas", "school.instructure.com", "https://school.instructure.com.evil.com/api/v1/courses"],
    ["canvas", "school.instructure.com", "http://school.instructure.com/api/v1/courses"],
    ["canvas", "school.instructure.com", "https://school.instructure.com:8443/api/v1/courses"],
    ["canvas", "school.instructure.com", "https://u:p@school.instructure.com/api/v1/courses"],
    ["canvas", "school.instructure.com", "https://school.instructure.com/courses/1"], // not a data path
    ["canvas", "", "https://school.instructure.com/api/v1/courses"], // no pin = nothing
    ["canvas", "localhost", "https://localhost/api/v1/courses"],
    ["canvas", "169.254.169.254", "https://169.254.169.254/api/v1/latest"],
    ["canvas", "school.instructure.com.", "https://school.instructure.com./api/v1/courses"],
    ["blackboard", "school.blackboard.com", "https://school.blackboard.com/webapps/portal/execute"],
    ["moodle", "moodle.school.edu", "https://moodle.school.edu/login/token.php"],
    ["moodle", "moodle.school.edu", "https://moodle.school.edu/admin/settings.php"],
    ["d2l", "tcu.brightspace.com", "https://tcu.brightspace.com/d2l/home"], // D2L has its own command
    ["__proto__", "x.edu", "https://x.edu/api/v1/x"],
    ["canvas", "school.instructure.com", "javascript:alert(1)"],
    ["canvas", "school.instructure.com", null],
  ])("refuses %s pin=%s %s", (kind, pin, url) => expect(ext.lmsUrlOk(kind, pin, url)).toBeNull());

  it("the extension's data paths are the same rules as Milo's registry", () => {
    for (const k of ["canvas", "blackboard", "moodle"] as const) expect(String(ext.LMS_PATHS[k])).toBe(String(LMS_INFO[k].paths));
  });
  it("lms_fetch uses the check, GET only, and an off-host redirect comes back as 401 with no page", () => {
    const body = src.slice(src.indexOf('case "lms_fetch"'), src.indexOf('case "tabs"'));
    expect(body).toContain("lmsUrlOk(args.kind, args.pin, args.url)");
    expect(body).toContain('method: "GET"');
    expect(body).toMatch(/hostname\.toLowerCase\(\) !== u\.hostname\.toLowerCase\(\)\) return \{ s: 401, t: "", b: null/);
    expect(body).not.toMatch(/POST|PUT|DELETE/);
  });
});
