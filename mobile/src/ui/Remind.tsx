// Reminders: off until they turn them on, and the phone's own question comes only then.
import { useState } from "react";
import { View } from "react-native";
import { core } from "@/core";
import { Pick, sheet, Toggle, Txt, x } from "./kit";
import { C } from "./look";

export const remindSheet = () => sheet("Reminders", () => <Remind />);
function Remind() {
  const r = core.due.useRemind(), [busy, set] = useState(false), [no, setNo] = useState("");
  const put = async (v: Partial<typeof r>) => { set(true); setNo(""); const a = await core.due.setRemind({ ...r, ...v }).catch(() => ({ ok: false as const, text: "That didn't work. Try again." })); set(false); if (!a.ok) setNo(a.text); };
  return (
    <View style={{ gap: 12 }}>
      <View style={x.item}><View style={{ flex: 1 }}><Txt s={16.5} w={5}>Before something is due</Txt><Txt s={14} c={C.text2}>Your phone asks you first if that's fine.</Txt></View><Toggle id="remind-on" label="Remind me before something is due" on={r.on} off={busy} onChange={(on) => void put({ on })} /></View>
      {r.on && <Pick id="remind-before" list={[{ k: 3, label: "3 hours before" }, { k: 24, label: "The day before" }, { k: 48, label: "2 days before" }]} on={r.before} onPick={(before) => void put({ before })} />}
      {r.on && <View style={x.item}><View style={{ flex: 1 }}><Txt s={16.5} w={5}>Say what it is</Txt><Txt s={14} c={C.text2}>Off: “Something is due tomorrow”. On: the name and the class, on your lock screen too.</Txt></View><Toggle id="remind-names" label="Say what is due" on={!!r.names} off={busy} onChange={(names) => void put({ names })} /></View>}
      <View style={[x.item, { borderTopWidth: 1, borderTopColor: C.line }]}><View style={{ flex: 1 }}><Txt s={16.5} w={5}>When there's something to go over</Txt><Txt s={14} c={C.text2}>Once a day at most.</Txt></View><Toggle id="remind-study" label="Remind me to study" on={r.study} off={busy} onChange={(study) => void put({ study })} /></View>
      {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert">{no}</Txt>}
    </View>
  );
}
