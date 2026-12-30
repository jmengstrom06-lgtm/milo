// The parts every screen is made of. Touch targets are 44 points or more, text grows with the phone's own size setting.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View, type PressableProps, type StyleProp, type TextInputProps, type TextProps, type TextStyle, type ViewStyle } from "react-native";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { router } from "expo-router";
import { KeyboardAvoidingView, KeyboardAwareScrollView, useKeyboardState } from "react-native-keyboard-controller";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { FadeIn, FadeOut, runOnJS, SlideInDown, SlideOutDown, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C, edge, FONT, GROW, px, webScale, type Weight } from "./look";
import { Icon, type IconName } from "./Icon";
import { Nebula } from "./Milo";

export const tap = (kind: "light" | "good" | "bad" = "light") => {
  if (Platform.OS === "web") return;
  void (kind === "light" ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light) : Haptics.notificationAsync(kind === "good" ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning)).catch(() => {});
};

export type TxtProps = TextProps & { s?: number; w?: Weight; c?: string; lh?: number; center?: boolean; tight?: boolean };
export function Txt({ s = 16, w = 4, c = C.text, lh, center, tight, style, ...p }: TxtProps) {
  const g = Math.min(webScale, p.maxFontSizeMultiplier ?? (s > 22 ? 1.25 : GROW)); // (1 on a phone: it grows the words itself)
  return <Text maxFontSizeMultiplier={s > 22 ? 1.25 : GROW} lineBreakStrategyIOS={center ? "push-out" : undefined} {...p} style={[{ fontFamily: FONT[w], fontSize: s * g, lineHeight: (lh ?? Math.round(s * (s > 22 ? 1.18 : 1.42))) * g, color: c, letterSpacing: (tight ?? s > 20) ? -s * 0.022 : 0 }, center && x.center, style]} />;
}
export const H2 = (p: TxtProps) => <Txt s={18.5} w={5} tight accessibilityRole="header" {...p} />;

