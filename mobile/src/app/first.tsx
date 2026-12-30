// The first open: hello and a name, three promises, the AI service and a clear yes, sign in or look around, classes if there are none.
import { useEffect, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { core } from "@/core";
import { classNames, tidyName } from "../../../src/renderer/home/base/firstLogic";
import { Icon, type IconName } from "@/ui/Icon";
import { Btn, Field, IcBtn, Link, Press, Tick, Txt, useGrow } from "@/ui/kit";
import { C, edge } from "@/ui/look";
import { Milo, Nebula, Sky } from "@/ui/Milo";
import SignIn from "@/ui/SignIn";

type Step = "hello" | "safe" | "ai" | "signin" | "classes";
/** True for the phone: what keeps each one is in the code (Box.tsx, act.tsx, the Mac's own guard for school pages). */
const PROMISES: { icon: IconName; text: string }[] = [{ icon: "eye", text: "I only see what you send me." }, { icon: "mic", text: "My mic is on only while you see it is." }, { icon: "check", text: "I never turn in your work. You do." }];

function Scene({ head, sub, children, under, glad, back }: { head: string; sub?: string; children: ReactNode; under?: ReactNode; glad?: boolean; back?: () => void }) {
  const inset = useSafeAreaInsets(), [tall, set] = useState(420), keys = useKeyboardState((s) => s.isVisible), drop = keys ? 20 : Math.max(26, tall * 0.12), u = Math.max(24, Math.min(50, tall * 0.125)), grow = useGrow(), air = tall - inset.top - (back ? 44 : 24) - drop - u * 2.15;
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, overflow: "hidden" }}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={{ flex: 1, flexShrink: 0, minHeight: keys ? 104 : 150 }} onLayout={(e) => set(e.nativeEvent.layout.height)}>
          <Sky drop={drop} /><Nebula />
          <View accessibilityRole="header" style={{ flex: 1, justifyContent: "center", gap: 8, paddingTop: inset.top + (back ? 44 : 24), paddingHorizontal: 26, paddingBottom: drop + u * 2.15 }}>
            {air > 28 && <Txt s={air < 90 * grow ? 23 : tall < 320 ? 26 : 33} center numberOfLines={air < 60 * grow ? 1 : 3} adjustsFontSizeToFit>{head}</Txt>}
            {!!sub && air > 84 * grow && <Txt s={16.5} c={C.text2} center>{sub}</Txt>}
          </View>
          <Milo u={u} mood={glad ? "done" : keys ? "look" : "up"} style={{ position: "absolute", bottom: drop, alignSelf: "center" }} />
        </View>
        <ScrollView bounces={false} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 2, paddingBottom: keys ? 12 : Math.max(14, inset.bottom + 4), gap: 10 }}>{children}{under}</ScrollView>
      </KeyboardAvoidingView>
      {back && <IcBtn id="back" k="back" label="Back" onPress={back} style={{ position: "absolute", left: 8, top: inset.top + 4 }} />}
    </View>
  );
}
export default function First() {
  const who = core.account.use(), had = core.classes.use(), yes = core.account.useConsent();
  const [step, go] = useState<Step>("hello"), [name, setName] = useState(who.name), [one, setOne] = useState(""), [no, setNo] = useState("");
  const home = () => router.replace("/");
  const inside = () => (had.length ? home() : go("classes"));
  // the link in the email was tapped: they are in, wherever this page stood
  useEffect(() => { if (step === "signin" && who.state === "in") inside(); }, [who.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const look = async () => { const r = await core.account.guest(); if (r.ok) inside(); else setNo(r.text); };
  const save = () => { const n = tidyName(name); if (n) core.account.setName(n), go("safe"); };
  const add = () => { for (const n of classNames(one)) { const r = core.classes.add(n); if (!r.ok) return setNo(r.text); } setNo(""); setOne(""); };

  if (step === "hello")
    return (
      <Scene head="Welcome to Aevos" sub={"I'm Milo. I help you learn it,\nwrite it and keep up."} under={<Link id="been" label="I use Aevos on my computer" onPress={() => go("safe")} style={{ alignSelf: "center" }} />}>
        <Field id="name" placeholder="What should I call you?" value={name} onChangeText={setName} maxLength={30} autoComplete="given-name" textContentType="givenName" autoCapitalize="words" autoCorrect={false} returnKeyType="done" onSubmitEditing={save} />
        <Btn id="name-go" label="That's me" kind="go" wide off={!name.trim()} onPress={save} />
      </Scene>);
  if (step === "safe")
    return (
      <Scene head={who.name ? `This is your space, ${who.name}` : "This is your space"} sub="Three promises before we start." back={() => go("hello")}>
        <View style={[{ borderRadius: 8, paddingHorizontal: 16, paddingVertical: 6, backgroundColor: "#110d1c" }, edge(C.line2, 0.1)]}>
          {PROMISES.map((p, i) => <View key={p.text} accessible style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 50, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}><Icon k={p.icon} size={20} c={C.lilac} /><Txt s={16.5} style={{ flex: 1 }}>{p.text}</Txt></View>)}
        </View>
        <Btn id="safe-go" label="Sounds good" kind="go" wide onPress={() => go("ai")} />
      </Scene>);
  if (step === "ai")
    return (
      <Scene head="How I answer" back={() => go("safe")}>
        <View style={[{ borderRadius: 8, padding: 16, gap: 10, backgroundColor: "#110d1c" }, edge(C.line2, 0.1)]}>
          <Txt s={16.5} lh={25}>My answers are written by Claude, an AI service made by Anthropic. It gets what you ask, your files, and what the answer needs from your chats, notes, classes and what I remember about you.</Txt>
          <Txt s={15.5} lh={23} c={C.text2}>It isn't used to train AI. Nothing goes there before you say yes.</Txt>
          <Link id="ai-more" label="Read the whole privacy page" s={15} onPress={() => router.push("/privacy")} style={{ paddingHorizontal: 0, alignSelf: "flex-start" }} />
        </View>
        <Btn id="ai-yes" label="Yes, that's fine" kind="go" wide onPress={() => (core.account.consent(true), go("signin"))} />
        <Btn id="ai-no" label="Not now" wide onPress={() => (core.account.consent(false), go("signin"))} />
      </Scene>);
  if (step === "signin")
    return (
      <Scene head="Your chats, on both" sub="Use the email you use on your computer and your chats are here." back={() => go("ai")}>
        <SignIn onIn={inside} />
        {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert">{no}</Txt>}
        <Link id="look-around" label="Look around first" onPress={() => void look()} style={{ alignSelf: "center" }} />
        {!yes && <Txt s={14} c={C.muted} center>You can say yes to the AI service later, when you ask something.</Txt>}
      </Scene>);
  return (
    <Scene head="What are you taking?" sub="Each class keeps its own chats, files and due dates." glad={had.length > 0}>
      {had.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {had.map((k) => (
            <View key={k.id} style={[{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 10, borderRadius: 5, backgroundColor: "#171127" }, edge(C.line2)]}>
              <Tick c={k.color} /><Txt s={15} w={5} numberOfLines={1} style={{ maxWidth: 200 }}>{k.name}</Txt>
              <Press id={`first-class-off-${k.id}`} label={`Take ${k.name} off`} onPress={() => core.classes.remove(k.id)} style={{ width: 40, height: 44, alignItems: "center", justifyContent: "center" }}><Icon k="x" size={14} c={C.text2} /></Press>
            </View>))}
        </View>)}
      <Field id="class-name" placeholder={had.length ? "Another one" : "Statistics, US History"} value={one} onChangeText={setOne} maxLength={200} autoCapitalize="words" returnKeyType="done" onSubmitEditing={add} blurOnSubmit={false} end={one.trim() ? <Link id="class-add" label="Add" onPress={add} /> : undefined} />
      {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert">{no}</Txt>}
      <Btn id="classes-go" label={had.length || one.trim() ? "That's all of them" : "Skip this"} kind={had.length || one.trim() ? "go" : "quiet"} wide onPress={() => (one.trim() && add(), home())} />
    </Scene>);
}
