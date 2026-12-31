// One due date, opened from Home, Week or a class. And adding one by hand, with the phone's own pickers.
import { useState } from "react";
import { Platform, View } from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { router } from "expo-router";
import { core, type Due, type Klass } from "@/core";
import { onlyPractice } from "../../../src/main/theirTest";
import { hand } from "./act";
import { Btn, Field, Pick, say, sheet, Toggle, Txt, x } from "./kit";
import { openLink } from "./Rich";
import { C, edge, FONT, px } from "./look";
import { classOf, isPast, midDue } from "./words";

export const dueSheet = (d: Due, classes: Klass[]) =>
  sheet(d.title, (close) => {
    const k = classOf(classes, d.classId), test = /quiz|exam|test|midterm|final/i.test(`${d.kind} ${d.title}`) && !onlyPractice(d.title);
    return (
      <View style={{ gap: 10 }}>
        <Txt s={16} c={isPast(d) && !d.done ? C.warn : C.text2}>{[k?.name ?? d.course, `${isPast(d) ? "was due" : "due"} ${midDue(d)}`].filter(Boolean).join(", ")}</Txt>
        <Btn id="due-help" kind="go" wide icon="study" label={test ? "Get me ready for it" : "Work on it with Milo"} onPress={() => (close(), router.navigate("/"), hand({ text: test ? `Help me get ready for ${d.title}${k ? ` in ${k.name}` : ""}` : `Help me with ${d.title}${k ? ` in ${k.name}` : ""}` }))} />
        <Btn id="due-done" wide icon="check" label={d.done ? "It isn't done yet" : "Mark it done"} onPress={() => (core.due.done(d.key, !d.done), close(), say(d.done ? "Back on your list" : "Marked done. You turn it in yourself."))} />
        {!!d.url && <Btn id="due-open" wide icon="globe" label="Open it at school" onPress={() => (close(), openLink(d.url!))} />}
        {d.mine && <View style={{ flexDirection: "row", gap: 10 }}><Btn id="due-edit" icon="pen" label="Change" style={{ flex: 1 }} onPress={() => dateSheet(classes, d)} /><Btn id="due-delete" icon="trash" label="Delete" kind="bad" style={{ flex: 1 }} onPress={() => (core.due.remove(d.key), close(), say("Deleted"))} /></View>}
      </View>
    );
  });

export const dateSheet = (classes: Klass[], was?: Due, classId?: string | null) => sheet(was ? "Change it" : "Add a due date", (close) => <DateForm classes={classes} was={was} classId={classId} close={close} />);
function DateForm({ classes, was, classId, close }: { classes: Klass[]; was?: Due; classId?: string | null; close: () => void }) {
  const [title, setTitle] = useState(was?.title ?? ""), [k, setK] = useState<string>(was?.classId ?? classId ?? ""), [timed, setTimed] = useState(was ? !was.allDay : false);
  const [at, setAt] = useState(() => { if (was?.due) return new Date(was.due); const d = new Date(Date.now() + 86400e3); d.setHours(23, 59, 0, 0); return d; });
  const save = () => {
    const d = new Date(at);
    if (!timed) d.setHours(23, 59, 0, 0);
    const v = { title: title.trim(), classId: k || null, due: d.toISOString(), allDay: !timed };
    if (was) core.due.edit(was.key, v);
    else core.due.add(v);
    close();
    say(was ? "Changed" : "Added");
  };
  return (
    <View style={{ gap: 14, paddingTop: 6 }}>
      <Field id="date-title" placeholder="What is due?" value={title} onChangeText={setTitle} maxLength={120} returnKeyType="done" />
      <When at={at} timed={timed} onChange={setAt} />
      <View style={{ flexDirection: "row", alignItems: "center" }}><Txt style={{ flex: 1 }}>At a set time</Txt><Toggle id="date-timed" label="At a set time" on={timed} onChange={setTimed} /></View>
      {classes.length > 0 && <Pick line id="date-class" list={[...classes.map((c) => ({ k: c.id, label: c.name })), { k: "", label: "No class" }]} on={k} onPick={setK} />}
      <Btn id="date-save" label={was ? "Save" : "Add it"} kind="go" wide off={!title.trim()} onPress={save} />
    </View>
  );
}
function When({ at, timed, onChange }: { at: Date; timed: boolean; onChange: (d: Date) => void }) {
  const two = (v: number) => String(v).padStart(2, "0");
  if (Platform.OS === "web") {
    const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`, time = `${two(at.getHours())}:${two(at.getMinutes())}`, css = { flex: 1, minWidth: 0, height: 46, padding: "0 12px", border: 0, borderRadius: 7, background: C.panel, color: C.text, colorScheme: "dark", boxShadow: `0 0 0 1px ${C.rim}`, fontFamily: FONT[4], fontSize: px(16) } as const;
    const set = (d: string, t: string) => { const v = new Date(`${d}T${t}`); if (!Number.isNaN(+v)) onChange(v); };
    return <View style={{ flexDirection: "row", gap: 10 }}><input data-testid="date-day" aria-label="Day" type="date" value={day} onChange={(e) => set(e.target.value, time)} style={css} />{timed && <input data-testid="date-time" aria-label="Time" type="time" value={time} onChange={(e) => set(day, e.target.value)} style={css} />}</View>;
  }
  return (
    <View style={[{ borderRadius: 7, backgroundColor: C.panel, padding: 6 }, edge(C.rim)]}>{/* (small ones: with the keyboard up, "Add it" is still in sight) */}
      <View style={[x.item, { paddingHorizontal: 10 }]}><Txt style={{ flex: 1 }}>Day</Txt><DateTimePicker testID="date-day" value={at} mode="date" display="compact" themeVariant="dark" accentColor="#a986ff" onChange={(_e, d) => { if (d) { const v = new Date(d); v.setHours(at.getHours(), at.getMinutes(), 0, 0); onChange(v); } }} /></View>
      {timed && <View style={[x.item, { paddingHorizontal: 10 }]}><Txt style={{ flex: 1 }}>Time</Txt><DateTimePicker testID="date-time" value={at} mode="time" display="compact" themeVariant="dark" accentColor="#a986ff" onChange={(_e, d) => d && onChange(d)} /></View>}
    </View>
  );
}
