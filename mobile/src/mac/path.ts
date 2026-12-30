// Node's path, for the phone's own paths ("/data/...").
export const sep = "/";
export function normalize(p: string): string {
  const out: string[] = [];
  for (const x of p.split("/")) x === ".." ? out.pop() : x && x !== "." && out.push(x);
  return (p.startsWith("/") ? "/" : "") + out.join("/") || ".";
}
export const join = (...a: string[]) => normalize(a.filter(Boolean).join("/"));
export const resolve = (...a: string[]) => { let p = ""; for (const x of a) p = x.startsWith("/") ? x : `${p}/${x}`; return normalize(p.startsWith("/") ? p : `/${p}`); };
export const dirname = (p: string) => { const t = p.replace(/\/+$/, ""), i = t.lastIndexOf("/"); return i < 0 ? (p.startsWith("/") ? "/" : ".") : t.slice(0, i).replace(/\/+$/, "") || "/"; };
export const basename = (p: string, end = "") => { const n = p.replace(/\/+$/, "").split("/").pop() ?? ""; return end && n !== end && n.endsWith(end) ? n.slice(0, -end.length) : n; };
export const extname = (p: string) => /[^/](\.[^./]*)$/.exec(p)?.[1] ?? "";
export const isAbsolute = (p: string) => p.startsWith("/");
const path = { sep, normalize, join, resolve, dirname, basename, extname, isAbsolute };
export default path;
