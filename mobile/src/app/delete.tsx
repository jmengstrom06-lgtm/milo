// Delete my account: what goes, typed on purpose, and only told as done when it is.
import { useState } from "react";
import { View } from "react-native";
import { core } from "@/core";
import { Btn, Card, Field, goBack, Page, Txt } from "@/ui/kit";
import { C } from "@/ui/look";

const WORDS = "delete my account";
export default function Delete() {
  const who = core.account.use(), net = core.net.use(), [t, setT] = useState(""), [busy, setBusy] = useState(false), [no, setNo] = useState("");
  const go = async () => { setBusy(true); setNo(""); const r = await core.account.remove().catch(() => ({ ok: false as const, text: "That didn't go through. Nothing on this phone changed. Try again." })); setBusy(false); if (!r.ok) setNo(r.text); };
  return (
    <Page id="delete" title="Delete my account" back>
      <View style={{ gap: 16, paddingTop: 14 }}>
        <Txt s={16.5} lh={25}>This deletes everything in {who.email || "your account"}: chats, files, classes, study sets, homework, notes and dates, on our servers and on this phone.</Txt>
        <Txt s={16} lh={24} c={C.text2}>What is saved on your Mac stays there until you delete it there.</Txt>
        <Card><Txt s={16} c={C.warn}>It can't be undone, and we can't bring it back for you.</Txt></Card>
        <Txt s={16} c={C.text2}>To go on, type <Txt s={16} w={6}>{WORDS}</Txt>.</Txt>
        <Field id="delete-words" placeholder={WORDS} value={t} onChangeText={setT} autoCapitalize="none" autoCorrect={false} editable={!busy} />
        {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert">{no}</Txt>}
        <Btn id="delete-go" label={busy ? "Deleting" : net.online ? "Delete everything" : "Needs internet"} kind="stop" wide busy={busy} off={t.trim().toLowerCase() !== WORDS || !net.online} onPress={() => void go()} />
        <Btn id="delete-no" label="Keep my account" wide off={busy} onPress={goBack} />
      </View>
    </Page>
  );
}
