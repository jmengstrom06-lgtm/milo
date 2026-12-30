// Everything stands in this: fonts, the engine, the screens, and what comes up over them.
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { useFonts } from "expo-font";
import { Stack, usePathname, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { core } from "@/core";
import Drawer from "@/ui/Drawer";
import { Btn, Host, Txt } from "@/ui/kit";
import { C } from "@/ui/look";

void SplashScreen.preventAutoHideAsync().catch(() => {});

/** Where they belong: a new person at the first page, someone with something to share in a new chat. */
function Way() {
  const { state } = core.account.use(), demo = core.demo?.use(), shared = core.shared.use(), at = usePathname(), router = useRouter();
  useEffect(() => {
    if (demo && (at === "/first" || at === "/signin")) router.replace("/"); // (the reviewer's email restarted the app on the page it was typed on)
    else if (state === "none" && at !== "/first" && at !== "/signin" && at !== "/privacy") router.replace("/first");
    else if (state !== "none" && shared && at !== "/shared" && at !== "/first") router.push("/shared");
  }, [state, demo, shared, at, router]);
  return null;
}
/** Something broke in a screen: say so, with a way on. What they have is on the phone and on their account. */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => Promise<void> }) {
  return (
    <View testID="broke" style={{ flex: 1, backgroundColor: C.bg, justifyContent: "center", padding: 28, gap: 14 }}>
      <Txt s={24} w={5}>This page didn't open</Txt>
      <Txt c={C.text2}>Nothing you have is lost. Try it again, or close Aevos and open it.</Txt>
      {__DEV__ && <Txt s={13} c={C.muted}>{error.message}</Txt>}
      <Btn id="broke-again" label="Try again" kind="go" onPress={() => void retry()} />
    </View>
  );
}
export default function Root() {
  const [fonts, fontsBroke] = useFonts({ AevosSans: require("../../assets/fonts/AevosSans.ttf"), "AevosSans-Medium": require("../../assets/fonts/AevosSans-Medium.ttf"), "AevosSans-Semi": require("../../assets/fonts/AevosSans-Semi.ttf") });
  const [started, set] = useState(false), ready = started && (fonts || !!fontsBroke);
  useEffect(() => void core.start().catch(() => {}).finally(() => set(true)), []);
  useEffect(() => { if (ready) void SplashScreen.hideAsync().catch(() => {}); }, [ready]);
  if (!ready) return <View style={{ flex: 1, backgroundColor: C.bg }} />;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: C.bg }}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <StatusBar style="light" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, gestureEnabled: true, animation: Platform.OS === "web" ? "none" : "default" }}>
            <Stack.Screen name="(tabs)" options={{ animation: "none" }} />
            <Stack.Screen name="first" options={{ gestureEnabled: false, animation: "fade" }} />
            <Stack.Screen name="snap" options={{ animation: "slide_from_bottom" }} />
            <Stack.Screen name="talk" options={{ animation: "slide_from_bottom" }} />
          </Stack>
          <Way />
          <Drawer />
          <Host />
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
