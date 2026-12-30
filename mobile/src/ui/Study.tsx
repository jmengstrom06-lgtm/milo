// A study set on the phone: cards to flip and swipe, practice that is checked, a test with a result, and a lesson. The place in
// it and what was missed are the same on the Mac.
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ScrollView, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { interpolate, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { core, type Klass, type LibItem, type StudyItem } from "@/core";
import type { StudyStep } from "../../../src/main/kit";
import { cleanProgress } from "../../../src/renderer/kit/studyProgress";
import { setOf } from "../../../src/renderer/home/base/madeList";
import Graph from "./Graph";
import { Icon } from "./Icon";
import { Btn, Card, Dots, Field, H2, Link, Press, tap, Txt, useFoot } from "./kit";
import { C, edge } from "./look";
import { makeSheet } from "./Make";
import { Milo } from "./Milo";
import { spoken, Words } from "./Rich";
import { choicesIn, n } from "./words";

type Said = { right: boolean; answer: string; say: string } | null;
export const modeOf = (it: LibItem) => { const m = (it.data as { mode?: string } | null)?.mode ?? "cards"; return m === "worked" ? "practice" : m; };
/** How far they are: the light moves along the line. */
export const Along = ({ at, of }: { at: number; of: number }) => (
  <View accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: of, now: at }} accessibilityLabel={`${at} of ${of}`} style={{ height: 14, justifyContent: "center", marginHorizontal: 18 }}>
    <View style={{ height: 1, backgroundColor: "#4a3f63" }} /><View style={{ position: "absolute", left: 0, height: 2, width: `${of ? (at / of) * 100 : 0}%`, backgroundColor: "#cdb6ff" }} />
    <View style={{ position: "absolute", left: `${of ? (at / of) * 100 : 0}%`, marginLeft: -4, width: 8, height: 8, backgroundColor: "#fff", transform: [{ rotate: "45deg" }], boxShadow: "0 0 8px 2px #8f6bff" }} />
  </View>
);
const From = ({ q }: { q: StudyItem }) => (q.src?.label ? <Txt s={14} c={C.muted}>{`From ${q.src.label}`}</Txt> : null);
export const Worked = ({ steps }: { steps: StudyStep[] }) => (
  <View style={{ gap: 14 }}>
    {steps.map((s, i) => (
      <View key={i} style={{ flexDirection: "row", gap: 12 }}>
        <Txt s={15} w={6} c={C.lilac} style={{ width: 18, fontVariant: ["tabular-nums"] }}>{i + 1}</Txt>
        <View style={{ flex: 1, gap: 4 }}>{!!s.write && <Words text={s.write} s={17} w={5} />}{!!s.say && s.say !== s.write && <Words text={s.say} s={15.5} c={C.text2} />}</View>
      </View>
    ))}
  </View>
);
const Foot = ({ children }: { children: React.ReactNode }) => { const under = useFoot(14); return <View style={{ paddingHorizontal: 18, paddingTop: 10, paddingBottom: under, gap: 10 }}>{children}</View>; };

export default function StudySet({ it, classes }: { it: LibItem; classes: Klass[] }) {
  const set = setOf(it.data), items = set?.items ?? [], lesson = set?.lesson?.points ?? [], mode = modeOf(it);
  const [from] = useState(() => cleanProgress((it.data as { progress?: unknown } | null)?.progress, items.length, lesson.length > 0)), [take, setTake] = useState(0);
  if (!items.length && !lesson.length) return <Txt c={C.text2} style={{ padding: 20 }}>There is nothing in this set yet.</Txt>;
  const start = take ? null : from, over = () => (core.study.place(it.id, 0), setTake((t) => t + 1)), p = { it, items, classes, over };
  return mode === "test" ? <Test key={take} {...p} /> : mode === "cards" || (mode !== "learn" && items.every((q) => q.kind === "card")) ? <Cards key={take} {...p} start={start?.finished ? 0 : start?.i ?? 0} /> : <Practice key={take} {...p} points={mode === "learn" ? lesson : []} start={start?.finished ? 0 : start?.i ?? 0} skip={!!start} />;
}
type P = { it: LibItem; items: StudyItem[]; classes: Klass[]; over: () => void };

