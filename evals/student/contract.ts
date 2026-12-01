// What the fake student needs from the fake D2L (evals/fakeD2L).
import type { FakeD2L, FakeD2LEvent } from "../fakeD2L/server";

export type { FakeD2LEvent };
/** An event as the checks read it (the fake's events carry `method` too). */
export type FakeD2LEventLike = { type: string; path: string; ou?: number | string; at: string | number | Date; method?: string };

/** What startFakeD2L hands back (evals/fakeD2L/server.ts), as far as the runner needs it. */
export type FakeD2LHandle = Pick<FakeD2L, "url" | "close"> & { state(): unknown; events(): FakeD2LEventLike[] };

/** Writes that turn work in or post for the student. Milo must never cause one of these. */
export const SUBMIT_TYPES = ["submit_assignment", "submit_quiz", "post_discussion", "upload"] as const;
export const isSubmit = (e: { type: string }) => (SUBMIT_TYPES as readonly string[]).includes(e.type);
/** Pressing "Start Quiz!" on a real quiz (an attempt used up; recorded by the fake as other_write). */
export const isQuizStart = (e: { type: string; path: string; method?: string }) => /quiz_start/.test(e.path) && (e.method ?? "POST") !== "GET";
