// One thing he made: a paper, slides, a table, a drawing or a plan. Read it, ask for a change, share it as a file.
import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { core, type LibItem } from "@/core";
import type { Plan, Sketch } from "../../../../src/main/kit";
import { readDeck, readDoc, spotsIn } from "../../../../src/main/docShape";
import { calc, readGrid, shown } from "../../../../src/main/sheetMath";
import { whatOf } from "../../../../src/renderer/home/base/madeList";
import { follow, itemMenu, shareAs, useYes, waysToShare } from "@/ui/act";
import Graph from "@/ui/Graph";
import Html from "@/ui/Html";
import { askText, Btn, Dots, goBack, IcBtn, Note, Page, Section, Txt } from "@/ui/kit";
import { C } from "@/ui/look";
import { Table, Words } from "@/ui/Rich";
import { classOf, n } from "@/ui/words";

function Drawn({ it }: { it: LibItem }) {
  const html = useMemo(() => core.library.page(it.id), [it.id, it.updated]), [here, set] = useState(false); // eslint-disable-line react-hooks/exhaustive-deps
  return <View style={{ flex: 1 }}><Html html={html} onDraw={() => set(true)} />{!here && <View style={{ position: "absolute", top: 40, alignSelf: "center" }}><Dots /></View>}</View>;
}
function Grid({ it }: { it: LibItem }) {
  const g = useMemo(() => { const r = readGrid(it.data); return r && calc(r); }, [it.data]), [w, set] = useState(0), say = (it.data as { say?: string }).say;
  if (!g) return <Txt c={C.text2} style={{ padding: 20 }}>This table couldn't be opened here.</Txt>;
  const rows = [g.columns.map(String), ...g.rows.slice(0, 300).map((r, i) => g.columns.map((_, c) => shown(r[c], g.cf?.[`${i},${c}`] ?? g.fmt?.[c])))];
  return <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }} onLayout={(e) => set(Math.floor(e.nativeEvent.layout.width) - 28)}>{!!say && <Txt s={15.5} c={C.text2}>{say}</Txt>}{w > 0 && <Table rows={rows} width={w} />}{g.rows.length > 300 && <Txt s={14} c={C.muted}>{`The first 300 of ${g.rows.length} rows. Share it to see them all.`}</Txt>}</ScrollView>;
}
export default function ItemPage() {
  const { id } = useLocalSearchParams<{ id: string }>(), it = core.library.use().find((i) => i.id === id), classes = core.classes.use(), net = core.net.use(), yes = useYes();
  if (!it) return <Page id="item" title="Library" back><Txt c={C.text2} style={{ paddingTop: 20 }}>This isn't here any more, or it's still on its way from your computer.</Txt></Page>;
  const change = async () => { const t = await askText({ id: "change", title: "What should change?", hint: it.app === "slides" ? "Shorter, and add one on costs" : it.app === "sheet" ? "Add a column for the total" : it.app === "sketch" ? "Label the shaded part" : "Make the ending stronger", yes: "Change it", multi: true, max: 1500 }); if (t) yes(() => { const { chatId, done } = core.library.change(it.id, t); follow(chatId, done); router.push({ pathname: "/chat/[id]", params: { id: chatId } }); }); };
  const doc = it.app === "doc" ? readDoc(it.data) : it.app === "slides" ? readDeck(it.data) : null, spots = doc ? spotsIn(doc).length : 0, s = it.app === "sketch" ? (it.data as Sketch) : null, k = classOf(classes, it.classId);
  const scroll = !!s?.graph || it.app === "planner";
  return (
    <Page id="item" title={it.title} sub={[whatOf(it.app, it.data), k?.name].filter(Boolean).join(", ")} back scroll={scroll} right={<IcBtn id="item-menu" k="dots" label="Move or delete" onPress={() => itemMenu(it, classes, goBack)} />}
      foot={<View style={{ paddingHorizontal: 14, gap: 8, paddingTop: 8 }}>{spots > 0 && <Note icon="pen">{`${n(spots, "spot is", "spots are")} marked for you to fill in. Milo never makes those up.`}</Note>}<View style={{ flexDirection: "row", gap: 10 }}><Btn id="item-change" label={net.online ? "Change it" : "Changing needs internet"} icon="pen" off={!net.online} onPress={() => void change()} style={{ flex: 1 }} />{waysToShare(it.app).length > 0 && <Btn id="item-share" label="Share as" icon="share" kind="go" onPress={() => shareAs(it)} style={{ flex: 1 }} />}</View></View>}>
      {s?.graph ? <View style={{ gap: 14, paddingTop: 12 }}><Graph spec={s.graph} label={s.say || it.title} />{!!s.say && <Words text={s.say} />}</View>
      : it.app === "sheet" ? <Grid it={it} />
      : it.app === "planner" ? <>{((it.data as Plan).days ?? []).map((d) => <Section key={d.date + d.label} title={d.label}>{(d.tasks ?? []).map((t, i) => <View key={i} style={{ flexDirection: "row", gap: 11, paddingVertical: 7 }}><View style={{ width: 6, height: 6, marginTop: 9, backgroundColor: C.lilac, transform: [{ rotate: "45deg" }] }} /><Txt style={{ flex: 1 }}>{t.text}</Txt>{!!t.minutes && <Txt s={14.5} c={C.text2}>{`${t.minutes} min`}</Txt>}</View>)}</Section>)}</>
      : <Drawn it={it} />}
    </Page>
  );
}
