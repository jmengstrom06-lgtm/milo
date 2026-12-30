// The pieces of a chat: what they said, what he said, the things he made, and the work on their Mac.
import { memo, useEffect, useState } from "react";
import { AccessibilityInfo, Platform, View } from "react-native";
import { router } from "expo-router";
import { core, type FileRow, type JobNow, type Live, type MacState, type Msg, type Offer, type Step } from "@/core";
import { whatOf } from "../../../src/renderer/home/base/madeList";
import { APP, copy, openMade, shareWords } from "./act";
import { Icon } from "./Icon";
import { askText, Btn, Dots, IcBtn, menu, Press, say, Txt, x } from "./kit";
import { C, edge } from "./look";
import Rich from "./Rich";
import { agoDay, clock, fileIcon, n } from "./words";

export const openFile = (f: FileRow) => {
  if (f.state === "away") return say("This one is on your computer. It comes here when Aevos is open there.");
  if (f.state === "going") return say("It's on its way.");
  router.push({ pathname: "/file/[id]", params: { id: f.id, title: f.title, kind: f.kind } });
};
const STATE = { here: "", away: "On your computer", going: "On its way", words: "Words only" };
export const FileChip = ({ f, onDrop }: { f: FileRow; onDrop?: () => void }) => (
  <Press id={`file-${f.id}`} label={`${f.title}${STATE[f.state] ? `, ${STATE[f.state]}` : ""}`} onPress={() => openFile(f)} onLongPress={onDrop && (() => menu(f.title, [{ id: "file-open", icon: "eye", label: "Open", go: () => openFile(f) }, { id: "file-off", icon: "trash", label: "Take it out of this chat", bad: true, go: onDrop }]))}
    style={[{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 46, maxWidth: 270, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 6, backgroundColor: C.panel }, edge(C.rim)]}>
    <Icon k={fileIcon(f)} size={19} c={C.lilac} />
    <View style={{ flexShrink: 1 }}><Txt s={15} w={5} numberOfLines={1}>{f.title}</Txt>{!!STATE[f.state] && <Txt s={13} c={C.text2}>{STATE[f.state]}</Txt>}</View>
  </Press>
);

type Acts = { onAgain?: () => void; chatId: string; speaking: boolean; onSpeak: (m: Msg) => void };
const report = async (chatId: string, m: Msg) => {
  const why = await askText({ id: "wrong", title: "What did he get wrong?", text: "Your question, this answer and your note go to the people who make Aevos, so they can fix it.", hint: "The answer should be 12", yes: "Send it", multi: true, max: 300 });
  if (!why) return;
  const r = await core.chats.wrong(chatId, m.id ?? "", why);
  say(r.ok ? "Sent. Thank you." : r.text);
};
const acts = (m: Msg, a: Acts) =>
  menu(m.role === "user" ? "Your message" : "This answer", [
    { id: "msg-copy", icon: "copy", label: "Copy", go: () => copy(m.text) },
    { id: "msg-share", icon: "share", label: "Share", go: () => shareWords(m.text) },
    m.role !== "user" && { id: "msg-speak", icon: "speak", label: a.speaking ? "Stop reading" : "Read it out loud", go: () => a.onSpeak(m) },
    m.role !== "user" && a.onAgain && { id: "msg-again", icon: "again", label: "Answer again", go: a.onAgain },
    m.role !== "user" && { id: "msg-wrong", icon: "flag", label: "Report a wrong answer", go: () => void report(a.chatId, m) },
  ], agoDay(m.at) === clock(m.at) ? `Today, ${clock(m.at)}` : `${agoDay(m.at)}, ${clock(m.at)}`);
