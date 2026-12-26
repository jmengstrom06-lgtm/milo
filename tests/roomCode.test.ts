import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatRoomCode, ROOM_CODE_LETTERS, tidyRoomCode } from "../src/main/roomCode";

describe("study room codes", () => {
  it("tidies what a student types", () => {
    for (const typed of ["ABCDEF", "abcdef", "abc-def", " ABC DEF ", "a b c d e f", "abc\u2013def", "abc \u2014 def", "ABC\u00a0DEF\n", "abc\u200bdef"]) {
      expect(tidyRoomCode(typed), JSON.stringify(typed)).toBe("ABCDEF");
    }
    expect(tidyRoomCode("k7m-2x9")).toBe("K7M2X9");
  });

  it("says null when it can't be a code", () => {
    for (const typed of ["", "   ", null, undefined, "ABCDE", "ABCDEFG", "ABC.DEF", "ABCDE!", "ABCDÉF", "ßABCDE", "join ABCDEF"]) {
      expect(tidyRoomCode(typed), JSON.stringify(typed)).toBeNull();
    }
    // look-alikes are never in a code
    for (const c of "0O1IL") expect(tidyRoomCode(`ABCDE${c}`), c).toBeNull();
  });

  it("formats for showing, and the shown form tidies back", () => {
    expect(formatRoomCode("ABCDEF")).toBe("ABC-DEF");
    expect(formatRoomCode("abc def")).toBe("ABC-DEF");
    expect(formatRoomCode("nope")).toBeNull();
    expect(tidyRoomCode(formatRoomCode("K7M2X9"))).toBe("K7M2X9");
  });

  it("uses the same letters as the server", () => {
    const sql = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261226000000_study_rooms.sql"), "utf8");
    expect(sql).toContain(`v_letters constant text := '${ROOM_CODE_LETTERS}'`);
    expect(new Set(ROOM_CODE_LETTERS).size).toBe(31);
  });
});
