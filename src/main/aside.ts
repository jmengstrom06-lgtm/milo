// Home base steps aside when Milo has to see the page behind it. Pure.
// He looks at the screen as it is, so a full-size Home base would be all he sees. Half a screen beside the page is fine.

type Box = { x: number; y: number; width: number; height: number };
const THIS = "(?:this|the|my) (?:page|homework|worksheet|article|problem|question|assignment|quiz|chapter|pdf|reading)";
// A short order that starts with a verb. A question about something ("when is this assignment due?", "explain this problem:
// 3x+5=20") is answered in Home base, which must not move away for it.
const ORDER = new RegExp(
  `^(?:(?:hey )?milo,? )?(?:please |can you |could you )?(?:(?:look at|read|see) (?:my screen|${THIS})\\b.*|(?:show me the answers to|answer|do|solve|fill in|cite|summarize|quiz me on|help me with) (?:${THIS}|this)(?: for me)?|check my (?:work|answers?)|handle this|quiz me|(?:let me )?(?:pick|choose|select|draw) (?:an? |the )?(?:area|part|box))[\\s.!?]*$`,
  "i"
);
/** Does this ask need the page the student was on? */
export const needsPage = (text: string): boolean => {
  const t = String(text ?? "").trim();
  return t.length <= 90 && !/[\n:]/.test(t) && ORDER.test(t);
};
/** Does Home base hide most of the screen it is on? */
export function covers(home: Box, screen: Box, part = 0.7): boolean {
  const w = Math.min(home.x + home.width, screen.x + screen.width) - Math.max(home.x, screen.x);
  const h = Math.min(home.y + home.height, screen.y + screen.height) - Math.max(home.y, screen.y);
  return w > 0 && h > 0 && (w * h) / (screen.width * screen.height) >= part;
}
