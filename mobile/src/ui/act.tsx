// What a tap starts, the same from every screen: pictures and files, a question on its way, what can be done with a chat or a thing.
import { useSyncExternalStore } from "react";
import { Linking, Share, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import * as Sharing from "expo-sharing";
import { core, type Chat, type How, type Klass, type LibItem, type NewFile } from "@/core";
import { stripMath } from "../../../src/renderer/MathText";
import { ask, askText, Btn, menu, say, sheet, Txt } from "./kit";
import { Icon, type IconName } from "./Icon";
import { C } from "./look";

export const MOST_FILES = 5;
const no = (what: string) => ask({ id: "allow", title: `Aevos can't use ${what}`, text: "You said no to it before. You can turn it on in your phone's Settings, under Aevos.", yes: "Open Settings", no: "Not now" }).then((y) => { if (y) void Linking.openSettings(); });
export async function pickPhotos(): Promise<NewFile[]> {
  try {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: MOST_FILES, quality: 0.85, exif: false });
    return r.canceled ? [] : r.assets.slice(0, MOST_FILES).map((a, i) => ({ uri: a.uri, name: a.fileName || `Photo ${i + 1}.jpg`, type: a.mimeType || "image/jpeg" }));
  } catch {
    void no("your photos");
    return [];
  }
}
export async function pickFiles(): Promise<NewFile[]> {
  try {
    const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    return r.canceled ? [] : r.assets.slice(0, MOST_FILES).map((a) => ({ uri: a.uri, name: a.name, type: a.mimeType }));
  } catch {
    say("That file didn't open. Try again.");
    return [];
  }
}

// ---------- handed from one screen to the next (a picture just cropped, a sentence to finish) ----------
type Handed = { files?: NewFile[]; text?: string; at: number } | null;
let handed: Handed = null;
const hears = new Set<() => void>();
const put = (h: Handed) => ((handed = h), hears.forEach((f) => f()));
export const hand = (h: { files?: NewFile[]; text?: string }) => put({ ...h, at: Date.now() });
export const took = () => put(null);
export const useHanded = () => useSyncExternalStore((f) => (hears.add(f), () => void hears.delete(f)), () => handed, () => null);

// ---------- what goes wrong stays under the question it belongs to ----------
let failed: Record<string, string> = {};
const fhears = new Set<() => void>();
const fail = (id: string, t: string | null) => {
  if (t) failed = { ...failed, [id]: t };
  else ({ [id]: t, ...failed } = failed as Record<string, never>);
  fhears.forEach((f) => f());
};
export const useFailed = (id: string | null) => useSyncExternalStore((f) => (fhears.add(f), () => void fhears.delete(f)), () => (id ? failed[id] : undefined), () => undefined);
export const clearFail = (id: string) => failed[id] && fail(id, null);

/** Apple's rule and ours: nothing goes to the AI service before they said yes to that, once. */
export const CONSENT = "When you ask Milo something, your words and the files you add go to an AI service (Anthropic's Claude) that writes the answer. It isn't used to train AI, and nothing is sent until you ask.";
export function useSend() {
  const yes = core.account.useConsent();
  const go = (a: { chatId?: string; classId?: string | null; text: string; files?: NewFile[]; how?: How }, stay?: boolean) => {
    const { chatId, done } = core.chats.send(a);
    fail(chatId, null);
    void done.then((r) => !r.ok && r.text !== "Stopped." && fail(chatId, r.text), () => fail(chatId, "That didn't go through."));
    if (!stay) router.push({ pathname: "/chat/[id]", params: { id: chatId } });
    return chatId;
  };
  return (a: Parameters<typeof go>[0], o: { stay?: boolean; sent?: (chatId: string) => void } = {}) => {
    const run = () => { const id = go(a, o.stay); o.sent?.(id); };
    if (yes) return run();
    sheet("Before your first question", (close) => (
      <View style={{ gap: 14 }}>
        <Txt s={16} c={C.text2}>{CONSENT}</Txt>
        <Btn id="consent-yes" label="Yes, send what I ask" kind="go" wide onPress={() => (core.account.consent(true), close(), run())} />
        <Btn id="consent-no" label="Not now" wide onPress={close} />
      </View>
    ));
  };
}

// ---------- a chat ----------
export const pickClass = (title: string, classes: Klass[], on: string | null, go: (id: string | null) => void) =>
  menu(title, [...classes.map((k) => ({ id: `class-pick-${k.id}`, label: k.name, on: on === k.id, go: () => go(k.id) })), { id: "class-pick-none", label: "No class", on: !on, go: () => go(null) }]);
