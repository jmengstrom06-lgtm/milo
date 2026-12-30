// Write Like Me: what he learned about how they write, from their own words only.
import { useState } from "react";
import { View } from "react-native";
import { core } from "@/core";
import { Btn, Card, Dots, H2, IcBtn, Page, Press, Row, say, Section, Toggle, Txt, askText, x } from "@/ui/kit";
import { C } from "@/ui/look";
import { Icon } from "@/ui/Icon";
export default function Writing() {
  const v = core.memory.useVoice(), net = core.net.use(), [busy, setBusy] = useState(false), [no, setNo] = useState("");
  const add = async () => {
    const t = await askText({ id: "sample", title: "Something you wrote", text: "Paste a paper or a long message, all in your own words. A page or more works best. Don't use one AI wrote.", hint: "Paste it here", yes: "Learn from it", multi: true, max: 60000 });
    if (!t) return;
    setBusy(true); setNo("");
    const r = await core.memory.addTalk(t).catch(() => ({ ok: false as const, text: "That didn't go through. Try again." }));
    setBusy(false);
    if (r.ok) say("He has it"); else setNo(r.text);
  };
  return (
    <Page id="writing" title="Write like me" back>
      <View style={{ gap: 14, paddingTop: 14 }}>
        <Txt s={16} lh={24} c={C.text2}>Milo reads what you wrote and picks up how you sound. Then a paper or an email he drafts starts in your style. You still make it yours.</Txt>
        {v.samples.length > 0 && <Card><View style={x.item}><Txt s={16.5} w={5} style={{ flex: 1 }}>Write in my style</Txt><Toggle id="voice-on" label="Write in my style" on={v.on} onChange={core.memory.setVoice} /></View></Card>}
        {v.card.length > 0 && <View style={{ gap: 8 }}><H2>How you sound</H2>{v.card.map((l) => <View key={l} style={{ flexDirection: "row", gap: 11 }}><View style={{ width: 6, height: 6, marginTop: 10, backgroundColor: C.lilac, transform: [{ rotate: "45deg" }] }} /><Txt style={{ flex: 1 }}>{l}</Txt></View>)}</View>}
        {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert">{no}</Txt>}
        {busy ? <View style={{ flexDirection: "row", gap: 12, alignItems: "center", minHeight: 48 }}><Dots /><Txt>Reading it</Txt></View> : <Btn id="sample-add" label={v.samples.length ? "Add something else you wrote" : "Add something you wrote"} icon="plus" kind="go" wide off={!net.online} onPress={() => void add()} />}
      </View>
      {v.samples.length > 0 && <Section title="What he learned from">{v.samples.map((s, i) => <Row key={s.id} id={`sample-${i}`} first={!i} icon="page" title={s.title} sub={`${s.words} words`} end={<Press id={`sample-off-${i}`} label={`Take out ${s.title}`} onPress={() => (core.memory.dropSample(s.id), say("Taken out"))} style={x.ic}><Icon k="x" size={18} c={C.text2} /></Press>} />)}</Section>}
    </Page>
  );
}
