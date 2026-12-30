// A study set, opened.
import { useLocalSearchParams } from "expo-router";
import { core } from "@/core";
import { itemMenu } from "@/ui/act";
import { goBack, IcBtn, Page, Txt } from "@/ui/kit";
import { C } from "@/ui/look";
import StudySet from "@/ui/Study";
import { classOf } from "@/ui/words";

export default function SetPage() {
  const { id } = useLocalSearchParams<{ id: string }>(), it = core.library.use().find((i) => i.id === id), classes = core.classes.use();
  if (!it) return <Page id="set" title="Study set" back><Txt c={C.text2} style={{ paddingTop: 20 }}>This set isn't here any more, or it's still on its way from your computer.</Txt></Page>;
  return <Page id="set" title={it.title.replace(/^Lesson: /, "")} sub={classOf(classes, it.classId)?.name} back scroll={false} right={<IcBtn id="item-menu" k="dots" label="Share, move or delete" onPress={() => itemMenu(it, classes, goBack)} />}><StudySet it={it} classes={classes} /></Page>;
}
