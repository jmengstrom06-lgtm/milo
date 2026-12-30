// What Milo remembers about them. Every line can go, or all of it.
import { View } from "react-native";
import { core } from "@/core";
import { Empty } from "@/ui/Empty";
import { ask, Btn, IcBtn, Page, Row, say, Txt } from "@/ui/kit";
import { C } from "@/ui/look";
export default function Memory() {
  const list = core.memory.use();
  if (!list.length) return <Page id="memory" title="What Milo remembers" back scroll={false}><Empty head="Nothing yet" text="When you tell him something worth keeping, it is listed here and you can take it out." /></Page>;
  const all = async () => { if (await ask({ id: "forget", title: "Forget everything?", text: "He forgets it on your computer too. Your chats and files stay.", yes: "Forget everything", bad: true })) { const r = await core.memory.forgetAll(); say(r.ok ? "Forgotten" : r.text); } };
  return (
    <Page id="memory" title="What Milo remembers" back>
      <Txt s={15.5} c={C.text2} style={{ paddingVertical: 12 }}>From what you told him. He uses it to help you, here and on your computer.</Txt>
      {list.map((f, i) => <Row key={f} id={`fact-${i}`} first={!i} title={f} lines={5} end={<IcBtn id={`fact-off-${i}`} k="x" size={18} c={C.text2} label={`Forget: ${f}`} onPress={() => (core.memory.forget(f), say("Forgotten"))} />} />)}
      <View style={{ marginTop: 26 }}><Btn id="forget-all" label="Forget everything" kind="bad" wide onPress={() => void all()} /></View>
    </Page>
  );
}
