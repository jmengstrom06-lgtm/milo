// The student's clipboard, kept whole while Milo borrows it: a screenshot, formatted text, copied files, not only plain words.
import { clipboard, ClipboardItem, type ClipboardBookmark } from "electron";

/** By format, in the clipboard's own names. */
export type Saved = Record<string, Blob | ClipboardBookmark>;

// Not taken along: the search field's own pasteboard (Milo never touches it), and the browser's bookkeeping for "web ..." formats,
// which is made again when those are written.
const NOT = /^electron application\/findtext$|format="(?:org\.w3\.web-custom-format\.|application\/web;type="custom\/format)/;
// The same picture in other wrappings (a screenshot of a big screen is tens of MB in each): the PNG is enough.
const PICTURE = /format="(?:public\.(?:png|tiff|jpeg)|Apple PNG pasteboard type|NeXT TIFF v4\.0 pasteboard type)"$/;

/** Everything on the clipboard that can be read. Read to the end here: what a read gives is only fetched when asked for. */
export async function saveClipboard(): Promise<Saved> {
  const got: Saved = {};
  for (const item of await clipboard.read().catch(() => [])) {
    for (const type of item.types) {
      if (NOT.test(type) || (got["image/png"] && PICTURE.test(type))) continue;
      const v = await item.getType(type).catch(() => null);
      if (v && !(type.startsWith("image/") && v instanceof Blob && !v.size)) got[type] = v; // (a picture it couldn't read comes as nothing)
    }
  }
  if (!Object.keys(got).length) {
    const text = await clipboard.readText().catch(() => "");
    if (text) got["text/plain"] = new Blob([text]);
  }
  return got;
}

/** Put it back as it was. One format that can't be written doesn't cost the others. */
export async function putBack(saved: Saved): Promise<void> {
  const types = Object.keys(saved);
  if (!types.length) return clipboard.clear();
  const write = async (some: string[]) => {
    try {
      await clipboard.write([new ClipboardItem(Object.fromEntries(some.map((t) => [t, saved[t]])))]);
      return true;
    } catch {
      return false;
    }
  };
  if (await write(types)) return;
  // (a write that fails leaves what was there, so the last one that worked is what stays)
  let good: string[] = [];
  for (const t of types) if (await write([...good, t])) good = [...good, t];
  if (good.length) return;
  // (never Milo's words in place of theirs)
  const text = saved["text/plain"];
  if (text instanceof Blob) await clipboard.writeText(await text.text());
  else clipboard.clear();
}

const TURN_MS = 20_000; // (a paste gives up by itself after 15 s, in hands.ts)
const BACK_MS = 5_000;
let line: Promise<unknown> = Promise.resolve();
const within = <T>(p: Promise<T>, ms: number): Promise<T> => {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error("That took too long. Try again.")), ms)))]).finally(() => clearTimeout(t));
};
/**
 * Borrow the clipboard: keep what the student has on it, do `use`, and put theirs back, also when `use` fails. (`keep`: what is on it
 * now is theirs.) One at a time: whoever asks meanwhile waits. One that hangs loses its turn: theirs goes back, and the next one starts.
 */
export function borrowClipboard<T>(use: () => Promise<T>, keep: (got: T) => boolean = () => false): Promise<T> {
  const turn = async () => {
    let saved: Saved | null = null, late = false, kept = false;
    const work = async () => {
      const s = await saveClipboard();
      if (late) throw new Error("late"); // (somebody else's turn by now: nothing is touched. Nobody hears this)
      saved = s;
      const got = await use();
      kept = keep(got);
      return got;
    };
    try {
      return await within(work(), TURN_MS);
    } finally {
      late = true;
      if (saved && !kept) await within(putBack(saved), BACK_MS).catch(() => {});
    }
  };
  const mine = line.then(turn);
  line = mine.catch(() => {});
  return mine;
}