export const renameChat = async (c: Chat) => { const t = await askText({ id: "rename", title: "Rename chat", value: c.title, hint: "Name", yes: "Save" }); if (t) core.chats.rename(c.id, t); };
export const removeChat = async (c: Chat, gone?: () => void) => { if (await ask({ id: "delete", title: `Delete “${c.title}”?`, text: "It goes from your computer too. What Milo made in it stays in your Library.", yes: "Delete", bad: true })) core.chats.remove(c.id), gone?.(), say("Deleted"); };
export const chatMenu = (c: Chat, classes: Klass[], gone?: () => void) =>
  menu(c.title, [
    { id: "chat-rename", icon: "pen", label: "Rename", go: () => void renameChat(c) },
    { id: "chat-move", icon: "folder", label: "Move to a class", go: () => pickClass("Move to", classes, c.classId, (id) => (core.chats.move(c.id, id), say("Moved"))) },
    { id: "chat-delete", icon: "trash", label: "Delete", bad: true, go: () => void removeChat(c, gone) },
  ]);
/** Words without their marks, for the clipboard and for other apps. */
export const plain = (t: string) => stripMath(t.replace(/\$\$/g, "$").replace(/\\\[|\\\]|\\\(|\\\)/g, "$")).replace(/\*\*([^*]+)\*\*/g, "$1").replace(/^#{1,4}\s+/gm, "").replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1 ($2)").replace(/`([^`\n]+)`/g, "$1");
export const copy = (t: string) => void Clipboard.setStringAsync(plain(t)).then(() => say("Copied"));
export const shareWords = (t: string) => void Share.share({ message: plain(t) }).catch(() => {});

// ---------- something he made ----------
export const APP: Record<LibItem["app"] | "note" | "work", { icon: IconName; name: string }> = { doc: { icon: "page", name: "Paper" }, slides: { icon: "slides", name: "Slides" }, sheet: { icon: "grid", name: "Table" }, study: { icon: "cards", name: "Study set" }, sketch: { icon: "image", name: "Drawing" }, planner: { icon: "week", name: "Plan" }, note: { icon: "note", name: "Note" }, work: { icon: "done", name: "Homework" } };
export const openMade = (app: string, id: string) => router.push(app === "note" ? { pathname: "/note/[id]", params: { id } } : app === "work" ? { pathname: "/work/[id]", params: { id } } : app === "study" ? { pathname: "/set/[id]", params: { id } } : { pathname: "/item/[id]", params: { id } });
type As = "pdf" | "docx" | "pptx" | "xlsx" | "csv";
const AS: Partial<Record<LibItem["app"], [As, string][]>> = { doc: [["docx", "Word"], ["pdf", "PDF"]], slides: [["pptx", "PowerPoint"], ["pdf", "PDF"]], sheet: [["xlsx", "Excel"], ["csv", "CSV"], ["pdf", "PDF"]], sketch: [["pdf", "PDF"]], planner: [["pdf", "PDF"]], study: [["pdf", "PDF"]] };
export const waysToShare = (app: LibItem["app"]) => AS[app] ?? [];
export const shareAs = (it: LibItem) => menu("Share as", waysToShare(it.app).map(([as, name]) => ({ id: `share-${as}`, icon: APP[it.app].icon, label: name, go: () => void sendFile(() => core.library.file(it.id, as)) })));
/** Built here on the phone, then the phone's own share sheet. */
export async function sendFile(make: () => Promise<{ ok: true; uri: string; name: string; type?: string } | { ok: false; text: string }>) {
  say("Getting it ready");
  const r = await make().catch(() => ({ ok: false as const, text: "I couldn't make that file. Try again." }));
  if (!r.ok) return void ask({ id: "file-no", title: "No file this time", text: r.text, yes: "OK", no: "Close" });
  await Sharing.shareAsync(r.uri, { dialogTitle: r.name }).catch(() => say("I couldn't share that. Try again."));
}
export const itemMenu = (it: LibItem, classes: Klass[], gone?: () => void) =>
  menu(it.title, [
    { id: "item-share", icon: "share", label: "Share as a file", go: () => shareAs(it) },
    { id: "item-move", icon: "folder", label: "Move to a class", go: () => pickClass("Move to", classes, it.classId, (id) => (core.library.move(it.id, id), say("Moved"))) },
    { id: "item-delete", icon: "trash", label: "Delete", bad: true, go: () => void ask({ id: "delete", title: `Delete “${it.title}”?`, text: "It goes from your computer too.", yes: "Delete", bad: true }).then((y) => y && (gone?.(), core.library.remove(it.id), say("Deleted"))) },
  ]);
export const Note = ({ icon, children }: { icon: IconName; children: string }) => <View style={{ flexDirection: "row", gap: 9, alignItems: "flex-start" }}><View style={{ paddingTop: 2 }}><Icon k={icon} size={16} c={C.muted} /></View><Txt s={14} c={C.text2} style={{ flex: 1 }}>{children}</Txt></View>;
