// What the screens (src/app, src/ui) may ask of the rest of the phone app (src/core). The screens never import ../../src/main directly
// except types and pure helpers. `use*` are React hooks that render again when the thing changes. Everything here is also in demo.ts, with made-up
// data and no network (for building screens, for pictures, and for Apple's reviewer).
import type { Chat, Msg } from "../../../src/main/chatShape";
import type { LibItem } from "../../../src/main/library";
import type { WorkItem } from "../../../src/main/work";
import type { Klass } from "../../../src/main/classes";
import type { Month } from "../../../src/main/monthLimit";
import type { StudyItem } from "../../../src/main/kit";
export type { Chat, Msg, LibItem, WorkItem, Klass, Month, StudyItem };

export type Say = { ok: true } | { ok: false; text: string }; // text: a line for the student
export type Account = { state: "none" | "guest" | "in" | "again"; email: string; name: string };
export type Net = { online: boolean; synced: number; /** the account has no room */ full: boolean };
export type Due = { key: string; title: string; course: string; classId: string | null; due: string | null; allDay?: boolean; kind: string; done: boolean; url?: string; mine: boolean };
export type DueAll = { items: Due[]; /** when a Mac last read the school, 0 = never */ read: number; from: string };
export type NewFile = { uri: string; name: string; type?: string };
export type FileRow = { id: string; title: string; kind: string; at: number; /** here = can be opened now */ state: "here" | "away" | "going" | "words" };
export type Step = { text: string; state: "doing" | "done" | "failed" };
/** An answer on its way. words grow. */
export type Live = { chatId: string; words: string; steps: Step[] };
export type Offer = { /** Milo offers to do it on the Mac: the card shows exactly these words */ text: string; chatId: string; /** how many files of the chat go along */ files?: number };
export type MacState = { linked: boolean; name: string; on: boolean; seen: number };
export type JobNow = { id: string; chatId: string; text: string; at: number; state: "waiting" | "got" | "working" | "asks" | "done" | "stopped" | "failed" | "refused" | "late"; steps: Step[]; question: { id: string; text: string; choices: string[] } | null; end: string; /** one plain line about where it is */ line?: string; /** they said stop, the Mac hasn't yet */ stopping?: boolean; /** their answer is on its way */ answered?: boolean; /** how many files went along */ files?: number };
export type How = "teach" | "help" | "do";
export type Review = { classId: string | null; name: string; topic: string; due: number; mastery: number | null };
export type Remind = { on: boolean; /** hours before */ before: number; study: boolean; /** the class and the title on the lock screen: only when they turn it on */ names?: boolean };
export type Note = { id: string; title: string; classId: string | null; course: string; body: string; at: number };

