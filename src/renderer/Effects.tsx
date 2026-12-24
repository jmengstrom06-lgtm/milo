import { useMemo } from "react";
import { ON_SCREEN } from "./onScreen";

// Glowing marker ring that draws itself around the target, plus a soft spotlight.
// label: "Part A of 3" on the box while a problem with parts is being taught (nothing for a single part).
export function Highlight({ box, dim, locked, warn, label, faded }: { box: MiloBox; dim: boolean; locked?: boolean; warn?: boolean; label?: string; faded?: boolean }) {
  const pad = locked ? 6 : 10;
  const w = box.width + pad * 2;
  const h = box.height + pad * 2;
  const perim = 2 * (w + h);
  return (
    <div
      className={`hl ${dim ? "hl--dim" : ""} ${locked ? "hl--locked" : ""} ${warn ? "hl--warn" : ""} ${faded ? "hl--moving" : ""}`}
      style={{ left: box.x - pad, top: box.y - pad, width: w, height: h }}
    >
      <svg width={w} height={h} className="hl__svg">
        <rect
          x={3}
          y={3}
          width={w - 6}
          height={h - 6}
          rx={14}
          className="hl__ring"
          style={{ strokeDasharray: perim, strokeDashoffset: perim }}
        />
      </svg>
      {label ? <span className="hl__label">{label}</span> : null}
    </div>
  );
}

/** The tiny control strip under the box: "Part A of 3 · Next · Back · Do it for me". Same moves as the voice controls. */
/** The problem is not on screen (or the page changed): one line where the box was, and "Look again". */
export function BoxHint(p: { at: MiloBox; line: string; hover: (on: boolean) => void; onLookAgain: () => void }) {
  const left = Math.min(Math.max(8, p.at.x), Math.max(8, window.innerWidth - 360));
  const top = Math.min(Math.max(8, p.at.y), Math.max(8, window.innerHeight - 56));
  return (
    <div className="part-strip box-hint" style={{ left, top }} onMouseEnter={() => p.hover(true)} onMouseMove={() => p.hover(true)} onMouseLeave={() => p.hover(false)}>
      <span className="part-strip__label">{p.line}</span>
      <span className="part-strip__dot">·</span>
      <button className="part-strip__btn" onClick={p.onLookAgain} title="Milo looks at your screen again to find it">
        Look again
      </button>
    </div>
  );
}

export function PartStrip(p: {
  box: MiloBox;
  label: string;
  mode: MiloMode;
  canNext: boolean;
  canBack: boolean;
  hover: (on: boolean) => void;
  onNext: () => void;
  onBack: () => void;
  onDoIt: () => void;
}) {
  const below = p.box.y + p.box.height + 14;
  const top = typeof window !== "undefined" && below + 34 > window.innerHeight ? Math.max(4, p.box.y - 44) : below;
  return (
    <div
      className="part-strip"
      style={{ left: Math.max(4, p.box.x - 6), top }}
      onMouseEnter={() => p.hover(true)}
      onMouseMove={() => p.hover(true)}
      onMouseLeave={() => p.hover(false)}
    >
      <span className="part-strip__label">{p.label}</span>
      <span className="part-strip__dot">·</span>
      <button className="part-strip__btn" onClick={p.onNext} disabled={!p.canNext} title="Next part (say “next”, or Right Arrow)">
        Next
      </button>
      <span className="part-strip__dot">·</span>
      <button className="part-strip__btn" onClick={p.onBack} disabled={!p.canBack} title="Go back a part (say “go back”, or Left Arrow)">
        Back
      </button>
      {p.mode !== "do" && (
        <>
          <span className="part-strip__dot">·</span>
          <button className="part-strip__btn" onClick={p.onDoIt} title="Milo works every part and shows the work. Nothing is turned in.">
            Do it for me
          </button>
        </>
      )}
    </div>
  );
}

// Confetti burst from a point.
export function Confetti({ x, y, seed, colors: palette, z }: { x: number; y: number; seed: number; colors?: string[]; z?: number }) {
  const bits = useMemo(() => {
    const colors = palette?.length ? palette : ["#ffcf3f", "#ff6b6b", "#4dabf7", "#51cf66", "#b197fc", "#ff922b"];
    return Array.from({ length: 70 }).map((_, i) => {
      const angle = Math.random() * Math.PI * 2;
      const dist = 120 + Math.random() * 260;
      return {
        id: `${seed}-${i}`,
        dx: Math.cos(angle) * dist,
        dy: Math.sin(angle) * dist - 120,
        rot: Math.random() * 720 - 360,
        color: colors[i % colors.length],
        delay: Math.random() * 0.08,
        w: 6 + Math.random() * 6,
      };
    });
  }, [seed]);

  return (
    <div className="confetti" style={{ left: x, top: y, zIndex: z }}>
      {bits.map((b) => (
        <span
          key={b.id}
          style={
            {
              background: b.color,
              width: b.w,
              height: b.w * 0.45,
              animationDelay: `${b.delay}s`,
              "--dx": `${b.dx}px`,
              "--dy": `${b.dy}px`,
              "--rot": `${b.rot}deg`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

// Comic-style speech bubble above Milo.
export function Bubble({ text, style, heard, live }: { text: string; style: React.CSSProperties; heard?: boolean; live?: boolean }) {
  // live: words still arriving (faded); they turn solid when the line is done
  return (
    <div className={`${ON_SCREEN.bubble} ${heard ? "bubble-say--heard" : ""} ${live ? "bubble-say--live" : ""}`} style={style}>
      {text}
    </div>
  );
}
