// The checks workflow runs once per PR commit (Dec 12 2026: push + pull_request ran every PR push twice, the
// real-AI router eval included, which drained the backend test account's daily AI limit and blocked every PR):
//   - pull_request runs it on a PR; push runs it only on main (releases); workflow_dispatch still works
//   - one concurrency group per PR: a newer push to the PR cancels the older run
//   - a push to main (or a run by hand) is never cancelled, not even while it waits in a queue
// Read from .github/workflows/checks.yml with a small parser (no YAML dependency), and the group and
// cancel-in-progress expressions are evaluated for each kind of event, the way GitHub would.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const y = fs.readFileSync(path.join(__dirname, "../.github/workflows/checks.yml"), "utf8");

// ---- a tiny reader for the top-level blocks of a workflow (indentation based) ----
const clean = (v: string) => {
  const s = v.replace(/\s+#.*$/, "").trim();
  return /^(['"]).*\1$/.test(s) ? s.slice(1, -1) : s;
};
const lines = y.split("\n").filter((l) => l.trim() !== "" && !/^\s*#/.test(l));
/** the lines nested under a top-level key, or null when the key isn't there */
function block(key: string): string[] | null {
  const i = lines.findIndex((l) => new RegExp(`^(${key}|"${key}"|'${key}'):(\\s|$)`).test(l));
  if (i < 0) return null;
  const out: string[] = [];
  const inline = clean(lines[i].slice(lines[i].indexOf(":") + 1));
  if (inline) out.push(inline);
  for (let j = i + 1; j < lines.length && /^\s/.test(lines[j]); j++) out.push(lines[j]);
  return out;
}
/** the direct children of a block: key -> the lines nested under it (plus its inline value) */
function children(b: string[]): Record<string, string[]> {
  const ind = Math.min(...b.filter((l) => /^\s/.test(l)).map((l) => l.match(/^\s*/)![0].length));
  const out: Record<string, string[]> = {};
  let cur = "";
  for (const l of b) {
    const n = l.match(/^\s*/)![0].length;
    if (n === ind) {
      const m = l.trim().match(/^([\w-]+):\s*(.*)$/);
      if (!m) continue;
      cur = m[1];
      out[cur] = m[2] && clean(m[2]) ? [clean(m[2])] : [];
    } else if (cur) out[cur].push(l);
  }
  return out;
}
/** a list value: `[a, b]`, or `- a` lines */
function list(v: string[] | undefined): string[] | null {
  if (!v) return null;
  if (v.length && /^\[.*\]$/.test(v[0])) return v[0].slice(1, -1).split(",").map(clean).filter(Boolean);
  const items = v.filter((l) => /^\s*-\s/.test(l)).map((l) => clean(l.replace(/^\s*-\s/, "")));
  return items.length ? items : null;
}

// ---- a small evaluator for GitHub expressions (${{ ... }}) ----
type Val = string | number | boolean | null | Record<string, unknown>;
function evalExpr(src: string, ctx: Record<string, unknown>): Val {
  const toks = src.match(/'(?:[^']|'')*'|==|!=|<=|>=|&&|\|\||[!()<>,.]|[A-Za-z_][\w-]*|\d+(?:\.\d+)?|\S/g) ?? [];
  let p = 0;
  const peek = () => toks[p];
  const eat = (t?: string) => {
    const v = toks[p++];
    if (t && v !== t) throw new Error(`expected ${t}, got ${v} in: ${src}`);
    return v;
  };
  const truthy = (v: Val) => !(v === null || v === false || v === 0 || v === "" || Number.isNaN(v));
  const str = (v: Val) => (v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  const eq = (a: Val, b: Val) => (typeof a === "string" && typeof b === "string" ? a.toLowerCase() === b.toLowerCase() : a === b || (a !== null && b !== null && str(a) === str(b) && typeof a !== "object"));
  const fns: Record<string, (...a: Val[]) => Val> = {
    format: (f, ...a) => str(f).replace(/\{(\d+)\}/g, (_, i) => str(a[Number(i)])),
    contains: (a, b) => str(a).toLowerCase().includes(str(b).toLowerCase()),
    startswith: (a, b) => str(a).toLowerCase().startsWith(str(b).toLowerCase()),
    endswith: (a, b) => str(a).toLowerCase().endsWith(str(b).toLowerCase()),
    tojson: (a) => JSON.stringify(a),
  };
  function primary(): Val {
    const t = eat();
    if (t === "(") {
      const v = or();
      eat(")");
      return v;
    }
    if (t === "!") return !truthy(primary());
    if (t.startsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
    if (/^\d/.test(t)) return Number(t);
    if (t === "true") return true;
    if (t === "false") return false;
    if (t === "null") return null;
    if (peek() === "(") {
      eat("(");
      const args: Val[] = [];
      while (peek() !== ")") {
        args.push(or());
        if (peek() === ",") eat(",");
      }
      eat(")");
      const f = fns[t.toLowerCase()];
      if (!f) throw new Error(`unknown function ${t}`);
      return f(...args);
    }
    let v: unknown = ctx[t];
    while (peek() === ".") {
      eat(".");
      const k = eat();
      v = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
    }
    return v === undefined ? null : (v as Val);
  }
  function cmp(): Val {
    let a = primary();
    while (["==", "!=", "<", ">", "<=", ">="].includes(peek())) {
      const op = eat();
      const b = primary();
      a = op === "==" ? eq(a, b) : op === "!=" ? !eq(a, b) : op === "<" ? Number(a) < Number(b) : op === ">" ? Number(a) > Number(b) : op === "<=" ? Number(a) <= Number(b) : Number(a) >= Number(b);
    }
    return a;
  }
  function and(): Val {
    let a = cmp();
    while (peek() === "&&") {
      eat();
      const b = cmp();
      a = truthy(a) ? b : a;
    }
    return a;
  }
  function or(): Val {
    let a = and();
    while (peek() === "||") {
      eat();
      const b = and();
      a = truthy(a) ? a : b;
    }
    return a;
  }
  const v = or();
  if (p < toks.length) throw new Error(`unexpected ${toks[p]} in: ${src}`);
  return v;
}
/** a workflow value: a plain string, one whole ${{ }} (its value), or text with ${{ }} parts (a string) */
function evalValue(v: string, ctx: Record<string, unknown>): Val {
  const whole = v.match(/^\$\{\{([\s\S]*)\}\}$/);
  if (whole && !whole[1].includes("}}")) return evalExpr(whole[1], ctx);
  return v.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, e: string) => {
    const r = evalExpr(e, ctx);
    return r === null ? "" : String(r);
  });
}

// ---- the events checks.yml has to handle ----
const prPush = (pr: number, run: number) => ({
  github: { event_name: "pull_request", ref: `refs/pull/${pr}/merge`, head_ref: `team/pr-${pr}`, base_ref: "main", run_id: String(9000 + run), sha: `merge${run}`, workflow: "checks", event: { number: pr, action: "synchronize", pull_request: { number: pr, head: { sha: `head${run}` } } } },
});
const mainPush = (run: number) => ({
  github: { event_name: "push", ref: "refs/heads/main", ref_name: "main", head_ref: "", base_ref: "", run_id: String(7000 + run), sha: `main${run}`, workflow: "checks", event: { ref: "refs/heads/main" } },
});
const dispatch = (run: number) => ({
  github: { event_name: "workflow_dispatch", ref: "refs/heads/main", ref_name: "main", head_ref: "", base_ref: "", run_id: String(8000 + run), sha: `main${run}`, workflow: "checks", event: {} },
});

describe("checks.yml runs once per PR commit", () => {
  const on = block("on");
  const triggers = on ? children(on) : {};

  it("a push runs the checks only on main (a PR's pushes are covered by pull_request, not run twice)", () => {
    expect(on, "checks.yml has an `on:` block").not.toBeNull();
    expect(Object.keys(triggers)).toContain("push");
    const push = children(triggers.push.length ? triggers.push : ["  x: y"]);
    expect(list(push.branches), "on.push.branches is [main]").toEqual(["main"]);
  });

  it("pull_request still runs the checks on every PR commit", () => {
    expect(Object.keys(triggers)).toContain("pull_request");
  });

  it("workflow_dispatch still runs them by hand", () => {
    expect(Object.keys(triggers)).toContain("workflow_dispatch");
  });

  const conc = block("concurrency");
  const c = conc ? children(conc) : {};
  const group = (ctx: Record<string, unknown>) => String(evalValue(c.group[0], ctx));
  const cancels = (ctx: Record<string, unknown>) => {
    const v = evalValue(c["cancel-in-progress"]?.[0] ?? "false", ctx);
    return v === true || v === "true";
  };

  it("has one workflow-level concurrency group with cancel-in-progress", () => {
    expect(conc, "checks.yml has a top-level `concurrency:` block").not.toBeNull();
    expect(c.group?.[0], "concurrency.group").toBeTruthy();
    expect(c["cancel-in-progress"]?.[0], "concurrency.cancel-in-progress").toBeTruthy();
  });

  it("a newer push to a PR cancels the older run of that PR (group keyed by the PR number), never another PR's", () => {
    expect(conc).not.toBeNull();
    expect(group(prPush(176, 1))).toContain("176");
    expect(group(prPush(176, 2))).toBe(group(prPush(176, 1)));
    expect(group(prPush(177, 3))).not.toBe(group(prPush(176, 1)));
    expect(cancels(prPush(176, 2))).toBe(true);
  });

  it("a push to main is never cancelled: no cancel-in-progress, and its own group (a queued main run isn't dropped)", () => {
    expect(conc).not.toBeNull();
    expect(cancels(mainPush(1))).toBe(false);
    // GitHub drops a PENDING run when a newer one joins the same group, even without cancel-in-progress
    expect(group(mainPush(2))).not.toBe(group(mainPush(1)));
    expect(group(mainPush(1))).not.toBe(group(prPush(176, 1)));
  });

  it("a run by hand is never cancelled either", () => {
    expect(conc).not.toBeNull();
    expect(cancels(dispatch(1))).toBe(false);
    expect(group(dispatch(1))).not.toBe(group(prPush(176, 1)));
  });
});

// the evaluator itself, on the shapes a fix is likely to use (so a failure above is the workflow, not the parser)
describe("the GitHub expression reader used above", () => {
  it("evaluates groups and cancel flags the way GitHub does", () => {
    const g = "checks-${{ github.event_name == 'pull_request' && github.event.pull_request.number || github.run_id }}";
    expect(evalValue(g, prPush(5, 1))).toBe("checks-5");
    expect(evalValue(g, mainPush(1))).toBe("checks-7001");
    expect(evalValue("${{ github.event_name == 'pull_request' }}", prPush(5, 1))).toBe(true);
    expect(evalValue("${{ github.event_name == 'pull_request' }}", mainPush(1))).toBe(false);
    expect(evalValue("${{ format('{0}-{1}', github.workflow, github.event.number) }}", prPush(9, 1))).toBe("checks-9");
    expect(evalValue("${{ !(github.ref == 'refs/heads/main') }}", mainPush(1))).toBe(false);
    expect(evalValue("ci-${{ github.head_ref || github.run_id }}", mainPush(3))).toBe("ci-7003");
  });
  it("reads trigger blocks in both list styles", () => {
    expect(list(["[main]"])).toEqual(["main"]);
    expect(list(["      - 'main'"])).toEqual(["main"]);
    expect(children(["  push:", "    branches: [main]", "  pull_request:", "  workflow_dispatch:"])).toEqual({ push: ["    branches: [main]"], pull_request: [], workflow_dispatch: [] });
  });
});
