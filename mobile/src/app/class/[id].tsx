// One class: what is due, its chats, everything made for it, its files and notes, and a box to ask about it.
import { useState } from "react";
import { View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { core, type Chat } from "@/core";
import { whatOf } from "../../../../src/renderer/home/base/madeList";
import { workLine } from "../../../../src/renderer/home/base/data";
import { APP, chatMenu, itemMenu, openMade } from "@/ui/act";
import Box from "@/ui/Box";
import { classMenu } from "@/ui/Class";
import { dateSheet, dueSheet } from "@/ui/Due";
import { Chips, goBack, IcBtn, Link, Page, Row, Section, Txt } from "@/ui/kit";
import { C } from "@/ui/look";
import { makeSheet } from "@/ui/Make";
import { openFile } from "@/ui/Talk";
import { agoDay, askAbout, fileIcon, isPast, open, readLine, whenDue } from "@/ui/words";

type Tab = "all" | "chats" | "made" | "files" | "notes";
function Files({ c, first }: { c: Chat; first: boolean }) {
  return <>{core.files.use(c.id).map((f, i) => <Row key={f.id} id={`file-${f.id}`} first={first && !i} icon={fileIcon(f)} title={f.title} sub={f.state === "away" ? `${c.title}. On your computer` : c.title} end={agoDay(f.at)} onPress={() => openFile(f)} />)}</>;
}
export default function ClassPage() {
  const { id } = useLocalSearchParams<{ id: string }>(), classes = core.classes.use(), k = classes.find((c) => c.id === id), all = core.due.use(), mac = core.mac.use(), chats = core.chats.use().filter((c) => c.classId === id).sort((a, b) => b.at - a.at), items = core.library.use({ classId: id }), work = core.library.useWork({ classId: id }), notes = core.notes.use({ classId: id }), [tab, setTab] = useState<Tab>("all"), [late, setLate] = useState(false);
  if (!k) return <Page id="class" title="Class" back><Txt c={C.text2} style={{ paddingTop: 20 }}>This class isn't here any more. Its chats and files are still in Aevos.</Txt></Page>;
  const due = open(all.items.filter((d) => d.classId === id)), past = due.filter((d) => isPast(d)), ahead = due.filter((d) => !isPast(d)), read = readLine(all, mac.linked), withFiles = chats.filter((c) => c.files?.length), few = tab === "all" ? 4 : 999;
  const made = [...items.map((i) => ({ id: i.id, app: i.app as keyof typeof APP, title: i.title, what: whatOf(i.app, i.data), at: i.updated, hold: () => itemMenu(i, classes) })), ...work.map((w) => ({ id: w.id, app: "work" as const, title: w.title, what: workLine(w), at: w.updated, hold: undefined }))].sort((a, b) => b.at - a.at);
  const more = (t: Tab, count: number) => tab === "all" && count > few && <Link id={`class-all-${t}`} label={`All ${count}`} onPress={() => setTab(t)} />, show = (t: Tab) => tab === "all" || tab === t, none = (t: string) => <Txt s={15} c={C.text2} style={{ paddingVertical: 8 }}>{t}</Txt>;
  return (
    <Page id="class" title={k.name} sub={k.code || undefined} back right={<IcBtn id="class-menu" k="dots" label="Rename or remove" onPress={() => classMenu(k, goBack)} />}
      under={<Chips id="class-tab" on={tab} onPick={setTab} list={[{ k: "all", label: "Everything" }, { k: "chats", label: "Chats", n: chats.length }, { k: "made", label: "Made", n: made.length }, { k: "files", label: "Files" }, { k: "notes", label: "Notes", n: notes.length }]} />}
      foot={<View style={{ paddingHorizontal: 12 }}><Box small name={`class-${id}`} classId={id} hint={askAbout(k.name)} /></View>}>
      {tab === "all" && (
        <Section title="Due" id="class-due" right={<IcBtn id="class-date-add" k="plus" size={21} label="Add a due date" onPress={() => dateSheet(classes, undefined, id)} />}>
          {ahead.slice(0, 5).map((d, i) => <Row key={d.key} id={`class-due-${i}`} first={!i} title={d.title} sub={whenDue(d)} chevron onPress={() => dueSheet(d, classes)} />)}
          {!ahead.length && none(all.read && !read?.old ? "Nothing coming up that I know of." : "No dates ahead here yet.")}
          {past.length > 0 && !late && <Link id="class-past" label={`${past.length} past due`} c={C.warn} onPress={() => setLate(true)} style={{ paddingHorizontal: 0, alignSelf: "flex-start" }} />}
          {late && past.map((d, i) => <Row key={d.key} id={`class-late-${i}`} title={d.title} sub={<Txt s={14} c={C.warn}>{`Past due, ${whenDue(d)}`}</Txt>} chevron onPress={() => dueSheet(d, classes)} />)}
          {read && (read.old || !all.read) && <Txt s={14} c={read.old ? C.warn : C.muted} style={{ paddingTop: 6 }}>{read.text}</Txt>}
        </Section>)}
      {show("chats") && (
        <Section title="Chats" right={more("chats", chats.length)}>
          {chats.slice(0, few).map((c, i) => <Row key={c.id} id={`chat-${c.id}`} first={!i} icon="talk" title={c.title} end={agoDay(c.at)} onPress={() => router.push({ pathname: "/chat/[id]", params: { id: c.id } })} onLongPress={() => chatMenu(c, classes)} />)}
          {!chats.length && none("Ask something below and it stays in this class.")}
        </Section>)}
      {show("made") && (
        <Section title="Made for this class" right={more("made", made.length) || <IcBtn id="class-make" k="plus" size={21} label="Make study cards" onPress={() => makeSheet({ mode: "cards", classes, classId: id })} />}>
          {made.slice(0, few).map((m, i) => <Row key={m.id} id={`made-${m.id}`} first={!i} icon={APP[m.app].icon} title={m.title} sub={m.what} end={agoDay(m.at)} onPress={() => openMade(m.app, m.id)} onLongPress={m.hold} />)}
          {!made.length && none("Papers, slides, cards and drawings for this class land here.")}
        </Section>)}
      {show("files") && (
        <Section title="Files" right={more("files", 0)}>
          {withFiles.slice(0, few).map((c, i) => <Files key={c.id} c={c} first={!i} />)}
          {!withFiles.length && none("Files you add to a chat in this class are here.")}
        </Section>)}
      {show("notes") && (
        <Section title="Notes" right={<View style={{ flexDirection: "row" }}>{more("notes", notes.length)}<IcBtn id="note-add" k="plus" size={21} label="New note" onPress={() => router.push({ pathname: "/note/[id]", params: { id: "new", classId: id } })} /></View>}>
          {notes.slice(0, few).map((v, i) => <Row key={v.id} id={`note-${v.id}`} first={!i} icon="note" title={v.title || "Note"} sub={v.body.replace(/[#*|$\n]+/g, " ").trim().slice(0, 70)} end={agoDay(v.at)} onPress={() => openMade("note", v.id)} />)}
          {!notes.length && none("Write something down, or ask Milo for notes.")}
        </Section>)}
    </Page>
  );
}
