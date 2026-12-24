import katex from "katex";

/** Is what stands between two dollar signs math, and not two amounts of money ("$6 now and $8 later")? What begins with a
 *  number is money unless it is a number or a formula from sign to sign; plain words between spaces are no math either. */
function isMath(body: string, after: string): boolean {
  const words = body.replace(/\\(?:text|mathrm|textbf|operatorname)\s*\{[^{}]*\}|\\[a-zA-Z]+/g, "");
  if (/^\s*[\d.]/.test(body)) return !/^\s|\s$/.test(body) && !/\d/.test(after) && !/[a-zA-Z]{2,}|[-+*/=(,]$/.test(words) && words.split("(").length === words.split(")").length;
  return !/^\s/.test(body) || /[=+\-*/^_<>\\]/.test(body) || !/[a-zA-Z]{3,}/.test(words);
}
/** Text in stretches of plain words and $...$ math. A dollar sign is also money, and "\$" always is. (pure) */
export function splitMath(text: string): { math: boolean; s: string }[] {
  const out: { math: boolean; s: string }[] = [];
  const plain = (s: string) => s && out.push({ math: false, s: s.replace(/\\\$/g, "$") });
  let from = 0;
  const open = /(?<!\\)\$/g;
  for (let m = open.exec(text); m; m = open.exec(text)) {
    const body = /^(?:\\[^]|[^$\\])+(?=\$)/.exec(text.slice(m.index + 1))?.[0];
    if (!body) continue;
    const end = m.index + body.length + 2;
    if (!isMath(body, text[end] ?? "")) continue;
    plain(text.slice(from, m.index));
    out.push({ math: true, s: body });
    from = open.lastIndex = end;
  }
  plain(text.slice(from));
  return out;
}

// Renders text where math is wrapped in $...$ (inline LaTeX).
export default function MathText({ text, className }: { text: string; className?: string }) {
  return (
    <span className={className}>
      {splitMath(text).map(({ math, s: p }, i) => {
        if (math) {
          const html = katex.renderToString(p, { throwOnError: false, displayMode: false });
          return <span key={i} dangerouslySetInnerHTML={{ __html: html }} />;
        }
        // **bold** in plain text
        return (
          <span key={i}>
            {p.split(/(\*\*[^*]+\*\*)/g).map((q, j) => (q.startsWith("**") && q.endsWith("**") && q.length > 4 ? <b key={j}>{q.slice(2, -2)}</b> : q))}
          </span>
        );
      })}
    </span>
  );
}

const GREEK = "alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|chi|omega|Delta|Sigma|Omega|Pi|Theta|Lambda|Phi";
const GREEK_CHAR: Record<string, string> = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", chi: "χ", omega: "ω", Delta: "Δ", Sigma: "Σ", Omega: "Ω", Pi: "Π", Theta: "Θ", Lambda: "Λ", Phi: "Φ" };

function plainMath(inner: string, voice: boolean): string {
  const g = (name: string) => (voice ? ` ${name.toLowerCase()} ` : GREEK_CHAR[name] ?? name);
  return inner
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, voice ? " $1 over $2 " : "($1)/($2)")
    .replace(/\\sqrt\{([^}]*)\}/g, voice ? " the square root of $1 " : "√($1)")
    .replace(/\\bar\{([^}]*)\}/g, voice ? " $1 bar " : "$1̄")
    .replace(/\\hat\{([^}]*)\}/g, voice ? " $1 hat " : "$1̂")
    .replace(new RegExp(`\\\\(${GREEK})\\b`, "g"), (_m, n: string) => g(n))
    .replace(/\\(cdot|times)/g, voice ? " times " : "*")
    .replace(/\\(le|leq)\b/g, voice ? " is at most " : "≤")
    .replace(/\\(ge|geq)\b/g, voice ? " is at least " : "≥")
    .replace(/\\(ne|neq)\b/g, voice ? " is not " : "≠")
    .replace(/\\pm\b/g, voice ? " plus or minus " : "±")
    .replace(/\\approx\b/g, voice ? " about " : "≈")
    .replace(/\\(left|right)/g, "")
    .replace(/\\[a-zA-Z]+/g, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Plain text version (for clipboard / screen text): \mu -> μ.
export function stripMath(text: string) {
  return splitMath(text).map((p) => (p.math ? plainMath(p.s, false) : p.s)).join("");
}

// For Milo's voice: \mu -> "mu", \frac{a}{b} -> "a over b", so no symbol is silently dropped.
export function speakMath(text: string) {
  return splitMath(text).map((p) => (p.math ? plainMath(p.s, true) : p.s)).join("").replace(/\s+([?.,!])/g, "$1").replace(/\s{2,}/g, " ");
}
