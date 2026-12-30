// Sign in with an email: it, then the six numbers that come by mail (or a tap on the link in it). The same account as the Mac.
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { core } from "@/core";
import { Btn, Field, Link, say, Txt } from "./kit";
import { C } from "./look";

export default function SignIn({ onIn }: { onIn: () => void }) {
  const who = core.account.use(), net = core.net.use(), [email, setEmail] = useState(who.email), [code, setCode] = useState(""), [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [no, setNo] = useState(""), [wait, setWait] = useState(0), tried = useRef("");
  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const run = async (f: () => ReturnType<typeof core.account.verify>, then: () => void) => { setBusy(true); setNo(""); const r = await f().catch(() => ({ ok: false as const, text: "That didn't go through. Check your internet and try again." })); setBusy(false); if (r.ok) then(); else setNo(r.text); };
  const send = () => run(() => core.account.sendCode(email.trim()), () => (sent && say("Sent again"), setSent(true), setWait(30)));
  const check = (c: string) => { if (tried.current === c) return; tried.current = c; void run(() => core.account.verify(email.trim(), c), onIn).finally(() => (tried.current = "")); };
  return (
    <View style={{ gap: 10 }}>
      {!sent ? (
        <>
          <Field id="email" placeholder="Your email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress" returnKeyType="send" onSubmitEditing={() => email.trim() && void send()} />
          <Btn id="email-go" label={net.online ? "Send me a code" : "Needs internet"} kind="go" wide busy={busy} off={!email.trim() || !net.online} onPress={() => void send()} />
        </>
      ) : (
        <>
          <Txt s={15.5} c={C.text2}>We sent six numbers to <Txt s={15.5} w={6}>{email.trim()}</Txt>. Type them here, or tap the link in that email.</Txt>
          <Field id="code" placeholder="The code" value={code} onChangeText={(t) => { setCode(t); const n = t.replace(/\s/g, ""); if (/^\d{6}$/.test(n)) check(n); }} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" autoFocus style={{ letterSpacing: 3 }} />
          <Btn id="code-go" label="Sign in" kind="go" wide busy={busy} off={code.replace(/\s/g, "").length < 6} onPress={() => check(code.trim())} />
          <View style={{ flexDirection: "row", justifyContent: "center", flexWrap: "wrap", gap: 12 }}>
            {wait ? <View style={{ minHeight: 44, justifyContent: "center" }}><Txt s={15} c={C.muted}>Send it again in {wait}</Txt></View> : <Link id="code-again" label="Send it again" onPress={() => void send()} />}
            <Link id="email-other" label="Use another email" onPress={() => (setSent(false), setCode(""), setNo(""))} />
          </View>
        </>
      )}
      {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert" testID="signin-no">{no}</Txt>}
    </View>
  );
}