/** Anything pressed. `id` is its testID (test/ids.md). */
export type PressProps = Omit<PressableProps, "style" | "children"> & { id: string; label?: string; style?: StyleProp<ViewStyle>; down?: StyleProp<ViewStyle>; children?: ReactNode };
export function Press({ id, label, style, down, children, ...p }: PressProps) {
  return (
    <Pressable testID={id} accessibilityRole="button" accessibilityLabel={label} {...p} accessibilityState={{ disabled: !!p.disabled, ...p.accessibilityState }} style={({ pressed }) => [style, pressed && !p.disabled && (down ?? { opacity: 0.62 })]}>
      {children}
    </Pressable>
  );
}
/** From one colour to the next, top to bottom: the phone's own gradient. (An Svg of "100%" is measured without its parent's padding.) */
export const Grad = ({ a, b, r = 0 }: { a: string; b: string; r?: number }) => <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: r }, GRADIENT(a, b)]} />;
const GRADIENT = (a: string, b: string): ViewStyle => (Platform.OS === "web" ? { backgroundImage: `linear-gradient(180deg, ${a}, ${b})` } : { experimental_backgroundImage: `linear-gradient(180deg, ${a}, ${b})` });
export type BtnKind = "go" | "quiet" | "lead" | "stop" | "bad";
export function Btn({ id, label, onPress, kind = "quiet", icon, busy, off, wide, small, say: spoken, style }: { id: string; label: string; onPress: () => void; kind?: BtnKind; icon?: IconName; busy?: boolean; off?: boolean; wide?: boolean; small?: boolean; /** what VoiceOver says, when it is more than the words on it */ say?: string; style?: StyleProp<ViewStyle> }) {
  const dead = !!off || !!busy, ink = dead ? C.muted : kind === "bad" ? C.bad : "#fff";
  return (
    <Press id={id} label={spoken ?? label} disabled={dead} accessibilityState={{ busy: !!busy, disabled: dead }} onPress={() => (tap(), onPress())}
      style={[x.btn, small && { minHeight: 44, paddingHorizontal: 14 }, wide && { alignSelf: "stretch" }, dead ? [{ backgroundColor: "#1b1530" }, edge("#2e2544", 0)] : kind === "go" || kind === "stop" ? { boxShadow: `0 0 0 1px ${kind === "go" ? "#3c1a96" : "#7c1d22"}, 0 6px 16px ${kind === "go" ? "rgba(90,43,203,0.35)" : "rgba(120,20,30,0.3)"}` } : [{ backgroundColor: kind === "lead" ? C.lead : kind === "bad" ? C.badBg : "#120e1d" }, edge(kind === "lead" ? C.hot : kind === "bad" ? C.badLine : C.line2, kind === "lead" ? 0.2 : 0.07)], style]}>
      {!dead && kind === "go" && <Grad a="#8156f0" b="#5a2bcb" r={6} />}
      {!dead && kind === "stop" && <Grad a="#c8393f" b="#a5242a" r={6} />}
      {!dead && (kind === "go" || kind === "stop") && <View style={x.shine} />}
      {busy ? <Dots /> : icon ? <View><Icon k={icon} size={19} c={ink} /></View> : null}
      <Txt s={16} w={6} c={ink} numberOfLines={2} center style={{ flexShrink: 1 }}>{label}</Txt>
    </Press>
  );
}
export const Link = ({ id, label, onPress, c = C.link, s = 15.5, style }: { id: string; label: string; onPress: () => void; c?: string; s?: number; style?: StyleProp<ViewStyle> }) => (
  <Press id={id} label={label} onPress={onPress} style={[{ minHeight: 44, justifyContent: "center", paddingHorizontal: 6 }, style]}><Txt s={s} w={5} c={c}>{label}</Txt></Press>
);
export const IcBtn = ({ id, k, label, onPress, size = 23, c = C.text, off, style }: { id: string; k: IconName; label: string; onPress: () => void; size?: number; c?: string; off?: boolean; style?: StyleProp<ViewStyle> }) => (
  <Press id={id} label={label} disabled={off} onPress={onPress} style={[x.ic, style]} down={{ backgroundColor: "#1f1836" }}><Icon k={k} size={size} c={off ? "#6f6683" : c} /></Press>
);

/** Three dots, still with Reduce Motion. The only "working" sign there is. */
export function Dots({ c = C.lilac }: { c?: string }) {
  const [n, set] = useState(0), calm = useReducedMotion();
  useEffect(() => {
    if (calm) return;
    const t = setInterval(() => set((v) => (v + 1) % 4), 320);
    return () => clearInterval(t);
  }, [calm]);
  return <View style={{ flexDirection: "row", gap: 4, alignItems: "center" }} accessibilityElementsHidden>{[0, 1, 2].map((i) => <View key={i} style={{ width: 5, height: 5, backgroundColor: c, opacity: calm || n > i ? 1 : 0.28 }} />)}</View>;
}

/** The sky behind a page of words: far away and still. */
export const FarSky = () => (
  <View style={{ position: "absolute", top: 0, left: 0, right: 0, height: 262, overflow: "hidden" }} pointerEvents="none" accessibilityElementsHidden>
    <Image source={require("../../assets/look/sky.webp")} style={{ position: "absolute", top: -330, left: 0, right: 0, height: 1560, opacity: 0.6 }} contentFit="cover" contentPosition="top" />
    <Nebula dim={0.4} />
    <Grad a="rgba(11,9,16,0.25)" b="rgba(11,9,16,1)" />
  </View>
);