/** With VoiceOver on, every answer has its button: a long press is hard to find there. Without it, older answers stay quiet. */
function useReader() {
  const [on, set] = useState(false);
  useEffect(() => {
    if (Platform.OS === "web") return; // (a browser can't say)
    void AccessibilityInfo.isScreenReaderEnabled().then(set, () => {});
    const l = AccessibilityInfo.addEventListener("screenReaderChanged", set);
    return () => l.remove();
  }, []);
  return on;
}
export const Message = memo(function Message({ m, files, last, ...a }: { m: Msg; files?: FileRow[]; last?: boolean } & Acts) {
  const hold = () => acts(m, a), reader = useReader(), more = [{ name: "more", label: "Copy, share and more" }];
  if (m.role === "user")
    return (
      <View testID="msg-user" style={{ alignItems: "flex-end", gap: 8, marginTop: 22, paddingLeft: 40 }}>
        {files?.map((f) => <FileChip key={f.id} f={f} onDrop={() => core.files.drop(a.chatId, f.id)} />)}
        {!!m.text && <Press id={`msg-${m.id}`} label={`You: ${m.text}`} accessibilityRole="text" accessibilityActions={more} onAccessibilityAction={hold} onLongPress={hold} down={{}} style={[{ borderRadius: 8, paddingHorizontal: 15, paddingVertical: 10, backgroundColor: "#251a47" }, edge("#4a3a78")]}><Txt s={16.5} lh={24}>{m.text}</Txt></Press>}
      </View>
    );
  if (m.role === "work")
    return <Press id={`msg-${m.id}`} label={m.text} accessibilityRole="text" onLongPress={hold} down={{}} style={{ flexDirection: "row", gap: 10, marginTop: 18, alignItems: "flex-start" }}><View style={{ paddingTop: 2 }}><Icon k="mac" size={18} c={C.lilac} /></View><Txt s={15} c={C.text2} style={{ flex: 1 }}>{m.text}</Txt></Press>;
  return (
    <View testID="msg-milo" style={{ marginTop: 18 }}>
      <Press id={`msg-${m.id}`} accessible={false} onLongPress={hold} down={{}}><Rich text={m.text} /></Press>
      {m.made && <MadeCard made={m.made} />}
      {(last || a.speaking || reader) && (
        <View style={{ flexDirection: "row", marginLeft: -11, marginTop: 2, minHeight: 44 }}>
          {last && <IcBtn id="answer-copy" k="copy" size={19} c={C.muted} label="Copy this answer" onPress={() => copy(m.text)} />}
          {(last || a.speaking) && <IcBtn id="answer-speak" k={a.speaking ? "x" : "speak"} size={19} c={a.speaking ? C.lilac : C.muted} label={a.speaking ? "Stop reading" : "Read it out loud"} onPress={() => a.onSpeak(m)} />}
          {last && a.onAgain && <IcBtn id="answer-again" k="again" size={19} c={C.muted} label="Answer again" onPress={a.onAgain} />}
          <IcBtn id={last ? "answer-more" : `more-${m.id}`} k="dots" size={19} c={C.muted} label="Copy, share, report and more" onPress={hold} />
        </View>)}
    </View>
  );
}, (a, b) => a.m === b.m && a.last === b.last && a.speaking === b.speaking && a.files === b.files && !a.onAgain === !b.onAgain);

/** Something he made, in the chat it was asked in. */
export function MadeCard({ made }: { made: NonNullable<Msg["made"]> }) {
  const items = core.library.use(), notes = core.notes.use(), it = items.find((i) => i.id === made.id), note = notes.find((v) => v.id === made.id), here = made.app === "note" ? !!note : !!it, a = APP[made.app];
  const what = !here ? "It was deleted, or it's still on its way from your computer." : it ? whatOf(it.app, it.data) : "Note";
  return (
    <Press id={`made-${made.id}`} label={`${made.title}, ${what}`} disabled={!here} onPress={() => openMade(made.app, made.id)} down={{ backgroundColor: "#1b1530" }} style={[{ flexDirection: "row", alignItems: "center", gap: 13, minHeight: 66, marginTop: 12, paddingHorizontal: 13, paddingVertical: 9, borderRadius: 7, backgroundColor: C.panel }, edge(here ? "#6f4fd0" : C.line2, here ? 0.16 : 0.05)]}>
      <View style={x.tile}><Icon k={a.icon} size={19} c={C.lilac} /></View>
      <View style={{ flex: 1 }}><Txt s={16} w={6} numberOfLines={2}>{made.title}</Txt><Txt s={14} c={C.text2}>{what}</Txt></View>
      {here && <Icon k="next" size={16} c={C.muted} />}
    </Press>
  );
}

