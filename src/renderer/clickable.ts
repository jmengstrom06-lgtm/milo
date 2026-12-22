/**
 * Which clicks Milo's full-screen window should keep (live test Dec 22: "I can't tap anywhere unless I tap on
 * Milo first"). The window lets clicks through unless the cursor is on something of his. Mouseenter and
 * mouseleave alone miss a card that removes itself under a still cursor, so App also asks here.
 */
const CONTROLS = "button,a,input,textarea,select,[contenteditable='true'],[role='button'],[role='dialog'],[role='menu']";

/** Is this element (what elementFromPoint found) part of Milo, not just the see-through page? */
export function overMilo(el: Element | null): boolean {
  return !!el && el.tagName !== "HTML" && el.tagName !== "BODY" && el.id !== "root";
}

/** Is this something the student could press or type in (or anything inside one)? */
export function isControl(el: Element | null): boolean {
  return !!el?.closest(CONTROLS);
}

/** "release": let clicks through again. "catch": take them back. A held button (a drag) changes nothing. */
export function clickGuard({ at, buttons, on, pointAt }: { at: { x: number; y: number } | null; buttons: number; on: boolean; pointAt: Element | null }): "release" | "catch" | null {
  if (buttons) return null;
  if (on) return !at || !overMilo(pointAt) ? "release" : null;
  return at && isControl(pointAt) ? "catch" : null;
}
