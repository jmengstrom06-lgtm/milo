// A note: read it as it looks, tap to write in it. Saved as they type, the same on the Mac.
import { useEffect, useRef, useState } from "react";
import { TextInput, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { core } from "@/core";
import { noteParts } from "../../../../src/renderer/home/base/madeList";
import { copy, pickClass, shareWords } from "@/ui/act";
import { ask, goBack, IcBtn, Link, menu, Page, Press, say, Txt, x } from "@/ui/kit";
import { C, FONT, GROW, px } from "@/ui/look";
import Rich from "@/ui/Rich";
import { classOf, longDay } from "@/ui/words";
import { MadeCard } from "@/ui/Talk";

export default function NotePage() {
  const p = useLocalSearchParams<{ id: string; classId?: string }>(), [id, setId] = useState(p.id === "new" ? "" : p.id), note = core.notes.use().find((v) => v.id === id), classes = core.classes.use(), [edit, setEdit] = useState(p.id === "new"), [title, setTitle] = useState(note?.title ?? ""), [body, setBody] = useState(note?.body ?? "");
  const latest = useRef({ title, body, id, note, dirty: false });
  latest.current = { ...latest.current, title, body, id, note };
  const save = () => {
    const l = latest.current;
    if (!l.dirty || (!l.title.trim() && !l.body.trim())) return;
    l.dirty = false;
    const classId = l.note ? l.note.classId : p.classId ?? null, v = core.notes.save({ ...(l.note ?? {}), ...(l.id ? { id: l.id } : {}), title: l.title.trim() || l.body.trim().split("\n")[0].slice(0, 60), body: l.body, classId, course: l.note?.course ?? classOf(classes, classId)?.name ?? "" });
    if (!l.id) setId((l.id = v.id));
  };
  useEffect(() => { const t = setTimeout(save, 700); return () => clearTimeout(t); }, [title, body]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => save(), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!note && !edit) return <Page id="note" title="Note" back><Txt c={C.text2} style={{ paddingTop: 20 }}>This note isn't here any more, or it's still on its way from your computer.</Txt></Page>;
  const set = (f: (t: string) => void) => (t: string) => { latest.current.dirty = true; f(t); }, start = () => { if (note) setTitle(note.title), setBody(note.body); setEdit(true); };
  const more = () => note && menu(note.title || "Note", [
    { id: "note-copy", icon: "copy", label: "Copy", go: () => copy(note.body) }, { id: "note-share", icon: "share", label: "Share", go: () => shareWords(`${note.title}\n\n${note.body}`) },
    { id: "note-move", icon: "folder", label: "Move to a class", go: () => pickClass("Move to", classes, note.classId, (c) => (core.notes.save({ ...note, classId: c, course: classOf(classes, c)?.name ?? "" }), say("Moved"))) },
    { id: "note-delete", icon: "trash", label: "Delete", bad: true, go: () => void ask({ id: "delete", title: "Delete this note?", text: "It goes from your computer too.", yes: "Delete", bad: true }).then((y) => { if (y) latest.current.dirty = false, goBack(), core.notes.remove(note.id), say("Deleted"); }) }]);
  const right = edit ? <Link id="note-done" label="Done" onPress={() => (save(), title.trim() || body.trim() ? setEdit(false) : goBack())} /> : <><IcBtn id="note-edit" k="pen" label="Write in it" onPress={start} /><IcBtn id="note-menu" k="dots" label="Copy, share, move or delete" onPress={more} /></>;
  const input = { color: C.text, paddingHorizontal: 0, ...x.noRing } as const;
  return (
    <Page id="note" title={edit ? "Note" : note?.title || "Note"} sub={edit ? undefined : [classOf(classes, note?.classId)?.name, note ? longDay(note.at) : ""].filter(Boolean).join(", ")} back right={right}>
      {edit ? (
        <View style={{ paddingTop: 8 }}>
          <TextInput testID="note-title" accessibilityLabel="Title" placeholder="Title" placeholderTextColor={C.muted} value={title} onChangeText={set(setTitle)} keyboardAppearance="dark" maxFontSizeMultiplier={GROW} selectionColor={C.eye} style={[input, { fontFamily: FONT[6], fontSize: px(23), minHeight: 48 }]} />
          <TextInput testID="note-body" accessibilityLabel="Your note" placeholder="Write it down" placeholderTextColor={C.muted} value={body} onChangeText={set(setBody)} multiline autoFocus={p.id === "new"} scrollEnabled={false} keyboardAppearance="dark" maxFontSizeMultiplier={GROW} selectionColor={C.eye} style={[input, { fontFamily: FONT[4], fontSize: px(17), lineHeight: px(26), minHeight: 320, textAlignVertical: "top" }]} />
        </View>
      ) : (
        <Press id="note-read" accessible={false} onPress={start} down={{}} style={{ paddingTop: 12, gap: 14, minHeight: 300 }}>
          {noteParts(note!.body).map((b, i) => ("pic" in b ? <MadeCard key={i} made={{ id: b.pic, app: "sketch", title: b.title, classId: null }} /> : <Rich key={i} text={b.text} />))}
        </Press>)}
    </Page>
  );
}
