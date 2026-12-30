// Pull the corners around the one problem. The picture is only cut when they go on.
import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from "react-native-reanimated";
import { C } from "./look";

export type Pic = { uri: string; width: number; height: number };
export type CropHandle = { cut: () => Promise<Pic>; whole: () => void };
const MIN = 70;
function Corner({ x, y, x2, y2, w, h, left, top, name }: { x: SharedValue<number>; y: SharedValue<number>; x2: SharedValue<number>; y2: SharedValue<number>; w: number; h: number; left: boolean; top: boolean; name: string }) {
  const from = useSharedValue({ x: 0, y: 0 });
  const pan = Gesture.Pan().onBegin(() => { from.value = { x: x.value, y: y.value }; }).onUpdate((e) => {
    const nx = from.value.x + e.translationX, ny = from.value.y + e.translationY;
    x.value = left ? Math.max(0, Math.min(x2.value - MIN, nx)) : Math.min(w, Math.max(x2.value + MIN, nx));
    y.value = top ? Math.max(0, Math.min(y2.value - MIN, ny)) : Math.min(h, Math.max(y2.value + MIN, ny));
  });
  const at = useAnimatedStyle(() => ({ transform: [{ translateX: x.value - 28 }, { translateY: y.value - 28 }] }));
  return (
    <GestureDetector gesture={pan}>
      <Animated.View testID={`crop-${name}`} accessible accessibilityLabel={`Corner, ${name}`} style={[{ position: "absolute", left: 0, top: 0, width: 56, height: 56 }, at]}>
        <View style={{ position: "absolute", left: left ? 26 : 4, top: top ? 26 : 26 - 1, width: 26, height: 4, backgroundColor: "#fff" }} />
        <View style={{ position: "absolute", left: left ? 26 : 26, top: top ? 26 : 4, width: 4, height: 26, backgroundColor: "#fff" }} />
      </Animated.View>
    </GestureDetector>
  );
}
export default forwardRef<CropHandle, { pic: Pic }>(function Crop({ pic }, ref) {
  const [box, setBox] = useState({ w: 0, h: 0 }), k = box.w ? Math.min(box.w / pic.width, box.h / pic.height) : 0, w = pic.width * k, h = pic.height * k;
  const x0 = useSharedValue(0), y0 = useSharedValue(0), x1 = useSharedValue(0), y1 = useSharedValue(0), from = useSharedValue({ x: 0, y: 0, w: 0, h: 0 });
  useEffect(() => { x0.value = w * 0.06; y0.value = h * 0.14; x1.value = w * 0.94; y1.value = h * 0.86; }, [w, h, x0, x1, y0, y1]);
  useImperativeHandle(ref, () => ({
    whole: () => { x0.value = 0; y0.value = 0; x1.value = w; y1.value = h; },
    cut: async () => {
      const r = { originX: Math.max(0, Math.round(x0.value / k)), originY: Math.max(0, Math.round(y0.value / k)), width: 0, height: 0 };
      r.width = Math.min(pic.width - r.originX, Math.round((x1.value - x0.value) / k));
      r.height = Math.min(pic.height - r.originY, Math.round((y1.value - y0.value) / k));
      const c = ImageManipulator.manipulate(pic.uri).crop(r), most = 2000;
      if (Math.max(r.width, r.height) > most) c.resize(r.width >= r.height ? { width: most } : { height: most });
      return (await c.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
    },
  }));
  const move = Gesture.Pan().onBegin(() => { from.value = { x: x0.value, y: y0.value, w: x1.value - x0.value, h: y1.value - y0.value }; }).onUpdate((e) => {
    const f = from.value, x = Math.max(0, Math.min(w - f.w, f.x + e.translationX)), y = Math.max(0, Math.min(h - f.h, f.y + e.translationY));
    x0.value = x; x1.value = x + f.w; y0.value = y; y1.value = y + f.h;
  });
  const frame = useAnimatedStyle(() => ({ left: x0.value, top: y0.value, width: x1.value - x0.value, height: y1.value - y0.value }));
  const a = useAnimatedStyle(() => ({ height: y0.value })), b = useAnimatedStyle(() => ({ top: y1.value })), l = useAnimatedStyle(() => ({ top: y0.value, height: y1.value - y0.value, width: x0.value })), r = useAnimatedStyle(() => ({ top: y0.value, height: y1.value - y0.value, left: x1.value }));
  const shade = { position: "absolute", backgroundColor: "rgba(5,3,9,0.66)" } as const, c = { w, h };
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", margin: 14 }} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {k > 0 && (
        <View testID="crop" style={{ width: w, height: h }}>
          <Image source={{ uri: pic.uri }} style={StyleSheet.absoluteFill} accessibilityLabel="Your picture" />
          <Animated.View style={[shade, { left: 0, right: 0, top: 0 }, a]} /><Animated.View style={[shade, { left: 0, right: 0, bottom: 0 }, b]} /><Animated.View style={[shade, { left: 0 }, l]} /><Animated.View style={[shade, { right: 0 }, r]} />
          <GestureDetector gesture={move}><Animated.View style={[{ position: "absolute", borderWidth: 1, borderColor: C.lilac }, frame]} /></GestureDetector>
          <Corner name="top left" x={x0} y={y0} x2={x1} y2={y1} left top {...c} /><Corner name="top right" x={x1} y={y0} x2={x0} y2={y1} left={false} top {...c} />
          <Corner name="bottom left" x={x0} y={y1} x2={x1} y2={y0} left top={false} {...c} /><Corner name="bottom right" x={x1} y={y1} x2={x0} y2={y0} left={false} top={false} {...c} />
        </View>)}
    </View>
  );
});
