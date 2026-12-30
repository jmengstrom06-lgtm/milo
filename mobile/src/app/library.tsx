// The Library: everything made, on either device. By kind, by class, or by a word in it.
import { useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import { core, type LibItem } from "@/core";
import { textOf, whatOf } from "../../../src/renderer/home/base/madeList";
import { workLine } from "../../../src/renderer/home/base/data";
import { APP, itemMenu, openMade, pickClass } from "@/ui/act";
import { Empty } from "@/ui/Empty";
import { ask, Bar, Chips, Field, IcBtn, Link, menu, Page, Row, say, Txt } from "@/ui/kit";
import { C } from "@/ui/look";
import { agoDay, classOf } from "@/ui/words";
import { router } from "expo-router";

type Kind = "all" | "doc" | "slides" | "sheet" | "study" | "sketch" | "work" | "note";
const KINDS: { k: Kind; label: string }[] = [{ k: "all", label: "All" }, { k: "doc", label: "Papers" }, { k: "slides", label: "Slides" }, { k: "study", label: "Study sets" }, { k: "work", label: "Homework" }, { k: "sheet", label: "Tables" }, { k: "sketch", label: "Drawings" }, { k: "note", label: "Notes" }];
export default function Library() {
  const items = core.library.use(), work = core.library.useWork(), notes = core.notes.use(), classes = core.classes.use(), net = core.net.use(), [kind, setKind] = useState<Kind>("all"), [k, setK] = useState<string | null | undefined>(undefined), [q, setQ] = useState("");
  const all = useMemo(() => [
    ...items.map((i) => ({ id: i.id, app: i.app as keyof typeof APP, kind: (i.app === "planner" ? "sheet" : i.app) as Kind, title: i.title.replace(/^Lesson: /, ""), what: whatOf(i.app, i.data), at: i.updated, classId: i.classId, words: () => textOf(i.app, i.data), it: i as LibItem | null })),
    ...work.map((w) => ({ id: w.id, app: "work" as const, kind: "work" as Kind, title: w.title, what: workLine(w), at: w.updated, classId: w.classId, words: () => w.lines.map((l) => `${l.label} ${l.answer}`).join(" "), it: null })),
    ...notes.map((v) => ({ id: v.id, app: "note" as const, kind: "note" as Kind, title: v.title || "Note", what: "Note", at: v.at, classId: v.classId, words: () => v.body, it: null })),
  ].sort((a, b) => b.at - a.at), [items, work, notes]);
  const inClass = all.filter((r) => k === undefined || r.classId === k), words = q.trim().toLowerCase().split(/\s+/).filter(Boolean), list = inClass.filter((r) => (kind === "all" || r.kind === kind) && (!words.length || words.every((w) => `${r.title} ${r.what} ${r.words()}`.toLowerCase().includes(w)))), on = k ? classOf(classes, k)?.name : k === null ? "No class" : null;
  const hold = (r: (typeof all)[number]) => r.it ? itemMenu(r.it, classes) : menu(r.title, [r.app === "note" && { id: "note-move", icon: "folder", label: "Move to a class", go: () => pickClass("Move to", classes, r.classId, (id) => { const v = notes.find((x) => x.id === r.id); if (v) core.notes.save({ ...v, classId: id, course: classOf(classes, id)?.name ?? "" }); }) }, { id: "item-delete", icon: "trash", label: "Delete", bad: true, go: () => void ask({ id: "delete", title: `Delete “${r.title}”?`, text: "It goes from your computer too.", yes: "Delete", bad: true }).then((y) => { if (y) r.app === "work" ? core.library.removeWork(r.id) : core.notes.remove(r.id), say("Deleted"); }) }]);
  const right = classes.length > 0 && <IcBtn id="lib-class" k="folder" c={k === undefined ? C.text : C.lilac} label={on ? `Only ${on}` : "Pick a class"} onPress={() => menu("Show", [{ id: "lib-class-all", label: "Every class", on: k === undefined, go: () => setK(undefined) }, ...classes.map((c) => ({ id: `lib-class-${c.id}`, label: c.name, on: k === c.id, go: () => setK(c.id) })), { id: "lib-class-none", label: "No class", on: k === null, go: () => setK(null) }])} />;
  if (!all.length) return <Page id="library" title="Library" back scroll={false}><Empty head="Nothing made yet" text="Papers, slides, cards, drawings and homework answers land here, from your phone and your computer." act="Ask Milo for something" id="lib-ask" go={() => router.dismissTo("/")} /></Page>;
  return (
    <Page id="library" title="Library" sub={on ?? undefined} back right={right} scroll={false} under={
      <><View style={{ paddingHorizontal: 14, paddingBottom: 4 }}><Field id="lib-search" icon="find" placeholder="Search in your Library" value={q} onChangeText={setQ} autoCorrect={false} returnKeyType="search" style={{ minHeight: 46, paddingVertical: 10 }} end={q ? <IcBtn id="lib-search-off" k="x" size={17} label="Clear" onPress={() => setQ("")} style={{ marginRight: -12 }} /> : undefined} /></View>
        <Chips id="lib" on={kind} onPick={setKind} list={KINDS.filter((x) => x.k === "all" || inClass.some((r) => r.kind === x.k))} />
        {net.full && <View style={{ paddingHorizontal: 14, paddingTop: 10 }}><Bar id="full" icon="box" tone="warn" text="Your account is full. Delete what you don't need (press and hold) and new files travel again." /></View>}</>}>
      <FlatList testID="lib-list" data={list} keyExtractor={(r) => `${r.app}${r.id}`} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 44 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        renderItem={({ item: r, index }) => <Row id={`made-${r.id}`} first={!index} icon={APP[r.app].icon} title={r.title} sub={[r.what, k === undefined ? classOf(classes, r.classId)?.name : ""].filter(Boolean).join(", ")} end={agoDay(r.at)} onPress={() => openMade(r.app, r.id)} onLongPress={() => hold(r)} acts={[{ name: "more", label: "Share, move or delete", go: () => hold(r) }]} />}
        ListEmptyComponent={<View style={{ paddingTop: 24, gap: 6, alignItems: "flex-start" }}><Txt c={C.text2}>{q ? `Nothing with “${q.trim()}” in it.` : "Nothing of this kind here."}</Txt><Link id="lib-reset" label="Show everything" onPress={() => (setQ(""), setKind("all"), setK(undefined))} style={{ paddingHorizontal: 0 }} /></View>} />
    </Page>
  );
}
