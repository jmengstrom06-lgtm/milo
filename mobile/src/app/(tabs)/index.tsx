// Home: Milo resting on his line, the message box under him, what he can do, and what is due next. The app opens here every time.
import { useRef, useState } from "react";
import { Keyboard, ScrollView, useWindowDimensions, View } from "react-native";
import { router } from "expo-router";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { runOnJS } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { core } from "@/core";
import { monthLine } from "../../../../src/main/monthLimit";
import { hand, pickFiles } from "@/ui/act";
import Box, { type BoxHandle } from "@/ui/Box";
import { openDrawer } from "@/ui/Drawer";
import { Icon, type IconName } from "@/ui/Icon";
import { Bar, IcBtn, menu, Press, Txt, useGrow } from "@/ui/kit";
import { C, edge, webScale } from "@/ui/look";
import { makeSheet } from "@/ui/Make";
import { Milo, Nebula, Sky, useMood } from "@/ui/Milo";
import { dueSheet } from "@/ui/Due";
import { classOf, hello, isOld, midDue, n, nextDue, shortDue, whenDue } from "@/ui/words";

export default function Home() {
  const inset = useSafeAreaInsets(), who = core.account.use(), net = core.net.use(), month = core.account.useMonth(), due = core.due.use(), classes = core.classes.use(), mac = core.mac.use(), chats = core.chats.use();
  const box = useRef<BoxHandle>(null), [typing, setTyping] = useState(false), [focus, setFocus] = useState(false), [tall, setTall] = useState(400), keys = useKeyboardState((s) => s.isVisible) || focus;
  const mood = useMood({ typing: typing || keys, asleep: !net.online }), { height, width } = useWindowDimensions(), grow = useGrow(), room = height / grow - (net.online && who.state !== "again" && !net.full && (!month || month.level === "ok") ? 0 : 90), next = nextDue(due.items, room < 500 ? 1 : room < 600 ? 2 : 3), old = isOld(due.read), u = Math.max(28, Math.min(50, tall * 0.135)), drop = keys ? 22 : Math.max(30, Math.min(54, tall * 0.13)), air = tall - inset.top - 48 - drop - u * 2.1; // what is left for the words over him
  const head = !net.online ? "You're offline" : hello(who.name);
  // (old dates never sound like a free week)
  const sub = !net.online ? "Your chats, cards, notes and dates still work." : old ? "Your dates may be out of date. See Week." : next.length ? `${next[0].title} is due ${midDue(next[0])}.` : due.read && !due.items.some((d) => !d.done) ? "Nothing due that I know of." : "What are we working on?";
  const fill = (t: string) => box.current?.fill(t), file = () => void pickFiles().then((files) => files.length && hand({ files }));
  const rooms: Record<string, { icon: IconName; items: Parameters<typeof menu>[1] }> = {
    Solve: { icon: "solve", items: [
      { id: "do-snap", icon: "camera", label: "Snap a problem", sub: "Taught, a hint, or worked out", go: () => router.push("/snap") },
      { id: "do-check", icon: "done", label: "Check my work", sub: "A picture or a file, before you turn it in", go: () => (fill("Check my work"), router.push({ pathname: "/snap", params: { add: "1" } })) },
      { id: "do-graph", icon: "bolt", label: "Graph it", sub: "Type an equation", go: () => fill("Graph ") }] },
    Write: { icon: "pen", items: [
      { id: "do-paper", icon: "page", label: "Write a paper", sub: "With real sources", go: () => fill("Write a 3 page paper on ") },
      { id: "do-slides", icon: "slides", label: "Make slides", sub: "With what to say on each", go: () => fill("Make slides on ") },
      { id: "do-doc", icon: "note", label: "Make a document", sub: "Resume, letter, lab report", go: () => fill("Make me a ") },
      { id: "do-sheet", icon: "grid", label: "Make a spreadsheet", sub: "It does the math", go: () => fill("Make a spreadsheet for ") },
      { id: "do-edit", icon: "pen", label: "Edit my paper", sub: "Pick the file", go: () => (fill("Edit my paper"), file()) }] },
    Study: { icon: "study", items: [
      { id: "do-cards", icon: "cards", label: "Flashcards", sub: "On any topic", go: () => makeSheet({ mode: "cards", classes }) },
      { id: "do-practice", icon: "done", label: "Practice problems", sub: "As many as you want", go: () => makeSheet({ mode: "practice", classes }) },
      { id: "do-test", icon: "clock", label: "Practice test", sub: "Your score at the end", go: () => makeSheet({ mode: "test", classes }) },
      { id: "do-teach", icon: "study", label: "Teach me", sub: "Step by step", go: () => makeSheet({ mode: "learn", classes }) }] },
    Research: { icon: "globe", items: [
      { id: "do-sources", icon: "lib", label: "Find sources", sub: "Scholarly ones", go: () => fill("I need 5 scholarly sources on ") },
      { id: "do-look", icon: "globe", label: "Look it up", sub: "Live, with sources", go: () => fill("Research ") },
      { id: "do-ask-file", icon: "file", label: "Ask about a file", sub: "PDF, Word, slides, photos", go: file }] },
  };
  const swipe = Gesture.Pan().activeOffsetX(24).failOffsetY([-14, 14]).onEnd((e) => { if (e.translationX > 60) runOnJS(openDrawer)(); });
  const bar = who.state === "again" ? <Bar id="again" icon="person" tone="warn" text="You were signed out. New chats stay on this phone until you're back in." act="Sign in" go={() => router.push("/signin")} />
    : net.full ? <Bar id="full" icon="box" tone="warn" text="Your account is full. New files stay on this phone." act="Library" go={() => router.push("/library")} />
    : month && month.level !== "ok" ? <Bar id="month" icon="clock" tone={month.level === "paused" ? "bad" : "warn"} text={monthLine(month)} /> : null;
  return (
    <GestureDetector gesture={swipe}>
      <View testID="home" style={{ flex: 1, backgroundColor: C.bg, overflow: "hidden" }}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <View style={{ flex: 1, minHeight: 110 }} onLayout={(e) => setTall(e.nativeEvent.layout.height)}>
            <Sky drop={drop} />
            <Nebula dim={0.72} />
            <Press id="home-sky" accessible={false} onPress={Keyboard.dismiss} down={{}} style={{ flex: 1, paddingTop: inset.top + 48, justifyContent: "center", alignItems: "center", paddingHorizontal: 22, paddingBottom: drop + u * 2.1 }}>
              {air > 32 && (
                <View accessibilityRole="header" style={{ gap: 6 }}>
                  <Txt s={air < 90 * grow ? 23 : tall < 300 ? 26 : 31} w={4} center numberOfLines={air < 90 * grow ? 1 : 2} adjustsFontSizeToFit>{head}</Txt>
                  {!keys && air > 56 * grow && <Txt s={16} c={C.text2} center numberOfLines={air < 110 * grow ? 1 : 3}>{sub}</Txt>}
                </View>)}
            </Press>
            <Milo u={u} mood={mood} style={{ position: "absolute", bottom: drop, alignSelf: "center" }} />
          </View>
          <View style={{ paddingHorizontal: 14, paddingBottom: keys ? 10 : 6, gap: 10 }}>
            {bar}
            <Box ref={box} name="home" hint={net.online ? "Ask Milo anything" : "Asking needs internet"} onTyping={setTyping} onFocus={setFocus} />
            {!keys && (
              <>
                <ScrollView horizontal scrollEnabled={webScale > 1.1} showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, justifyContent: "space-between" }}>
                  {Object.entries(rooms).map(([name, r]) => (
                    <Press key={name} id={`room-${name.toLowerCase()}`} label={name} onPress={() => menu(name, r.items)} style={{ minHeight: 44, minWidth: 62, paddingHorizontal: 8, flexDirection: "row", gap: 7, alignItems: "center", justifyContent: "center" }}>
                      {width / grow > 340 && <Icon k={r.icon} size={18} c={C.lilac} />}<Txt s={15.5} w={5}>{name}</Txt>
                    </Press>))}
                </ScrollView>
                {next.length > 0 && (
                  <View testID="home-due" style={[{ borderRadius: 7, backgroundColor: "rgba(16,12,26,0.92)", marginBottom: 6 }, edge("#30264a")]}>
                    {next.map((d, i) => {
                      const k = classOf(classes, d.classId), hot = i === 0;
                      return (
                        <Press key={d.key} id={`due-${i}`} label={`${d.title}, ${d.course || k?.name || ""}, due ${whenDue(d)}`} onPress={() => dueSheet(d, classes)} down={{ backgroundColor: "#1b1530" }} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 46, paddingHorizontal: 13, paddingVertical: 5, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
                          <View style={{ width: 7, height: 7, backgroundColor: hot ? "#fff" : k?.color ?? C.lilac, transform: [{ rotate: "45deg" }], boxShadow: hot ? "0 0 8px 2px #8f6bff" : undefined }} />
                          <Txt s={15.5} w={hot ? 6 : 4} numberOfLines={1} style={{ flex: 1 }}>{d.title}</Txt>
                          <Txt s={14.5} w={hot ? 6 : 4} c={hot ? "#fff" : C.text2}>{shortDue(d)}</Txt>
                        </Press>);
                    })}
                  </View>)}
              </>)}
          </View>
        </KeyboardAvoidingView>
        <View style={{ position: "absolute", top: inset.top, left: 8, right: 8, flexDirection: "row", alignItems: "center", minHeight: 52 }} pointerEvents="box-none">
          <IcBtn id="menu" k="menu" label={`Chats, ${n(chats.length, "chat")}`} onPress={openDrawer} />
          <View style={{ flex: 1 }} pointerEvents="none" />
          {mac.linked && net.online && <View testID="mac-chip" accessible accessibilityLabel={mac.on ? `${mac.name} is on` : `${mac.name} is asleep`} style={{ flexDirection: "row", alignItems: "center", gap: 7, minHeight: 32, paddingHorizontal: 10, marginRight: 6, borderRadius: 5, backgroundColor: "rgba(11,9,16,0.62)" }}><Icon k="mac" size={18} c={mac.on ? C.good : C.muted} /><Txt s={14} c={C.text}>{mac.on ? "Mac on" : "Mac asleep"}</Txt></View>}
          <IcBtn id="home-snap" k="camera" label="Snap a problem" onPress={() => router.push("/snap")} style={{ backgroundColor: "rgba(11,9,16,0.62)" }} />
        </View>
      </View>
    </GestureDetector>
  );
}
