// Milo's real character art (from the approved design sheet): one image per pose, all cut to the same frame so
// they line up when he switches. He breathes, blinks, talks (mouth frames), pops into each new pose, hops when
// he celebrates and wiggles while he writes. Used by the desktop overlay and by Home base.
import { useEffect, useState } from "react";
import blinkArt from "./assets/milo/blink.webp";
import celebrateArt from "./assets/milo/celebrate.webp";
import happyArt from "./assets/milo/happy.webp";
import idleArt from "./assets/milo/idle.webp";
import pointArt from "./assets/milo/point.webp";
import talkArt from "./assets/milo/talk.webp";
import thinkArt from "./assets/milo/think.webp";
import waveArt from "./assets/milo/wave.webp";
import writeArt from "./assets/milo/write.webp";
import scarfArt from "./assets/milo/scarf.webp";
import { currentScarf } from "./schools";

export type Pose = "idle" | "happy" | "wave" | "celebrate" | "think" | "point" | "write" | "sleep";

const ART = { idle: idleArt, happy: happyArt, wave: waveArt, celebrate: celebrateArt, think: thinkArt, point: pointArt, write: writeArt, talk: talkArt, blink: blinkArt };
type Frame = keyof typeof ART;
/** Each pose's picture (share cards draw these). */
export const POSE_ART: Record<Pose, string> = { ...ART, sleep: blinkArt };
const FRAMES = Object.keys(ART) as Frame[];
/** The art's width for its height (every frame is cut the same). */
export const ASPECT = 424 / 480;

/** Which picture shows right now. Talking swaps the mouth frames; idle blinks; sleep keeps the eyes shut. (pure) */
export function frameFor(pose: Pose, speaking: boolean, mouthOpen: boolean, blinking: boolean): Frame {
  if (pose === "sleep") return "blink";
  if (speaking && (pose === "idle" || pose === "happy")) return mouthOpen ? "talk" : "idle";
  if (blinking && pose === "idle") return "blink";
  return pose;
}

const CSS = `
@keyframes miloBreathe{0%,100%{transform:translateY(0) scale(1,1)}50%{transform:translateY(-2.5%) scale(1.012,1.022)}}
@keyframes miloHop{0%,100%{transform:translateY(0) scale(1,1)}30%{transform:translateY(-14%) scale(.96,1.05)}55%{transform:translateY(0) scale(1.07,.92)}70%{transform:translateY(-5%) scale(1,1)}85%{transform:translateY(0) scale(1.03,.97)}}
@keyframes miloWiggle{0%,100%{transform:rotate(0)}25%{transform:rotate(-1.6deg)}75%{transform:rotate(1.6deg)}}
@keyframes miloPop{0%{transform:scale(.9,1.08)}55%{transform:scale(1.05,.95)}100%{transform:scale(1,1)}}
.miloart__move{width:100%;height:100%;transform-origin:50% 100%;animation:miloBreathe 3.2s ease-in-out infinite}
.miloart--celebrate .miloart__move{animation:miloHop 1.1s ease-in-out infinite}
.miloart--write .miloart__move{animation:miloWiggle .5s ease-in-out infinite}
.miloart--sleep .miloart__move{animation-duration:5s}
.miloart__pop{position:relative;width:100%;height:100%;transform-origin:50% 100%;animation:miloPop .45s cubic-bezier(.34,1.56,.64,1)}
.miloart__pop img{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;user-select:none}
@keyframes miloScarf{0%{transform:translateY(-22%) scale(1.15);opacity:0}45%{transform:translateY(3%) scale(.97);opacity:1}70%{transform:translateY(-1.5%) scale(1.01)}100%{transform:none;opacity:1}}
.miloart__scarf{position:absolute;inset:0;transform-origin:50% 60%;animation:miloScarf .7s cubic-bezier(.34,1.4,.64,1) both}
@media (prefers-reduced-motion: reduce){.miloart__move,.miloart__pop,.miloart__scarf{animation:none!important}}
`;
let styled = false;
function useStyles() {
  if (styled || typeof document === "undefined") return;
  styled = true;
  const el = document.createElement("style");
  el.textContent = CSS;
  document.head.appendChild(el);
}

/** The school scarf color, kept in step across windows (the student can change it on Home base). */
export function useScarf(): string | undefined {
  const [c, setC] = useState(() => currentScarf());
  useEffect(() => {
    const on = () => setC(currentScarf());
    window.addEventListener("milo-school", on);
    window.addEventListener("storage", on);
    return () => (window.removeEventListener("milo-school", on), window.removeEventListener("storage", on));
  }, []);
  return c;
}

export default function MiloArt({ pose, speaking = false, height, flip = false, title, scarf }: { pose: Pose; speaking?: boolean; height: number; flip?: boolean; title?: string; scarf?: string | null }) {
  useStyles();
  const schoolScarf = useScarf();
  const scarfColor = scarf === null ? undefined : scarf ?? schoolScarf;
  const [mouth, setMouth] = useState(false);
  const [blink, setBlink] = useState(false);
  useEffect(() => {
    if (!speaking) return setMouth(false);
    const t = setInterval(() => setMouth((m) => !m), 170);
    return () => clearInterval(t);
  }, [speaking]);
  useEffect(() => {
    let alive = true;
    let t: ReturnType<typeof setTimeout>;
    const next = () => {
      t = setTimeout(() => {
        if (!alive) return;
        setBlink(true);
        setTimeout(() => alive && setBlink(false), 140);
        next();
      }, 2800 + Math.random() * 3200);
    };
    next();
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, []);
  const show = frameFor(pose, speaking, mouth, blink);
  return (
    <div
      className={`miloart miloart--${pose}`}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{ width: Math.round(height * ASPECT), height, flex: "none", transform: flip ? "scaleX(-1)" : undefined }}
    >
      <div className="miloart__move">
        {/* every frame stays loaded; only the current one is visible, so swaps never flicker */}
        <div className="miloart__pop" key={pose}>
          {FRAMES.map((f) => (
            <img key={f} src={ART[f]} alt="" draggable={false} style={{ opacity: f === show ? 1 : 0 }} />
          ))}
          {scarfColor && (
            <div className="miloart__scarf" key={scarfColor}>
              {/* the scarf is drawn in white; its school color is laid on and its knit shading multiplied back over */}
              <div style={{ position: "absolute", inset: 0, background: scarfColor, WebkitMaskImage: `url(${scarfArt})`, maskImage: `url(${scarfArt})`, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" }} />
              <img src={scarfArt} alt="" draggable={false} style={{ mixBlendMode: "multiply" }} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
