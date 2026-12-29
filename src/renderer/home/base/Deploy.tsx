// The Deploy button is Milo: his face block, the lit step beside it, and the word. He is calm while he waits, looks up at your
// words when there are some, and looks down and works while he is out. The drawing only; AskBox (Shell.tsx) says what a press does.
import "./Deploy.css";

export type DeployMood = "rest" | "type" | "work";
const BODY = "M42 8H140L142 10V44L140 46H42Z";
const STARS: [number, number, number, number][] = [[56, 17, 0.5, 0.6], [64, 39, 0.45, 0.5], [90, 14.5, 0.55, 0.7], [110, 40, 0.5, 0.5], [127, 17, 0.7, 0.9], [134, 33, 0.45, 0.6], [82, 41, 0.4, 0.5], [118, 13, 0.4, 0.6]];
const Eyes = () => (<><rect x="10" y="19" width="8.8" height="8.5" /><rect x="24" y="19.4" width="8" height="8.1" /></>);
export default function Deploy({ mood, done, label, title, onClick, disabled }: { mood: DeployMood; /** how far along he is, 0 to 1, or null when nobody can say */ done: number | null; label: string; title: string; onClick: () => void; disabled?: boolean }) {
  const word = mood === "work" ? "Working" : "Deploy";
  return (
    <button className="bd" data-mood={mood} aria-label={label} title={title} onClick={onClick} disabled={disabled}>
      <svg width="142" height="46" viewBox="0 0 142 46" aria-hidden="true">
        <defs>
          <linearGradient id="bd-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9a72ff" /><stop offset=".5" stopColor="#6737dc" /><stop offset="1" stopColor="#33128c" /></linearGradient>
          <linearGradient id="bd-hot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#b594ff" /><stop offset=".5" stopColor="#7a49f0" /><stop offset="1" stopColor="#3f18a8" /></linearGradient>
          <radialGradient id="bd-glow" gradientUnits="userSpaceOnUse" cx="50" cy="47" r="66"><stop offset="0" stopColor="#e6d6ff" stopOpacity=".6" /><stop offset=".45" stopColor="#a57dff" stopOpacity=".22" /><stop offset="1" stopColor="#a57dff" stopOpacity="0" /></radialGradient>
          <linearGradient id="bd-face" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#231a3c" /><stop offset=".45" stopColor="#0b0815" /><stop offset="1" stopColor="#040208" /></linearGradient>
          <linearGradient id="bd-rim" gradientUnits="userSpaceOnUse" x1="42" y1="0" x2="142" y2="0"><stop offset="0" stopColor="#fff" /><stop offset=".55" stopColor="#eadfff" stopOpacity=".9" /><stop offset="1" stopColor="#cdb6ff" stopOpacity=".35" /></linearGradient>
          <linearGradient id="bd-step" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" /><stop offset=".35" stopColor="#cdb2ff" /><stop offset="1" stopColor="#5f2fd6" /></linearGradient>
          <filter id="bd-soft" x="-2" y="-2" width="5" height="5"><feGaussianBlur stdDeviation="2.8" /></filter>
        </defs>
        <path d={BODY} fill="url(#bd-body)" />
        <path className="bd-hot" d={BODY} fill="url(#bd-hot)" />
        <path d={BODY} fill="url(#bd-glow)" />
        <g className="bd-stars" fill="#fff">{STARS.map(([x, y, r, o]) => <circle key={x} cx={x} cy={y} r={r} opacity={o} />)}</g>
        <path d="M42 8.500H139.8" stroke="url(#bd-rim)" />
        <path d="M42 .5L47 8V46H42Z" fill="url(#bd-step)" />
        <path d="M2.5 0H42V46H2.500L0 43.500V2.500Z" fill="url(#bd-face)" />
        <path d="M.5 43.300V2.700L2.7 .5H42" fill="none" stroke="#fff" strokeOpacity=".72" />
        <g className="bd-look"><g className="bd-eyes"><g fill="#a678ff" filter="url(#bd-soft)"><Eyes /></g><g fill="#efe5ff"><Eyes /></g></g></g>
        {mood === "work" && (<><path d="M48 44.500H140" stroke="#fff" strokeOpacity=".28" strokeWidth="2" /><path className={done === null ? "bd-run" : ""} d={done === null ? "M48 44.500H76" : `M48 44.500H${(48 + 92 * Math.max(0.04, Math.min(1, done))).toFixed(1)}`} stroke="#fff" strokeWidth="2" /></>)}
        <text x="94.5" y={mood === "work" ? 31 : 32.5} textAnchor="middle" fill="#fff" fontSize={mood === "work" ? 15 : 16} fontWeight="650" letterSpacing="-.1">{word}</text>
      </svg>
    </button>
  );
}
