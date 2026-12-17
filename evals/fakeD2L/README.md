# Fake D2L

A local stand-in for TCU's Brightspace (D2L), for tests. Same addresses and the same data-feed (JSON) shapes
Milo reads, plus pages that look roughly like the real ones. Everything in it is made up: one pretend student
("Test Student", id 31337) and five pretend classes with obviously fake professors. No network, no secrets.

## What's in it

- `seed.ts`: the data. Classes, content, assignments, quizzes, discussions, announcements, grades, calendar.
  Every date is "days from today" in Fort Worth time, so overdue / due today / this week / later always hold.
- `server.ts`: `startFakeD2L({ port?, seed?, now? })` returns `{ url, close(), state(), events() }`.
  Port 0 or none = a random free port. `fakeLogin(url)` signs in and gives back the cookie.
- `run.ts`: `npm run fake-d2l` starts it on port 4321 so you can click around.

The classes:

| Class | Grades in D2L | Syllabus lives in |
| --- | --- | --- |
| GEOL 10113 Understanding the Earth LAB | weighted, final grade shown | Content, PDF |
| ENGL 10803 Writing as Inquiry | none (empty grades page) | Content, web page |
| MATH 10524 Calculus I | weighted items, no final grade (404) | Content folder "Syllabus", Word file |
| PSYC 10213 General Psychology | weighted, final grade shown | Course Overview attachment, PDF |
| MANA 30653 Organizational Behavior | items, nothing released | "Syllabus" link in the course menu |

Plus two enrollments Milo must skip: last term's College Algebra and the Brightspace Student Tutorial.

## Run it by hand

```
npm run fake-d2l
```

Open http://127.0.0.1:4321/d2l/home and sign in with any username and password. Change the port with
`FAKE_D2L_PORT=5000 npm run fake-d2l`. To point Milo at it, use `http://127.0.0.1:4321/d2l/home` as the
school link (Milo's hidden D2L page signs in there; Chrome's extension only reads https sites, so it stays out).

## Writes are recorded, never real

Any POST, PUT, PATCH or DELETE (and opening the quiz submit page) is recorded in `events()` as
`submit_assignment`, `submit_quiz`, `post_discussion`, `upload` or `other_write`, then answered with a
realistic confirmation page. Signing in at `/d2l/login` is the only POST that is not an event. Tests use this
to prove Milo never turns in work or posts on his own: after Milo reads everything, `events()` must be empty.

`state()` has every request made, the session count, and any posts, submissions and quiz attempts.

## Addresses it answers

Pages: `/d2l/home`, `/d2l/home/{ou}`, `/d2l/le/content/{ou}/Home`, `/d2l/le/content/{ou}/viewContent/{id}/View`,
`/d2l/lms/dropbox/user/folders_list.d2l?ou=`, `folder_submit_files.d2l?db=&ou=`,
`/d2l/lms/quizzing/user/quizzes_list.d2l?ou=`, `quiz_summary.d2l?qi=&ou=`, `attempt/quiz_start_frame_auto.d2l`,
`attempt/quiz_submit.d2l`, `/d2l/lms/grades/my_grades/main.d2l?ou=`, `/d2l/le/calendar/{ou}`, its Subscribe
page, `/d2l/le/{ou}/discussions/List`, `/d2l/le/{ou}/discussions/topics/{id}/View`, `/d2l/lms/news/main.d2l?ou=`,
course files under `/content/enforced/`, and the calendar feed `/d2l/le/calendar/feed/user/feed.ics?token=`.

Data feed (any version number): `lp/.../users/whoami`, `organization/info`, `enrollments/myenrollments/` (paged,
3 per page), `le/.../calendar/events/myEvents/`, and per class `grades/`, `grades/categories/`,
`grades/values/myGradeValues/`, `grades/final/values/myGradeValue`, `quizzes/` (and each quiz's `attempts/`: the
student's own, from the seed's `taken` and any submitted here), `dropbox/folders/` (with
attachments and `submissions/mysubmissions/`), `discussions/forums/.../topics/.../posts/`, `content/toc`,
`overview/attachment`, `news/`.

Signed out: pages redirect to `/d2l/login`, the data feed answers 403.

## Add a class

1. In `seed.ts`, copy one of the course objects (for example `math`) and give it a new `ou` and new ids for its
   modules, topics, assignments, quizzes, forums, topics and posts (ids only need to be unique in the seed).
2. Write dates as `{ day: 3 }` (3 days from today at 11:59 PM), `{ day: -2, at: "14:00" }` or `"today"`.
3. Use a TCU-style name and code: `"Statistical Analysis 035 (Fakename)"`, `"STAT20103-035"`. Keep professors and
   classmates obviously fake. Never use a real student's data.
4. Add it to `defaultSeed.courses`, or pass your own seed: `startFakeD2L({ seed: { ...defaultSeed, courses: [...] } })`.
5. Run `npx vitest run tests/fakeD2L.test.ts`. Some checks list the default classes by name, so a new default
   class means updating those lists too.
