// "What Milo did": a timeline of every real thing Milo did for the student, with Undo where it can be undone.
// This is the trust layer: testers only let Milo work alone if they can see (and take back) what he did.
// The core (makeActivity) is pure: storage and undo handlers are passed in, so it's easy to unit test.

export type ActKind = "calendar" | "email_draft" | "email_sent" | "doc" | "memory" | "job" | "app" | "web" | "classes";
/** How sure Milo is that it really happened. "confirmed" = the service (Google, macOS) said it worked;
 *  "checked" = Milo looked at the finished result on screen; "tried" = Milo started but it isn't verified done. */
export type ProofLevel = "confirmed" | "checked" | "tried";
export type Proof = { level: ProofLevel; how: string };
export type UndoSpec = { type: string; data: Record<string, unknown> };
export type ActEntry = {
  id: string;
  at: number;
  kind: ActKind;
  title: string; // "Added “Stats study group” to your calendar"
  detail?: string;
  link?: string;
  undo?: UndoSpec; // present = can be undone
  noUndo?: string; // why it can't be undone, in plain words
  undone?: number; // when it was undone
  undoNote?: string; // only part of it could be taken back: what he said about it
  undoError?: string;
  proof?: Proof; // set it when you know better; otherwise proofOf() works it out from the kind
  source?: { label: string; url?: string }; // where a fact came from ("Syllabus, p.2")
};
/** Returns nothing when all of it was taken back, or his own words when only part was. */
export type UndoHandler = (data: Record<string, unknown>) => Promise<void | { text: string }>;
export type ActStore = { load: () => ActEntry[]; save: (all: ActEntry[]) => void };

const KEEP = 300;

/** What he says after undoing his edits in a paper. `missed`: the student changed the text around them since. (pure) */
export function undoneText(undone: number, missed: number): string {
  if (!missed) return "Your paper is back how it was.";
  const left = missed === 1 ? "The other one is still in your paper, because the text around it changed." : `The other ${missed} are still in your paper, because the text around them changed.`;
  return `I put back ${undone} of ${undone + missed} changes. ${left}`;
}

export function makeActivity(store: ActStore, opts: { now?: () => number; onChange?: (all: ActEntry[]) => void } = {}) {
  const now = opts.now ?? Date.now;
  let entries: ActEntry[] | null = null;
  const handlers = new Map<string, UndoHandler>();
  const all = () => (entries ??= store.load().filter((e) => e && e.id && e.title));
  const changed = () => {
    entries = all().slice(0, KEEP);
    store.save(entries);
    opts.onChange?.(entries);
  };
  let n = 0;

  return {
    /** Log something Milo did. Returns its id (to update it later, e.g. a draft that got sent). */
    record(e: Omit<ActEntry, "id" | "at"> & { at?: number }): string {
      const id = `${now().toString(36)}-${(n++).toString(36)}`;
      all().unshift({ ...e, id, at: e.at ?? now() });
      changed();
      return id;
    },
    /** Change an entry (the draft was sent, so it can't be undone by deleting the draft anymore). */
    update(id: string, patch: Partial<Omit<ActEntry, "id">>) {
      const e = all().find((x) => x.id === id);
      if (!e) return;
      Object.assign(e, patch);
      changed();
    },
    list(limit = 100): ActEntry[] {
      return all().slice(0, limit);
    },
    /** Entries since a time (for "what did you do while I was gone?"). Oldest first. */
    since(t: number): ActEntry[] {
      return all().filter((e) => e.at >= t).reverse();
    },
    onUndo(type: string, fn: UndoHandler) {
      handlers.set(type, fn);
    },
    canUndo(e: ActEntry): boolean {
      return !!e.undo && !e.undone && handlers.has(e.undo.type);
    },
    async undo(id: string): Promise<{ ok: boolean; text: string }> {
      const e = all().find((x) => x.id === id);
      if (!e) return { ok: false, text: "I can't find that one anymore." };
      if (e.undone) return { ok: true, text: "That's already undone." };
      if (!e.undo) return { ok: false, text: e.noUndo || "That one can't be undone." };
      const h = handlers.get(e.undo.type);
      if (!h) return { ok: false, text: "That one can't be undone." };
      try {
        const part = await h(e.undo.data);
        e.undone = now(); // (also after a part: a second run could add text twice)
        if (part) e.undoNote = part.text;
        delete e.undoError;
        changed();
        const backText: Record<string, string> = { doc_edits: undoneText(1, 0), doc_cite: "I took the sources back out of your paper.", discussion_delete: "I deleted that post." };
        return { ok: true, text: part?.text ?? backText[e.undo.type] ?? `Undone: ${e.title}` };
      } catch (err) {
        e.undoError = (err as Error).message.slice(0, 160);
        changed();
        return { ok: false, text: `I couldn't undo that: ${e.undoError}` };
      }
    },
    /** "Undo that": the newest thing that can still be undone. */
    async undoLast(): Promise<{ ok: boolean; text: string }> {
      const e = all().find((x) => !!x.undo && !x.undone && handlers.has(x.undo.type));
      if (!e) return { ok: false, text: "There's nothing I can undo right now." };
      return this.undo(e.id);
    },
    clear() {
      entries = [];
      changed();
    },
  };
}
export type Activity = ReturnType<typeof makeActivity>;

