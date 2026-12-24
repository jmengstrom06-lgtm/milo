import { beforeAll, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import { createHash } from "node:crypto";
import { LISTS, MACRO_MICRO, requestsFor, type Req, type Row } from "./classAnswers2Shapes";

// W1: resolveClass, matchCourse, classFor and their callers act as on origin/main b673bec on every request, but for
// ONE difference: a department or class word followed by a full-length course number that is not one of his picks no
// class, and classFor does not fall back to the active class. (The macro/micro repair may also differ, on lines with
// that word only.) classAnswers2Frozen.json was generated from main's src, never from the branch:
//   mkdir .mainsrc; git archive b673bec src evals package.json | tar -x -C .mainsrc   (a folder inside the repo)
//   FREEZE_SRC=$PWD/.mainsrc/src npx vitest run tests/classAnswers2.test.ts;  rm -rf .mainsrc  (then "said" is a sha1)

const dir = vi.hoisted(() => ({ path: "" }));
vi.mock("electron", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  dir.path = fs.mkdtempSync(`${os.tmpdir()}/milo-w1-`);
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive ? () => "" : noop), apply: () => noop, construct: () => noop });
  const app: any = new Proxy({ getPath: () => dir.path } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : noop) });
  return { default: noop, app, ipcMain: noop, BrowserWindow: noop, shell: noop, net: noop, safeStorage: noop, session: noop, nativeImage: noop, clipboard: noop, screen: noop, dialog: noop, Notification: noop, systemPreferences: noop, desktopCapturer: noop, globalShortcut: noop, powerSaveBlocker: noop, protocol: noop, webContents: noop, Tray: noop, Menu: noop };
});
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));

const SRC = process.env.FREEZE_SRC;
const FROZEN = new URL("./classAnswers2Frozen.json", import.meta.url);
const ROADS = ["resolveClass", "resolveClass, recent class", "resolveClass, open draft and items", "matchCourse", "classFor, active class", "classFor, no active class", "classNamed", "namesOtherClass", "kit task class, recent class"] as const;

const sha = (r: Req[]) => createHash("sha1").update(r.map((x) => x.said).join("\n")).digest("hex");
let out: Record<string, string[][]> = {}; // list -> per request -> per road
let requests: Record<string, Req[]> = {};
const names: Record<string, string[]> = {};

