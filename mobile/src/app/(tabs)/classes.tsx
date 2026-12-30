// The classes, each with what is due in it next.
import { View } from "react-native";
import { router } from "expo-router";
import { core } from "@/core";
import { MAX_CLASSES } from "../../../../src/main/subjects";
import { classNames } from "../../../../src/renderer/home/base/firstLogic";
import { Empty } from "@/ui/Empty";
import { askText, IcBtn, Page, Row, say } from "@/ui/kit";
import { classMenu } from "@/ui/Class";
import { n, nextDue, shortDue } from "@/ui/words";

export const addClass = async (had: number) => {
  const t = await askText({ id: "class", title: "Add a class", hint: "Statistics", text: "More than one? Put a comma between them.", yes: "Add it", max: 200 });
  for (const name of t ? classNames(t) : []) { const r = core.classes.add(name); if (!r.ok) return say(r.text); }
  if (t && had + 1 > MAX_CLASSES) say(`${MAX_CLASSES} is the most.`);
};
export default function Classes() {
  const list = core.classes.use(), due = core.due.use(), chats = core.chats.use(), items = core.library.use();
  if (!list.length) return <Page id="classes" title="Classes" tab scroll={false}><Empty head="What are you taking?" text="Each class keeps its own chats, files, notes and due dates." act="Add a class" id="class-add" go={() => void addClass(0)} /></Page>;
  return (
    <Page id="classes" title="Classes" tab right={<IcBtn id="class-add" k="plus" label="Add a class" onPress={() => void addClass(list.length)} />}>
      <View style={{ paddingTop: 6 }}>
        {list.map((k, i) => {
          const next = nextDue(due.items.filter((d) => d.classId === k.id), 1)[0], c = chats.filter((x) => x.classId === k.id).length, m = items.filter((x) => x.classId === k.id).length;
          return <Row key={k.id} id={`class-${k.id}`} first={!i} tint={k.color} title={k.name} lines={2} sub={next ? `${next.title}, ${shortDue(next).toLowerCase().replace(/^./, (l) => l.toUpperCase())}` : c + m ? [c ? n(c, "chat") : "", m ? `${m} made` : ""].filter(Boolean).join(", ") : "Nothing in it yet"} chevron onPress={() => router.push({ pathname: "/class/[id]", params: { id: k.id } })} onLongPress={() => classMenu(k)} />;
        })}
      </View>
    </Page>
  );
}
