// The chats, from the top left of Home, as in ChatGPT and Claude: search, new chat, Library, every chat, and who you are.
import { useEffect, useState, useSyncExternalStore } from "react";
import { Keyboard, Pressable, SectionList, StyleSheet, useWindowDimensions, View } from "react-native";
import { router } from "expo-router";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { Easing, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { core, type Chat } from "@/core";
import { chatMenu, removeChat, renameChat } from "./act";
import { Icon, Mark } from "./Icon";
import { Bar, Field, IcBtn, Press, Txt, x } from "./kit";
import { C, edge } from "./look";
import { agoDay, byDay, classOf } from "./words";

let up = false;
const hears = new Set<() => void>();
const put = (v: boolean) => ((up = v), hears.forEach((f) => f()));
export const openDrawer = () => (Keyboard.dismiss(), put(true));
export const shutDrawer = () => put(false);

/** The words that were found, brighter. */
function Found({ t, q }: { t: string; q: string }) {
  const i = q ? t.toLowerCase().indexOf(q.toLowerCase()) : -1;
  return i < 0 ? t : <>{t.slice(0, i)}<Txt s={14} c="#fff" style={{ backgroundColor: "#5a3bb8" }}>{t.slice(i, i + q.length)}</Txt>{t.slice(i + q.length)}</>;
}
export default function Drawer() {
  const on = useSyncExternalStore((f) => (hears.add(f), () => void hears.delete(f)), () => up, () => false), [here, setHere] = useState(false), { width } = useWindowDimensions(), w = Math.min(350, width * 0.87), at = useSharedValue(0), calm = useReducedMotion();
  useEffect(() => {
    if (on) setHere(true);
    at.value = withTiming(on ? 1 : 0, { duration: calm ? 0 : on ? 240 : 190, easing: Easing.out(Easing.cubic) }, (done) => { if (done && !on) runOnJS(setHere)(false); });
  }, [on, at, calm]);
  const pan = Gesture.Pan().activeOffsetX([-14, 999]).failOffsetY([-16, 16]).onUpdate((e) => { at.value = Math.max(0, Math.min(1, 1 + e.translationX / w)); }).onEnd((e) => { if (e.translationX < -w * 0.3 || e.velocityX < -500) runOnJS(put)(false); else at.value = withTiming(1, { duration: 140 }); });
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: (at.value - 1) * w }] })), dim = useAnimatedStyle(() => ({ opacity: at.value }));
  if (!on && !here) return null;
  return (
    <GestureDetector gesture={pan}>
      <View style={[StyleSheet.absoluteFill, { zIndex: 40 }]} accessibilityViewIsModal>
        <Animated.View style={[StyleSheet.absoluteFill, dim]}><Pressable testID="drawer-close" accessibilityRole="button" accessibilityLabel="Close chats" onPress={shutDrawer} style={{ flex: 1, backgroundColor: "rgba(5,3,9,0.7)" }} /></Animated.View>
        <Animated.View testID="drawer" style={[{ position: "absolute", top: 0, bottom: 0, left: 0, width: w, backgroundColor: C.side, borderRightWidth: 1, borderRightColor: "#2c2340" }, slide]}><Inside /></Animated.View>
      </View>
    </GestureDetector>
  );
}
function Inside() {
  const inset = useSafeAreaInsets(), chats = core.chats.use(), classes = core.classes.use(), who = core.account.use(), net = core.net.use(), [q, setQ] = useState("");
  const go = (to: Parameters<typeof router.push>[0]) => (shutDrawer(), router.push(to));
  const found = q.trim() ? core.chats.search(q.trim()) : null, list = [...chats].sort((a, b) => b.at - a.at);
  const sections = found ? (found.length ? [{ name: "", list: found.map((f) => f.chat) }] : []) : byDay(list, (c) => c.at), line = new Map(found?.map((f) => [f.chat.id, f.line]));
  const row = (c: Chat) => {
    const k = classOf(classes, c.classId), l = line.get(c.id);
    return (
      <Press id={`chat-${c.id}`} label={`${c.title}${k ? `, ${k.name}` : ""}, ${agoDay(c.at)}`} onPress={() => go({ pathname: "/chat/[id]", params: { id: c.id } })} onLongPress={() => chatMenu(c, classes)} down={{ backgroundColor: "#1d1533" }}
        accessibilityActions={[{ name: "rename", label: "Rename" }, { name: "delete", label: "Delete" }]} onAccessibilityAction={(e) => void (e.nativeEvent.actionName === "rename" ? renameChat(c) : removeChat(c))}
        style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 16, paddingVertical: 6 }}>
        <Txt s={16} numberOfLines={1}>{c.title}</Txt>
        {l ? <Txt s={14} c={C.text2} numberOfLines={2}><Found t={l} q={q.trim()} /></Txt> : k ? <Txt s={13.5} c={C.muted} numberOfLines={1}>{k.name}</Txt> : null}
      </Press>
    );
  };
  return (
    <View style={{ flex: 1, paddingTop: inset.top + 6 }}>
      <View style={{ paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 9, minHeight: 48 }}>
        <Mark size={25} /><Txt s={20} w={6} tight style={{ flex: 1 }}>Aevos</Txt>
        <IcBtn id="drawer-new" k="pen" label="New chat" onPress={() => (shutDrawer(), router.navigate("/"))} />
      </View>
      <View style={{ paddingHorizontal: 12, paddingVertical: 6 }}><Field id="chat-search" icon="find" placeholder="Search your chats" value={q} onChangeText={setQ} autoCorrect={false} returnKeyType="search" style={{ minHeight: 44, paddingVertical: 9 }} end={q ? <IcBtn id="chat-search-off" k="x" size={17} label="Clear" onPress={() => setQ("")} style={{ marginRight: -12 }} /> : undefined} /></View>
      <SectionList testID="chat-list" style={{ flex: 1 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" stickySectionHeadersEnabled={false} sections={sections.map((s) => ({ name: s.name, data: s.list }))} keyExtractor={(c) => c.id} renderItem={({ item }) => row(item)} initialNumToRender={16}
        renderSectionHeader={({ section }) => (section.name ? <Txt s={13.5} w={5} c={C.muted} accessibilityRole="header" style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 3 }}>{section.name}</Txt> : null)}
        ListHeaderComponent={found ? undefined : (
          <Press id="drawer-library" label="Library" onPress={() => go("/library")} style={{ flexDirection: "row", alignItems: "center", gap: 13, minHeight: 48, paddingHorizontal: 16 }}><Icon k="lib" size={21} c={C.lilac} /><Txt s={16.5} w={5} style={{ flex: 1 }}>Library</Txt><Icon k="next" size={15} c={C.muted} /></Press>)}
        ListEmptyComponent={<Txt s={15} c={C.text2} style={{ padding: 16 }}>{found ? `Nothing with “${q.trim()}” in it.` : who.state === "guest" ? "Your chats will be here. Sign in and the ones from your computer come too." : "Your chats will be here, the ones from your computer too."}</Txt>} />
      {!net.online && <View style={{ padding: 10 }}><Bar id="drawer-offline" icon="globe" text="No internet. These are the chats kept on this phone." /></View>}
      <Press id="drawer-settings" label={`Settings, ${who.name || "you"}`} onPress={() => go("/settings")} down={{ backgroundColor: "#1d1533" }} style={{ flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 14, paddingTop: 9, paddingBottom: Math.max(10, inset.bottom), borderTopWidth: 1, borderTopColor: C.line }}>
        <View style={[x.tile, { backgroundColor: "#2c2146" }, edge("#4a3a78")]}><Txt s={16} w={6}>{(who.name || who.email || "A")[0].toUpperCase()}</Txt></View>
        <View style={{ flex: 1, minWidth: 0 }}><Txt s={16} w={5} numberOfLines={1}>{who.name || "You"}</Txt><Txt s={13.5} c={who.state === "in" ? C.muted : C.warn} numberOfLines={1}>{who.state === "in" ? who.email : who.state === "again" ? "Signed out. Sign in again" : "Not signed in"}</Txt></View>
        <Icon k="gear" size={21} c={C.text2} />
      </Press>
    </View>
  );
}
