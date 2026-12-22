// Frozen copies of origin/main's parseAnswer and parseGoogle (git show origin/main:src/renderer/decide.ts at 3bb6623).
// Only renamed (parseGoogle's return type narrowed). Never edited.
export function mainParseAnswer(text: string): "yes" | "no" | null {
  const t = text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(hey |hi |ok |okay )?(milo|mylo|my low)\b\s*/, "");
  if (!t || t.split(" ").length > 6) return null;
  if (/\b(but|change|instead|actually|except|make it|move it)\b/.test(t)) return null;
  if (/^(no|nope|nah|don'?t|do not|cancel|never ?mind|not yet|not now|wait|stop|hold on)\b/.test(t)) return "no";
  if (/^(yes|yeah|yea|yep|yup|ya|sure|do it|go ahead|go for it|send it|add it|save it|ok|okay|sounds good|perfect|please|correct|that'?s right|confirm|absolutely|definitely|of course)\b/.test(t)) return "yes";
  return null;
}

export function mainParseGoogle(text: string): { do: string } | null {
  const t = text.trim().replace(/[.!?]+$/, "").replace(/^(hey |ok |okay )?(milo,?\s*)?/i, "").replace(/[’‘]/g, "'");
  const low = t.toLowerCase();
  if (/^(connect|link|hook up|set up|sign (me )?in to|add) (my )?(google|gmail|google (calendar|drive|docs)|google account)\b/.test(low)) return { do: "connect" };
  // add to calendar (before reading it)
  if (/\b(add|adds|added|put|puts|schedule|stick)\b.+\b(on|to|in|onto) my (google )?calendar\b/.test(low) || /^(schedule|set up) (a |an )?(meeting|study (group|session)|call)\b/.test(low)) return { do: "event", request: t.replace(/^adds\b/i, "add") };
  if (/\b(calendar|schedule|events|meetings)\b/.test(low) && /\b(what'?s|what is|what do i have|anything|check|read|show|tell me|how'?s|look at)\b/.test(low)) {
    const days = /\btoday\b/.test(low) ? 1 : /\btomorrow\b/.test(low) ? 2 : /\bnext week\b/.test(low) ? 14 : 7;
    const range = /\btoday\b/.test(low) ? "today" : /\btomorrow\b/.test(low) ? "through tomorrow" : /\bnext week\b/.test(low) ? "in the next two weeks" : "this week";
    return { do: "calendar", days, range };
  }
  if (/\b(e-?mails?|inbox|gmail)\b/.test(low) && /\b(any|new|unread|check|read|what'?s|do i have|got)\b/.test(low) && !/\b(write|draft|send|email (him|her|them|professor|prof|my))\b/.test(low)) return { do: "mail" };
  const doc = t.match(/^(?:make|create|start|open)(?: me)? (?:a |an )?(?:new )?google doc(?:ument)?(?:\s+(?:called|named|titled|for|about))?\s*(.*)$/i);
  if (doc) return { do: "doc", title: (doc[1] || "Untitled").replace(/^["']|["']$/g, "").trim() || "Untitled" };
  if (/\b(draft|write|compose|send)( up)?( an?| me an?)? (e-?mail|gmail)\b/.test(low) || /^e-?mail (professor|prof|dr|mr|ms|mrs|my|[a-z]+@)/.test(low)) return { do: "draft", request: t.replace(/^(?:go into|open( up)?|in) my gmail,? and /i, "") };
  return null;
}
