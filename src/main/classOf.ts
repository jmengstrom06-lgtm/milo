// Which of the student's classes a name belongs to: a note's class, a class as the school calls it. One place for the windows, the
// account's rows and the phone. Pure. (tests/healthScreens.test.ts, tests/madeList.test.ts)
type Cls = { id: string; name: string };
const low = (s: string) => s.trim().toLowerCase(), lab = (s: string) => /\blab\b/i.test(s);
/** The class a name belongs to. "Stats 101" is Stats, "Stats 2" and "Stats Lab" are other classes. */
export function classNamed(course: string, classes: Cls[]): string | null {
  const c = low(course);
  if (!c || c === "general") return null;
  const same = classes.find((k) => low(k.name) === c);
  if (same) return same.id;
  const more = (long: string, short: string) => long.startsWith(`${short} `) && !/^(?:\d{1,2}|i{1,3}|iv|v|(?:.* )?lab)(?!\w)/.test(long.slice(short.length + 1));
  const hit = classes.filter((k) => more(c, low(k.name)) || more(low(k.name), c));
  return hit.length === 1 ? hit[0].id : null;
}
/** The class a D2L name belongs to: the same name first. A lab is never its lecture, and two that fit is no class. */
export function classOfName<T extends Cls>(name: string, classes: T[]): T | null {
  const id = classNamed(name, classes);
  if (id) return classes.find((c) => c.id === id) ?? null;
  // ("Accounting" typed by hand is the school's "Accounting I", when no class says its own number)
  const n = low(name), bare = (s: string) => s.replace(/ (?:\d{1,2}|i{1,3}|iv|v)$/, ""), one = n ? classes.filter((c) => bare(n) === bare(low(c.name))) : [];
  if (one.length === 1 && (bare(n) === n || bare(low(one[0].name)) === low(one[0].name))) return one[0];
  // ("Bio" typed by hand is "Biology")
  const hit = n ? classes.filter((c) => { const k = low(c.name), [a, b] = k.length > n.length ? [k, n] : [n, k]; return /\p{L}{3,}$/u.test(b) && a.startsWith(b) && /^[a-z]/.test(a.slice(b.length)) && lab(k) === lab(n); }) : [];
  return hit.length === 1 ? hit[0] : null;
}
