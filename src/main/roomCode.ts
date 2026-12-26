// Study room codes, as a student types and reads them. Pure helpers: the server decides if a code is real
// (supabase/migrations/20261226000000_study_rooms.sql).

/** The letters and digits a code can have: no 0/O, no 1/I/L. Same list as study_room_invite in the migration. */
export const ROOM_CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;

/** What the student typed or pasted ("abc-def", " ABC def ") as the plain code "ABCDEF", or null if it can't be one. */
export function tidyRoomCode(typed: string | null | undefined): string | null {
  // spaces, invisible spaces and every kind of dash
  const code = (typed ?? "").replace(/[\s\u200b\u2060\p{Pd}\u2212_]/gu, "").toUpperCase();
  if (code.length !== ROOM_CODE_LENGTH) return null;
  return [...code].every((c) => ROOM_CODE_LETTERS.includes(c)) ? code : null;
}

/** For showing: "ABC-DEF". Null if it isn't a code. */
export function formatRoomCode(code: string | null | undefined): string | null {
  const c = tidyRoomCode(code);
  return c && `${c.slice(0, 3)}-${c.slice(3)}`;
}
