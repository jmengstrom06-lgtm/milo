// Web tasks the fast way: read the page through the Chrome extension, act on real elements.
// Falls back to screen mode (screenshots) for pages that can't be read, like Google Docs.

import { untrusted } from "./untrusted";
import { COULDNT } from "./verify";
import { call, bridgeConnected } from "./bridge";
import { webActions, WebAction } from "./brain";
import { log as bb } from "./blackbox";
import { activateApp, quitApp } from "./hands";
import { detectBlocker } from "./blockers";
import { TURN_IN_LINE, turnsInGradedWork } from "./commit";
import { describeEl, fill, findEl, recipeFor, RStep, saveRecipe } from "./recipes";
import { clickGate, elKey, hashText, keyClass, navGate, webKeyGate, webTypeGate, type ElFacts, type Gate, type WebCtx } from "./actionGate";
import { consent, settle, type Hold } from "./consent";

type El = {
  id: string; tag: string; role?: string; type?: string; label: string; inView: boolean;
  rect: { x: number; y: number; w: number; h: number };
  value?: string; placeholder?: string; checked?: boolean; editable?: boolean; href?: string; disabled?: boolean;
  // facts from the page itself, for the safety gates (extension facts v3)
  hrefAbs?: string; inputType?: string; name?: string; submit?: boolean; formAction?: string; formMethod?: string; formSearch?: boolean; formSensitive?: boolean;
  defaultAction?: string; defaultMethod?: string; formMixed?: boolean; altLabel?: string;
};
type Snap = {
  tabId: number; url: string; title: string; elements: El[]; total: number; text: string; canvasHeavy: boolean;
  restricted?: boolean; focused: string | null; facts?: number; scroll: { y: number; max: number };
  frame: { screenX: number; screenY: number; top: number; zoom: number };
};
export type WebStep = { say: string; action: string; screenPt: { x: number; y: number } | null };
export type WebResult =
  | { status: "done" | "ask" | "stopped"; text: string; replayed?: boolean; unsure?: boolean; hold?: Hold; denied?: boolean }
  | { status: "blocked"; text: string; blocker: string }
  | { status: "need_screen"; text: string; history: string[] }
  | { status: "error"; text: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const CANVAS_SITES = /docs\.google\.com\/(document|spreadsheets|presentation)|canva\.com\/design|figma\.com\/(file|design)/;
/** The extension version whose ids are private to it and whose clicks re-check the element (older ones: screen mode). */
export const EXT_FACTS = 3;

function describe(raw: Snap, tabs: { id: number; title: string; url: string; active: boolean }[]) {
  // Chrome's own pages (new tab, settings) give a partial snapshot: never crash on a missing field.
  const s: Snap = { ...raw, elements: raw.elements ?? [], text: raw.text ?? "", scroll: raw.scroll ?? { y: 0, max: 0 }, title: raw.title ?? "", url: raw.url ?? "", total: raw.total ?? 0 };
  tabs = Array.isArray(tabs) ? tabs : [];
  const els = s.elements
    .map((e) => {
      const kind = e.role || (e.tag === "input" ? `input${e.type ? ":" + e.type : ""}` : e.editable ? "editable" : e.tag);
      const bits = [`[${e.id}] ${kind}`, e.label ? `"${e.label}"` : ""];
      if (e.placeholder) bits.push(`placeholder="${e.placeholder}"`);
      if (e.value) bits.push(`value="${e.value}"`);
      if (e.checked !== undefined) bits.push(e.checked ? "checked" : "unchecked");
      if (e.href && e.tag === "a") bits.push(`→ ${e.href}`);
      if (e.disabled) bits.push("(disabled)");
      if (!e.inView) bits.push("(off-screen)");
      if (s.focused === e.id) bits.push("(FOCUSED)");
      return bits.filter(Boolean).join(" ");
    })
    .join("\n");
  const tabList = tabs.map((t) => `${t.active ? "*" : " "} tab ${t.id}: ${t.title} (${t.url})`).join("\n");
  return [
    `Current tab: ${s.title} — ${s.url}`,
    `Open tabs:\n${tabList}`,
    `Scroll: ${s.scroll.y} of ${s.scroll.max}px`,
    `Interactive elements (${s.elements.length}${s.total > s.elements.length ? ` of ${s.total}` : ""}):\n${els || "(none)"}`,
    `Page text (start):\n${s.text.slice(0, 5000)}`,
  ].join("\n\n");
}

/** What the page itself says about an element, for the safety gates (never the AI's description of it). */
export function factsOf(e: El | undefined, s: Pick<Snap, "url">): ElFacts | undefined {
  if (!e) return undefined;
  let href = e.hrefAbs;
  if (href) {
    try {
      href = new URL(href, s.url).href;
    } catch {
      /* leave it: the gate refuses what it can't read */
    }
  }
  return {
    elId: e.id, tag: (e.tag ?? "").toLowerCase(), inputType: e.inputType, name: e.name, role: e.role, type: e.type, label: e.label ?? "", href,
    submit: !!e.submit, formAction: e.formAction, formMethod: e.formMethod, formSearch: !!e.formSearch, formSensitive: !!e.formSensitive, editable: e.editable,
    defaultAction: e.defaultAction, defaultMethod: e.defaultMethod, formMixed: !!e.formMixed, altLabel: e.altLabel,
  };
}
/** What the extension must find again at click time: if the element changed, it refuses. */
export const expectOf = (e: El) => ({ tag: e.tag, label: e.label, altLabel: e.altLabel ?? "", href: e.hrefAbs ?? "", formAction: e.formAction ?? "", formMethod: e.formMethod ?? "", inputType: e.inputType ?? "" });

/** The element a key press lands on: whatever has the keyboard, else the one the step names (Milo focuses it). */
export const keyTarget = (a: Pick<WebAction, "id">, snap: Pick<Snap, "focused">) => snap.focused ?? a.id ?? null;
/** What a task-level card (results from one search, one form's pages) is tied to: this job step, or this task. */
export const taskKeyOf = (ctx: Pick<GateCtx, "tag" | "task">) => ctx.tag ?? `task:${hashText(ctx.task ?? "")}`;
/** The gate for one planned step on this page. */
export function webStepGate(a: Pick<WebAction, "action" | "id" | "url" | "keys">, snap: Pick<Snap, "url" | "elements" | "focused">, ctx: Pick<GateCtx, "lmsHosts" | "studentText" | "tag" | "task">): Gate {
  const el = a.id ? snap.elements.find((e) => e.id === a.id) : undefined;
  const c: WebCtx = { lmsHosts: ctx.lmsHosts, studentText: ctx.studentText, url: snap.url, taskKey: taskKeyOf(ctx) };
  switch (a.action) {
    case "click":
      return clickGate(factsOf(el, snap), c);
    case "type":
      return webTypeGate(factsOf(el, snap));
    case "key": {
      const t = keyTarget(a, snap);
      const foc = t ? snap.elements.find((e) => e.id === t) : undefined;
      return webKeyGate(a.keys ?? "enter", factsOf(foc, snap), c);
    }
    case "navigate":
      return navGate(a.url ?? "", { from: snap.url, lmsHosts: ctx.lmsHosts, studentText: ctx.studentText });
    case "new_tab":
      return a.url ? navGate(a.url, { from: snap.url, lmsHosts: ctx.lmsHosts, studentText: ctx.studentText }) : { verdict: "allow" };
    default:
      return { verdict: "allow" };
  }
}

/** Screen point (in macOS points) of an element, so Milo can hop next to it. Approximate. */
function screenPoint(s: Snap, r: El["rect"] | undefined) {
  if (!r || !s.frame) return null;
  return { x: s.frame.screenX + r.x + r.w / 2, y: s.frame.screenY + s.frame.top + r.y + r.h / 2 };
}

/** Facts the gates need that don't come from the page: the student's own words and the class site. resume: an
 *  action the student just tapped Yes for, done first, exactly. task / tag: what a hold is tied to. */
export type GateCtx = { studentText: string; lmsHosts: string[]; task?: string; tag?: string; resume?: Hold | null };
/** How many form pages Milo goes through on the student's own class site before asking (Next / Continue). */
const LMS_STEPS = 10;
/** Form pages done without a card, per student request (job step or task), across re-runs of that request. */
const formStepsBy = new Map<string, number>();
export function countFormStep(taskKey: string): number {
  const n = (formStepsBy.get(taskKey) ?? 0) + 1;
  formStepsBy.delete(taskKey);
  formStepsBy.set(taskKey, n);
  while (formStepsBy.size > 50) formStepsBy.delete(formStepsBy.keys().next().value as string);
  return n;
}

async function snapshot(): Promise<Snap> {
  return call<Snap>("snapshot", {}, 8000);
}

type Exec = { newPage: boolean; done?: WebResult };
/** Do one step on the page (already gated). Clicks and typing name the exact element and what it must still be. */
async function execStep(a: Pick<WebAction, "action" | "id" | "text" | "clear" | "keys" | "url" | "tab" | "direction">, snap: Snap, el: El | undefined, history: string[], trace: RStep[], pressKeys: (k: string) => Promise<void>): Promise<Exec & { traceOk: boolean }> {
  let traceOk = true;
  let newPage = false;
  switch (a.action) {
    case "click": {
      const res = await call<{ navigates?: boolean }>("click", { tabId: snap.tabId, id: a.id, expect: el ? expectOf(el) : null }, 12000);
      history.push(`Clicked [${a.id}] "${el?.label ?? ""}"`);
      if (el) trace.push({ action: "click", el: describeEl(el) });
      else traceOk = false;
      newPage = !!res?.navigates;
      break;
    }
    case "type": {
      const res = await call<{ value?: string }>("type", { tabId: snap.tabId, id: a.id, text: a.text ?? "", clear: !!a.clear, expect: el ? expectOf(el) : null }, 8000);
      history.push(`Typed "${(a.text ?? "").slice(0, 80)}" into [${a.id}] "${el?.label ?? ""}" (box now ends with: "${(res?.value ?? "").slice(-60)}")`);
      if (el) trace.push({ action: "type", el: describeEl(el), text: a.text ?? "", clear: !!a.clear });
      else traceOk = false;
      break;
    }
    case "key":
      // Quitting the browser isn't something a page can do: quit it natively (instant, and checked).
      if (/^cmd\+q$/i.test((a.keys ?? "").trim())) {
        await quitApp("Google Chrome");
        history.push("Quit Chrome");
        bb("web", "quit_native", {});
        return { newPage: true, traceOk, done: { status: "done", text: "Closed Chrome." } };
      }
      {
        // Real keystrokes so sites react. Chrome must be the ACTIVE app, not just the front window.
        const t = keyTarget(a, snap);
        const tel = t ? snap.elements.find((e) => e.id === t) : undefined;
        await call("focus_window", { tabId: snap.tabId }, 4000).catch(() => {});
        await activateApp("Google Chrome");
        if (tel && snap.focused !== tel.id) await call("focus", { tabId: snap.tabId, id: tel.id, expect: expectOf(tel) }, 4000);
        // a key that can press or send something goes only to the element the gate judged: checked again right
        // before the keystroke (after the window and app switch), and refused if the keyboard moved
        if (keyClass(a.keys ?? "enter") !== "ok") {
          if (!tel) throw new Error("I couldn't tell what has the keyboard, so I didn't press the key");
          await call("verify_focus", { tabId: snap.tabId, id: tel.id, expect: expectOf(tel) }, 4000);
        }
      }
      await pressKeys(a.keys ?? "enter");
      history.push(`Pressed ${a.keys}`);
      trace.push({ action: "key", keys: a.keys ?? "enter", el: el ? describeEl(el) : undefined });
      newPage = /^(enter|return|cmd\+(t|w|l)|ctrl\+tab|cmd\+shift\+t)$/i.test((a.keys ?? "enter").trim());
      await sleep(newPage ? 800 : 150);
      break;
    case "navigate":
      if (!a.url || !/^https?:\/\//i.test(a.url)) throw new Error("Bad URL");
      await call("navigate", { tabId: snap.tabId, url: a.url }, 15000);
      history.push(`Went to ${a.url}`);
      trace.push({ action: "navigate", url: a.url });
      newPage = true;
      break;
    case "new_tab":
      await call("new_tab", { url: a.url && /^https?:\/\//i.test(a.url) ? a.url : undefined }, 15000);
      history.push(`Opened a new tab${a.url ? " at " + a.url : ""}`);
      trace.push({ action: "new_tab", url: a.url });
      newPage = true;
      break;
    case "switch_tab":
      await call("switch_tab", { tabId: a.tab }, 5000);
      history.push(`Switched to tab ${a.tab}`);
      traceOk = false; // tab ids change every session
      newPage = true;
      break;
    case "back":
      await call("back", { tabId: snap.tabId }, 8000);
      history.push("Went back");
      trace.push({ action: "back" });
      newPage = true;
      break;
    case "scroll":
      await call("scroll", { tabId: snap.tabId, direction: a.direction ?? "down" }, 5000);
      history.push(`Scrolled ${a.direction ?? "down"}`);
      trace.push({ action: "scroll", direction: a.direction ?? "down" });
      newPage = true; // new elements came into view
      break;
    case "wait":
      await sleep(1000);
      history.push("Waited for the page");
      trace.push({ action: "wait" });
      newPage = true;
      break;
  }
  return { newPage, traceOk };
}

/** The student tapped Yes for one exact action: do that action now, on that same element, or nothing. */
async function doGranted(h: Hold, gate: GateCtx, history: string[], pressKeys: (k: string) => Promise<void>): Promise<WebResult | null> {
  const act = h.act;
  if (!act || act.mode !== "web") return null;
  const changed: WebResult = { status: "ask", text: "The page changed after you tapped Yes, so I didn't do it. Ask me again and I'll check it fresh.", denied: true };
  let snap: Snap;
  try {
    snap = await snapshot();
  } catch {
    return changed;
  }
  const same = (a: string, b: string) => {
    try {
      const x = new URL(a);
      const y = new URL(b);
      return x.origin === y.origin && x.pathname === y.pathname;
    } catch {
      return false;
    }
  };
  if (!same(snap.url, act.pageUrl) || (act.tabId != null && snap.tabId !== act.tabId)) return changed;
  const step = { action: act.action, id: act.id, url: act.url, keys: act.keys, text: act.text, clear: act.clear };
  const g = webStepGate(step, act.action === "key" && act.id ? { ...snap, focused: act.id } : snap, gate);
  // the same gate must ask the same question about the same thing, and the yes is spent here
  if (g.verdict !== "confirm" || g.key !== h.key || !consent.take(h.key)) return changed;
  const el = act.id ? snap.elements.find((e) => e.id === act.id) : undefined;
  try {
    const r = await execStep(step, snap, el, history, [], pressKeys);
    history.push("(That was the step the student tapped Yes for. It's done: carry on with the rest, and don't do it again.)");
    bb("web", "did_granted", { action: act.action, kind: h.kind });
    return r.done ?? null;
  } catch (e) {
    bb("web", "granted_failed", { error: (e as Error).message });
    return changed;
  }
}

export async function runWebTask(
  task: string,
  history: string[],
  onStep: (s: WebStep) => void,
  aborted: () => boolean,
  pressKeys: (keys: string) => Promise<void>,
  gate: GateCtx
): Promise<WebResult> {
  if (!bridgeConnected()) return { status: "need_screen", text: "extension not connected", history };
  let lastSig = "";
  let repeats = 0;
  // What he did, remembered by what each element IS, so it can be replayed next time (muscle memory).
  const trace: RStep[] = [];
  let traceOk = true;
  const holdFor = (a: WebAction, snap: Snap) => ({
    task: gate.task ?? task, tag: gate.tag,
    act: { mode: "web" as const, action: a.action as "click", id: (a.action === "key" ? keyTarget(a, snap) : a.id) ?? undefined, url: a.url, text: a.text, keys: a.keys, clear: a.clear, tabId: snap.tabId, pageUrl: snap.url },
  });

  // The student just tapped Yes for one action: that exact action first.
  if (gate.resume) {
    const r = await doGranted(gate.resume, gate, history, pressKeys);
    if (r) return r;
  }

  // Muscle memory: done this exact kind of task before and it worked? Just do it again, no AI.
  const mem = gate.resume ? null : recipeFor(task);
  if (mem) {
    const r = await replay(task, mem.recipe.steps, mem.values, history, onStep, aborted, pressKeys, gate);
    bb("web", "recipe_replay", { task: task.split("\n")[0].slice(0, 120), ok: r.ok, steps: mem.recipe.steps.length, stoppedAt: r.ok ? null : r.at, why: r.ok ? "" : r.why });
    if (r.ok) return { status: "done", text: "Done.", replayed: true };
    if (r.why === "stopped") return { status: "stopped", text: "Stopped!" };
    if (r.why === "blocked") return { status: "blocked", text: r.text ?? "I need your help with this page.", blocker: "login" };
    history.push(`(Did the first ${r.at} steps from memory; the page changed after that. Look at the page and finish the rest.)`);
  }
  for (let step = 0; step < 16; step++) {
    if (aborted()) return { status: "stopped", text: "Stopped!" };
    let snap: Snap;
    let tabs: { id: number; title: string; url: string; active: boolean }[] = [];
    try {
      [snap, tabs] = await Promise.all([snapshot(), call("tabs", {}, 4000)]);
    } catch (e) {
      bb("web", "snapshot_failed", { error: (e as Error).message });
      return { status: "need_screen", text: (e as Error).message, history };
    }
    // an older extension can't keep its element ids away from the page or re-check a click: use the screen
    if (snap.facts !== EXT_FACTS && !snap.restricted) {
      bb("web", "old_extension_use_screen", { facts: snap.facts ?? 0 });
      return { status: "need_screen", text: "the Chrome extension needs an update", history: [...history, "(The browser helper is out of date, so use the screen.)"] };
    }
    // Sign-ins, 2-step codes and "are you human" checks are the student's to do: stop and ask.
    const blk = detectBlocker(snap);
    if (blk) {
      bb("web", "blocked", { kind: blk.kind, site: blk.site, url: snap.url });
      return { status: "blocked", text: blk.text, blocker: blk.kind };
    }
    if (CANVAS_SITES.test(snap.url) || (snap.canvasHeavy && snap.elements.length < 8)) {
      bb("web", "canvas_page_use_screen", { url: snap.url });
      return { status: "need_screen", text: "canvas page", history: [...history, `(Browser is on ${snap.url}; it's a canvas editor, so use the screen.)`] };
    }
    const r = await webActions(task, untrusted("the browser: tabs, the page's elements and its text", describe(snap, tabs), 30000), history);
    if (aborted()) return { status: "stopped", text: "Stopped!" };
    if (!r.ok) return { status: "error", text: r.text };
    bb("web", "plan", { step, url: snap.url, steps: r.data.map((x) => `${x.action}${x.id ? " [" + x.id + "]" : ""}${x.keys ? " " + x.keys : ""}${x.url ? " " + x.url : ""}`) });

    for (let ai = 0; ai < r.data.length; ai++) {
      const a = r.data[ai];
      if (aborted()) return { status: "stopped", text: "Stopped!" };
      if (a.action === "done") {
        // a replay re-checks every step against the gates, so any trace that worked can be kept
        if (traceOk && trace.length) saveRecipe(task, trace);
        return { status: "done", text: a.text || a.say || "Done." };
      }
      if (a.action === "ask") return { status: "ask", text: a.text || a.say || "Should I go ahead?" };
      if (a.action === "use_screen") return { status: "need_screen", text: a.text || "", history };

      const sig = `${a.action}|${a.id ?? ""}|${a.text ?? ""}|${a.url ?? ""}|${a.keys ?? ""}`;
      if (sig === lastSig && a.action !== "scroll" && a.action !== "wait") {
        if (++repeats >= 2) return { status: "need_screen", text: "stuck", history: [...history, "(Element mode got stuck repeating itself.)"] };
        history.push(`(You already did exactly that: ${a.action} ${a.id ?? ""}. It's done; check the page and do the next thing.)`);
        break;
      }
      lastSig = sig;
      // Read the page again before every step after the first: the gate judges the page as it is now.
      if (ai > 0) {
        try {
          snap = await snapshot();
        } catch {
          break;
        }
        if (a.id && !snap.elements.some((e) => e.id === a.id)) break; // it's gone: plan again from the new page
      }
      const el = a.id ? snap.elements.find((e) => e.id === a.id) : undefined;
      // Graded work: never turned in by Milo, even with a yes. The student clicks that button.
      if (a.action === "click" && el && turnsInGradedWork(el.label, snap.url)) {
        bb("web", "graded_turn_in_held", { label: el.label.slice(0, 40), url: snap.url.slice(0, 80) });
        return { status: "ask", text: TURN_IN_LINE };
      }
      // The gates: decided from this action and the page's own facts, never from the AI's words. A held step
      // waits for the student's Yes on the card; a refused one never happens.
      let g = webStepGate(a, snap, gate);
      // form steps on the class site go without a card, but only so many in one request
      if (g.verdict === "allow" && a.action === "click" && el?.submit && countFormStep(taskKeyOf(gate)) > LMS_STEPS)
        g = { verdict: "confirm", kind: "commit", key: elKey(factsOf(el, snap)!, snap.url), card: `I've gone through ${LMS_STEPS} pages of this form. Want me to click "${el.label.slice(0, 30)}" too?` };
      const verdict = settle(g, consent, holdFor(a, snap));
      if (!verdict.go) {
        bb("web", verdict.hold ? "held_for_yes" : "refused", { action: a.action, kind: verdict.hold?.kind, label: el?.label?.slice(0, 40), url: snap.url.slice(0, 80) });
        return verdict.hold ? { status: "ask", text: verdict.say, hold: verdict.hold } : { status: "ask", text: verdict.say, denied: true };
      }
      onStep({ say: a.say, action: a.action === "type" ? "typing" : a.action, screenPt: screenPoint(snap, el?.rect) });

      let newPage = false;
      try {
        const x = await execStep(a, snap, el, history, trace, pressKeys);
        if (!x.traceOk) traceOk = false;
        if (x.done) return x.done;
        newPage = x.newPage;
      } catch (e) {
        history.push(`(That didn't work: ${(e as Error).message}. Try something else.)`);
        bb("web", "action_failed", { action: a.action, error: (e as Error).message });
        break; // re-read the page before trying anything else
      }
      if (newPage) break; // a new page: read it again
    }
    await sleep(150);
  }
  return { status: "done", text: COULDNT.ranOut, unsure: true };
}

// ---------- muscle memory replay ----------
type Replay = { ok: true } | { ok: false; at: number; why: "stopped" | "missing" | "risky" | "blocked" | "error"; text?: string };
async function snapNow(): Promise<Snap | null> {
  try {
    return await call<Snap>("snapshot", {}, 8000);
  } catch {
    return null;
  }
}
/** Find the remembered element on the current page (pages load at their own speed: look a few times). */
async function waitFor(d: NonNullable<RStep["el"]>): Promise<{ snap: Snap; el: El } | null> {
  for (let i = 0; i < 6; i++) {
    const snap = await snapNow();
    if (snap) {
      const el = findEl(snap.elements ?? [], d);
      if (el) return { snap, el };
    }
    await sleep(350);
  }
  return null;
}
async function replay(
  task: string,
  steps: RStep[],
  values: string[],
  history: string[],
  onStep: (s: WebStep) => void,
  aborted: () => boolean,
  pressKeys: (keys: string) => Promise<void>,
  gate: GateCtx
): Promise<Replay> {
  // Every remembered step goes through the same gates as a fresh one, on the live page. Anything that would
  // need a yes stops the replay: the AI takes over and the student gets the card.
  const passes = (a: Pick<WebAction, "action" | "id" | "url" | "keys">, snap: Snap) => snap.facts === EXT_FACTS && webStepGate(a, snap, gate).verdict === "allow";
  for (let i = 0; i < steps.length; i++) {
    if (aborted()) return { ok: false, at: i, why: "stopped" };
    const st = steps[i];
    try {
      if (st.action === "navigate" || st.action === "new_tab") {
        const url = fill(st.url ?? "", values);
        if (!/^https?:\/\//i.test(url)) return { ok: false, at: i, why: "error" };
        const s0 = await snapNow();
        if (!s0 || !passes({ action: st.action, url }, s0)) return { ok: false, at: i, why: "risky" };
        onStep({ say: "Opening it", action: st.action, screenPt: null });
        if (st.action === "new_tab") await call("new_tab", { url }, 15000);
        else await call("navigate", { tabId: s0.tabId, url }, 15000);
        history.push(`Went to ${url} (from memory)`);
        await sleep(500);
        continue;
      }
      if (st.action === "wait") {
        await sleep(1000);
        continue;
      }
      if (st.action === "back" || st.action === "scroll") {
        const s0 = await snapNow();
        if (!s0) return { ok: false, at: i, why: "error" };
        if (st.action === "back") await call("back", { tabId: s0.tabId }, 8000);
        else await call("scroll", { tabId: s0.tabId, direction: st.direction ?? "down" }, 5000);
        history.push(st.action === "back" ? "Went back (from memory)" : `Scrolled ${st.direction} (from memory)`);
        await sleep(300);
        continue;
      }
      if (st.action === "key" && !st.el) {
        const s0 = await snapNow();
        if (!s0 || !passes({ action: "key", keys: st.keys ?? "enter" }, s0)) return { ok: false, at: i, why: "risky" };
        await activateApp("Google Chrome");
        await pressKeys(st.keys ?? "enter");
        history.push(`Pressed ${st.keys} (from memory)`);
        await sleep(600);
        continue;
      }
      // click / type / key-on-element: find the same element on this page
      const found = await waitFor(st.el!);
      if (!found) return { ok: false, at: i, why: "missing" };
      const blk = detectBlocker(found.snap);
      if (blk) return { ok: false, at: i, why: "blocked", text: blk.text };
      const { snap, el } = found;
      if (!passes({ action: st.action, id: el.id, keys: st.keys }, { ...snap, focused: st.action === "key" ? el.id : snap.focused })) return { ok: false, at: i, why: "risky" };
      onStep({ say: st.action === "type" ? "Typing" : "Clicking", action: st.action === "type" ? "typing" : st.action, screenPt: screenPoint(snap, el.rect) });
      if (st.action === "click") {
        await call("click", { tabId: snap.tabId, id: el.id, expect: expectOf(el) }, 12000);
        history.push(`Clicked "${el.label}" (from memory)`);
        await sleep(250);
      } else if (st.action === "type") {
        const text = fill(st.text ?? "", values);
        await call("type", { tabId: snap.tabId, id: el.id, text, clear: !!st.clear, expect: expectOf(el) }, 8000);
        history.push(`Typed "${text.slice(0, 80)}" into "${el.label}" (from memory)`);
      } else if (st.action === "key") {
        await call("focus_window", { tabId: snap.tabId }, 4000).catch(() => {});
        await activateApp("Google Chrome");
        await call("focus", { tabId: snap.tabId, id: el.id, expect: expectOf(el) }, 4000).catch(() => {});
        await pressKeys(st.keys ?? "enter");
        history.push(`Pressed ${st.keys} (from memory)`);
        await sleep(600);
      }
    } catch (e) {
      bb("web", "recipe_step_failed", { at: i, error: (e as Error).message });
      return { ok: false, at: i, why: "error" };
    }
  }
  return { ok: true };
}
