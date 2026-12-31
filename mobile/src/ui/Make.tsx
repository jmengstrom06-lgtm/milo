// Cards, practice, a test or a lesson on anything: what about, which class, how many. It opens when it is ready.
import { useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { core, type Klass } from "@/core";
import { Btn, Field, Pick, sheet, Txt } from "./kit";
import { C } from "./look";
import { setKind, sizeLine } from "../../../src/main/monthWords";
import { CONSENT } from "./act";

export type Mode = "cards" | "practice" | "test" | "learn";
export const MODES: Record<Mode, { name: string; one: string; hint: string; go: string; counts: number[] }> = {
  cards: { name: "Flashcards", one: "card", hint: "Supply and demand", go: "Make my cards", counts: [8, 15, 25] },
  practice: { name: "Practice problems", one: "problem", hint: "z-scores", go: "Make my problems", counts: [5, 10, 15] },
  test: { name: "Practice test", one: "question", hint: "Chapters 4 to 6", go: "Make my test", counts: [10, 15, 20] },
  learn: { name: "Teach me", one: "", hint: "What a confidence interval is", go: "Teach me", counts: [] },
};
export const makeSheet = (o: { mode: Mode; classes: Klass[]; classId?: string | null; about?: string }) => sheet(MODES[o.mode].name, (close) => <Form {...o} close={close} />);
function Form({ mode, classes, classId, about, close }: { mode: Mode; classes: Klass[]; classId?: string | null; about?: string; close: () => void }) {
  const m = MODES[mode], [t, setT] = useState(about ?? ""), [k, setK] = useState(classId ?? ""), [many, setMany] = useState(m.counts[0] ?? 4), [busy, setBusy] = useState(false), [no, setNo] = useState(""), net = core.net.use(), yes = core.account.useConsent(), month = core.account.useMonth(), big = setKind(mode, many), size = big ? sizeLine(month, big, many) : "";
  const make = async () => {
    core.account.consent(true);
    setBusy(true);
    setNo("");
    const r = await core.study.make({ request: t.trim(), mode, count: many, classId: k || null }).catch(() => ({ ok: false as const, text: "I couldn't make that just now. Try again." }));
    setBusy(false);
    if (!r.ok) {
      // (not enough left this month for all of them: what fits is picked, and one tap makes it)
      if ("fits" in r && r.fits) setMany(r.fits);
      return setNo(r.text);
    }
    close();
    router.push({ pathname: "/set/[id]", params: { id: r.id } });
  };
  return (
    <View style={{ gap: 14, paddingTop: 6 }}>
      <Field id="make-about" placeholder={`About what? ${m.hint}`} value={t} onChangeText={setT} editable={!busy} maxLength={300} />
      {classes.length > 0 && <View style={{ gap: 8 }}><Txt s={14.5} c={C.text2}>Class</Txt><Pick line id="make-class" list={[...classes.map((c) => ({ k: c.id, label: c.name })), { k: "", label: "No class" }]} on={k} onPick={setK} /></View>}
      {m.counts.length > 0 && <View style={{ gap: 8 }}><Txt s={14.5} c={C.text2}>How many</Txt><Pick id="make-count" list={[...new Set([...m.counts, many])].sort((a, b) => a - b).map((c) => ({ k: c, label: String(c) }))} on={many} onPick={setMany} /></View>}
      {!yes && <Txt s={14} c={C.text2}>{CONSENT}</Txt>}
      {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert">{no}</Txt>}
      {!!size && !busy && !no && <Txt testID="make-size" s={14} c={C.text2}>{size}</Txt>}
      <Btn id="make-go" label={busy ? "Milo is making it" : !net.online ? "Needs internet" : !yes ? `Yes, and ${m.go.toLowerCase()}` : m.go} kind="go" wide busy={busy} off={!t.trim() || !net.online} onPress={() => void make()} />
    </View>
  );
}
