// The bottom bar: Home, Classes, Study, Week. Its top edge is the horizon; the light on it is where you are.
import { View } from "react-native";
import { Tabs } from "expo-router/js-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { Icon, type IconName } from "@/ui/Icon";
import { Press, tap, Txt } from "@/ui/kit";
import { C } from "@/ui/look";

const TABS: { name: string; label: string; icon: IconName }[] = [{ name: "index", label: "Home", icon: "home" }, { name: "classes", label: "Classes", icon: "box" }, { name: "study", label: "Study", icon: "study" }, { name: "week", label: "Week", icon: "week" }];
export default function Layout() {
  const inset = useSafeAreaInsets();
  return (
    <Tabs backBehavior="firstRoute" screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: C.bg } }}
      tabBar={({ state, navigateToTab }) => (
        <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: C.side, borderTopWidth: 1, borderTopColor: "#2c2340", paddingBottom: inset.bottom ? inset.bottom - 6 : 4 }}>
          {TABS.map((t) => {
            const i = state.routes.findIndex((r) => r.name === t.name), on = state.index === i, r = state.routes[i];
            return (
              <Press key={t.name} id={`tab-${t.name === "index" ? "home" : t.name}`} label={t.label} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ flex: 1, alignItems: "center", paddingTop: 9, minHeight: 50, gap: 2 }}
                onPress={() => { if (!on) tap(), navigateToTab(r.key); }}>
                {on && <Svg width="72" height="2" style={{ position: "absolute", top: -1 }}><Defs><LinearGradient id={`lit${t.name}`} x1="0" x2="1"><Stop offset="0" stopColor="#cdb6ff" stopOpacity={0} /><Stop offset=".5" stopColor="#fff" /><Stop offset="1" stopColor="#cdb6ff" stopOpacity={0} /></LinearGradient></Defs><Rect width="72" height="2" fill={`url(#lit${t.name})`} /></Svg>}
                <Icon k={t.icon} size={23} c={on ? "#c9b0ff" : C.muted} />
                <Txt s={12} w={on ? 6 : 5} lh={15} c={on ? "#fff" : C.muted} maxFontSizeMultiplier={1.3}>{t.label}</Txt>
              </Press>
            );
          })}
        </View>
      )}>
      {TABS.map((t) => <Tabs.Screen key={t.name} name={t.name} options={{ title: t.label }} />)}
    </Tabs>
  );
}
