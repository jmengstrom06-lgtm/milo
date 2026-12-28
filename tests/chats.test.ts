import { describe, expect, it } from "vitest";
import { classIn, classOfChat, findChats, has, type PastChat } from "../src/renderer/home/base/chats";

const classes = [{ id: "cj", name: "Introduction to Criminal Justice" }, { id: "st", name: "Business Statistics" }, { id: "ac", name: "Financial Accounting" }, { id: "ac2", name: "Managerial Accounting" }];
const chat = (id: string, title: string, x: Partial<PastChat> = {}): PastChat => ({ id, title, classId: null, at: Number(id.replace(/\D/g, "")) || 1, messages: [{ role: "user", text: title, at: 1 }], ...x });

describe("a chat sits under its class", () => {
  it("by the class named, or a word only that class has", () => {
    expect(classIn("Teach me strain theory (for Introduction to Criminal Justice)", classes)).toBe("cj");
    expect(classIn("quiz me for criminal law", classes)).toBe("cj");
    expect(classIn("help with my statistics homework", classes)).toBe("st");
  });
  it("never by a word two classes share, or one many classes have", () => {
    expect(classIn("accounting help", classes)).toBeNull();
    expect(classIn("introduction to business", classes)).toBeNull();
    expect(classIn("what's due this week", classes)).toBeNull();
  });
  it("where it was started wins, and a move by the student is never undone", () => {
    expect(classOfChat(chat("c1", "statistics", { classId: "cj" }), classes)).toBe("cj");
    expect(classOfChat(chat("c1", "statistics", { classId: null, set: true }), classes)).toBeNull();
    expect(classOfChat(chat("c1", "statistics", { classId: "a class that is gone" }), classes)).toBe("st");
  });
});
describe("finding a past chat", () => {
  const all = [chat("c1", "Strain theory", { messages: [{ role: "user", text: "Strain theory", at: 1 }, { role: "milo", text: "Merton said the gap between goals and means pushes people toward crime.", at: 2 }] }), chat("c2", "Merton quiz"), chat("c3", "Z scores", { classId: "st", messages: [{ role: "work", text: "3 steps merton", at: 1 }] })];
  it("looks inside the messages, shows the words around it, title matches first", () => {
    const f = findChats(all, "merton");
    expect(f.map((x) => x.chat.id)).toEqual(["c2", "c1"]); // (his step list is not the chat)
    expect([f[1].hit, f[1].after.slice(0, 5)]).toEqual(["Merton", " said"]);
  });
  it("every word must be there, half a word is enough, class names count", () => {
    expect(findChats(all, "strain crime").map((x) => x.chat.id)).toEqual(["c1"]);
    expect(findChats(all, "stra").map((x) => x.chat.id)).toEqual(["c1"]);
    expect(findChats(all, "merton banana")).toEqual([]);
    expect(findChats(all, "statistics", (id) => (id === "st" ? "Business Statistics" : "")).map((x) => x.chat.id)).toEqual(["c3"]);
    expect(findChats(all, "  ")).toEqual([]);
    expect(findChats(all, "(.*")).toEqual([]);
  });
  it("the rest of the library is searched the same way", () => expect([has("Chapter 4 notes", "chap 4"), has("Chapter 4 notes", "chap 5"), has("x", "")]).toEqual([true, false, true]));
});
