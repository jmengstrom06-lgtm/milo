// Everything here that is really the iPhone's (or the browser's). Each one may be missing (the web page, a test, an older build):
// then it is null, and whoever wanted it says so in a plain sentence. The tests put their own in place of this file (test/native.ts).
import { AppState, Linking, Platform } from "react-native";
const got = new Map<string, unknown>();
function maybe<T>(name: string, load: () => T): T | null {
  if (!got.has(name)) {
    try {
      got.set(name, load());
    } catch {
      got.set(name, null);
    }
  }
  return got.get(name) as T | null;
}
const web = Platform.OS === "web";
export const native = {
  web,
  get files() { return web ? null : maybe("files", () => require("expo-file-system") as typeof import("expo-file-system")); },
  get secure() { return web ? null : maybe("secure", () => require("expo-secure-store") as typeof import("expo-secure-store")); },
  get random() { return maybe("random", () => require("expo-crypto") as typeof import("expo-crypto")); },
  get pictures() { return maybe("pictures", () => require("expo-image-manipulator") as typeof import("expo-image-manipulator")); },
  get print() { return web ? null : maybe("print", () => require("expo-print") as typeof import("expo-print")); },
  get sharing() { return web ? null : maybe("sharing", () => require("expo-sharing") as typeof import("expo-sharing")); },
  get reminders() { return web ? null : maybe("reminders", () => require("expo-notifications") as typeof import("expo-notifications")); },
  get speech() { return maybe("speech", () => require("expo-speech") as typeof import("expo-speech")); },
  get hearing() { return maybe("hearing", () => require("expo-speech-recognition") as typeof import("expo-speech-recognition")); },
  get network() { return maybe("network", () => require("expo-network") as typeof import("expo-network")); },
  get device() { return maybe("device", () => require("expo-device") as typeof import("expo-device")); },
  /** Start the app again from nothing: every store starts from who is signed in now. */
  reload(): Promise<void> {
    if (web) return Promise.resolve((globalThis as unknown as { location: { reload(): void } }).location.reload());
    return (require("expo") as typeof import("expo")).reloadAppAsync("another student");
  },
  /** true: in front again. false: put away. */
  onFront(f: (front: boolean) => void): void { AppState.addEventListener("change", (s) => (s === "active" ? f(true) : s === "background" && f(false))); },
  onLink(f: (url: string) => void): void { Linking.addEventListener("url", (e) => f(e.url)); void Linking.getInitialURL().then((u) => u && f(u)).catch(() => {}); },
};
