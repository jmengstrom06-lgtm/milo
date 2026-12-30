// The week, day by day. It always says when the school's dates were read, and never sounds sure about old ones.
import { useRef, useState, type ComponentRef } from "react";
import { ScrollView, View } from "react-native";
import { core, type Due } from "@/core";
import { dateSheet, dueSheet } from "@/ui/Due";
import { Icon } from "@/ui/Icon";
import { Btn, Card, FarSky, H2, IcBtn, Link, Press, say, tap, Txt, x } from "@/ui/kit";
import { remindSheet } from "@/ui/Remind";
import { C, edge } from "@/ui/look";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { classOf, clock, dayName, daysTo, isPast, longDay, n, open, readLine } from "@/ui/words";

const DAY = 86400e3;
function Line({ d, first, classes }: { d: Due; first: boolean; classes: ReturnType<typeof core.classes.use> }) {
  const k = classOf(classes, d.classId), late = isPast(d) && !d.done;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderTopWidth: first ? 0 : 1, borderTopColor: C.line }}>
      <Press id={`tick-${d.key}`} label={`Mark ${d.title} ${d.done ? "not done" : "done"}`} accessibilityRole="checkbox" accessibilityState={{ checked: d.done }} onPress={() => (tap("good"), core.due.done(d.key, !d.done))} style={{ width: 48, minHeight: 54, justifyContent: "center", paddingLeft: 2 }}>
        <View style={{ width: 24, height: 24, borderRadius: 4, alignItems: "center", justifyContent: "center", backgroundColor: d.done ? C.go : "transparent", boxShadow: `inset 0 0 0 1.5px ${d.done ? C.go : "#8579a0"}` }}>{d.done && <Icon k="check" size={16} w={2.4} />}</View>
      </Press>
      <Press id={`due-${d.key}`} label={`${d.title}, ${k?.name ?? d.course}, ${d.due && !d.allDay ? clock(d.due) : ""}`} onPress={() => dueSheet(d, classes)} style={{ flex: 1, minHeight: 54, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 7 }}>
        <View style={{ flex: 1, minWidth: 0 }}><Txt s={16.5} w={5} c={d.done ? C.muted : C.text} style={d.done && { textDecorationLine: "line-through" }}>{d.title}</Txt><Txt s={14} c={C.text2} numberOfLines={1}>{[k?.name ?? d.course, d.mine ? "added by you" : ""].filter(Boolean).join(", ")}</Txt></View>
        <Txt s={14.5} c={late ? C.warn : C.text2}>{late && d.due ? dayName(d.due) : d.due && !d.allDay ? clock(d.due) : ""}</Txt>
      </Press>
    </View>
  );
}
export default function Week() {
  const inset = useSafeAreaInsets(), all = core.due.use(), classes = core.classes.use(), mac = core.mac.use(), remind = core.due.useRemind(), [later, setLater] = useState(false), [gone, setGone] = useState(false), list = useRef<ComponentRef<typeof ScrollView>>(null), at = useRef<Record<number, number>>({});
  const items = open(all.items), past = items.filter((d) => isPast(d)), ahead = items.filter((d) => d.due && !isPast(d)), week = ahead.filter((d) => daysTo(d.due!) < 7), after = ahead.filter((d) => daysTo(d.due!) >= 7), some = items.filter((d) => !d.due), done = all.items.filter((d) => d.done && d.due && daysTo(d.due) > -8).sort((a, b) => Date.parse(b.due!) - Date.parse(a.due!)), read = readLine(all, mac.linked), none = !all.items.length;
  const days = Array.from({ length: 7 }, (_, i) => ({ i, d: new Date(Date.now() + i * DAY), list: week.filter((d) => daysTo(d.due!) === i) }));
  return (
    <View testID="week" style={{ flex: 1, backgroundColor: C.bg }}>
      <FarSky />
      <View style={{ paddingTop: inset.top }}>
        <View style={x.head}><Txt s={27} w={5} accessibilityRole="header" style={{ flex: 1, paddingLeft: 8 }}>Week</Txt><IcBtn id="remind" k="bell" c={remind.on || remind.study ? C.lilac : C.text} label={`Reminders, ${remind.on ? "on" : "off"}`} onPress={remindSheet} /><IcBtn id="date-add" k="plus" label="Add a due date" onPress={() => dateSheet(classes)} /></View>
        {/* seven days on one line, a mark for each thing due */}
        <View style={{ flexDirection: "row", paddingHorizontal: 12, paddingTop: 4, paddingBottom: 10 }}>
          {days.map((d) => (
            <Press key={d.i} id={`day-${d.i}`} label={`${longDay(+d.d)}, ${d.list.length ? n(d.list.length, "thing") + " due" : "nothing due"}`} disabled={!d.list.length} onPress={() => list.current?.scrollTo({ y: Math.max(0, (at.current[d.i] ?? 0) - 8), animated: true })} style={{ flex: 1, alignItems: "center", minHeight: 66 }}>
              <Txt s={13} c={d.i ? C.muted : "#fff"} maxFontSizeMultiplier={1.25}>{d.d.toLocaleDateString("en-US", { weekday: "short" })}</Txt>
              <Txt s={17} w={d.i ? 4 : 6} lh={24} c={d.list.length || !d.i ? "#fff" : C.muted} maxFontSizeMultiplier={1.25}>{d.d.getDate()}</Txt>
              <View style={{ height: 24, flexDirection: "row", gap: 3, alignItems: "center", justifyContent: "center", marginTop: 1, alignSelf: "stretch" }}>
                <View style={{ position: "absolute", left: 0, right: 0, top: 11.5, height: 1, backgroundColor: "#4a3f63" }} />
                {!d.i && !d.list.length && <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: "#fff", boxShadow: "0 0 10px 3px rgba(143,107,255,0.75)" }} />}
                {d.list.slice(0, 3).map((v) => <View key={v.key} style={{ width: 9, height: 9, backgroundColor: classOf(classes, v.classId)?.color ?? "#b592ff", transform: [{ rotate: "45deg" }], boxShadow: `0 0 0 3px ${C.bg}` }} />)}
              </View>
            </Press>))}
        </View>
      </View>
      <ScrollView ref={list} testID="week-list" style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 30 }}>
        {read && <View testID="read-line" style={[{ flexDirection: "row", gap: 9, alignItems: "flex-start" }, read.old && [{ padding: 12, borderRadius: 6, backgroundColor: "#231a14" }, edge("#5c4530")]]}><View style={{ paddingTop: 2 }}><Icon k="clock" size={16} c={read.old ? C.warn : C.muted} /></View><Txt s={14} c={read.old ? C.warn : C.text2} style={{ flex: 1 }}>{read.text}</Txt></View>}
        {none && <Card style={{ marginTop: 18, gap: 12 }}><H2>No dates yet</H2><Txt s={15.5} c={C.text2}>Put in the next thing that's due and it shows up here, on Home and on your computer.</Txt><Btn id="date-first" label="Add a due date" kind="go" icon="plus" onPress={() => dateSheet(classes)} style={{ alignSelf: "flex-start" }} />{!mac.linked && !all.read && <Link id="week-mac" label="How to get them from my school" onPress={() => say("Open Aevos on your Mac and connect your school there. The dates come here by themselves.")} style={{ paddingHorizontal: 0 }} />}</Card>}
        {past.length > 0 && <View testID="past-due" style={{ marginTop: 20 }}><H2 c={C.warn}>Past due</H2>{past.map((d, i) => <Line key={d.key} d={d} first={!i} classes={classes} />)}</View>}
        {days.filter((d) => d.list.length).map((d) => <View key={d.i} onLayout={(e) => (at.current[d.i] = e.nativeEvent.layout.y)} style={{ marginTop: 20 }}><H2>{d.i < 2 ? `${dayName(+d.d)}` : longDay(+d.d)}</H2>{d.list.map((v, i) => <Line key={v.key} d={v} first={!i} classes={classes} />)}</View>)}
        {!none && !week.length && <Txt testID="week-none" s={16} c={C.text2} style={{ paddingTop: 20 }}>{read?.old || !all.read ? "Nothing in these seven days that I know of. I can't be sure until your Mac reads your school again." : "Nothing due in these seven days."}</Txt>}
        {after.length > 0 && <View style={{ marginTop: 20 }}>{later ? <><H2>Later</H2>{after.map((d, i) => <View key={d.key}>{(!i || daysTo(after[i - 1].due!) !== daysTo(d.due!)) && <Txt s={14} c={C.muted} style={{ paddingTop: 10 }}>{longDay(d.due!)}</Txt>}<Line d={d} first classes={classes} /></View>)}</> : <Link id="week-later" label={`${n(after.length, "more thing")} after this week`} onPress={() => setLater(true)} style={{ paddingHorizontal: 0 }} />}</View>}
        {some.length > 0 && <View style={{ marginTop: 20 }}><H2>No date</H2>{some.map((d, i) => <Line key={d.key} d={d} first={!i} classes={classes} />)}</View>}
        {done.length > 0 && <View style={{ marginTop: 12 }}>{gone ? <><H2>Done</H2>{done.map((d, i) => <Line key={d.key} d={d} first={!i} classes={classes} />)}</> : <Link id="week-done" label={`${done.length} done`} c={C.text2} onPress={() => setGone(true)} style={{ paddingHorizontal: 0, alignSelf: "flex-start" }} />}</View>}
      </ScrollView>
    </View>
  );
}