beforeAll(async () => {
  const load = (m: string) => (SRC ? import(/* @vite-ignore */ `${SRC}/main/${m}.ts`) : m === "classResolve" ? import("../src/main/classResolve") : m === "d2l" ? import("../src/main/d2l") : m === "classes" ? import("../src/main/classes") : import("../src/main/taskClass"));
  const { resolveClass, namesOtherClassIn } = await load("classResolve");
  const { matchCourse, shortName } = await load("d2l");
  const { classFor, classNamed } = await load("classes");
  const { decideClass } = await load("taskClass");
  Object.entries(LISTS).forEach(([key, rows]: [string, Row[]], li) => {
    const courses = rows.map(([name, code], i) => {
      const sec = (name.match(/ (\d{3}) \(/) ?? [])[1] ?? "010";
      const full = `2026FallREG ${code} ${sec}`;
      return { id: (li + 1) * 1000 + i, name, code: full, short: shortName(name, full), subject: code.replace(/\d+$/, "") };
    });
    names[key] = courses.map((c) => c.short);
    const klasses = courses.map((c, i) => ({ id: String(c.id), name: c.short, code: rows[i][1].replace(/(\d)/, " $1"), subject: /^MATH/.test(rows[i][1]) ? "math" : /^INSC/.test(rows[i][1]) ? "stats" : /^(CHEM|GEOL|PHYS|BIOL)/.test(rows[i][1]) ? "science" : /^ENGL/.test(rows[i][1]) ? "english" : /^(HIST|POSC|PHIL|RELI)/.test(rows[i][1]) ? "history" : /^SPAN/.test(rows[i][1]) ? "language" : /^(ECON|ACCT|MARK|MANA|BUSI)/.test(rows[i][1]) ? "business" : "other", color: "#000" }));
    const last = courses[courses.length - 1];
    const at = (c: { id: number | string } | null | undefined) => (c ? String(courses.findIndex((x) => String(x.id) === String(c.id))) : "-");
    const full = (r: any) => `${at(r.course)}${r.ambiguous ? "?" : ""}[${r.options.map((o: any) => at(o)).join("")}]`;
    const reqs = (requests[key] = requestsFor(key));
    const rowsOut: string[][] = reqs.map(() => []);
    const save = (active: string | null) => fs.writeFileSync(`${dir.path}/classes.json`, JSON.stringify({ classes: klasses, active }));
    save(klasses[klasses.length - 1].id);
    reqs.forEach(({ said }, i) => {
      const items = [{ title: "Homework 3", courseId: courses[0].id, kind: "assignment" }, { title: "Lab 4: Rock cycle", courseId: last.id }];
      rowsOut[i] = [
        full(resolveClass(said, courses)),
        full(resolveClass(said, courses, { ctx: { recentCourseId: last.id }, onlyFallback: true })),
        full(resolveClass(said, courses, { ctx: { draftCourseId: courses[0].id, draftItem: "Week 3 discussion" }, items, now: 0 })),
        at(matchCourse(said, courses)),
        at(classFor(said)),
        "",
        at(classNamed(said)),
        namesOtherClassIn(said, courses, last.id) ? "y" : "n",
        at(decideClass({ said, classes: klasses as never, screen: {}, recentClassId: klasses[klasses.length - 1].id, soft: false }).classId ? { id: decideClass({ said, classes: klasses as never, screen: {}, recentClassId: klasses[klasses.length - 1].id, soft: false }).classId! } : null),
      ];
    });
    save(null);
    reqs.forEach(({ said }, i) => (rowsOut[i][5] = at(classFor(said))));
    out[key] = rowsOut;
  });
  if (SRC) {
    const table: string[] = [];
    const id = (s: string) => (table.indexOf(s) < 0 ? table.push(s) - 1 : table.indexOf(s));
    const lists = Object.fromEntries(Object.entries(out).map(([k, rows]) => [k, { said: sha(requests[k]), rows: rows.map((r) => id(r.join(";"))) }]));
    fs.writeFileSync(FROZEN, `${JSON.stringify({ from: "b673bec", table, lists })}\n`);
  }
}, 300_000);

type Frozen = { from: string; table: string[]; lists: Record<string, { said: string; rows: number[] }> };
const frozen = (): Frozen => JSON.parse(fs.readFileSync(FROZEN, "utf8"));
const noClass = (v: string) => v === "-" || v === "n" || /^-\??\[/.test(v);

describe("W1: the requests", () => {
  it("at least 9 class lists and 5,000 requests, the same ones that were frozen", () => {
    const f = frozen();
    expect(f.from).toBe("b673bec");
    expect(Object.keys(LISTS).length).toBeGreaterThanOrEqual(9);
    expect(Object.values(requests).reduce((n, r) => n + r.length, 0)).toBeGreaterThanOrEqual(5000);
    for (const k of Object.keys(LISTS)) expect(f.lists[k].said).toBe(sha(requests[k]));
  });
});

describe.each(Object.keys(LISTS))("W1: the %s list", (key) => {
  /** What differs on one road, over the requests `pick` chooses; the first 40. */
  const differences = (road: number, pick: (r: Req) => boolean, ok: (got: string, was: string, said: string) => boolean) => {
    const f = frozen();
    const bad = requests[key].flatMap((r, i) => {
      const was = f.table[f.lists[key].rows[i]].split(";")[road];
      const got = out[key][i][road];
      return pick(r) && !ok(got, was, r.said) ? [`${JSON.stringify(r.said)}: main ${was}, now ${got}`] : [];
    });
    return { count: bad.length, first: bad.slice(0, 40) };
  };
  it.each(ROADS.map((n, i) => [n, i] as [string, number]))("%s: as on main", (_n, road) => {
    const same = (got: string, was: string, said: string) => got === was || (MACRO_MICRO.test(said) && names[key].some((n) => MACRO_MICRO.test(n)));
    expect(differences(road, (r) => !r.notHis, same)).toEqual({ count: 0, first: [] });
  });
  // (the kit task class also reads the screen and the class talked about: not pinned for these)
  it.each(ROADS.slice(0, 8).map((n, i) => [n, i] as [string, number]))("%s: a course number that is not his picks no class", (_n, road) => {
    expect(differences(road, (r) => r.notHis, (got) => noClass(got))).toEqual({ count: 0, first: [] });
  });
});