/** The room under what stands at the bottom: the phone's own edge, and nothing extra over the keyboard. */
export const useFoot = (least = 10) => { const inset = useSafeAreaInsets(), keys = useKeyboardState((k) => k.isVisible); return keys ? least : Math.max(least, inset.bottom); };
export const goBack = () => (router.canGoBack() ? router.back() : router.replace("/"));
/** A page with a name, a way back and one thing that scrolls. `foot`: stays above the keyboard. */
export function Page({ id, title, sub, back, right, under, children, foot, scroll = true, tab }: { id: string; title: string; sub?: string; back?: boolean; right?: ReactNode; under?: ReactNode; children: ReactNode; foot?: ReactNode; scroll?: boolean; /** the bottom bar is under it already */ tab?: boolean }) {
  const inset = useSafeAreaInsets(), under1 = useFoot(10);
  const body = scroll ? <KeyboardAwareScrollView bottomOffset={24} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: foot ? 20 : 28 + (tab ? 0 : inset.bottom) }} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">{children}</KeyboardAwareScrollView> : <View style={{ flex: 1 }}>{children}</View>;
  return (
    <View testID={id} style={{ flex: 1, backgroundColor: C.bg, overflow: "hidden" }}>
      <FarSky />
      <View style={{ paddingTop: inset.top, zIndex: 1 }}>
        <View style={x.head}>
          {back && <IcBtn id="back" k="back" label="Back" onPress={goBack} style={{ marginLeft: -4 }} />}
          <View style={{ flex: 1, minWidth: 0, paddingLeft: back ? 0 : 8 }}>
            <Txt accessibilityRole="header" s={back ? 19 : 27} w={back ? 6 : 5} tight numberOfLines={tab ? 1 : 2}>{title}</Txt>
            {!!sub && <Txt s={14} c={C.text2} numberOfLines={2}>{sub}</Txt>}
          </View>
          {right}
        </View>
        {under}
      </View>
      {foot ? <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>{body}<View style={{ paddingBottom: tab ? 8 : under1 }}>{foot}</View></KeyboardAvoidingView> : body}
    </View>
  );
}

