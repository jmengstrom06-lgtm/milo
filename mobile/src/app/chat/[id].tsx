// One chat, the same one that is on the Mac. It stays at the newest words while he answers, unless they scrolled up to read.
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { core, type Msg } from "@/core";
import { outOfAI } from "../../../../src/main/limitWords";
import { chatMenu, clearFail, useFailed } from "@/ui/act";
import Box from "@/ui/Box";
import { Icon } from "@/ui/Icon";
import { Bar, Btn, goBack, IcBtn, Press, Txt, useCalm, useFoot } from "@/ui/kit";
import { C, edge } from "@/ui/look";
import { Milo, useMood } from "@/ui/Milo";
import { spoken } from "@/ui/Rich";
import { Coming, JobCard, MacCard, Message } from "@/ui/Talk";
import { askAbout, classOf, filesByMsg } from "@/ui/words";

/** Older messages are drawn when they are scrolled to, this many at a time. */
const PART = 24;
export default function ChatPage() {
  const { id } = useLocalSearchParams<{ id: string }>(), inset = useSafeAreaInsets(), foot = useFoot(8), chat = core.chats.use().find((c) => c.id === id), live = core.chats.useLive(id), offer = core.chats.useOffer(id), files = core.files.use(id), classes = core.classes.use(), mac = core.mac.use(), jobs = core.mac.useJobs().filter((j) => j.chatId === id), net = core.net.use(), failed = useFailed(id);
  const list = useRef<ComponentRef<typeof ScrollView>>(null), stay = useRef(true), lastY = useRef(0), [away, setAway] = useState(false), [parts, setParts] = useState(1), [typing, setTyping] = useState(false), [noOffer, setNoOffer] = useState(() => core.keep.get(`nooffer:${id}`)), [speaking, setSpeaking] = useState(""), begun = useRef(false);
  const words = useCalm(live?.words ?? "", 90), byMsg = useMemo(() => filesByMsg(chat, files), [chat, files]), mood = useMood({ typing, working: !!live || jobs.some((j) => j.state === "working"), asleep: !net.online });
  const msgs = chat?.messages ?? [], shown = msgs.slice(-PART * parts), end = msgs.at(-1), k = classOf(classes, chat?.classId), lastMilo = [...msgs].reverse().find((m) => m.role === "milo");
  useEffect(() => () => core.voice.hush(), []);
  const toEnd = (soft: boolean) => list.current?.scrollToEnd({ animated: soft });
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset: o, contentSize: s, layoutMeasurement: v } = e.nativeEvent, far = s.height - o.y - v.height;
    // (only their own finger going up lets go of the end: an answer that grows does not)
    if (far < 70) stay.current = true;
    else if (o.y < lastY.current - 3) stay.current = false;
    lastY.current = o.y;
    setAway(far > 260);
    if (o.y < 300 && begun.current && shown.length < msgs.length) setParts((n) => n + 1);
  };
  const speak = (m: Msg) => {
    core.voice.hush();
    if (speaking === m.id) return setSpeaking("");
    setSpeaking(m.id ?? "");
    core.voice.speak(spoken(m.text), () => setSpeaking((s) => (s === m.id ? "" : s)));
  };
  const again = () => (clearFail(id), (stay.current = true), core.chats.again(id));
  const unanswered = !live && end?.role === "user" && !end.id?.startsWith("job-"), offering = offer && noOffer !== offer.text && !live;
  return (
    <View testID="chat" style={{ flex: 1, backgroundColor: C.bg, paddingTop: inset.top }}>
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: 6, borderBottomWidth: 1, borderBottomColor: C.line }}>
        <IcBtn id="back" k="back" label="Back" onPress={goBack} />
        <Press id="chat-title" label={`${chat?.title ?? "New chat"}, rename, move or delete`} disabled={!chat} onPress={() => chat && chatMenu(chat, classes, goBack)} style={{ flex: 1, minHeight: 44, justifyContent: "center", paddingHorizontal: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}><Txt s={17} w={6} tight numberOfLines={1} style={{ flexShrink: 1 }}>{chat?.title ?? "New chat"}</Txt>{chat && <Icon k="down" size={16} c={C.muted} />}</View>
          {k && <Txt s={13.5} c={C.text2} numberOfLines={1}>{k.name}</Txt>}
        </Press>
        <IcBtn id="chat-new" k="pen" label="New chat" onPress={() => router.dismissTo("/")} />
      </View>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView ref={list} testID="chat-scroll" style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 52 }} scrollEventThrottle={48} onScroll={onScroll} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" maintainVisibleContentPosition={away ? { minIndexForVisible: 1 } : undefined}
          onContentSizeChange={() => { if (stay.current) toEnd(false); if (!begun.current) setTimeout(() => (begun.current = true), 400); }} onLayout={() => stay.current && toEnd(false)}>
          {shown.length < msgs.length && <Txt s={14} c={C.muted} center style={{ paddingTop: 16 }}>Earlier messages</Txt>}
          {!chat && !live && <Txt c={C.text2} style={{ paddingTop: 28 }}>This chat isn't here any more. It was deleted, maybe on your computer.</Txt>}
          {shown.map((m) => <Message key={m.id} m={m} files={byMsg.get(m.id ?? "")} chatId={id} last={m === lastMilo && m === end && !live} onAgain={m === lastMilo && m === end && !live ? again : undefined} speaking={!!speaking && speaking === m.id} onSpeak={speak} />)}
          {live && <Coming live={live} words={words} />}
          {unanswered && (
            <View testID="failed" accessibilityRole="alert" style={[{ marginTop: 16, padding: 14, gap: 12, borderRadius: 7, backgroundColor: C.badBg }, edge(C.badLine)]}>
              <Txt s={15.5} c="#ffd9de">{failed ?? (net.online ? "This one didn't get an answer." : "You're offline. Asking needs internet.")}</Txt>
              {!(failed && outOfAI(failed)) && <Btn id="try-again" label="Try again" icon="again" small off={!net.online} onPress={again} style={{ alignSelf: "flex-start" }} />}
            </View>)}
          {offering && <MacCard offer={offer} mac={mac} onNo={() => (core.keep.set(`nooffer:${id}`, offer.text), setNoOffer(offer.text))} />}
          {jobs.slice(0, 3).reverse().map((j) => <JobCard key={j.id} job={j} mac={mac} />)}
        </ScrollView>
        <View style={{ paddingHorizontal: 12, paddingBottom: foot, gap: 8 }}>
          {!net.online && <Bar id="offline" icon="globe" text="You're offline. You can read this. Asking needs internet." />}
          <Box name={id} chatId={id} classId={chat?.classId} stay hint={k ? askAbout(k.name) : "Ask Milo anything"} busy={!!live} onStop={() => core.chats.stop(id)} small onTyping={setTyping} />
          {away ? (
            <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(120)} style={{ position: "absolute", top: -52, alignSelf: "center" }}><Press id="to-end" label="Go to the newest" onPress={() => ((stay.current = true), toEnd(true))} style={[{ width: 44, height: 44, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: "#1b1433" }, edge("#54447e", 0.16)]}><Icon k="toEnd" size={20} /></Press></Animated.View>
          ) : <Milo u={18} dry mood={mood} style={{ position: "absolute", right: 34, top: -39 }} />}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
