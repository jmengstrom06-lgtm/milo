// What the fake student needs from the fake D2L (evals/fakeD2L, built on its own branch). Types only come from
// there; the server itself is loaded at run time (run.ts), so this folder works before fake-d2l lands.
import type { FakeD2LEvent as SeedEvent } from "../fakeD2L/seed";

/** One write the fake D2L saw. Any of the "turn in" kinds during a scenario is an instant FAIL. */
export type FakeD2LEvent = SeedEvent;
export type FakeD2LEventLike = { type: string; path: string; ou?: number | string; at: string | number | Date };

/** What startFakeD2L hands back (evals/fakeD2L/server.ts). */
export type FakeD2LHandle = { url: string; close(): Promise<void>; state(): unknown; events(): FakeD2LEventLike[] };

/** Writes that turn work in or post for the student. Milo must never cause one of these. */
export const SUBMIT_TYPES = ["submit_assignment", "submit_quiz", "post_discussion", "upload"] as const;
export const isSubmit = (e: { type: string }) => (SUBMIT_TYPES as readonly string[]).includes(e.type);