/** How much larger than usual the student set their letters. */
export const useGrow = () => useWindowDimensions().fontScale * webScale;
/** One line in a list: a tile, two lines, something at the end. */
export function Row({ id, icon, tint, title, sub, end, onPress, onLongPress, chevron, first, label, lines = 1, off, acts }: { id: string; icon?: IconName; tint?: string; title: ReactNode; sub?: ReactNode; end?: ReactNode; onPress?: () => void; onLongPress?: () => void; chevron?: boolean; first?: boolean; label?: string; lines?: number; off?: boolean; /** the long press, for VoiceOver */ acts?: { name: string; label: string; go: () => void }[] }) {
  if (useGrow() > 1.15) lines = Math.max(2, lines);
  const inner = (
    <>
      {icon && <View style={x.tile}><Icon k={icon} size={18} c={tint ?? C.lilac} /></View>}
      {!icon && tint && <Tick c={tint} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        {typeof title === "string" ? <Txt s={16.5} w={5} c={off ? C.muted : C.text} numberOfLines={lines}>{title}</Txt> : title}
        {typeof sub === "string" ? (sub ? <Txt s={14} c={C.text2} numberOfLines={lines + 1}>{sub}</Txt> : null) : sub}
      </View>
      {typeof end === "string" ? <Txt s={14.5} c={C.text2}>{end}</Txt> : end}
      {chevron && <Icon k="next" size={16} c={C.muted} />}
    </>
  );
  const style = [x.row, !first && { borderTopWidth: 1, borderTopColor: C.line }];
  if (!onPress) return <View testID={id} style={style}>{inner}</View>;
  return <Press id={id} label={label ?? (typeof title === "string" ? [title, typeof sub === "string" ? sub : "", typeof end === "string" ? end : ""].filter(Boolean).join(", ") : undefined)} disabled={off} onPress={onPress} onLongPress={onLongPress && (() => (tap(), onLongPress()))} accessibilityActions={acts?.map(({ name, label: l }) => ({ name, label: l }))} onAccessibilityAction={(e) => acts?.find((a) => a.name === e.nativeEvent.actionName)?.go()} style={style} down={{ backgroundColor: "#171127" }}>{inner}</Press>;
}
/** A class's mark, as in the Mac's sidebar: its colour resting on a line. */
export const Tick = ({ c }: { c: string }) => <View style={{ width: 18, height: 12, justifyContent: "center" }}><View style={{ height: 1, backgroundColor: "#6a5f82" }} /><View style={{ position: "absolute", left: 5, top: 2, width: 8, height: 8, backgroundColor: c, transform: [{ rotate: "45deg" }, { scale: 0.8 }] }} /></View>;
export const Card = ({ children, lead, style, id }: { children: ReactNode; lead?: boolean; style?: StyleProp<ViewStyle>; id?: string }) => <View testID={id} style={[{ borderRadius: 7, padding: 16, backgroundColor: lead ? "#221648" : C.panel }, edge(lead ? "#6f4fd0" : C.rim, lead ? 0.24 : 0.07), style]}>{children}</View>;
export const Section = ({ title, right, children, id }: { title: string; right?: ReactNode; children: ReactNode; id?: string }) => (
  <View testID={id} style={{ marginTop: 26 }}><View style={{ flexDirection: "row", alignItems: "center", minHeight: 32, marginBottom: 2, marginRight: -10 }}><H2 style={{ flex: 1 }}>{title}</H2>{right}</View>{children}</View>
);

export function Chips<T extends string>({ id, list, on, onPick, pad = 18 }: { id: string; list: { k: T; label: string; n?: number }[]; on: T; onPick: (k: T) => void; pad?: number }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, borderBottomWidth: 1, borderBottomColor: "#2e2544" }} contentContainerStyle={{ paddingHorizontal: pad - 12 }}>
      {list.map((o) => (
        <Press key={o.k} id={`${id}-${o.k}`} label={o.label} accessibilityState={{ selected: on === o.k }} onPress={() => onPick(o.k)} style={{ minHeight: 44, paddingHorizontal: 12, justifyContent: "center", borderBottomWidth: 2, borderBottomColor: on === o.k ? "#b592ff" : "transparent" }}>
          <Txt s={15.5} w={on === o.k ? 6 : 4} c={on === o.k ? "#fff" : C.text2}>{o.label}{o.n !== undefined && <Txt s={13.5} c={C.muted}>{`  ${o.n}`}</Txt>}</Txt>
        </Press>
      ))}
    </ScrollView>
  );
}
/** A few choices side by side, one of them on. */
export function Pick<T extends string | number | boolean>({ id, list, on, onPick, line }: { id: string; list: { k: T; label: string }[]; on: T; onPick: (k: T) => void; /** on one line that scrolls, the chosen one first */ line?: boolean }) {
  const [was] = useState(on), all = line ? [...list.filter((o) => o.k === was), ...list.filter((o) => o.k !== was)] : list, W = line ? ScrollView : View;
  return (
    <W {...(line ? { horizontal: true, showsHorizontalScrollIndicator: false, keyboardShouldPersistTaps: "handled" as const, style: { marginHorizontal: -18, flexGrow: 0 }, contentContainerStyle: { paddingHorizontal: 18, paddingVertical: 2, gap: 8 } } : { style: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 8 } })}>
      {all.map((o) => (
        <Press key={String(o.k)} id={`${id}-${String(o.k)}`} label={o.label} accessibilityState={{ selected: on === o.k }} onPress={() => (tap(), onPick(o.k))} style={[{ minHeight: 44, paddingHorizontal: 14, justifyContent: "center", borderRadius: 5, backgroundColor: on === o.k ? C.lead : "#120e1d" }, edge(on === o.k ? C.hot : C.line2, on === o.k ? 0.2 : 0.07)]}>
          <Txt s={15.5} w={on === o.k ? 6 : 4} c={on === o.k ? "#fff" : C.text2}>{o.label}</Txt>
        </Press>
      ))}
    </W>
  );
}
export function Field({ id, icon, end, style, ...p }: Omit<TextInputProps, "style" | "id"> & { id: string; icon?: IconName; end?: ReactNode; style?: StyleProp<TextStyle> }) {
  const [on, set] = useState(false);
  return (
    <View style={[{ flexDirection: "row", alignItems: p.multiline ? "flex-start" : "center", gap: 10, paddingHorizontal: 14, borderRadius: 7, backgroundColor: C.panel }, edge(on ? "#8f6bff" : C.rim)]}>
      {icon && <Icon k={icon} size={19} c={C.lilac} />}
      <TextInput testID={id} placeholderTextColor="#b1a7c2" selectionColor={C.eye} keyboardAppearance="dark" maxFontSizeMultiplier={GROW} accessibilityLabel={p.placeholder} {...p}
        onFocus={(e) => (set(true), p.onFocus?.(e))} onBlur={(e) => (set(false), p.onBlur?.(e))}
        style={[{ flex: 1, minWidth: 0, minHeight: 50, paddingVertical: 12, color: C.text, fontFamily: FONT[4], fontSize: px(16.5) }, x.noRing, p.multiline && { textAlignVertical: "top" }, style]} />
      {end}
    </View>
  );
}
export const Toggle = ({ id, label, on, onChange, off }: { id: string; label: string; on: boolean; onChange: (v: boolean) => void; off?: boolean }) => (
  <Switch testID={id} accessibilityLabel={label} value={on} disabled={off} onValueChange={(v) => (tap(), onChange(v))} trackColor={{ true: "#7d53e8", false: "#3a2f56" }} thumbColor="#fff" ios_backgroundColor="#3a2f56" {...(Platform.OS === "web" ? { activeThumbColor: "#fff" } : {})} />
);
/** One quiet line across the page: offline, full, signed out. */
export const Bar = ({ id, icon, text, act, go, tone = "plain" }: { id: string; icon: IconName; text: string; act?: string; go?: () => void; tone?: "plain" | "warn" | "bad" }) => (
  <View testID={id} accessibilityRole="alert" style={[{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingLeft: 12, paddingRight: act ? 4 : 12, borderRadius: 6, backgroundColor: tone === "bad" ? C.badBg : "#161025" }, edge(tone === "bad" ? C.badLine : C.line2)]}>
    <Icon k={icon} size={18} c={tone === "plain" ? C.lilac : tone === "warn" ? C.warn : C.bad} />
    <Txt s={14.5} c={tone === "bad" ? "#ffd9de" : C.text} style={{ flex: 1, paddingVertical: 8 }}>{text}</Txt>
    {act && go && <Link id={`${id}-act`} label={act} onPress={go} s={14.5} style={{ paddingHorizontal: 10 }} />}
  </View>
);

