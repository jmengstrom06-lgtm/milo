// Something shared into Aevos from another app: what to do with it, in a new chat.
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { core, type How } from "@/core";
import { useSend } from "@/ui/act";
import { Icon } from "@/ui/Icon";
import { Bar, Btn, Field, IcBtn, Page, Pick, Press, tap, Txt } from "@/ui/kit";
import { C, edge } from "@/ui/look";
import { fileIcon } from "@/ui/words";
import { HOWS } from "./snap";

export default function Shared() {
  const s = core.shared.use(), classes = core.classes.use(), net = core.net.use(), send = useSend(), [text, setText] = useState(""), [k, setK] = useState("");
  const leave = () => (core.shared.clear(), router.dismissTo("/"));
  if (!s) return <Page id="shared" title="Shared with Milo" back><Txt c={C.text2} style={{ paddingTop: 20 }}>Nothing is waiting here. Share a photo, a file or some words from another app and pick Aevos.</Txt></Page>;
  const go = (how?: How) => send({ classId: k || null, text: [text.trim(), s.text.trim()].filter(Boolean).join("\n\n"), files: s.files, how }, { stay: true, sent: (id) => (core.shared.clear(), router.replace({ pathname: "/chat/[id]", params: { id } })) });
  return (
    <Page id="shared" title="Shared with Milo" right={<IcBtn id="shared-close" k="x" label="Don't use it" onPress={leave} />}>
      <View style={{ gap: 14, paddingTop: 12 }}>
        {s.files.length > 0 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>{s.files.map((f, i) => (f.type?.startsWith("image") ? <Image key={i} source={{ uri: f.uri }} style={{ width: 150, height: 150, borderRadius: 7 }} accessibilityLabel={f.name} /> : <View key={i} style={[{ width: 190, height: 84, borderRadius: 7, padding: 13, gap: 8, backgroundColor: C.panel }, edge(C.rim)]}><Icon k={fileIcon({ kind: f.type ?? "", title: f.name })} c={C.lilac} /><Txt s={14.5} w={5} numberOfLines={1}>{f.name}</Txt></View>))}</ScrollView>}
        {!!s.text && <View style={{ paddingLeft: 13, borderLeftWidth: 2, borderLeftColor: "#8f6bff" }}><Txt s={15.5} c={C.text2} numberOfLines={6}>{s.text}</Txt></View>}
        <Field id="shared-text" placeholder="Say what you want with it" value={text} onChangeText={setText} multiline style={{ minHeight: 60 }} />
        {classes.length > 0 && <Pick line id="shared-class" list={[...classes.map((c) => ({ k: c.id, label: c.name })), { k: "", label: "No class" }]} on={k} onPick={setK} />}
        {!net.online && <Bar id="offline" icon="globe" text="You're offline. Asking needs internet." />}
        {text.trim() ? <Btn id="shared-go" label="Ask Milo" kind="go" wide off={!net.online} onPress={() => go()} /> : HOWS.map((h, i) => <Press key={h.k} id={`shared-${h.k}`} disabled={!net.online} label={`${h.name}. ${h.what}`} onPress={() => (tap(), go(h.k))} style={[{ minHeight: 60, justifyContent: "center", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 7, backgroundColor: i ? C.panel : C.lead }, edge(i ? C.rim : C.hot)]}><Txt s={16.5} w={6}>{h.name}</Txt><Txt s={14.5} c={C.text2}>{h.what}</Txt></Press>)}
      </View>
    </Page>
  );
}
