# Real-screen recordings for the replay test

Each folder here is one recording made on a real Mac with `npm run dev:record`
(see `src/main/replayRecord.ts`): the problem's own column of the screen, in gray,
for the lesson's picture and for each change while the page was scrolled.

`expect.json` in each folder is the checked truth for every picture (where the
problem is, or that it is gone, and which part of it can be seen). It is made with
`node tools/replay-truth.cjs <folder>` (an exhaustive search, slow, exact) and then
looked at by a person before it is committed.

`tests/replayReal.test.ts` runs the real follower over every recording.