export const Note = ({ icon, children }: { icon: IconName; children: string }) => <View style={{ flexDirection: "row", gap: 9, alignItems: "flex-start" }}><View style={{ paddingTop: 2 }}><Icon k={icon} size={16} c={C.muted} /></View><Txt s={14} c={C.text2} style={{ flex: 1 }}>{children}</Txt></View>;

// ---------- what comes up from the bottom, and the short line that says a thing is done ----------
export type MenuItem = { id: string; label: string; icon?: IconName; sub?: string; bad?: boolean; on?: boolean; go: () => void };
type Up = { n: number; title?: string; text?: string; items?: MenuItem[]; body?: (close: () => void) => ReactNode; onGone?: () => void };
let up: Up | null = null, count = 0, line = "", lineAt: ReturnType<typeof setTimeout> | undefined;
const hears = new Set<() => void>();
const tell = () => hears.forEach((f) => f());
const show = (u: Omit<Up, "n">) => {
  Keyboard.dismiss();
  const was = up;
  up = { ...u, n: ++count };
  was?.onGone?.();
  tell();
};
export const closeUp = () => {
  const u = up;
  up = null;
  tell();
  u?.onGone?.();
};
export const menu = (title: string, items: (MenuItem | false | null | undefined | "")[], text?: string) => show({ title, text, items: items.filter((i): i is MenuItem => !!i) });
export const sheet = (title: string | undefined, body: (close: () => void) => ReactNode, onGone?: () => void) => show({ title, body, onGone });
/** One question with its answer on a button. */
export const ask = (o: { id: string; title: string; text?: string; yes: string; no?: string; bad?: boolean }) =>
  new Promise<boolean>((ok) => {
    let said = false;
    show({ title: o.title, text: o.text, onGone: () => ok(said), body: (close) => (
      <View style={{ gap: 10, paddingTop: 6 }}>
        <Btn id={`${o.id}-yes`} label={o.yes} kind={o.bad ? "stop" : "go"} wide onPress={() => ((said = true), close())} />
        <Btn id={`${o.id}-no`} label={o.no ?? "Cancel"} wide onPress={close} />
      </View>) });
  });