export const Steps = ({ list }: { list: Step[] }) => (
  <View style={{ gap: 9 }}>
    {list.map((s, i) => (
      <View key={i} accessible accessibilityLabel={`${s.text}, ${s.state === "done" ? "done" : s.state === "failed" ? "didn't work" : "now"}`} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
        <View style={{ width: 20, minHeight: 21, alignItems: "center", justifyContent: "center" }}>{s.state === "doing" ? <View style={{ width: 8, height: 8, backgroundColor: "#fff", transform: [{ rotate: "45deg" }], boxShadow: "0 0 8px 2px #8f6bff" }} /> : <Icon k={s.state === "done" ? "check" : "x"} size={16} c={s.state === "done" ? C.good : C.warn} />}</View>
        <Txt s={15.5} w={s.state === "doing" ? 5 : 4} c={s.state === "doing" ? C.text : C.text2} style={{ flex: 1 }}>{s.text}</Txt>
      </View>
    ))}
  </View>
);
/** His answer as it comes. */
export const Coming = ({ live, words }: { live: Live; words: string }) => (
  <View testID="live" style={{ marginTop: 18, gap: 14, paddingBottom: 12 }}>
    {live.steps.length > 0 && <Steps list={live.steps} />}
    {words.trim() ? <Rich text={words} live /> : !live.steps.length ? <View style={{ minHeight: 26, justifyContent: "center" }} accessible accessibilityLabel="Milo is thinking"><Dots /></View> : null}
  </View>
);