// ---------- cards ----------
function Cards({ it, items, classes, over, start }: P & { start: number }) {
  const [list, setList] = useState(items), [i, setI] = useState(start), [flip, setFlip] = useState(false), [missed, setMissed] = useState<StudyItem[]>([]), calm = useReducedMotion(), turn = useSharedValue(0), x = useSharedValue(0), q = list[i];
  const show = (v: boolean) => { setFlip(v); turn.value = withTiming(v ? 1 : 0, { duration: calm ? 0 : 260 }); };
  const next = (right: boolean) => {
    tap(right ? "good" : "light");
    core.study.mark(it.id, q, right);
    if (!right) setMissed((m) => [...m, q]);
    setFlip(false);
    turn.value = 0;
    x.value = 0;
    if (list === items) core.study.place(it.id, Math.min(items.length - 1, i + 1));
    setI(i + 1);
  };
  const go = (right: boolean) => { if (calm) return next(right); x.value = withTiming(right ? 460 : -460, { duration: 170 }, (ok) => { if (ok) runOnJS(next)(right); }); };
  const pan = Gesture.Pan().activeOffsetX([-14, 14]).failOffsetY([-18, 18]).onUpdate((e) => { x.value = e.translationX; }).onEnd((e) => { if (Math.abs(e.translationX) > 96 || Math.abs(e.velocityX) > 900) runOnJS(go)(e.translationX > 0); else x.value = withTiming(0, { duration: 150 }); });
  const move = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { rotate: `${x.value / 34}deg` }] }));
  const front = useAnimatedStyle(() => ({ opacity: turn.value < 0.5 ? 1 : 0, transform: [{ perspective: 1100 }, { rotateY: `${interpolate(turn.value, [0, 1], [0, 180])}deg` }] })), back = useAnimatedStyle(() => ({ opacity: turn.value < 0.5 ? 0 : 1, transform: [{ perspective: 1100 }, { rotateY: `${interpolate(turn.value, [0, 1], [180, 360])}deg` }] }));
  const yes = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, x.value / 90)) })), no = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, -x.value / 90)) }));
  if (!q) {
    const got = list.length - missed.length;
    return (
      <End head={missed.length ? `You knew ${got} of ${list.length}` : "You knew all of them"} text={missed.length ? "The ones you missed come back in Study when it's time." : "They come back in Study when it's time to see them again."}>
        {missed.length > 0 && <Btn id="cards-missed" label={`Go over the ${missed.length === 1 ? "one" : missed.length} you missed`} kind="go" wide onPress={() => (setList(missed), setMissed([]), setI(0))} />}
        <Btn id="set-over" label="Start over" icon="again" wide onPress={over} />
        <Link id="set-more" label="Make more like these" onPress={() => makeSheet({ mode: "cards", classes, classId: it.classId, about: `More on ${it.title}` })} style={{ alignSelf: "center" }} />
      </End>);
  }
  const face = { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, borderRadius: 10, backfaceVisibility: "hidden" } as const, pad = { flexGrow: 1, justifyContent: "center", padding: 22, gap: 14 } as const;
  return (
    <View testID="cards" style={{ flex: 1 }}>
      <Along at={i} of={list.length} />
      <GestureDetector gesture={pan}>
        <Animated.View style={[{ flex: 1, margin: 18, marginTop: 14 }, move]}>
          <Animated.View style={[face, { backgroundColor: "#130e22" }, edge("#54447e", 0.14), front]} pointerEvents={flip ? "none" : "auto"} accessibilityElementsHidden={flip}>
            <ScrollView contentContainerStyle={{ flexGrow: 1 }}><Press id="card-front" label={`${spoken(q.prompt)}. Tap to see the answer`} onPress={() => show(true)} down={{}} style={pad}><Words text={q.prompt} s={23} lh={32} w={5} center />{q.graph && <Graph spec={q.graph} />}</Press></ScrollView>
            <Txt s={14} c={C.muted} center style={{ paddingBottom: 16 }}>Tap to flip</Txt>
          </Animated.View>
          <Animated.View style={[face, { backgroundColor: "#1f1545" }, edge("#6f4fd0", 0.24), back]} pointerEvents={flip ? "auto" : "none"} accessibilityElementsHidden={!flip}>
            <ScrollView contentContainerStyle={{ flexGrow: 1 }}><Press id="card-back" label={spoken(q.answer)} onPress={() => show(false)} down={{}} style={pad}><Words text={q.answer} s={20} lh={29} center /><View style={{ alignItems: "center" }}><From q={q} /></View></Press></ScrollView>
          </Animated.View>
          <Animated.View pointerEvents="none" style={[{ position: "absolute", top: 18, left: 18 }, yes]}><Txt s={17} w={6} c={C.good}>Got it</Txt></Animated.View>
          <Animated.View pointerEvents="none" style={[{ position: "absolute", top: 18, right: 18 }, no]}><Txt s={17} w={6} c={C.warn}>Again</Txt></Animated.View>
        </Animated.View>
      </GestureDetector>
      <Foot>
        {flip ? <View style={{ flexDirection: "row", gap: 10 }}><Btn id="card-again" label="Again" icon="again" onPress={() => go(false)} style={{ flex: 1 }} /><Btn id="card-got" label="Got it" icon="check" kind="go" onPress={() => go(true)} style={{ flex: 1 }} /></View> : <Btn id="card-flip" label="Show the answer" kind="lead" wide onPress={() => show(true)} />}
      </Foot>
    </View>
  );
}

