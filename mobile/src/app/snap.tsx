// Snap: a picture of a problem, cut to it, then what he should do with it. Also from the photo library.
import { useRef, useState, type ComponentRef } from "react";
import { Image as RNImage, Linking, Platform, StyleSheet, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { core, type How, type NewFile } from "@/core";
import { hand, pickPhotos, useSend } from "@/ui/act";
import Crop, { type CropHandle, type Pic } from "@/ui/Crop";
import { Icon } from "@/ui/Icon";
import { Bar, Btn, goBack, IcBtn, Press, say, tap, Txt } from "@/ui/kit";
import { C, edge } from "@/ui/look";

/** A web page that isn't on https gets no camera from the browser. (The app on an iPhone always has one.) */
const noCamera = Platform.OS === "web" && typeof window !== "undefined" && !window.isSecureContext;
const sizeOf = (uri: string) => new Promise<Pic>((ok, no) => RNImage.getSize(uri, (width, height) => ok({ uri, width, height }), no));
export const HOWS: { k: How; name: string; what: string }[] = [{ k: "teach", name: "Teach me", what: "Step by step, so you can do the next one" }, { k: "help", name: "Help me", what: "A hint. You finish it" }, { k: "do", name: "Do it", what: "Worked out, with every step" }];
export default function Snap() {
  const { chatId, classId, add } = useLocalSearchParams<{ chatId?: string; classId?: string; add?: string }>(), inset = useSafeAreaInsets(), on = useIsFocused(), send = useSend(), net = core.net.use();
  const [allow, askFor] = useCameraPermissions(), cam = useRef<ComponentRef<typeof CameraView>>(null), crop = useRef<CropHandle>(null), [pic, setPic] = useState<Pic | null>(null), [cut, setCut] = useState<NewFile | null>(null), [busy, setBusy] = useState(false), [light, setLight] = useState(false), [ready, setReady] = useState(false);
  const shoot = async () => {
    if (busy || !cam.current) return;
    setBusy(true);
    tap();
    try { const p = await cam.current.takePictureAsync({ quality: 0.9 }); setPic(p); } catch { say("That didn't take. Try again."); }
    setBusy(false);
  };
  const choose = async () => { const [f] = await pickPhotos(); if (f) await sizeOf(f.uri).then(setPic, () => say("I couldn't open that photo.")); };
  const done = async () => {
    setBusy(true);
    try {
      const p = await crop.current!.cut(), f = { uri: p.uri, name: "Picture.jpg", type: "image/jpeg" };
      if (add) return hand({ files: [f] }), goBack();
      setCut(f);
    } catch { say("I couldn't cut that picture. Try again."); } finally { setBusy(false); }
  };
  const go = (how: How) => send({ chatId, classId, text: "", files: [cut!], how }, { stay: true, sent: (id) => (chatId ? goBack() : router.replace({ pathname: "/chat/[id]", params: { id } })) });
  const head = (t: string, left: () => void, right?: React.ReactNode) => <View style={{ flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: 8 }}><IcBtn id="snap-close" k={pic ? "back" : "x"} label={pic ? "Back" : "Close"} onPress={left} /><Txt s={17} w={6} style={{ flex: 1 }} center>{t}</Txt>{right ?? <View style={{ width: 44 }} />}</View>;
  if (cut)
    return (
      <View testID="snap-how" style={{ flex: 1, backgroundColor: C.bg, paddingTop: inset.top }}>
        {head("What should I do?", () => setCut(null))}
        <View style={{ flex: 1, margin: 18 }}><RNImage source={{ uri: cut.uri }} accessibilityLabel="The part you picked" resizeMode="contain" style={{ flex: 1 }} /></View>
        <View style={{ paddingHorizontal: 18, paddingBottom: Math.max(16, inset.bottom + 4), gap: 10 }}>
          {!net.online && <Bar id="offline" icon="globe" text="You're offline. Asking needs internet." />}
          {HOWS.map((h, i) => (
            <Press key={h.k} id={`snap-${h.k}`} label={`${h.name}. ${h.what}`} disabled={!net.online} onPress={() => (tap(), go(h.k))} style={[{ minHeight: 64, justifyContent: "center", paddingHorizontal: 17, paddingVertical: 9, borderRadius: 7, backgroundColor: i ? C.panel : C.lead, opacity: net.online ? 1 : 0.5 }, edge(i ? C.rim : C.hot, i ? 0.07 : 0.22)]}>
              <Txt s={17} w={6}>{h.name}</Txt><Txt s={14.5} c={i ? C.text2 : "#ddd3ee"}>{h.what}</Txt>
            </Press>))}
        </View>
      </View>);
  if (pic)
    return (
      <View testID="snap-crop" style={{ flex: 1, backgroundColor: C.bg, paddingTop: inset.top }}>
        {head("One problem works best", () => setPic(null))}
        <Crop ref={crop} pic={pic} />
        <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 18, paddingBottom: Math.max(16, inset.bottom + 4) }}><Btn id="crop-whole" label="Whole picture" onPress={() => crop.current?.whole()} style={{ flex: 1 }} /><Btn id="crop-go" label={add ? "Add it" : "Next"} kind="go" busy={busy} onPress={() => void done()} style={{ flex: 1 }} /></View>
      </View>);
  const no = noCamera || (allow && !allow.granted);
  return (
    <View testID="snap" style={{ flex: 1, backgroundColor: "#050308" }}>
      {allow?.granted && on && !noCamera && <CameraView ref={cam} style={StyleSheet.absoluteFill} facing="back" enableTorch={light} onCameraReady={() => setReady(true)} onMountError={() => say("The camera didn't start. Pick a photo instead.")} />}
      <View style={{ paddingTop: inset.top, backgroundColor: "rgba(5,3,8,0.55)" }}>{head("Snap a problem", goBack, allow?.granted && Platform.OS !== "web" ? <IcBtn id="snap-light" k="bolt" c={light ? "#ffe29a" : C.text} label={light ? "Light off" : "Light on"} onPress={() => setLight(!light)} /> : undefined)}</View>
      <View style={{ flex: 1, justifyContent: "center", paddingHorizontal: 30 }}>
        {no && (
          <View style={{ gap: 14 }}>
            <Txt s={24} center>Take a picture of it</Txt>
            <Txt s={16} c={C.text2} center>{noCamera ? "The camera works in the Aevos app. On this page, take or pick a photo below." : allow?.canAskAgain ? "Milo sees only the pictures you take and send." : "The camera is off for Aevos. Turn it on in your phone's Settings, or pick a photo you already have."}</Txt>
            {noCamera ? <Btn id="snap-pick" label="Take or pick a photo" kind="go" onPress={() => void choose()} /> : <Btn id="snap-allow" label={allow?.canAskAgain ? "Use the camera" : "Open Settings"} kind="go" onPress={() => void (allow?.canAskAgain ? askFor() : Linking.openSettings())} />}
          </View>)}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 26, paddingTop: 18, paddingBottom: Math.max(22, inset.bottom + 8), backgroundColor: "rgba(5,3,8,0.55)" }}>
        <Press id="snap-photos" label="Pick from your photos" onPress={() => void choose()} style={{ width: 76, minHeight: 56, alignItems: "center", justifyContent: "center", gap: 3 }}><Icon k="image" size={25} /><Txt s={13.5}>Photos</Txt></Press>
        <Press id="snap-take" label="Take the picture" disabled={!allow?.granted || busy || !ready} onPress={() => void shoot()} style={{ width: 74, height: 74, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: allow?.granted ? "#fff" : "#4a4060" }}><View style={{ width: 56, height: 56, borderRadius: 7, backgroundColor: allow?.granted ? (busy ? C.lilac : "#fff") : "#2a2238" }} /></Press>
        <View style={{ width: 76 }} />
      </View>
    </View>
  );
}
