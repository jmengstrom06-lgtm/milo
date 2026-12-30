// Study: what to go over today from all classes, four ways to study something, and every set there is.
import { useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { core, type Review } from "@/core";
import { whatOf } from "../../../../src/renderer/home/base/madeList";
import { itemMenu } from "@/ui/act";
import { Icon, type IconName } from "@/ui/Icon";
import { Btn, Card, H2, Page, Press, Row, say, Section, tap, Txt, useGrow } from "@/ui/kit";
import { C, edge } from "@/ui/look";
import { MODES, makeSheet, type Mode } from "@/ui/Make";
import { classOf, n } from "@/ui/words";

const WAYS: { k: Mode; icon: IconName; what: string }[] = [{ k: "cards", icon: "cards", what: "Flip and swipe" }, { k: "practice", icon: "done", what: "Checked as you go" }, { k: "test", icon: "clock", what: "A score at the end" }, { k: "learn", icon: "study", what: "Step by step" }];
export default function Study() {
  const today = core.study.useToday(), classes = core.classes.use(), sets = core.library.use().filter((i) => i.app === "study").sort((a, b) => b.updated - a.updated), net = core.net.use(), [busy, setBusy] = useState(""), wide = useGrow() > 1.3;
  const start = async (r: Review) => { setBusy(r.classId + r.topic); const x = await core.study.review(r.classId).catch(() => ({ ok: false as const, text: "I couldn't get that ready. Try again." })); setBusy(""); if (x.ok) router.push({ pathname: "/set/[id]", params: { id: x.id } }); else say(x.text); };
  const [first, ...rest] = today;
  return (
    <Page id="study" title="Study" tab>
      {first ? (
        <Card lead id="today" style={{ marginTop: 8, gap: 12 }}>
          <View><Txt s={15} c="#d8c8ff">{first.name}</Txt><Txt s={23} w={5} accessibilityRole="header">{`Go over ${first.topic}`}</Txt>{first.mastery !== null && <Txt s={15} c="#d3cbe0">{`You got ${Math.round(first.mastery * 100)}% of these right so far.`}</Txt>}</View>
          <Btn id="today-go" label={busy ? "Getting it ready" : "Start"} kind="go" busy={busy === first.classId + first.topic} off={!!busy} onPress={() => void start(first)} style={{ alignSelf: "flex-start", minWidth: 130 }} />
          {rest.slice(0, 4).map((r, i) => <Press key={r.classId + r.topic} id={`today-${i + 1}`} disabled={!!busy} label={`Go over ${r.topic}, ${r.name}`} onPress={() => void start(r)} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 46, borderTopWidth: 1, borderTopColor: "#43318a", marginBottom: i === rest.length - 1 ? -10 : 0 }}><View style={{ flex: 1 }}><Txt s={16} w={5}>{r.topic}</Txt><Txt s={14} c="#d3cbe0">{r.name}</Txt></View><Icon k="next" size={16} c={C.lilac} /></Press>)}
        </Card>
      ) : (
        <Card id="today-none" style={{ marginTop: 8, gap: 4 }}><H2>{sets.length ? "Nothing to go over today" : "Start with one topic"}</H2><Txt s={15.5} c={C.text2}>{sets.length ? "What you got wrong comes back here when it's time to see it again." : "Make cards or a short test on what you're learning. What you miss comes back here when it's time."}</Txt></Card>)}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 9, marginTop: 16 }}>
        {WAYS.map((w) => (
          <Press key={w.k} id={`make-${w.k}`} label={`${MODES[w.k].name}. ${w.what}`} onPress={() => (tap(), makeSheet({ mode: w.k, classes }))} down={{ backgroundColor: "#1b1530" }} style={[{ flexBasis: wide ? "100%" : "47%", flexGrow: 1, minHeight: 84, justifyContent: "center", gap: 3, padding: 13, borderRadius: 7, backgroundColor: C.panel }, edge("#30264a")]}>
            <Icon k={w.icon} size={20} c={C.lilac} /><Txt s={16} w={6} style={{ marginTop: 4 }}>{MODES[w.k].name}</Txt><Txt s={14} c={C.text2}>{w.what}</Txt>
          </Press>))}
      </View>
      {!net.online && <Txt s={14} c={C.muted} style={{ paddingTop: 10 }}>You're offline. The sets below still work. Making a new one needs internet.</Txt>}
      {sets.length > 0 && (
        <Section title="Your sets">
          {sets.map((s, i) => { const p = core.study.items(s.id), k = classOf(classes, s.classId), of = p.items.length, begun = p.at > 0 || p.right + p.wrong > 0; return <Row key={s.id} id={`set-${s.id}`} first={!i} icon="cards" title={s.title} sub={[whatOf("study", s.data), k?.name].filter(Boolean).join(", ")} lines={1} end={begun && of ? `${Math.min(of, Math.max(p.at + 1, p.right + p.wrong))} of ${of}` : undefined} label={`${s.title}, ${n(of, "question")}`} onPress={() => router.push({ pathname: "/set/[id]", params: { id: s.id } })} onLongPress={() => itemMenu(s, classes)} />; })}
        </Section>)}
    </Page>
  );
}
