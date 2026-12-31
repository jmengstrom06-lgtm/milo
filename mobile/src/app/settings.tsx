// Settings: who you are, this month's AI, your Mac, reminders, what Milo knows, privacy, and the way out.
import { useState } from "react";
import { Linking, View } from "react-native";
import Constants from "expo-constants";
import { router } from "expo-router";
import { core } from "@/core";
import { monthDay, resetsAt } from "../../../src/main/limitWords";
import { leftLine } from "../../../src/main/monthWords";
import { CONSENT } from "@/ui/act";
import { CONTACT } from "@/ui/about";
import { ask, askText, Bar, Btn, Card, Link, Page, Row, say, Section, Toggle, Txt } from "@/ui/kit";
import { C, edge } from "@/ui/look";
import { remindSheet } from "@/ui/Remind";
import { agoDay, clock, daysTo } from "@/ui/words";

const DemoMark = () => <View testID="demo-mark" style={[{ paddingHorizontal: 10, paddingVertical: 4, marginRight: 8, borderRadius: 4, backgroundColor: C.lead }, edge(C.hot, 0.2)]}><Txt s={13.5} w={6}>Demo</Txt></View>;
export default function Settings() {
  const who = core.account.use(), net = core.net.use(), month = core.account.useMonth(), mac = core.mac.use(), remind = core.due.useRemind(), facts = core.memory.use(), voice = core.memory.useVoice(), yes = core.account.useConsent(), [busy, setBusy] = useState(""), [no, setNo] = useState("");
  const guest = who.state === "guest", demo = core.demo?.use() ?? false;
  const out = async () => {
    if (!no && !(await ask({ id: "out", title: guest ? "Delete everything here?" : "Sign out?", text: guest ? "You're looking around without an email. This deletes what is on this phone and what we keep for you on our servers. It can't be brought back. To keep it, sign in first." : "Your chats stay in your account. They leave this phone, and your Mac is disconnected from it.", yes: guest ? "Delete everything" : "Sign out", bad: true }))) return;
    setBusy("out");
    const leave = () => core.account.signOut().catch(() => ({ ok: false as const, text: "That didn't work. Try again." }));
    let r = await leave();
    // (a guest's first call only warns, and the question above said it all: the second one does it)
    if (!r.ok && guest && !no) r = await leave();
    setBusy("");
    setNo(r.ok ? "" : r.text);
  };
  const sync = async () => { setBusy("sync"); await core.net.syncNow().catch(() => {}); setBusy(""); };
  const month1 = month && { used: `${month.percent}% used`, when: `Starts again ${monthDay(month.resets)}` };
  return (
    <Page id="settings" title="Settings" back right={demo ? <DemoMark /> : undefined}>
      {demo && <Card lead id="demo" style={{ marginTop: 10, gap: 12 }}><Txt s={16}>This is the demo. Maya and everything here are made up, and nothing leaves this phone.</Txt><Btn id="demo-leave" label="Leave the demo" icon="out" busy={busy === "demo"} onPress={() => { setBusy("demo"); void core.demo?.leave().finally(() => setBusy("")); }} style={{ alignSelf: "flex-start" }} /></Card>}
      <Section title="You" id="settings-you">
        <Row id="set-name" first icon="person" title={who.name || "Your name"} sub="What Milo calls you" chevron onPress={() => void askText({ id: "name-change", title: "What should he call you?", value: who.name, hint: "Your name", yes: "Save", max: 30 }).then((t) => t && core.account.setName(t))} />
        {who.state === "in" ? <Row id="set-email" icon="mail" title={who.email} sub="The same account as on your computer" /> : <Row id="set-signin" icon="mail" title={who.state === "again" ? "Sign in again" : "Sign in"} sub={who.state === "again" ? `Your sign-in ended (${who.email})` : "Your chats on your computer and here"} chevron onPress={() => router.push("/signin")} />}
        {!guest && <Row id="set-sync" icon="again" title={!net.online ? "You're offline" : busy === "sync" ? "Getting the newest" : "In step with your computer"} sub={net.synced ? `Last at ${daysTo(net.synced) ? `${agoDay(net.synced)}, ` : ""}${clock(net.synced)}` : "Not yet"} end={net.online ? <Link id="set-sync-now" label="Now" onPress={() => void sync()} /> : undefined} />}
        {net.full && <Bar id="full" icon="box" tone="warn" text="Your account is full. New files stay on this phone." act="Library" go={() => router.push("/library")} />}
      </Section>
      <Section title="This month's AI" id="settings-month">
        {month && month1 ? (
          <View accessible accessibilityLabel={[`${month1.used}. ${month1.when}.`, leftLine(month)].filter(Boolean).join(" ")} style={{ gap: 9, paddingVertical: 10 }}>
            <View style={{ flexDirection: "row" }}><Txt s={16.5} w={5} style={{ flex: 1 }} c={month.level === "paused" ? C.warn : C.text}>{month1.used}</Txt><Txt s={14.5} c={C.text2}>{month1.when}</Txt></View>
            <View style={{ height: 4, backgroundColor: "#251c3a" }}><View style={{ height: 4, width: `${month.percent}%`, backgroundColor: month.level === "ok" ? "#a986ff" : C.warn }} /></View>
            {!!leftLine(month) && <Txt s={14.5} c={C.text2}>{leftLine(month)}</Txt>}
            {month.level !== "ok" && <Txt s={14.5} c={C.text2}>{month.level === "paused" && month.everyday === "on" ? "Quick questions still work. Photos, look-ups and big jobs start again then." : month.level === "paused" && month.everyday === "day" ? `Today's quick questions are used up too. They start again at ${resetsAt()}.` : month.level === "paused" ? "Your chats, cards, notes and dates still work." : month.level === "small" ? "He answers with his quicker brain until then." : "You're close to the end of it."}</Txt>}
          </View>) : <Txt s={15} c={C.text2} style={{ paddingVertical: 8 }}>Shown after your first question this month.</Txt>}
      </Section>
      <Section title="Milo" id="settings-milo">
        <Row id="set-mac" first icon="mac" title="My Mac" sub={!mac.linked ? "Connect it, and he can work on it from here" : `${mac.name}, ${mac.on ? "on" : "asleep"}`} chevron onPress={() => router.push("/mac")} />
        <Row id="set-remind" icon="bell" title="Reminders" sub={remind.on ? `Due dates, ${remind.before < 24 ? `${remind.before} hours` : remind.before === 24 ? "the day" : `${remind.before / 24} days`} before` : remind.study ? "Studying only" : "Off"} chevron onPress={remindSheet} />
        <Row id="set-memory" icon="eye" title="What Milo remembers" sub={facts.length ? `${facts.length} ${facts.length === 1 ? "thing" : "things"} about you` : "Nothing yet"} chevron onPress={() => router.push("/memory")} />
        <Row id="set-voice" icon="pen" title="Write like me" sub={voice.on ? "On" : voice.samples.length ? "Off" : "Show him how you write"} chevron onPress={() => router.push("/writing")} />
      </Section>
      <Section title="Privacy" id="settings-privacy">
        <Row id="set-privacy" first icon="lock" title="What goes where" sub="In plain words" chevron onPress={() => router.push("/privacy")} />
        <Row id="set-consent" icon="globe" title="Send what I ask to the AI service" sub={yes ? "On. Milo can't answer without it" : "Off. Milo can't answer"} end={<Toggle id="consent-switch" label="Send what I ask to the AI service" on={!!yes} onChange={(on) => { if (!on) return core.account.consent(false); void ask({ id: "consent", title: "Turn it on?", text: CONSENT, yes: "Yes, send what I ask", no: "Not now" }).then((y) => { if (y) core.account.consent(true); }); }} />} />
        {!!CONTACT && <Row id="set-contact" icon="mail" title="Write to us" sub={CONTACT} chevron onPress={() => void Linking.openURL(`mailto:${CONTACT}?subject=Aevos%20on%20iPhone`).catch(() => say(CONTACT))} />}
      </Section>
      <View style={{ marginTop: 30, gap: 10 }}>
        {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert">{no}</Txt>}
        <Btn id="set-out" label={guest ? (no ? "Try again" : "Delete everything here") : no ? "Sign out anyway" : "Sign out"} icon={guest ? "trash" : "out"} kind={guest ? "bad" : "quiet"} wide busy={busy === "out"} onPress={() => void out()} />
        {!guest && <Btn id="set-delete" label="Delete my account" kind="bad" wide onPress={() => router.push("/delete")} />}
      </View>
      <Txt s={13.5} c={C.muted} center style={{ paddingTop: 20 }}>{`Aevos ${Constants.expoConfig?.version ?? ""}`}</Txt>
    </Page>
  );
}
