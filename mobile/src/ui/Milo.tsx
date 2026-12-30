// Milo on his horizon. The sky and he are still pictures, drawn once by the Mac app's own code (test/art.mjs), so nothing runs
// while he rests. He changes only when something happens: he looks up when you type, works, and is glad when it is done.
import { useEffect, useRef, useState } from "react";
import { useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming } from "react-native-reanimated";

export type Mood = "rest" | "look" | "work" | "done" | "listen" | "talk" | "sleep" | "up";
const PIC = {
  rest: require("../../assets/look/milo-rest.webp"), up: require("../../assets/look/milo-up.webp"), look: require("../../assets/look/milo-read.webp"), work: require("../../assets/look/milo-work1.webp"), work2: require("../../assets/look/milo-work2.webp"),
  done: require("../../assets/look/milo-done.webp"), listen: require("../../assets/look/milo-listen.webp"), talk: require("../../assets/look/milo-talk.webp"), sleep: require("../../assets/look/milo-sleep.webp"),
};
const SAYS: Record<Mood, string> = { rest: "Milo is resting", up: "Milo", look: "Milo is looking at what you type", work: "Milo is working", done: "Milo is done", listen: "Milo is listening", talk: "Milo is talking", sleep: "Milo is asleep" };
/** The pictures are 4.4 body units square; his feet are 3.37 down. The sky is 440 by 1560 with his line at 880. */
const BOX = 4.4, FEET = 3.4 - 4 / 138, SKY = { w: 440, h: 1560, line: 880 };

/** He stands with his feet at the bottom edge of this view, which is `u` * 1.9 wide. */
export function Milo({ u, mood, style, dry }: { u: number; mood: Mood; style?: StyleProp<ViewStyle>; /** no water under him */ dry?: boolean }) {
  const calm = useReducedMotion(), [step, set] = useState(false), hop = useSharedValue(0), was = useRef(mood);
  useEffect(() => {
    if (mood !== "work" || calm) return set(false);
    const t = setInterval(() => set((s) => !s), 460);
    return () => clearInterval(t);
  }, [mood, calm]);
  useEffect(() => {
    if (mood === "done" && was.current !== "done" && !calm) hop.value = withSequence(withTiming(-u * 0.4, { duration: 170 }), withTiming(0, { duration: 210 }));
    was.current = mood;
  }, [mood, calm, hop, u]);
  const move = useAnimatedStyle(() => ({ transform: [{ translateY: hop.value }] }));
  const side = BOX * u;
  return (
    <View testID="milo" accessible accessibilityRole="image" accessibilityLabel={SAYS[mood]} pointerEvents="none" style={[{ width: u * 1.9, height: u * 2.2 }, style]}>
      <Animated.View style={[{ position: "absolute", left: (u * 1.9 - side) / 2, top: u * 2.2 - FEET * u, width: side, height: dry ? (FEET + 0.2) * u : side, overflow: "hidden" }, move]}>
        <Image source={PIC[mood === "work" && step ? "work2" : mood]} transition={calm ? 0 : mood === "work" ? 0 : 160} style={{ width: side, height: side }} />
      </Animated.View>
    </View>
  );
}
/** The night and the water. Put it in the view whose bottom edge is `drop` under his line. */
export function Sky({ drop }: { drop: number }) {
  const { width } = useWindowDimensions(), k = Math.max(1, width / SKY.w), w = SKY.w * k;
  return <View pointerEvents="none" accessibilityElementsHidden style={{ position: "absolute", left: (width - w) / 2, bottom: drop - (SKY.h - SKY.line) * k, width: w, height: SKY.h * k }}><Image source={require("../../assets/look/sky.webp")} style={{ width: "100%", height: "100%" }} /></View>;
}
/** The nebula, always in the top right corner of the screen. */
export const Nebula = ({ dim = 1 }: { dim?: number }) => {
  const { width } = useWindowDimensions(), w = Math.min(430, width * 0.92);
  return <Image pointerEvents="none" accessible={false} source={require("../../assets/look/nebula.webp")} style={{ position: "absolute", right: -w * 0.36, top: -w * 0.12, width: w, height: w * 0.72, opacity: dim }} contentFit="fill" />;
};
/** What he is doing, from what is going on. After an answer he is glad for a moment, then he rests. */
export function useMood(d: { typing?: boolean; working?: boolean; asleep?: boolean }): Mood {
  const [glad, set] = useState(false), was = useRef(false);
  useEffect(() => {
    const over = was.current && !d.working;
    was.current = !!d.working;
    if (!over) return;
    set(true);
    const t = setTimeout(() => set(false), 2200);
    return () => clearTimeout(t);
  }, [d.working]);
  return d.asleep ? "sleep" : d.working ? "work" : glad ? "done" : d.typing ? "look" : "rest";
}
