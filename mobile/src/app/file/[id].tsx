// A file from a chat: a picture, a PDF, or its words.
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Image } from "expo-image";
import { useLocalSearchParams } from "expo-router";
import { core } from "@/core";
import { sendFile } from "@/ui/act";
import { FilePage } from "@/ui/Html";
import { Btn, Dots, IcBtn, Page, Txt } from "@/ui/kit";
import { C } from "@/ui/look";

type Got = Awaited<ReturnType<typeof core.files.open>>;
export default function FileView() {
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>(), [f, set] = useState<Got | null>(null), [again, setAgain] = useState(0);
  useEffect(() => { let on = true; set(null); void core.files.open(id).catch(() => ({ ok: false as const, text: "I couldn't open this file. Try again." })).then((r) => on && set(r)); return () => void (on = false); }, [id, again]);
  const pic = f?.ok && f.type.startsWith("image");
  return (
    <Page id="file" title={title ?? "File"} back scroll={false} right={f?.ok ? <IcBtn id="file-share" k="share" label="Share" onPress={() => void sendFile(async () => f)} /> : undefined}>
      {!f ? <View style={{ alignItems: "center", paddingTop: 80 }}><Dots /></View> : !f.ok ? <View style={{ padding: 20, gap: 14, alignItems: "flex-start" }}><Txt c={C.text2}>{f.text}</Txt><Btn id="file-again" label="Try again" icon="again" onPress={() => setAgain((n) => n + 1)} /></View> : pic ? <Image source={{ uri: f.uri }} contentFit="contain" style={{ flex: 1, margin: 10 }} accessibilityLabel={f.name} /> : <FilePage uri={f.uri} />}
    </Page>
  );
}