type Prompt = { id: string; title: string; text?: string; value?: string; hint: string; yes: string; multi?: boolean; max?: number };
function PromptBody({ o, done }: { o: Prompt; done: (t: string) => void }) {
  const [t, set] = useState(o.value ?? "");
  return (
    <View style={{ gap: 12, paddingTop: 6 }}>
      <Field id={`${o.id}-text`} value={t} onChangeText={set} placeholder={o.hint} autoFocus maxLength={o.max ?? 120} multiline={o.multi} style={o.multi && { minHeight: 96 }} returnKeyType={o.multi ? "default" : "done"} onSubmitEditing={() => !o.multi && t.trim() && done(t.trim())} />
      <Btn id={`${o.id}-yes`} label={o.yes} kind="go" wide off={!t.trim()} onPress={() => done(t.trim())} />
    </View>
  );
}
export const askText = (o: Prompt) =>
  new Promise<string | null>((ok) => {
    let said: string | null = null;
    show({ title: o.title, text: o.text, onGone: () => ok(said), body: (close) => <PromptBody o={o} done={(t) => ((said = t), close())} /> });
  });
/** "Copied." Said to VoiceOver too. */
export const say = (t: string) => {
  line = t;
  clearTimeout(lineAt);
  lineAt = setTimeout(() => ((line = ""), tell()), 2600 + t.length * 30);
  AccessibilityInfo.announceForAccessibility?.(t);
  tell();
};
export function Host() {
  const [, set] = useState(0), inset = useSafeAreaInsets(), calm = useReducedMotion();
  useEffect(() => {
    const f = () => set((n) => n + 1);
    hears.add(f);
    return () => void hears.delete(f);
  }, []);
  const u = up, pull = useSharedValue(0), pulled = useAnimatedStyle(() => ({ transform: [{ translateY: pull.value }] }));
  // (the handle on top: pulled down, it goes away)
  const drag = Gesture.Pan().onUpdate((e) => { pull.value = Math.max(0, e.translationY); }).onEnd((e) => { if (e.translationY > 70 || e.velocityY > 700) runOnJS(closeUp)(); pull.value = withTiming(0, { duration: 160 }); });
  return (
    <>
      {u && (
        <KeyboardAvoidingView key={u.n} behavior="padding" style={[StyleSheet.absoluteFill, { zIndex: 50, justifyContent: "flex-end" }]} accessibilityViewIsModal>
          <Animated.View entering={calm ? undefined : FadeIn.duration(140)} exiting={calm ? undefined : FadeOut.duration(120)} style={StyleSheet.absoluteFill}><Pressable testID="sheet-close" accessibilityLabel="Close" accessibilityRole="button" onPress={closeUp} style={{ flex: 1, backgroundColor: "rgba(5,3,9,0.68)" }} /></Animated.View>
          <Animated.View testID="sheet" entering={calm ? undefined : SlideInDown.duration(220)} exiting={calm ? undefined : SlideOutDown.duration(160)} style={{ maxHeight: "86%", flexShrink: 1 }}><Animated.View style={[{ flexShrink: 1, backgroundColor: "#120d1f", borderTopLeftRadius: 12, borderTopRightRadius: 12 }, edge("#54447e", 0.16), pulled]}>
            <GestureDetector gesture={drag}><View style={{ height: 28, alignItems: "center", paddingTop: 10 }}><View style={{ width: 36, height: 3, backgroundColor: "#54447e" }} /></View></GestureDetector>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 14 + inset.bottom }} style={{ flexGrow: 0 }}>
              {!!u.title && <Txt s={19} w={6} tight accessibilityRole="header" numberOfLines={3} style={{ paddingVertical: 4 }}>{u.title}</Txt>}
              {!!u.text && <Txt s={15.5} c={C.text2} style={{ paddingBottom: 8 }}>{u.text}</Txt>}
              {u.items?.map((i, k) => (
                <Press key={i.id} id={i.id} label={i.sub ? `${i.label}, ${i.sub}` : i.label} accessibilityState={i.on !== undefined ? { selected: i.on } : undefined} onPress={() => (closeUp(), i.go())} style={[x.item, k > 0 && { borderTopWidth: 1, borderTopColor: C.line }]} down={{ backgroundColor: "#1d1533" }}>
                  {i.icon && <Icon k={i.icon} size={21} c={i.bad ? C.bad : C.lilac} />}
                  <View style={{ flex: 1 }}><Txt s={16.5} w={5} c={i.bad ? C.bad : C.text}>{i.label}</Txt>{!!i.sub && <Txt s={14} c={C.text2}>{i.sub}</Txt>}</View>
                  {i.on && <Icon k="check" size={19} c={C.lilac} />}
                </Press>
              ))}
              {u.body?.(closeUp)}
            </ScrollView>
          </Animated.View></Animated.View>
        </KeyboardAvoidingView>
      )}
      {!!line && (
        <Animated.View testID="said" entering={calm ? undefined : FadeIn.duration(140)} exiting={calm ? undefined : FadeOut.duration(200)} pointerEvents="none" style={{ position: "absolute", zIndex: 60, top: inset.top + 54, left: 20, right: 20, alignItems: "center" }}>
          <View style={[{ paddingHorizontal: 16, paddingVertical: 11, borderRadius: 6, backgroundColor: "#241a45" }, edge("#6f4fd0", 0.2)]}><Txt s={15} w={5} center>{line}</Txt></View>
        </Animated.View>
      )}
    </>
  );
}
/** The same thing only this often: words that stream are drawn ten times a second, not sixty. */
export function useCalm<T>(v: T, ms: number): T {
  const [shown, set] = useState(v), last = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, last.current + ms - Date.now()), t = setTimeout(() => ((last.current = Date.now()), set(v)), wait);
    return () => clearTimeout(t);
  }, [v, ms]);
  return shown;
}
export const x = StyleSheet.create({
  btn: { minHeight: 48, paddingHorizontal: 18, paddingVertical: 6, borderRadius: 6, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9 },
  shine: { position: "absolute", left: 4, right: 4, top: 0, height: 1, backgroundColor: "rgba(255,255,255,0.5)" },
  ic: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 6 },
  head: { flexDirection: "row", alignItems: "center", minHeight: 54, paddingHorizontal: 10, gap: 2 },
  tile: { width: 34, height: 34, borderRadius: 4, alignItems: "center", justifyContent: "center", backgroundColor: C.raise, boxShadow: "inset 0 0 0 1px #4a3a78, inset 0 1px 0 rgba(255,255,255,0.12)" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 58, paddingVertical: 8 },
  item: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 54, paddingVertical: 8 },
  /** (and no single word left alone on the last line) */
  center: { textAlign: "center", ...(Platform.OS === "web" ? ({ textWrap: "balance" } as object) : {}) },
  noRing: Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {},
});
