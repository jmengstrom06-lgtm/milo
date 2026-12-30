// The dots by a class's name: give it another name, or take it off the list. Only for a class they typed: one from the school
// is the school's, and would come back with its own name at the next read.
import { useEffect, useRef, useState } from "react";
import Drop from "./Drop";
import { REMOVE_ASK } from "./firstLogic";
import { Icon } from "./Shell";

export default function ClassMenu({ name, onName, onRemove }: { name: string; /** false: it couldn't be, and it was said why */ onName: (n: string) => Promise<boolean>; onRemove: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const over = useRef(false);
  useEffect(() => void (over.current = text === null), [text]);
  const save = async () => {
    if (over.current || text === null) return; // (Escape, or Enter and then the blur it makes)
    over.current = true;
    const n = text.trim().replace(/\s+/g, " ");
    if (!n || n === name || (await onName(n))) return setText(null);
    over.current = false;
  };
  if (text !== null) return <input className="bx-rename bc-rename" aria-label="Name this class" autoFocus value={text} maxLength={60} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={() => void save()} onKeyDown={(e) => (e.key === "Enter" ? void save() : e.key === "Escape" && ((over.current = true), setText(null)))} />;
  return (
    <Drop className="bc-menu" label={`More for ${name}`} name={`More for ${name}`} button={<Icon k="dots" size={18} />}>
      {(close) => (
        <>
          <button onClick={() => (close(), setText(name))}>Rename</button>
          <button onClick={() => (close(), window.confirm(REMOVE_ASK(name)) && onRemove())}>Remove</button>
        </>
      )}
    </Drop>
  );
}