const asleep = "Your Mac is asleep. He starts when it wakes.";
/** He offers to do it on their Mac. Nothing starts but by this button, and it says exactly what will be asked. */
export function MacCard({ offer, mac, onNo }: { offer: Offer; mac: MacState; onNo: () => void }) {
  const [busy, set] = useState(false), [no, setNo] = useState("");
  const start = async () => { set(true); setNo(""); const r = await core.mac.start(offer).catch(() => ({ ok: false as const, text: "That didn't reach your Mac. Try again." })); set(false); if (!r.ok) setNo(r.text); };
  return (
    <View testID="mac-card" style={[{ marginTop: 14, padding: 16, gap: 13, borderRadius: 8, backgroundColor: "#1b1238" }, edge("#6f4fd0", 0.24)]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><Icon k="mac" size={21} c={C.lilac} /><Txt s={17} w={6} style={{ flex: 1 }}>Do it on my Mac</Txt></View>
      <View style={{ paddingLeft: 13, borderLeftWidth: 2, borderLeftColor: "#8f6bff" }}><Txt s={16.5} lh={24} testID="mac-words">{offer.text}</Txt></View>
      {!!offer.files && <View testID="mac-files" style={{ flexDirection: "row", gap: 9, alignItems: "center" }}><Icon k="file" size={18} c={C.lilac} /><Txt s={15} style={{ flex: 1 }}>{`With ${n(offer.files, "file")} from this chat`}</Txt></View>}
      {!mac.linked ? <Txt s={15} c={C.text2}>Your Mac isn't connected to this phone yet. It takes a minute, once.</Txt> : !mac.on ? <Txt s={15} c={C.warn} testID="mac-asleep">{asleep}</Txt> : <Txt s={15} c={C.text2}>He works in your own browser on {mac.name}. You check it, and you turn it in.</Txt>}
      {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert">{no}</Txt>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {mac.linked ? <Btn id="mac-start" label="Start on my Mac" kind="go" busy={busy} onPress={() => void start()} style={{ flexGrow: 1 }} /> : <Btn id="mac-connect" label="Connect my Mac" kind="go" onPress={() => router.push("/mac")} style={{ flexGrow: 1 }} />}
        <Btn id="mac-no" label="Not now" onPress={onNo} />
      </View>
    </View>
  );
}
const SAYS: Record<JobNow["state"], string> = { waiting: "Waiting for your Mac", got: "Your Mac has it", working: "Working on your Mac", asks: "He needs your word", done: "Done on your Mac", stopped: "Stopped", failed: "That didn't work", refused: "Your Mac didn't take it", late: "It waited too long" };
const over = (j: JobNow) => ["done", "stopped", "failed", "refused", "late"].includes(j.state);
/** The work on their Mac, as the Mac itself last told it. */
export function JobCard({ job, mac }: { job: JobNow; mac: MacState }) {
  const [busy, set] = useState(""), end = over(job), good = job.state === "done", off = !!job.stopping && !end, q = job.question;
  const run = async (what: string, f: () => ReturnType<typeof core.mac.stop>) => { set(what); const r = await f().catch(() => ({ ok: false as const, text: "That didn't reach your Mac. Try again." })); set(""); if (!r.ok) say(r.text); };
  const type = async () => { const t = q && (await askText({ id: "job-type", title: q.text, hint: "Your answer", yes: "Send it", multi: true, max: 1000 })); if (q && t) void run("type", () => core.mac.answer(job.id, q.id, t)); };
  return (
    <View testID="job" accessibilityLiveRegion="polite" style={[{ marginTop: 16, borderRadius: 8, backgroundColor: C.panel }, edge(job.state === "asks" ? C.hot : good ? "#3f6b56" : "#54447e", 0.12)]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 11, minHeight: 52, paddingLeft: 15, paddingRight: 6, borderTopLeftRadius: 8, borderTopRightRadius: 8, backgroundColor: job.state === "asks" ? C.lead : "#161025" }}>
        <Icon k={good ? "check" : "mac"} size={20} c={good ? C.good : C.lilac} />
        <Txt s={16} w={6} testID="job-state" style={{ flex: 1 }}>{off || (job.stopping && job.state === "stopped") ? "Stopping" : SAYS[job.state]}</Txt>
        {!end && !off && <Press id="job-stop" label="Stop the work on your Mac" disabled={busy === "stop"} onPress={() => void run("stop", () => core.mac.stop(job.id))} style={{ minHeight: 44, minWidth: 64, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 }}><Txt s={15.5} w={6} c={C.bad}>{busy === "stop" ? "Stopping" : "Stop"}</Txt></Press>}
      </View>
      <View style={{ padding: 15, gap: 13 }}>
        <Txt s={15} c={C.text2} numberOfLines={4}>{job.text}</Txt>
        {!!job.stopping && !!job.line && job.line !== "Stopping..." && <Txt s={15.5} testID="job-stopping">{job.line}</Txt>}
        {!end && !off && (!mac.on ? <Txt s={15} c={C.warn} testID="job-asleep">{job.state === "waiting" ? asleep : "Your Mac went quiet. This is the last I heard from it."}</Txt> : !!job.line && !job.steps.length && !job.answered && <Txt s={15} testID="job-line">{job.line}</Txt>)}
        {job.steps.length > 0 && <Steps list={job.steps.slice(-6)} />}
        {!end && !off && job.answered && <Txt s={15.5} testID="job-answered">{job.line || "Your answer is on its way to your Mac."}</Txt>}
        {q && !end && !off && !job.answered && (
          <View style={{ gap: 10, paddingTop: 2 }}>
            <Txt s={16.5} w={5} testID="job-question">{q.text}</Txt>
            {q.choices.map((c, i) => <Btn key={c} id={`job-choice-${i}`} label={c} kind={i ? "quiet" : "go"} wide busy={busy === c} off={!!busy} onPress={() => void run(c, () => core.mac.answer(job.id, q.id, c))} />)}
            <Btn id="job-answer" label={q.choices.length ? "Say something else" : "Answer"} kind={q.choices.length ? "quiet" : "go"} wide off={!!busy} onPress={() => void type()} />
          </View>)}
        {!!job.end && !(job.stopping && job.line) && <Txt s={15.5} testID="job-end">{job.end}</Txt>}
      </View>
    </View>
  );
}
