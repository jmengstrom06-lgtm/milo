// The answers to one homework, and the ones he wants them to look at.
import { useState } from "react";
import { View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { core } from "@/core";
import { workLine, workText } from "../../../../src/renderer/home/base/data";
import { copy, shareWords } from "@/ui/act";
import { Icon } from "@/ui/Icon";
import { ask, Btn, Chips, goBack, IcBtn, menu, Note, Page, Press, say, Txt } from "@/ui/kit";
import { C, edge } from "@/ui/look";
import { Words } from "@/ui/Rich";
import { classOf, longDay } from "@/ui/words";

export default function WorkPage() {
  const { id } = useLocalSearchParams<{ id: string }>(), w = core.library.useWork().find((x) => x.id === id), classes = core.classes.use(), [tab, setTab] = useState<"all" | "check">("all");
  if (!w) return <Page id="work" title="Homework" back><Txt c={C.text2} style={{ paddingTop: 20 }}>This isn't here any more, or it's still on its way from your computer.</Txt></Page>;
  const look = w.lines.filter((l) => l.check).length, list = tab === "check" ? w.lines.filter((l) => l.check) : w.lines;
  const more = () => menu(w.title, [{ id: "work-delete", icon: "trash", label: "Delete", bad: true, go: () => void ask({ id: "delete", title: `Delete “${w.title}”?`, text: "It goes from your computer too.", yes: "Delete", bad: true }).then((y) => { if (y) goBack(), core.library.removeWork(w.id), say("Deleted"); }) }]);
  return (
    <Page id="work" title={w.title} sub={[classOf(classes, w.classId)?.name ?? w.course, longDay(w.updated)].filter(Boolean).join(", ")} back right={<IcBtn id="work-menu" k="dots" label="Delete" onPress={more} />}
      under={look > 0 ? <Chips id="work-tab" on={tab} onPick={setTab} list={[{ k: "all", label: "All answers", n: w.lines.length }, { k: "check", label: "Check these", n: look }]} /> : undefined}
      foot={<View style={{ paddingHorizontal: 14, paddingTop: 8, flexDirection: "row", gap: 10 }}><Btn id="work-copy" label="Copy" icon="copy" onPress={() => copy(workText(w))} style={{ flex: 1 }} /><Btn id="work-share" label="Share" icon="share" kind="go" onPress={() => shareWords(workText(w))} style={{ flex: 1 }} /></View>}>
      <View style={{ gap: 12, paddingTop: 14 }}>
        <Note icon="done">{`${workLine(w)}${w.solved ? "" : " Read them over. You turn it in yourself."}`}</Note>
        {list.map((l, i) => (
          <Press key={i} id={`work-line-${i}`} label={`${l.label}. ${l.answer || "Not answered"}${l.check ? ". Check this one" : ""}`} accessibilityHint="Press and hold to copy" onLongPress={() => copy(l.answer)} down={{}} style={[{ borderRadius: 7, padding: 14, gap: 7, backgroundColor: l.check ? "#241b12" : C.panel }, edge(l.check ? "#7a5a33" : C.rim)]}>
            <Words text={l.label} s={15} c={C.text2} />
            <Words text={l.answer || "Not answered"} s={17} w={5} c={l.answer ? C.text : C.muted} />
            {l.check && <View style={{ flexDirection: "row", gap: 7, alignItems: "center" }}><Icon k="eye" size={17} c={C.warn} /><Txt s={14.5} w={5} c={C.warn}>Check this one</Txt></View>}
          </Press>))}
      </View>
    </Page>
  );
}
