// Test builds only (EXPO_PUBLIC_AEVOS_TRACE=1, on GitHub's Mac): what goes wrong inside the app is told to the stand-in server, because a
// release build in a simulator has nowhere else to say it. In any other build nothing of this runs.
import type { Core } from "./api";
const to = process.env.EXPO_PUBLIC_AEVOS_TRACE === "1" ? process.env.EXPO_PUBLIC_AEVOS_SERVER || "" : "";
const tell = (where: string, e: unknown) => {
  const x = e as { message?: string; stack?: string } | null;
  void fetch(`${to}/test/log`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ where, text: String(x?.message ?? e).slice(0, 600), stack: String(x?.stack ?? "").slice(0, 1500) }) }).catch(() => {});
};
export function traced(core: Core): Core {
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost):/.test(to)) return core;
  const E = (globalThis as { ErrorUtils?: { getGlobalHandler: () => (e: unknown, f?: boolean) => void; setGlobalHandler: (h: (e: unknown, f?: boolean) => void) => void } }).ErrorUtils, was = E?.getGlobalHandler();
  E?.setGlobalHandler((e, fatal) => (tell(fatal ? "fatal" : "error", e), was?.(e, fatal)));
  const err = console.error;
  console.error = (...a: unknown[]) => (tell("console", a.map(String).join(" ")), err(...a));
  const wrap = <T extends object>(o: T, at: string): T => new Proxy(o, { get(t, k, r) {
    const v = Reflect.get(t, k, r) as unknown, name = `${at}.${String(k)}`;
    if (v && typeof v === "object") return wrap(v, name);
    if (typeof v !== "function" || /^use/.test(String(k))) return v;
    return (...a: unknown[]) => {
      try {
        const out = v.apply(t, a) as unknown;
        if (out && typeof (out as Promise<unknown>).then === "function") void (out as Promise<{ ok?: boolean; text?: string }>).then((x) => x?.ok === false && tell(name, x.text), (e) => tell(name, e));
        return out;
      } catch (e) { tell(name, e); throw e; }
    };
  } });
  tell("start", "tracing");
  return wrap(core, "core");
}
