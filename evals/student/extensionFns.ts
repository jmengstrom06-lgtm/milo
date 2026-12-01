// The page-side functions of Milo's real Chrome extension (extension/background.js: snapshotPage, clickEl,
// typeEl, focusEl), cut out as source text so the fake student's browser runs the exact same code. (pure)

/** The full source of `function name(...) {...}` in a script, by counting braces (strings and template
 *  literals in these functions are balanced, so plain counting is enough). */
export function extractFunction(src: string, name: string): string {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in the extension`);
  const open = src.indexOf("{", src.indexOf(")", start));
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`function ${name} never closes`);
}

/** An expression that runs one of those functions with these arguments (for page.evaluate). */
export function callExpr(fnSrc: string, args: unknown[]): string {
  return `(${fnSrc}).apply(null, ${JSON.stringify(args)})`;
}

/** Playwright key names for the shortcuts Milo's web helper presses ("enter", "cmd+a", "shift+tab"). */
export function playwrightKeys(keys: string): string {
  const map: Record<string, string> = { cmd: "ControlOrMeta", command: "ControlOrMeta", meta: "ControlOrMeta", ctrl: "Control", control: "Control", shift: "Shift", alt: "Alt", option: "Alt", opt: "Alt", enter: "Enter", return: "Enter", tab: "Tab", esc: "Escape", escape: "Escape", space: "Space", backspace: "Backspace", delete: "Delete", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown" };
  return keys
    .trim()
    .split(/\s*\+\s*/)
    .map((k) => map[k.toLowerCase()] ?? (k.length === 1 ? k.toLowerCase() : k))
    .join("+");
}