// ---------- one question ----------
function Answer({ q, value, onChange, onFocus, off }: { q: ReturnType<typeof choicesIn>; value: string; onChange: (t: string) => void; /** the keyboard comes up: bring the field over it */ onFocus: () => void; off?: boolean }) {
  if (!q.picks.length) return <Field id="answer" placeholder="Your answer" value={value} onChangeText={onChange} editable={!off} multiline style={{ minHeight: 54, maxHeight: 150 }} onFocus={onFocus} />;
  return (
    <View style={{ gap: 9 }}>
      {q.picks.map((p) => (
        <Press key={p.k} id={`pick-${p.k.toLowerCase()}`} label={`${p.k}. ${spoken(p.t)}`} accessibilityRole="radio" accessibilityState={{ checked: value === p.k }} disabled={off} onPress={() => (tap(), onChange(p.k))} style={[{ flexDirection: "row", gap: 13, alignItems: "center", minHeight: 54, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 7, backgroundColor: value === p.k ? C.lead : C.panel }, edge(value === p.k ? C.hot : C.rim)]}>
          <Txt s={16} w={6} c={value === p.k ? "#fff" : C.lilac}>{p.k}</Txt><View style={{ flex: 1 }}><Words text={p.t} s={16.5} /></View>
        </Press>
      ))}
    </View>
  );
}
/** A picked letter goes with its words: the check reads them. */
const whole = (q: ReturnType<typeof choicesIn>, a: string) => { const p = q.picks.find((x) => x.k === a); return p ? `${p.k}) ${p.t}` : a; };
const check = (q: StudyItem, a: string) => core.study.check(q, a).catch(() => ({ ok: false as const, text: "I couldn't check that just now. Try again." }));