export interface Core {
  start(): Promise<void>;
  /** small things the screens remember (a draft, "seen this"). In memory after start(); emptied when they sign out */
  keep: { get(k: string): string | null; set(k: string, v: string | null): void };
  /** the made-up student is shown on this phone (the reviewer's email on the sign-in page). leave(): a clean start again */
  demo?: { use(): boolean; leave(): Promise<void> };
  account: {
    use(): Account;
    setName(n: string): void;
    guest(): Promise<Say>;
    sendCode(email: string): Promise<Say>;
    /** the 6 numbers from the email, or its link pasted in. Tapping the link on any device also signs in: `use()` changes by itself */
    verify(email: string, code: string): Promise<Say>;
    /** ok false: something isn't in the account yet (text says what), and nothing was done. Asked again within a minute it goes on. Then the app starts itself again.
     * A guest: the nameless account on the server is deleted too. If it can't be reached, ok is false every time and the phone stays as it is ("Try again") */
    signOut(): Promise<Say>;
    remove(): Promise<Say>;
    /** they said yes to their words going to the AI service (when), 0 = not yet. Nothing is sent before */
    useConsent(): number;
    consent(yes: boolean): void;
    useMonth(): Month | null;
  };
  net: { use(): Net; syncNow(): Promise<void> };
  chats: {
    use(): Chat[];
    useLive(chatId: string | null): Live | null;
    /** what he offers under the last answer */
    useOffer(chatId: string | null): Offer | null;
    /** no chatId: a new chat. Gives the chat's id at once; the answer arrives through use() and useLive() */
    send(a: { chatId?: string; classId?: string | null; text: string; files?: NewFile[]; how?: How }): { chatId: string; done: Promise<Say> };
    stop(chatId: string): void;
    /** ask the last question again */
    again(chatId: string): void;
    rename(id: string, title: string): void;
    move(id: string, classId: string | null): void;
    remove(id: string): void;
    search(q: string): { chat: Chat; line: string }[];
    wrong(chatId: string, msgId: string, note: string): Promise<Say>;
  };
  files: { use(chatId: string): FileRow[]; /** a place on the phone it can be shown and shared from */ open(id: string): Promise<{ ok: true; uri: string; type: string; name: string } | { ok: false; text: string }>; drop(chatId: string, id: string): void };
  classes: { use(): Klass[]; add(name: string, code?: string): Say; rename(id: string, name: string): Say; remove(id: string): void };
  library: {
    use(f?: { classId?: string | null }): LibItem[];
    useWork(f?: { classId?: string | null }): WorkItem[];
    move(id: string, classId: string | null): void;
    remove(id: string): void;
    removeWork(id: string): void;
    /** ask for a change in words, in the chat it belongs to or a new one */
    change(id: string, ask: string): { chatId: string; done: Promise<Say> };
    /** builds the file on the phone */
    file(id: string, as: "pdf" | "docx" | "pptx" | "xlsx" | "csv"): Promise<{ ok: true; uri: string; name: string } | { ok: false; text: string }>;
    /** a whole page of HTML that shows it (paper, slides, drawing) */
    page(id: string): string;
  };
  notes: { use(f?: { classId?: string | null }): Note[]; save(n: Partial<Note> & { body: string }): Note; remove(id: string): void };
  study: {
    useToday(): Review[];
    /** makes a set; it is a library item when done */
    make(a: { request: string; mode: "cards" | "practice" | "test" | "learn"; count: number; classId: string | null }): Promise<{ ok: true; id: string } | { ok: false; text: string; /** not enough left this month for all of them: this many would do */ fits?: number }>;
    items(id: string): { items: StudyItem[]; at: number; right: number; wrong: number };
    /** where they are in it, kept for both devices */
    place(id: string, at: number): void;
    mark(setId: string, item: StudyItem, right: boolean): void;
    check(item: StudyItem, answer: string): Promise<{ ok: true; right: boolean; say: string } | { ok: false; text: string }>;
    review(classId: string | null): Promise<{ ok: true; id: string } | { ok: false; text: string }>;
  };
  due: { use(): DueAll; add(d: { title: string; classId: string | null; due: string; allDay: boolean; kind?: string }): void; edit(key: string, d: Partial<Due>): void; done(key: string, yes: boolean): void; remove(key: string): void; useRemind(): Remind; setRemind(r: Remind): Promise<Say> };
  mac: { use(): MacState; useJobs(): JobNow[]; link(code: string): Promise<Say>; unlink(): Promise<void>; /** only ever from the student's tap */ start(o: Offer & { /** only these files of the chat. Left out: all of them */ ids?: string[] }): Promise<Say>; answer(id: string, questionId: string, text: string): Promise<Say>; stop(id: string): Promise<Say> };
  voice: { /** speech to words, on the phone */ listen(on: { words: (t: string, final: boolean) => void; end: (why?: string) => void }): Promise<{ stop: () => void }>; speak(text: string, end?: () => void): void; hush(): void };
  memory: { use(): string[]; forget(f: string): void; forgetAll(): Promise<Say>; useVoice(): { on: boolean; card: string[]; samples: { id: string; title: string; words: number }[] }; addTalk(text: string): Promise<Say>; setVoice(on: boolean): void; dropSample(id: string): void };
  /** something shared into Aevos from another app, waiting for a chat */
  shared: { use(): { text: string; files: NewFile[] } | null; clear(): void };
}
