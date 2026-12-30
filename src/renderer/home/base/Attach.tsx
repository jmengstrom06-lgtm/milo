// Files on their way into a chat: picked, dropped or pasted, read on this Mac, shown as small tags above the words.
import { useRef, useState } from "react";
import { FILE_TYPES, NO_SCAN, pdfPictures, readFile, type Ready } from "./files";
import { Icon } from "./Shell";

type Milo = Window["milo"];
export type ChatFile = { id: string; title: string };
export type Attached = { list: Ready[]; reading: number; note: string; add: (f: File[]) => Promise<void>; remove: (key: string) => void; clear: () => void; pick: () => void; keep: () => Promise<ChatFile[] | null>; input: React.ReactNode };
const MOST = 10, SCAN_PAGES = 10;

export function useAttach(M: Milo): Attached {
  const [list, setList] = useState<Ready[]>([]);
  const [reading, setReading] = useState(0);
  const [note, setNote] = useState("");
  const el = useRef<HTMLInputElement>(null);
  const now = useRef(list);
  now.current = list;
  const round = useRef(0); // cleared meanwhile: what was still being read isn't added
  const add = async (files: File[]) => {
    const mine = round.current, bad: string[] = [], room = MOST - now.current.length;
    setNote("");
    if (files.length > room) bad.push("Ten files is the most in one chat.");
    const take = files.slice(0, Math.max(0, room));
    setReading((n) => n + take.length);
    for (const f of take) {
      const x = await readFile(M, f);
      setReading((n) => Math.max(0, n - 1));
      if (round.current !== mine) return;
      if (x.ok) {
        setList((l) => [...l, x.file]);
        if (x.file.cut) bad.push(`${x.file.title}: ${x.file.cut}`);
      } else bad.push(`${x.name}: ${x.why}`);
    }
    if (bad.length) setNote(bad.join(" "));
  };
  /** Kept on this Mac for the chat they go into. Null when one couldn't be. */
  const keep = async (): Promise<ChatFile[] | null> => {
    const out: ChatFile[] = [];
    if (now.current.some((f) => f.scan)) setReading((n) => n + 1); // (a scan takes a while: it says so, and Deploy waits)
    try {
      return await put(out);
    } finally {
      setReading((n) => Math.max(0, n - 1));
    }
  };
  const put = async (out: ChatFile[]): Promise<ChatFile[] | null> => {
    for (const f of now.current) {
      let pics = f.pic ? [f.pic.src] : [];
      if (f.scan) {
        // a scan has no words: its pages go along as pictures
        const p = await pdfPictures(f.file).catch(() => null);
        for (let i = 1; p && i <= Math.min(SCAN_PAGES, p.count); i++) pics.push(...(await p.draw(i, 1200).then((x) => [x.src], () => [])));
        p?.close();
        if (!pics.length) return setNote(`${f.title}: ${NO_SCAN}`), null;
      }
      const r = await M.friends<{ id: string }>({ do: "file_put", title: f.title, kind: f.kind as never, parts: f.parts, pics, name: f.file.name, bytes: await f.file.arrayBuffer().catch(() => undefined) }).catch(() => null);
      if (!r?.ok && out.length) void M.friends({ do: "file_drop", ids: out.map((x) => x.id) }).catch(() => {});
      if (!r?.ok) return setNote(`${f.title}: ${r?.text ?? "I couldn't keep that file."}`), null;
      out.push({ id: r.id, title: f.title });
    }
    clear();
    return out;
  };
  const clear = () => (round.current++, setList([]), setReading(0), setNote(""));
  return {
    list,
    reading,
    note,
    add,
    keep,
    clear,
    remove: (key) => setList((l) => l.filter((f) => f.key !== key)),
    pick: () => el.current?.click(),
    input: <input ref={el} type="file" multiple accept={FILE_TYPES} hidden onChange={(e) => (e.target.files?.length && void add([...e.target.files]), (e.target.value = ""))} />,
  };
}
/** What is attached, and what this chat already uses. */
export function Tags({ a, using, onDrop, onOpen }: { a: Attached; using: ChatFile[]; onDrop: (id: string) => void; /** open the file itself. Words: why it couldn't be */ onOpen?: (id: string) => Promise<string> }) {
  const [at, setAt] = useState<{ id: string; say: string; busy?: true } | null>(null);
  const open = async (id: string) => {
    if (at?.busy || !onOpen) return;
    setAt({ id, say: "Getting your file", busy: true });
    const why = await onOpen(id).catch(() => "Couldn't get your file. Try again.");
    setAt(why ? { id, say: why } : null);
  };
  if (!a.list.length && !a.reading && !a.note && !using.length) return null;
  return (
    <div className="bx-files">
      {using.map((f) => (
        <span key={f.id} data-kept=""><Icon k="file" size={15} /> <b role={onOpen ? "button" : undefined} tabIndex={onOpen ? 0 : undefined} title={onOpen ? `Open ${f.title}` : undefined} data-open={onOpen ? "" : undefined} onClick={() => void open(f.id)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), void open(f.id))}>{f.title}</b><button aria-label={`Stop using ${f.title}`} title="Stop using it in this chat" onClick={() => onDrop(f.id)}><Icon k="x" size={13} /></button></span>
      ))}
      {a.list.map((f) => (
        <span key={f.key}>{f.pic ? <img src={f.pic.src} alt="" /> : <Icon k="file" size={15} />} <b>{f.title}</b><button aria-label={`Take out ${f.title}`} onClick={() => a.remove(f.key)}><Icon k="x" size={13} /></button></span>
      ))}
      {at && using.some((f) => f.id === at.id) && (at.busy ? <em role="status">{at.say}</em> : <p role="alert">{at.say}</p>)}
      {a.reading > 0 && <em role="status">{a.reading > 1 ? `Reading ${a.reading} files` : "Reading it"}</em>}
      {a.note && <p role="alert">{a.note}</p>}
    </div>
  );
}