function Practice({ it, items, classes, over, points, start, skip }: P & { points: StudyStep[]; start: number; /** they were in it before: past the points */ skip: boolean }) {
  const [told, setTold] = useState(skip ? points.length + 1 : 1), [i, setI] = useState(start), [text, setText] = useState(""), [busy, setBusy] = useState(false), [said, setSaid] = useState<Said>(null), [no, setNo] = useState(""), [hint, setHint] = useState(false), [how, setHow] = useState(false), [score, setScore] = useState({ right: 0, wrong: [] as StudyItem[] }), list = useRef<ComponentRef<typeof ScrollView>>(null), net = core.net.use();
  const q = items[i], c = useMemo(() => choicesIn(q?.prompt ?? ""), [q]), lesson = points.length > 0 && told <= points.length, example = !!q && points.length > 0 && (q.worked ?? (i === 0 && !items.some((x) => x.worked !== undefined)));
  const end = () => setTimeout(() => list.current?.scrollToEnd({ animated: true }), 80);
  const next = () => { setText(""); setSaid(null); setNo(""); setHint(false); setHow(false); if (i + 1 < items.length) core.study.place(it.id, i + 1); setI(i + 1); list.current?.scrollTo({ y: 0, animated: false }); };
  const go = async () => {
    const a = whole(c, text.trim());
    setBusy(true); setNo("");
    const r = await check(q, a);
    setBusy(false);
    if (!r.ok) return setNo(r.text);
    tap(r.right ? "good" : "bad");
    if (!said) { core.study.mark(it.id, q, r.right); setScore((s) => (r.right ? { ...s, right: s.right + 1 } : { ...s, wrong: [...s.wrong, q] })); }
    setSaid({ right: r.right, answer: a, say: r.say });
    end();
  };
  const showHow = () => { if (!said) core.study.mark(it.id, q, false), setScore((s) => ({ ...s, wrong: [...s.wrong, q] })), setSaid({ right: false, answer: "", say: "" }); setHow(true); end(); };
  if (lesson)
    return (
      <View testID="lesson" style={{ flex: 1 }}>
        <Along at={told - 1} of={points.length + items.length} />
        <ScrollView ref={list} style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 18, gap: 22 }}>{points.slice(0, told).map((p, k) => <View key={k} style={{ gap: 7, paddingLeft: 14, borderLeftWidth: 2, borderLeftColor: k === told - 1 ? "#a986ff" : C.line2 }}>{!!p.write && <Words text={p.write} s={k === told - 1 ? 23 : 19} lh={k === told - 1 ? 32 : 27} w={5} />}<Words text={p.say} s={16.5} c={k === told - 1 ? C.text : C.text2} /></View>)}</ScrollView>
        <View style={{ alignItems: "center" }}><Milo u={34} dry mood="talk" /><View style={{ alignSelf: "stretch", height: 1, backgroundColor: "#6d6088" }} /></View>
        <Foot><Btn id="lesson-next" label={told < points.length ? "Next" : items.length ? "Show me one" : "Done"} kind="go" wide onPress={() => (setTold(told + 1), end())} />{items.length > 0 && <Link id="lesson-skip" label="Skip to the questions" onPress={() => setTold(points.length + 1)} style={{ alignSelf: "center" }} />}</Foot>
      </View>);
  if (!q) {
    const asked = score.right + score.wrong.length, weak = [...new Set(score.wrong.map((w) => w.skill).filter(Boolean))];
    return (
      <End head={!asked ? "That's the set" : !score.wrong.length ? "All of them right" : `${score.right} of ${asked} right`} text={weak.length ? `Worth another look: ${weak.slice(0, 3).join(", ")}. It comes back in Study when it's time.` : "What you did here counts on your computer too."}>
        {weak.length > 0 && <Btn id="set-weak" label="Practice what was hard" kind="go" wide onPress={() => makeSheet({ mode: "practice", classes, classId: it.classId, about: weak.slice(0, 3).join(", ") })} />}
        <Btn id="set-over" label="Start over" icon="again" wide onPress={over} />
      </End>);
  }
  return (
    <KeyboardAvoidingView testID="practice" behavior="padding" style={{ flex: 1 }}>
      <Along at={(points.length ? points.length : 0) + i} of={points.length + items.length} />
      <ScrollView ref={list} style={{ flex: 1 }} contentContainerStyle={{ padding: 18, gap: 16 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        {example && <Txt s={15} w={5} c={C.lilac}>Here's one, worked out</Txt>}
        <Words text={c.ask} s={20} lh={29} w={5} />
        {q.graph && <Graph spec={q.graph} />}
        {example ? <><Worked steps={q.steps} /><Card lead><Words text={q.answer} s={17.5} w={5} /></Card></> : (
          <>
            {!(how && !text.trim()) && <Answer onFocus={() => setTimeout(end, 260)} q={c} value={text} onChange={(t) => (setText(t), setNo(""))} off={busy || !!said?.right || how} />}
            {hint && !!q.hint && <View style={{ flexDirection: "row", gap: 10 }}><View style={{ paddingTop: 3 }}><Icon k="bolt" size={17} c={C.lilac} /></View><View style={{ flex: 1 }}><Words text={q.hint} s={16} c={C.text2} /></View></View>}
            {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert">{no}</Txt>}
            {said && !!said.say && <View testID="said-check" accessibilityLiveRegion="polite" style={[{ padding: 15, borderRadius: 7, gap: 5, backgroundColor: said.right ? "#12261d" : "#2a1f14" }, edge(said.right ? "#3f6b56" : "#6b5030")]}><Txt s={17} w={6} c={said.right ? C.good : C.warn}>{said.right ? "Right" : "Not yet"}</Txt><Words text={said.say} s={16} /></View>}
            {how && <><H2>How it goes</H2><Worked steps={q.steps} /><Card lead><Words text={q.answer} s={17.5} w={5} /></Card></>}
            {(said || how) && <From q={q} />}
          </>)}
      </ScrollView>
      <Foot>
        {example || said?.right || how ? <Btn id="set-next" label={i + 1 < items.length ? (example ? "Your turn" : "Next") : "Finish"} kind="go" wide onPress={next} /> : <Btn id="answer-go" label={net.online ? (said ? "Check again" : "Check it") : "Checking needs internet"} kind="go" wide busy={busy} off={!text.trim() || !net.online} onPress={() => void go()} />}
        {!example && !said?.right && !how && <View style={{ flexDirection: "row", justifyContent: "center", flexWrap: "wrap", columnGap: 18 }}>{!!q.hint && !hint && <Link id="answer-hint" label="Give me a hint" onPress={() => (setHint(true), end())} />}<Link id="answer-how" label="Show me how" onPress={showHow} /></View>}
      </Foot>
    </KeyboardAvoidingView>
  );
}

// ---------- a test: quiet until the end ----------
function Test({ it, items, classes, over }: P) {
  const page = useRef<ComponentRef<typeof ScrollView>>(null), key = `test:${it.id}`, [t, setT] = useState<{ i: number; answers: string[]; over?: boolean; said: Said[] }>(() => { try { const v = JSON.parse(core.keep.get(key) ?? "") as { answers: string[]; said: Said[]; i: number }; if (Array.isArray(v.answers) && Array.isArray(v.said)) return v; } catch { /* a new one */ } return { i: 0, answers: [], said: [] }; });
  const [busy, setBusy] = useState(false), [open, setOpen] = useState<number | null>(null), q = items[t.i], c = useMemo(() => choicesIn(q?.prompt ?? ""), [q]), net = core.net.use(), left = items.filter((_, k) => !t.answers[k]?.trim()).length;
  const put = (v: Partial<typeof t>) => setT((o) => ({ ...o, ...v }));
  useEffect(() => core.keep.set(key, JSON.stringify(t)), [t, key]);
  const answer = (a: string) => { const l = [...t.answers]; l[t.i] = a; put({ answers: l }); };
  const grade = async () => {
    setBusy(true);
    const said = [...t.said];
    // (two at a time, so a slow line doesn't lose them all)
    for (let k = 0; k < items.length; k += 2) await Promise.all([k, k + 1].map(async (j) => {
      const x = items[j], a = t.answers[j]?.trim();
      if (!x || said[j]) return;
      if (!a) { said[j] = { right: false, answer: "", say: "" }; return core.study.mark(it.id, x, false); }
      const w = whole(choicesIn(x.prompt), a), r = await check(x, w);
      if (r.ok) (said[j] = { right: r.right, answer: w, say: r.say }), core.study.mark(it.id, x, r.right);
    }));
    setBusy(false);
    put({ over: true, said });
  };
  const again = () => (core.keep.set(key, null), setT({ i: 0, answers: [], said: [] }), over());
  if (t.over) {
    const right = t.said.filter((s) => s?.right).length, un = items.filter((_, k) => !t.said[k]).length, weak = [...new Set(items.filter((_, k) => t.said[k] && !t.said[k]!.right).map((x) => x.skill).filter(Boolean))];
    return (
      <ScrollView testID="test-result" contentContainerStyle={{ padding: 18, paddingBottom: 40, gap: 16 }}>
        <Card lead style={{ gap: 6 }}><Txt testID="score" s={34} w={5}>{`${right} of ${items.length - un}`}</Txt><Txt s={16} c="#d3cbe0">{un ? `${n(un, "answer")} couldn't be checked yet.` : weak.length ? `Worth another look: ${weak.slice(0, 3).join(", ")}.` : "Every one right."}</Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingTop: 8 }}>{un > 0 ? <Btn id="test-check" label="Check them" kind="go" busy={busy} off={!net.online} onPress={() => void grade()} /> : weak.length > 0 && <Btn id="set-weak" label="Practice these" kind="go" onPress={() => makeSheet({ mode: "practice", classes, classId: it.classId, about: weak.slice(0, 3).join(", ") })} />}<Btn id="set-over" label="Take it again" icon="again" onPress={again} /></View></Card>
        {items.map((x, k) => { const s = t.said[k], o = open === k, pq = choicesIn(x.prompt); return (
          <Card key={x.id} style={{ padding: 0 }}>
            <Press id={`result-${k}`} label={`Question ${k + 1}, ${s ? (s.right ? "right" : "missed") : "not checked"}. ${spoken(pq.ask)}`} accessibilityState={{ expanded: o }} onPress={() => setOpen(o ? null : k)} style={{ flexDirection: "row", gap: 12, padding: 15, alignItems: "flex-start" }}><View style={{ paddingTop: 2 }}><Icon k={s?.right ? "check" : s ? "x" : "clock"} size={19} c={s?.right ? C.good : C.warn} /></View><View style={{ flex: 1, gap: 6 }}><Words text={pq.ask} s={16} w={5} /><Txt s={14.5} c={C.text2}>{s?.answer || t.answers[k] ? `You said: ${spoken(s?.answer || t.answers[k])}` : "You left this one out."}</Txt></View><Icon k={o ? "down" : "next"} size={16} c={C.muted} /></Press>
            {o && <View style={{ gap: 14, padding: 15, paddingTop: 4 }}>{!!s?.say && <Words text={s.say} s={15.5} c={C.text2} />}<Words text={`**Answer:** ${x.answer}`} s={16.5} />{x.steps.length > 0 && <Worked steps={x.steps} />}<From q={x} /></View>}
          </Card>); })}
      </ScrollView>);
  }
  if (busy) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 16 }}><Milo u={34} mood="work" dry /><Txt s={18} w={5}>Checking your test</Txt><Dots /></View>;
  const last = t.i + 1 >= items.length;
  return (
    <KeyboardAvoidingView testID="test" behavior="padding" style={{ flex: 1 }}>
      <Along at={t.i} of={items.length} />
      <ScrollView ref={page} key={t.i} style={{ flex: 1 }} contentContainerStyle={{ padding: 18, gap: 16 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        <Txt s={15} c={C.text2}>{`Question ${t.i + 1} of ${items.length}. Answers come at the end.`}</Txt>
        <Words text={c.ask} s={20} lh={29} w={5} />
        {q.graph && <Graph spec={q.graph} />}
        <Answer onFocus={() => setTimeout(() => page.current?.scrollToEnd({ animated: true }), 340)} q={c} value={t.answers[t.i] ?? ""} onChange={answer} />
        {last && left > 0 && <Txt s={15} c={C.warn}>{`${n(left, "question")} still open. You can go back.`}</Txt>}
        {last && !net.online && <Txt s={15} c={C.warn}>Checking needs internet. Your answers are kept.</Txt>}
      </ScrollView>
      <Foot><View style={{ flexDirection: "row", gap: 10 }}>{t.i > 0 && <Btn id="test-back" label="Back" onPress={() => put({ i: t.i - 1 })} />}<Btn id={last ? "test-finish" : "test-next"} label={last ? "Finish and check" : t.answers[t.i]?.trim() ? "Next" : "Skip for now"} kind={last || t.answers[t.i]?.trim() ? "go" : "quiet"} off={last && !net.online} onPress={() => (last ? void grade() : put({ i: t.i + 1 }))} style={{ flex: 1 }} /></View></Foot>
    </KeyboardAvoidingView>
  );
}
function End({ head, text, children }: { head: string; text: string; children: React.ReactNode }) {
  useEffect(() => tap("good"), []);
  return <View testID="set-end" style={{ flex: 1 }}><View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 14, paddingHorizontal: 28 }}><Milo u={42} mood="done" dry /><Txt s={28} w={5} center accessibilityRole="header" style={{ paddingTop: 8 }}>{head}</Txt><Txt s={16} c={C.text2} center>{text}</Txt></View><Foot>{children}</Foot></View>;
}
