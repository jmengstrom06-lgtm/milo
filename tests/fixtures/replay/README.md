# Real-screen recordings for the replay test

Each folder here is one recording made on a real Mac with `npm run dev:record`
(see `src/main/replayRecord.ts`): the problem's own column of the screen, in gray,
for the lesson's picture and for each change while the page was scrolled.

`expect.json` in each folder is the checked truth for every picture (where the
problem is, or that it is gone, and which part of it can be seen). It is made with
`node tools/replay-truth.cjs <folder>` (an exhaustive search, slow, exact) and then
looked at by a person before it is committed.

`tests/replayReal.test.ts` runs the real follower over every recording.

## These recordings are NOT committed

This repository is public, and a recording is a picture of a student's course page (and of a textbook's
problem). So `tests/fixtures/replay/*/` is in `.gitignore`: recordings live on the machine that made them, and the
replay test runs wherever they are present (it shows as a to-do where they are not).

What every recording has taught goes into `tests/pageFollow.test.ts` as a drawn page with the same property, so CI
guards it too. So far (Dec 7, `d2l-pdf-problem38`, a 3420-pixel-wide screen, a PDF inside D2L):
- on a wide screen the problem must still be cut into bands (it was not: the search picture was a fixed 320 wide);
- a problem that slides under the course page's own white header is cut off there, not at the screen's edge, and
  a mostly white box with a few lines of text must not pass as "all there".
