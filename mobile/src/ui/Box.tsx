// The message box: words, pictures, files, your voice. One hand, bottom of the screen. While he answers its button is Stop.
import { type ComponentRef, forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { core, type NewFile } from "@/core";
import { MOST_FILES, pickFiles, pickPhotos, took, useHanded, useSend } from "./act";
import { Icon } from "./Icon";
import { askText, IcBtn, menu, Press, say, tap, Txt, x } from "./kit";
import { C, edge, FONT, GROW, px } from "./look";
import { fileIcon } from "./words";

export type BoxHandle = { fill: (t: string) => void; focus: () => void };
const isPic = (f: NewFile) => !!f.type?.startsWith("image") || /\.(jpe?g|png|heic|webp)$/i.test(f.name);
export default forwardRef<BoxHandle, { /** its draft is kept under this name */ name: string; hint: string; chatId?: string; classId?: string | null; stay?: boolean; busy?: boolean; onStop?: () => void; onTyping?: (on: boolean) => void; onFocus?: (on: boolean) => void; /** one line until there is more to say */ small?: boolean }>(function Box(p, ref) {
  const key = `draft:${p.name}`, [text, setText] = useState(() => core.keep.get(key) ?? ""), [files, setFiles] = useState<NewFile[]>([]), [on, setOn] = useState(false);
  const [mic, setMic] = useState<{ before: string; at: number } | null>(null), [secs, setSecs] = useState(0), stop = useRef<(() => void) | null>(null), input = useRef<ComponentRef<typeof TextInput>>(null), send = useSend(), net = core.net.use(), handed = useHanded();
  const change = (t: string) => (setText(t), core.keep.set(key, t || null), p.onTyping?.(!!t.trim()));
  const fill = (t: string) => (change(t), setTimeout(() => input.current?.focus(), 60));
  useImperativeHandle(ref, () => ({ fill, focus: () => input.current?.focus() }));
  const add = (l: NewFile[]) => l.length && setFiles((f) => { if (f.length + l.length > MOST_FILES) say(`${MOST_FILES} at a time. I kept the first ones.`); return [...f, ...l].slice(0, MOST_FILES); });
  useEffect(() => {
    if (!handed) return;
    if (handed.files) add(handed.files);
    if (handed.text) fill(handed.text);
    took();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handed]);
  useEffect(() => () => stop.current?.(), []);
  useEffect(() => {
    if (!mic) return setSecs(0);
    const t = setInterval(() => setSecs(Math.floor((Date.now() - mic.at) / 1000)), 500);
    return () => clearInterval(t);
  }, [mic]);

  const listen = async () => {
    const before = text.trim() ? `${text.trim()} ` : "";
    setMic({ before, at: Date.now() });
    tap();
    const l = await core.voice.listen({ words: (t) => change(before + t), end: (why) => (setMic(null), (stop.current = null), why && say(why)) }).catch(() => null);
    if (l) stop.current = l.stop;
    else setMic(null);
  };
  const endMic = (keep: boolean) => { const b = mic?.before ?? ""; stop.current?.(); stop.current = null; setMic(null); if (!keep) change(b.trim()); };
  const go = () => {
    const t = text.trim();
    if (!t && !files.length) return;
    tap();
    send({ chatId: p.chatId, classId: p.classId, text: t, files: files.length ? files : undefined }, { stay: p.stay, sent: () => (change(""), setFiles([])) });
  };
  const plus = () =>
    menu("Add to your message", [
      { id: "add-camera", icon: "camera", label: "Take a picture", go: () => router.push({ pathname: "/snap", params: { ...(p.chatId ? { chatId: p.chatId } : {}), ...(p.classId ? { classId: p.classId } : {}) } }) },
      { id: "add-photos", icon: "image", label: "Photos", go: () => void pickPhotos().then(add) },
      { id: "add-files", icon: "file", label: "Files", go: () => void pickFiles().then(add) },
      { id: "add-mac", icon: "mac", label: "Do something on my Mac", sub: "You see the exact words before he starts.", go: () => void askText({ id: "mac-ask", title: "What should he do on your Mac?", hint: "Do my stats Problem Set 4", yes: "Ask him", multi: true, max: 600 }).then((t) => t && send({ chatId: p.chatId, classId: p.classId, text: /\bmy mac\b/i.test(t) ? t : `On my Mac: ${t}` }, { stay: p.stay })) },
    ]);
  const ready = !!text.trim() || files.length > 0, line = !!p.small && !mic && !on && !text && !files.length;
  return (
    <View style={[{ borderRadius: 9, backgroundColor: "#110d1c" }, edge(on || mic ? "#8f6bff" : C.line2, 0.1), { boxShadow: `0 0 0 1px ${on || mic ? "#8f6bff" : C.line2}, 0 14px 34px rgba(4,2,8,0.6)` }]}>
      <View style={{ position: "absolute", left: 22, right: 22, top: 0, height: 1, backgroundColor: "rgba(214,194,255,0.55)" }} />
      {files.length > 0 && (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, padding: 12, paddingBottom: 2 }}>
          {files.map((f, i) => (
            <View key={f.uri + i} testID={`box-file-${i}`} style={[{ height: 60, borderRadius: 5, backgroundColor: C.raise, flexDirection: "row", alignItems: "center", overflow: "hidden" }, edge("#4a3a78")]}>
              {isPic(f) ? <Image source={{ uri: f.uri }} style={{ width: 60, height: 60 }} accessibilityLabel={f.name} /> : <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 12, maxWidth: 190 }}><Icon k={fileIcon({ kind: f.type ?? "", title: f.name })} size={18} c={C.lilac} /><Txt s={14} numberOfLines={2} style={{ flexShrink: 1 }}>{f.name}</Txt></View>}
              <Press id={`box-file-${i}-off`} label={`Take ${f.name} off`} hitSlop={6} onPress={() => setFiles((l) => l.filter((_, k) => k !== i))} style={{ width: 38, height: 60, alignItems: "center", justifyContent: "center" }}><Icon k="x" size={15} c={C.text2} /></Press>
            </View>
          ))}
        </ScrollView>
      )}
      <TextInput ref={input} testID="box" value={text} onChangeText={change} editable={!mic} multiline placeholder={mic ? "Say it" : line ? "" : p.hint} accessibilityLabel={p.hint} placeholderTextColor="#b1a7c2" selectionColor={C.eye} keyboardAppearance="dark" maxFontSizeMultiplier={GROW}
        onFocus={() => (setOn(true), p.onFocus?.(true))} onBlur={() => (setOn(false), p.onFocus?.(false))}
        onKeyPress={(e) => { const k = e.nativeEvent as { key: string; metaKey?: boolean }; if (k.key === "Enter" && k.metaKey) go(); }}
        style={[line ? { height: 52, paddingLeft: 50, paddingRight: 104, paddingVertical: 14 } : { minHeight: px(50), maxHeight: px(150), paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 }, { color: C.text, fontFamily: FONT[4], fontSize: px(17), lineHeight: px(23) }, x.noRing]} />
      {line && <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: "absolute", left: 50, right: 106, top: 0, height: 52, justifyContent: "center" }}><Txt s={17} c="#b1a7c2" numberOfLines={1}>{p.hint}</Txt></View>}
      {mic ? (
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: 4, gap: 4 }}>
          <IcBtn id="mic-off" k="x" label="Throw it away" onPress={() => endMic(false)} />
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 9 }} accessibilityLiveRegion="polite"><View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: "#ff5c61" }} /><Txt s={15} c={C.text}>Listening  {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</Txt></View>
          <Press id="mic-done" label="Done talking" onPress={() => endMic(true)} style={[x.ic, { backgroundColor: C.lead, width: 48 }, edge(C.hot, 0.2)]}><Icon k="check" size={21} /></Press>
        </View>
      ) : (
        <View pointerEvents="box-none" style={[{ flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: 4 }, line && { position: "absolute", left: 0, right: 0, bottom: 0 }]}>
          <IcBtn id="box-add" k="plus" label="Add a picture or a file" onPress={plus} />
          <View style={{ flex: 1 }} pointerEvents="none" />
          <IcBtn id="box-mic" k="mic" label="Say it instead of typing" onPress={() => void listen()} c="#e9e3f3" />
          {p.busy ? (
            <Press id="box-stop" label="Stop" onPress={() => (tap(), p.onStop?.())} style={[x.ic, { backgroundColor: C.lead, width: 48, marginLeft: 4 }, edge(C.hot, 0.2)]}><View style={{ width: 13, height: 13, backgroundColor: "#fff" }} /></Press>
          ) : ready ? (
            <Press id="box-send" label="Send" disabled={!net.online} onPress={go} style={[x.ic, { width: 48, marginLeft: 4, backgroundColor: net.online ? C.go : "#1b1530", boxShadow: net.online ? "0 0 0 1px #3c1a96, inset 0 1px 0 rgba(255,255,255,0.5)" : "inset 0 0 0 1px #2e2544" }]}><Icon k="up" size={22} c={net.online ? "#fff" : C.muted} w={2} /></Press>
          ) : (
            <Press id="box-talk" label="Talk to Milo" onPress={() => router.push({ pathname: "/talk", params: p.chatId ? { chatId: p.chatId } : {} })} style={[x.ic, { width: 48, marginLeft: 4, backgroundColor: C.raise }, edge("#4a3a78", 0.12)]}><Icon k="voice" size={21} c={C.lilac} /></Press>
          )}
        </View>
      )}
    </View>
  );
});