const SERVICE: Partial<Record<ActKind, string>> = {
  calendar: "Google Calendar saved it and gave it an ID.",
  email_draft: "Gmail saved the draft.",
  email_sent: "Gmail accepted and sent it.",
  doc: "Google Docs created the file.",
  memory: "Saved on this Mac.",
  app: "macOS opened it.",
  classes: "Saved to your class list.",
};

/** Proof for an entry: what was given, else worked out from what kind of thing it is (pure). Never claims more than it knows. */
export function proofOf(e: Pick<ActEntry, "kind" | "title" | "proof">): Proof {
  if (e.proof) return e.proof;
  if (e.kind === "job") {
    return /^Did: /.test(e.title)
      ? { level: "checked", how: "I checked the finished result on screen before calling it done." }
      : { level: "tried", how: "Not finished. Open it to see where I stopped." };
  }
  const svc = SERVICE[e.kind];
  return svc ? { level: "confirmed", how: svc } : { level: "tried", how: "I did this, but couldn't double-check the result." };
}

/** One short spoken line for "what did you do?" (pure). */
export function sayActivity(list: ActEntry[], sinceLabel = "today"): string {
  const done = list.filter((e) => !e.undone);
  if (!done.length) return `I haven't done anything ${sinceLabel} yet.`;
  const top = done.slice(0, 3).map((e) => e.title.replace(/\.$/, ""));
  const more = done.length - top.length;
  return `${sinceLabel[0].toUpperCase()}${sinceLabel.slice(1)} I ${top.length === 1 ? "did one thing" : `did ${done.length} things`}: ${top.join("; ")}${more > 0 ? `, and ${more} more` : ""}. They're all in What I did, with Undo.`;
}

/** Proof for posts Milo made, from reading the topic back. seen = how many showed up, -1 = the read-back failed.
 *  Only an all-found read-back is "confirmed"; a failed one says so (RC4: never claimed as checked). (pure) */
export function postProof(posted: number, seen: number): Proof {
  const n = `${posted} post${posted > 1 ? "s" : ""}`;
  if (seen >= posted) return { level: "confirmed", how: `Read the topic back from D2L: all ${posted} post${posted > 1 ? "s are" : " is"} there.` };
  if (seen < 0) return { level: "tried", how: `D2L said it saved ${n}, but I couldn't read the topic back to check.` };
  return { level: "tried", how: `D2L said it saved ${n}, but only ${seen} showed up when I read it back. Check the topic.` };
}
