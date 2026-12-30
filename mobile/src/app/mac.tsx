// Connect my Mac: once, with the camera or by typing the letters. The code never goes to a server.
import { useRef, useState } from "react";
import { Linking, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { router, useIsFocused } from "expo-router";
import { core } from "@/core";
import { Icon } from "@/ui/Icon";
import { ask, Btn, Card, Field, H2, Link, Page, say, tap, Txt } from "@/ui/kit";
import { C, edge, MONO } from "@/ui/look";
import { agoDay, clock, daysTo } from "@/ui/words";

export default function MacPage() {
  const mac = core.mac.use(), who = core.account.use(), net = core.net.use(), on = useIsFocused(), [allow, askFor] = useCameraPermissions(), [scan, setScan] = useState(false), [type, setType] = useState(false), [code, setCode] = useState(""), [busy, setBusy] = useState(false), [no, setNo] = useState(""), last = useRef("");
  const link = async (c: string) => {
    if (busy || !c.trim() || last.current === c) return;
    last.current = c;
    setBusy(true); setNo("");
    const r = await core.mac.link(c).catch(() => ({ ok: false as const, text: "That didn't go through. Try again." }));
    setBusy(false);
    if (r.ok) tap("good"), setScan(false), setType(false), setCode(""), say("Connected"); else tap("bad"), setNo(r.text);
    setTimeout(() => (last.current = ""), 3000);
  };
  const look = async () => { setNo(""); const p = allow?.granted ? allow : await askFor(); if (p.granted) setScan(true); else if (!p.canAskAgain) { if (await ask({ id: "allow", title: "The camera is off for Aevos", text: "Turn it on in your phone's Settings, or type the letters instead.", yes: "Open Settings", no: "Type them" })) void Linking.openSettings(); else setType(true); } else setType(true); };
  const off = async () => { if (await ask({ id: "unlink", title: `Disconnect ${mac.name}?`, text: "Work that is going on there stops. You can connect it again any time.", yes: "Disconnect", bad: true })) await core.mac.unlink(), say("Disconnected"); };
  const step = (n: number, t: string) => <View style={{ flexDirection: "row", gap: 13 }}><Txt s={16.5} w={6} c={C.lilac}>{n}</Txt><Txt s={16.5} style={{ flex: 1 }}>{t}</Txt></View>;
  if (mac.linked)
    return (
      <Page id="mac" title="My Mac" back>
        <View style={{ gap: 18, paddingTop: 16 }}>
          <Card lead style={{ gap: 6 }}><View style={{ flexDirection: "row", alignItems: "center", gap: 11 }}><Icon k="mac" size={23} c={C.lilac} /><Txt s={18.5} w={6} style={{ flex: 1 }}>{mac.name}</Txt></View><View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: mac.on ? C.good : C.muted }} /><Txt testID="mac-state" s={15.5} c="#ddd3ee">{mac.on ? "On, and ready to work" : `Asleep${mac.seen ? `. Last seen ${daysTo(mac.seen) ? agoDay(mac.seen) : `at ${clock(mac.seen)}`}` : ""}`}</Txt></View></Card>
          <View style={{ gap: 8 }}><H2>What it can do from here</H2><Txt s={16} lh={24} c={C.text2}>Ask for something like “Do my stats homework 4”. You see the exact words, and he starts only when you tap Start on my Mac. He works in your own browser, asks you here when he needs your word, and stops when you say so. You turn it in yourself.</Txt></View>
          {!mac.on && <Txt s={15.5} c={C.text2}>Something you start now waits, and begins when your Mac wakes. After 12 hours it is dropped.</Txt>}
          <Btn id="mac-off" label="Disconnect" kind="bad" wide onPress={() => void off()} />
        </View>
      </Page>);
  if (who.state !== "in") return <Page id="mac" title="Connect my Mac" back><View style={{ gap: 14, paddingTop: 16 }}><Txt s={16.5} lh={25} c={C.text2}>Your phone and your Mac need the same account first.</Txt><Btn id="mac-signin" label="Sign in" kind="go" wide onPress={() => router.push("/signin")} /></View></Page>;
  return (
    <Page id="mac" title="Connect my Mac" back>
      <View style={{ gap: 18, paddingTop: 16 }}>
        <View style={{ gap: 11 }}>{step(1, "Open Aevos on your Mac.")}{step(2, "Go to Settings, Your iPhone, and press Connect.")}{step(3, "Point this phone at the code you see there.")}</View>
        {scan && on && <View style={[{ height: 280, borderRadius: 8, overflow: "hidden", backgroundColor: "#050308" }, edge(C.hot)]}><CameraView testID="mac-camera" style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={busy ? undefined : (e) => void link(e.data)} onMountError={() => (setScan(false), setType(true))} /></View>}
        {type && <Field id="mac-code" placeholder="The letters under the code" value={code} onChangeText={(t) => setCode(t.toUpperCase())} autoCapitalize="characters" autoCorrect={false} multiline style={{ fontFamily: MONO, minHeight: 84 }} />}
        {!!no && <Txt s={15} c={C.warn} accessibilityRole="alert">{no}</Txt>}
        {!net.online ? <Txt s={15.5} c={C.warn}>You're offline. Connecting needs internet on both.</Txt> : type ? <Btn id="mac-link" label={busy ? "Connecting" : "Connect"} kind="go" wide busy={busy} off={code.trim().length < 20} onPress={() => void link(code)} /> : !scan && <Btn id="mac-scan" label="Use the camera" icon="camera" kind="go" wide onPress={() => void look()} />}
        {!type && <Link id="mac-type" label="Type the letters instead" onPress={() => (setScan(false), setType(true))} style={{ alignSelf: "center" }} />}
        {type && <Link id="mac-scan" label="Use the camera instead" onPress={() => (setType(false), void look())} style={{ alignSelf: "center" }} />}
        <Txt s={14} c={C.muted}>The code works for 5 minutes and for one phone. It stays on your Mac and this phone, never on a server.</Txt>
      </View>
    </Page>
  );
}
