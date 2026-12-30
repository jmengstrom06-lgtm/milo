// Talk: tap, say it, he answers out loud. He never listens unless the button says so, and only words leave the phone.
import { useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { core } from "@/core";
import { clearFail, useFailed, useSend } from "@/ui/act";
import { Icon } from "@/ui/Icon";
import { goBack, IcBtn, Link, Press, tap, Txt } from "@/ui/kit";
import { C, edge } from "@/ui/look";
import { Milo, Nebula, Sky } from "@/ui/Milo";
import Rich, { spoken } from "@/ui/Rich";

type State = "idle" | "listen" | "think" | "talk";
export default function Talk() {
  const { chatId } = useLocalSearchParams<{ chatId?: string }>(), inset = useSafeAreaInsets(), send = useSend(), net = core.net.use(), [id, setId] = useState<string | null>(chatId ?? null), live = core.chats.useLive(id), chat = core.chats.use().find((c) => c.id === id), failed = useFailed(id);
  const [state, setState] = useState<State>("idle"), [heard, setHeard] = useState(""), [answer, setAnswer] = useState(""), [why, setWhy] = useState(""), stop = useRef<(() => void) | null>(null), said = useRef(""), waiting = useRef(false), [tall, setTall] = useState(500), here = useRef(true);
  useEffect(() => () => { here.current = false; stop.current?.(); core.voice.hush(); }, []);
  const ask = () => {
    const t = said.current.trim();
    stop.current = null;
    if (!t) return setState("idle");
    send({ chatId: id ?? undefined, text: t }, { stay: true, sent: (c) => { waiting.current = true; setId(c); setState("think"); } });
    setState((s) => (s === "listen" ? "idle" : s));
  };
  const listen = async () => {
    core.voice.hush();
    said.current = "";
    setHeard(""); setAnswer(""); setWhy("");
    if (id) clearFail(id);
    tap();
    setState("listen");
    const l = await core.voice.listen({ words: (t) => ((said.current = t), setHeard(t)), end: (w) => { if (!here.current) return; if (w) return setWhy(w), setState("idle"); ask(); } }).catch(() => null);
    if (l) stop.current = l.stop; else setState("idle"), setWhy("The mic didn't start. Try again.");
  };
  // the answer is whole: he says it
  const last = chat?.messages.at(-1);
  useEffect(() => {
    if (!waiting.current || live) return;
    if (last?.role === "milo") {
      waiting.current = false;
      setAnswer(last.text);
      setState("talk");
      core.voice.speak(spoken(last.text), () => here.current && setState((s) => (s === "talk" ? "idle" : s)));
    } else if (failed) (waiting.current = false), setWhy(failed), setState("idle");
  }, [live, last, failed]);
  const press = () => {
    if (state === "listen") return stop.current?.();
    if (state === "talk") return core.voice.hush(), setState("idle");
    if (state === "think") return id && core.chats.stop(id), (waiting.current = false), setState("idle");
    void listen();
  };
  
  const line = { idle: answer ? "Tap to talk again" : "Tap and say it", listen: "Listening. Tap when you're done", think: "Thinking. Tap to stop", talk: "Tap to stop him" }[state], shown = state === "think" ? live?.words ?? "" : answer, u = shown ? Math.max(24, Math.min(42, tall * 0.08)) : Math.max(38, Math.min(58, tall * 0.13)), drop = Math.max(18, tall * (shown ? 0.05 : 0.08));
  return (
    <View testID="talk" style={{ flex: 1, backgroundColor: C.bg, overflow: "hidden" }}>
      <View style={{ flex: 1 }} onLayout={(e) => setTall(e.nativeEvent.layout.height)}>
        <Sky drop={drop} /><Nebula />
        <ScrollView style={{ flex: 1, marginTop: inset.top + 52, marginBottom: drop + u * 2.55 }} contentContainerStyle={{ flexGrow: 1, justifyContent: "flex-end", paddingHorizontal: 26, gap: 12, paddingBottom: 6 }}>
          {!heard && !shown && !why && <Txt s={29} center>{net.online ? "Talk it through" : "You're offline"}</Txt>}
          {!heard && !shown && !why && <Txt s={16} c={C.text2} center>{net.online ? "Your iPhone turns your voice into words by itself. The sound isn't kept." : "Talking to Milo needs internet."}</Txt>}
          {!!heard && <Txt testID="heard" s={shown ? 16 : 25} lh={shown ? 23 : 32} c={shown ? C.text2 : C.text} center>{heard}</Txt>}
          {!!shown && <View testID="said-answer" style={{ alignSelf: "stretch", padding: 14, borderRadius: 8, backgroundColor: "rgba(12,9,18,0.72)" }}><Rich text={shown} live={state === "think"} /></View>}
          {!!why && <Txt s={16.5} c={C.warn} center accessibilityRole="alert">{why}</Txt>}
        </ScrollView>
        <Milo u={u} mood={!net.online ? "sleep" : state === "listen" ? "listen" : state === "think" ? "work" : state === "talk" ? "talk" : "up"} style={{ position: "absolute", bottom: drop, alignSelf: "center" }} />
      </View>
      <View style={{ alignItems: "center", gap: 12, paddingTop: 6, paddingBottom: Math.max(20, inset.bottom + 8) }}>
        <Press id="talk-go" label={line} disabled={!net.online} onPress={press} style={[{ width: 84, height: 84, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: !net.online ? "#1b1530" : state === "listen" ? C.stop : state === "idle" ? C.go : C.lead }, edge(state === "listen" ? "#ff8a90" : C.hot, 0.35)]}>
          {state === "idle" ? <Icon k="mic" size={34} c={net.online ? "#fff" : C.muted} /> : state === "listen" ? <Icon k="voice" size={34} /> : <View style={{ width: 22, height: 22, backgroundColor: "#fff" }} />}
        </Press>
        <Txt testID="talk-line" s={16} w={5} accessibilityLiveRegion="polite">{line}</Txt>
        {chat ? <Link id="talk-chat" label="See it as a chat" onPress={() => (chatId ? goBack() : router.replace({ pathname: "/chat/[id]", params: { id: chat.id } }))} /> : <View style={{ height: 44 }} />}
      </View>
      <IcBtn id="talk-close" k="x" label="Close" onPress={goBack} style={{ position: "absolute", left: 8, top: inset.top + 4 }} />
    </View>
  );
}
