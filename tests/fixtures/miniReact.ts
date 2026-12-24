// Just enough of React to run Milo's Kit in plain Node (there is no DOM and no React test renderer here): the hooks the
// components use, a tree that can be read and pressed, effects and their clean ups. Tests mock "react" with it.
import { createRequire } from "node:module";

// (required, not imported: an import of "react" from here would be this file again)
const real = createRequire(import.meta.url)("react");

type Node = { tag: string; props: any; kids: (Node | string)[] };
type Hook = { v?: any; set?: (x: any) => void; deps?: unknown[]; clean?: (() => void) | void };
type Inst = { type: unknown; hooks: Hook[]; dead?: boolean };
type Root = { element: any; insts: Map<string, Inst>; seen: Set<string>; effects: (() => void)[]; tree: (Node | string)[]; queued: boolean; dead: boolean };

const g = globalThis as any;
const cur = (): { root: Root; inst: Inst; n: number } => g.__mini;
const hook = (): Hook => {
  const c = cur();
  return (c.inst.hooks[c.n++] ??= {});
};
const changed = (a?: unknown[], b?: unknown[]) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));

export function useState(init?: any): [any, (x: any) => void] {
  const h = hook();
  const { root, inst } = cur();
  if (!h.set) {
    h.v = typeof init === "function" ? init() : init;
    h.set = (x) => {
      if (inst.dead) return;
      const next = typeof x === "function" ? x(h.v) : x;
      if (Object.is(next, h.v)) return;
      h.v = next;
      schedule(root);
    };
  }
  return [h.v, h.set];
}
export function useRef(init?: any) {
  const h = hook();
  return (h.v ??= { current: init });
}
export function useMemo(f: () => any, deps?: unknown[]) {
  const h = hook();
  if (changed(h.deps, deps)) (h.v = f()), (h.deps = deps);
  return h.v;
}
export const useCallback = (f: any, deps?: unknown[]) => useMemo(() => f, deps);
export function useEffect(f: () => void | (() => void), deps?: unknown[]) {
  const h = hook();
  if (!changed(h.deps, deps)) return;
  h.deps = deps;
  cur().root.effects.push(() => {
    h.clean?.();
    h.clean = f();
  });
}
export const useLayoutEffect = useEffect;
export function useImperativeHandle(ref: any, make: () => any) {
  const h = hook();
  cur().root.effects.push(() => {
    h.v = make();
    if (typeof ref === "function") ref(h.v);
    else if (ref) ref.current = h.v;
  });
}
export const useId = () => useRef(`id${(g.__miniIds = (g.__miniIds ?? 0) + 1)}`).current;
export const useSyncExternalStore = (_s: unknown, get: () => unknown) => get();
export const useContext = (c: any) => c?._currentValue;
export const forwardRef = (render: (p: any, ref: any) => any) => ({ $$typeof: Symbol.for("react.forward_ref"), render });
export const memo = (c: any) => c;
export const { Fragment, createElement, createContext, isValidElement, Children, cloneElement, StrictMode, Suspense, lazy, Component } = real;
export default { useState, useRef, useMemo, useCallback, useEffect, useLayoutEffect, useImperativeHandle, useId, useContext, useSyncExternalStore, forwardRef, memo, Fragment, createElement, createContext, isValidElement, Children, cloneElement, StrictMode, Suspense, lazy, Component };

/** What a ref on a DOM element gets. */
const element = () => ({ scrollIntoView() {}, focus() {}, blur() {}, select() {}, querySelector: () => null, querySelectorAll: () => [], contains: () => false, addEventListener() {}, removeEventListener() {}, getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }), style: {}, value: "", scrollTop: 0, scrollHeight: 0, clientHeight: 0, offsetHeight: 0, offsetWidth: 0 });

function walk(root: Root, el: any, at: string, out: (Node | string)[]): void {
  if (el === null || el === undefined || typeof el === "boolean") return;
  if (Array.isArray(el)) return el.forEach((x, i) => walk(root, x, `${at}.${x?.key ?? i}`, out));
  if (typeof el !== "object") return void out.push(String(el));
  const { type, props } = el;
  // (React 18 keeps a ref beside the props)
  const ref = el.ref ?? props.ref;
  if (type === Fragment || typeof type === "symbol") return walk(root, props.children, `${at}f`, out);
  if (typeof type === "string") {
    const node: Node = { tag: type, props, kids: [] };
    if (ref) typeof ref === "function" ? ref(element()) : (ref.current ??= element());
    if (props.dangerouslySetInnerHTML) node.kids.push(String(props.dangerouslySetInnerHTML.__html).split(/<[^>]+>/).join(""));
    walk(root, props.children, `${at}/${type}`, node.kids);
    return void out.push(node);
  }
  const id = `${at}<${el.key ?? ""}`;
  let inst = root.insts.get(id);
  if (inst && inst.type !== type) drop(inst), (inst = undefined);
  if (!inst) root.insts.set(id, (inst = { type, hooks: [] }));
  root.seen.add(id);
  const before = g.__mini;
  g.__mini = { root, inst, n: 0 };
  let made: any;
  try {
    if (typeof type === "function") made = type(props);
    else {
      made = type.render(props, ref ?? null);
    }
  } finally {
    g.__mini = before;
  }
  walk(root, made, `${id}>`, out);
}
const drop = (i: Inst) => {
  i.dead = true;
  for (const h of i.hooks) if (typeof h.clean === "function") h.clean();
};
function draw(root: Root): void {
  if (root.dead) return;
  root.seen = new Set();
  root.effects = [];
  const out: (Node | string)[] = [];
  walk(root, root.element, "", out);
  root.tree = out;
  for (const [id, i] of root.insts) if (!root.seen.has(id)) drop(i), root.insts.delete(id);
  // (children's effects first, as in React)
  for (const e of root.effects.reverse()) e();
}
function schedule(root: Root): void {
  if (root.queued || root.dead) return;
  root.queued = true;
  queueMicrotask(() => {
    root.queued = false;
    draw(root);
  });
}

const textOf = (x: Node | string): string => (typeof x === "string" ? x : x.kids.map(textOf).join(""));
const all = (xs: (Node | string)[]): Node[] => xs.flatMap((x) => (typeof x === "string" ? [] : [x, ...all(x.kids)]));
export function mount(element: any) {
  const root: Root = { element, insts: new Map(), seen: new Set(), effects: [], tree: [], queued: false, dead: false };
  draw(root);
  return {
    /** Everything on screen, as words. */
    text: () => root.tree.map((x) => textOf(x)).join(" "),
    nodes: () => all(root.tree),
    buttons: () => all(root.tree).filter((n) => n.tag === "button").map((n) => textOf(n).trim()),
    press: (label: string) => {
      const b = all(root.tree).find((n) => n.tag === "button" && textOf(n).trim() === label);
      if (!b) throw new Error(`no button "${label}" among: ${all(root.tree).filter((n) => n.tag === "button").map((n) => textOf(n).trim()).join(" | ")}`);
      b.props.onClick?.({ preventDefault() {}, stopPropagation() {} });
    },
    unmount: () => {
      for (const i of root.insts.values()) drop(i);
      root.dead = true;
    },
  };
}
