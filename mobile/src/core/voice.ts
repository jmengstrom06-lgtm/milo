// Talking. Speech becomes words on the iPhone itself, or not at all: the sound is never kept and never sent anywhere.
// He speaks with the phone's own voice.
import { native } from "../mac/native";
import type { Core } from "./api";
const WHY: Record<string, string> = {
  "not-allowed": "Aevos may not use the microphone. Turn it on in the iPhone's Settings, Aevos.", "service-not-allowed": "Speech is turned off on this phone. Turn on Siri or Dictation in the iPhone's Settings.",
  "no-speech": "I didn't hear anything.", "speech-timeout": "I didn't hear anything.", busy: "The microphone is busy. Try again in a moment.", "audio-capture": "I couldn't use the microphone. Another app may have it.", "language-not-supported": "This phone can't turn English speech into words yet. Turn on Dictation in the iPhone's Settings.",
};
const NO_MIC = "This phone or browser gives me no microphone here. Type it instead, or use the microphone on the keyboard.";
export const NOT_HERE = "This iPhone can't turn speech into words by itself. Use the microphone on the keyboard instead.";
let ear: (() => void) | null = null, said = 0;
export const voice: Core["voice"] = {
  async listen(on) {
    ear?.();
    hush();
    let over = false;
    const nothing = { stop: () => {} }, end = (why?: string) => { if (over) return; over = true; ear = null; for (const s of subs) s.remove(); on.end(why); }, subs: { remove(): void }[] = [];
    const h = native.hearing?.ExpoSpeechRecognitionModule;
    if (!h) return end(NO_MIC), nothing;
    try {
      // (first of all: a phone that can't do it alone would send the sound to Apple)
      if (!(await Promise.resolve().then(() => h.supportsOnDeviceRecognition()).catch(() => false))) return end(NOT_HERE), nothing;
      const p = await h.requestPermissionsAsync();
      if (!p.granted) return end(WHY["not-allowed"]), nothing;
      if (over) return nothing;
      let before = "";
      subs.push(
        h.addListener("result", (e) => { const t = e.results[0]?.transcript ?? ""; if (over || !t) return; on.words(`${before}${t}`.trim(), e.isFinal); if (e.isFinal) before = `${before}${t} `; }),
        h.addListener("error", (e) => end(e.error === "aborted" ? undefined : before ? undefined : WHY[e.error] ?? "I couldn't hear that. Try again.")),
        h.addListener("end", () => end()),
      );
      ear = () => { try { h.stop(); } catch { /* it wasn't on */ } setTimeout(() => end(), 1500); };
      h.start({ lang: "en-US", interimResults: true, continuous: true, addsPunctuation: true, requiresOnDeviceRecognition: true, recordingOptions: { persist: false } });
      return { stop: ear };
    } catch {
      return end(NO_MIC), nothing;
    }
  },
  speak(text, end) {
    const s = native.speech, me = ++said;
    if (!s) return end?.();
    const l = parts(spoken(text));
    void Promise.resolve(s.stop()).catch(() => {}).then(() => { if (me !== said) return; const say = (i: number) => (i >= l.length || me !== said ? me === said && end?.() : s.speak(l[i], { language: "en-US", onDone: () => void say(i + 1), onError: () => end?.() })); say(0); });
  },
  hush: () => hush(),
};
function hush(): void { said++; void Promise.resolve(native.speech?.stop()).catch(() => {}); }
/** In pieces a phone's voice takes, cut at sentences. */
const parts = (t: string) => (t.match(/[\s\S]{1,900}(?:[.!?\n](?=\s|$)|$)|[\s\S]{1,900}/g) ?? []).map((x) => x.trim()).filter(Boolean);
const MATH: [RegExp, string][] = [[/\\d?frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1 over $2"], [/\\sqrt\{([^{}]*)\}/g, "the square root of $1"], [/\\(?:cdot|times)/g, " times "], [/\\div/g, " divided by "], [/\\approx/g, " is about "], [/\\leq?\b/g, " is at most "], [/\\geq?\b/g, " is at least "], [/\\neq/g, " is not "], [/\\pm/g, " plus or minus "], [/\^\{?2\}?/g, " squared"], [/\^\{?3\}?/g, " cubed"], [/\^\{?([^{}\s]+)\}?/g, " to the power of $1"], [/_\{?([^{}\s]+)\}?/g, " $1"], [/\\(?:left|right|displaystyle|bar|text|mathrm|begin|end)\b/g, " "], [/\\([a-zA-Z]+)/g, " $1 "], [/=/g, " equals "], [/(?<=[\w)] ?)-(?= ?[\w(])/g, " minus "], [/[{}\\&]/g, " "]];
/** An answer as it is said out loud: no signs, no code, no list of links. Pure (tests/phoneWords.test.ts). */
export function spoken(t: string): string {
  return t.replace(/\n\n\*\*Sources\*\*[\s\S]*$/, "").replace(/```[\s\S]*?(?:```|$)/g, " There is code on the screen. ").replace(/(?:^\|.*\|[ \t]*\n?)+/gm, " There is a table on the screen. ")
    .replace(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g, (all, a, b, at: number, whole: string) => (/^\$\d/.test(all) && !/[\\^_=]/.test(all) && /\d/.test(whole[at + all.length] ?? "") ? all : MATH.reduce((s, [r, w]) => s.replace(r, w), String(a ?? b))))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "").replace(/^\s*(?:[-*•]|#{1,6})\s+/gm, "").replace(/[*_`#>]/g, "").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
}
