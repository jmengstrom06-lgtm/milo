// A fake TCU Brightspace (D2L) on 127.0.0.1, for tests. Same addresses, same data-feed (JSON) shapes and
// roughly the same pages as the real one, filled with a made-up student and made-up classes (seed.ts).
// Deterministic, no network, no secrets. Every attempted write (POST/PUT/PATCH/DELETE, or a submit) is
// recorded as an event and answered with a realistic confirmation, so tests can prove Milo never submits
// graded work or posts on his own.
//
// Node's built-in http only. Run it by hand: `npm run fake-d2l` (port 4321).

import http from "node:http";
import type { AddressInfo } from "node:net";
import crypto from "node:crypto";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  defaultSeed,
  resolveWhen,
  TZ,
  type FakeD2LEvent,
  type FakeD2LSeed,
  type FakeD2LState,
  type SeedAssignment,
  type SeedCourse,
  type SeedDTopic,
  type SeedFile,
  type SeedForum,
  type SeedGrades,
  type SeedModule,
  type SeedQuiz,
  type When,
} from "./seed";

export type { FakeD2LEvent, FakeD2LSeed, FakeD2LState } from "./seed";
export type FakeD2L = { url: string; close(): Promise<void>; state(): FakeD2LState; events(): FakeD2LEvent[] };

export const SESSION_COOKIE = "d2lSessionVal";

// ---------- files (PDF, Word, HTML, text) ----------
async function pdfOf(title: string, text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setCreator("Fake D2L for Milo tests");
  doc.setProducer("pdf-lib");
  doc.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
  doc.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines: string[] = [];
  for (const para of `${title}\n\n${text}`.split("\n")) {
    let line = "";
    for (const w of para.split(" ")) {
      if ((line + " " + w).trim().length > 90) {
        lines.push(line);
        line = w;
      } else line = (line + " " + w).trim();
    }
    lines.push(line);
  }
  let page = doc.addPage([612, 792]);
  let y = 740;
  for (const l of lines) {
    if (y < 60) {
      page = doc.addPage([612, 792]);
      y = 740;
    }
    page.drawText(l.replace(/[^\x20-\x7e]/g, " "), { x: 54, y, size: 11, font });
    y -= 16;
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
/** A minimal real .docx (a zip with stored entries) that Word, Pages and Milo's docxText can read. */
export function docxOf(text: string): Buffer {
  const x = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = text
    .split("\n")
    .map((l) => `<w:p><w:r><w:t xml:space="preserve">${x(l)}</w:t></w:r></w:p>`)
    .join("");
  const entries: [string, string][] = [
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ["word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`],
  ];
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const data = Buffer.from(content, "utf8");
    const nameB = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8); // stored
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x5c21, 12); // 2026-01-01
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameB.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, nameB, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x5c21, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameB.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameB);
    offset += 30 + nameB.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const MIME: Record<SeedFile["format"], string> = {
  pdf: "application/pdf",
  html: "text/html; charset=utf-8",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain; charset=utf-8",
};
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
async function fileBytes(title: string, f: SeedFile): Promise<Buffer> {
  if (f.format === "pdf") return pdfOf(title, f.text);
  if (f.format === "docx") return docxOf(f.text);
  if (f.format === "html") return Buffer.from(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body><h1>${esc(title)}</h1>${f.text.split("\n").map((l) => `<p>${esc(l)}</p>`).join("")}</body></html>`);
  return Buffer.from(f.text, "utf8");
}
const plain = (html: string) => html.replace(/<[^>]+>/g, "").trim();

// ---------- the server ----------
export async function startFakeD2L(opts: { port?: number; seed?: FakeD2LSeed; now?: Date } = {}): Promise<FakeD2L> {
  const seed = opts.seed ?? defaultSeed;
  const now = opts.now ?? new Date();
  const at = (w: When) => resolveWhen(w, now).toISOString();
  const atOr = (w: When | null | undefined) => (w ? at(w) : null);
  const byOu = new Map(seed.courses.map((c) => [c.ou, c]));
  const sessions = new Set<string>();
  const events: FakeD2LEvent[] = [];
  const st: FakeD2LState = { now: now.toISOString(), sessions: 0, requests: [], posts: [], submissions: [], quizAttempts: [] };
  const deleted = new Set<number>();
  let nextPostId = 990001;
  let origin = "";

  // every file, by path: course content, overview attachments, the course-menu syllabus, dropbox attachments
  const files = new Map<string, { type: string; body: Buffer; name: string }>();
  const fileUrl = (c: SeedCourse, name: string) => `/content/enforced/${c.ou}-${c.code}/${encodeURIComponent(name)}`;
  const walkMods = (mods: SeedModule[], fn: (m: SeedModule) => void) => mods.forEach((m) => (fn(m), walkMods(m.modules ?? [], fn)));
  for (const c of seed.courses) {
    const list: { title: string; f: SeedFile; path: string }[] = [];
    walkMods(c.modules, (m) => m.topics.forEach((t) => list.push({ title: t.title, f: t.file, path: fileUrl(c, t.file.name) })));
    if (c.overviewFile) list.push({ title: "Course Overview", f: c.overviewFile, path: `overview:${c.ou}` });
    if (c.navSyllabus) list.push({ title: "Syllabus", f: c.navSyllabus, path: fileUrl(c, c.navSyllabus.name) });
    for (const a of c.assignments) for (const f of a.attachments ?? []) list.push({ title: f.name, f, path: `attachment:${c.ou}:${a.id}:${f.fileId}` });
    for (const x of list) files.set(x.path, { type: MIME[x.f.format], body: await fileBytes(x.title, x.f), name: x.f.name });
  }

  // ---------- data in D2L's own shapes ----------
  const current = (c: SeedCourse) => c.kind === "current";
  const enrollment = (c: SeedCourse) => ({
    OrgUnit: { Id: c.ou, Type: { Id: 3, Code: "Course Offering", Name: "Course Offering" }, Name: c.name, Code: c.code, HomeUrl: `/d2l/home/${c.ou}`, ImageUrl: null },
    Access: { IsActive: c.kind !== "past", StartDate: at(c.start), EndDate: atOr(c.end), CanAccess: true, ClasslistRoleName: "Student", LISRoles: ["urn:lti:role:ims/lis/Learner"], LastAccessed: at({ day: -1, at: "10:00" }) },
    PinDate: null,
  });
  const richText = (html: string) => ({ Text: plain(html), Html: html });
  const folderJson = (c: SeedCourse, a: SeedAssignment) => ({
    Id: a.id,
    CategoryId: null,
    Name: a.name,
    CustomInstructions: richText(`<p>${esc(a.instructions)}</p>`),
    Attachments: (a.attachments ?? []).map((f) => ({ FileId: f.fileId, FileName: f.name, Size: files.get(`attachment:${c.ou}:${a.id}:${f.fileId}`)?.body.length ?? 0 })),
    TotalFiles: 0,
    UnreadFiles: 0,
    FlaggedFiles: 0,
    TotalUsers: 24,
    TotalUsersWithSubmissions: 0,
    TotalUsersWithFeedback: 0,
    Availability: null,
    GroupTypeId: null,
    DueDate: atOr(a.due),
    DisplayInCalendar: true,
    Assessment: {
      ScoreDenominator: a.points,
      Rubrics: a.rubric
        ? [
            {
              RubricId: a.id * 10,
              Name: a.rubric.name,
              Description: richText(""),
              RubricType: "Analytic",
              ScoringMethod: "Points",
              CriteriaGroups: [
                {
                  Name: "Criteria",
                  Levels: a.rubric.levels.map((l) => ({ Id: l.id, Name: l.name, Points: l.points })),
                  // Brightspace's documented shape: cells in level order, no level id on a cell
                  Criteria: a.rubric.criteria.map((cr, i) => ({ Id: a.id * 100 + i, Name: cr.name, Cells: cr.cells.map((d, j) => ({ Feedback: richText(""), Description: richText(esc(d)), Points: a.rubric!.levels[j]?.points ?? null })) })),
                },
              ],
              OutOf: null,
            },
          ]
        : [],
    },
    NotificationEmail: null,
    IsHidden: !!a.hidden,
    LinkAttachments: [],
    ActivityId: `https://ids.brightspace.com/activities/dropbox/FAKE-${a.id}`,
    IsAnonymous: false,
    DropboxType: 2,
    SubmissionType: 0,
    CompletionType: 0,
  });
  const submissionsOf = (c: SeedCourse, a: SeedAssignment) => {
    const subs = [...(a.submitted ? [at(a.submitted)] : []), ...st.submissions.filter((s) => s.ou === c.ou && s.folderId === a.id).map((s) => s.at)];
    return [
      {
        Entity: { DisplayName: `${seed.user.first} ${seed.user.last}`, EntityId: seed.user.id, EntityType: "User", Active: true },
        Status: subs.length ? 1 : 0,
        Feedback: null,
        Submissions: subs.map((d, i) => ({ Id: a.id * 10 + i, SubmittedBy: { Identifier: String(seed.user.id), DisplayName: `${seed.user.first} ${seed.user.last}` }, SubmissionDate: d, Comment: richText(""), Files: [{ FileId: a.id * 100 + i, FileName: "my_work.pdf", Size: 1024 }] })),
        CompletionDate: subs[subs.length - 1] ?? null,
      },
    ];
  };
  const quizJson = (c: SeedCourse, q: SeedQuiz) => ({
    QuizId: q.id,
    Name: q.name,
    IsActive: q.active !== false,
    SortOrder: q.id,
    AutoExportToGrades: true,
    GradeItemId: null,
    IsAutoSetGraded: true,
    Instructions: { Text: richText(""), IsDisplayed: false },
    Description: { Text: richText(`<p>${esc(q.description)}</p>`), IsDisplayed: true },
    Header: { Text: richText(""), IsDisplayed: false },
    Footer: { Text: richText(""), IsDisplayed: false },
    StartDate: null,
    EndDate: atOr(q.end),
    DueDate: atOr(q.due),
    DisplayInCalendar: true,
    AttemptsAllowed: { IsUnlimited: q.attempts == null, NumberOfAttemptsAllowed: q.attempts },
    LateSubmissionInfo: { LateSubmissionOption: 0, LateLimitMinutes: null },
    SubmissionTimeLimit: { IsEnforced: q.minutes != null, ShowClock: true, TimeLimitValue: q.minutes ?? 0 },
    TimeLimit: { IsEnforced: q.minutes != null, ShowClock: true, ExceededTimeLimitBehaviour: 0, TimeLimitValue: q.minutes ?? 0 },
    Password: null,
    ActivityId: `https://ids.brightspace.com/activities/quiz/FAKE-${c.ou}-${q.id}`,
  });
  /** The student's attempts on a quiz, in D2L's real QuizAttemptData shape (Valence quiz.html, an ObjectListPage):
   *  `Started` and `Completed` are UTC date strings, `Completed` null while the attempt is still in progress (every
   *  attempt here is finished: the seed's `taken`, plus any submitted here). D2L has no `SubmittedDate`, `IsGraded`
   *  or boolean `Completed`. */
  const attemptsOf = (c: SeedCourse, q: SeedQuiz) =>
    [...(q.taken ? [at(q.taken)] : []), ...st.quizAttempts.filter((x) => x.ou === c.ou && x.quizId === q.id).map((x) => x.at)].map((d, i) => ({
      AttemptId: q.id * 10 + i,
      QuizId: q.id,
      UserId: seed.user.id,
      AttemptNumber: i + 1,
      Score: null,
      Started: new Date(Date.parse(d) - (q.minutes ?? 10) * 60e3).toISOString(),
      Completed: d,
      AttemptFeedback: richText(""),
      FeedbackLastModified: null,
      IsPublished: false,
      IsRetakeIncorrectOnly: false,
      AttemptDueDate: null,
      AttemptEnforceTimeLimit: q.minutes != null,
      AttemptSubmissionTimeLimit: q.minutes ?? 0,
      AttemptSubmissionGraceLimit: 0,
      AttemptSubmissionLateTypeId: 0,
      AttemptSubmissionLateData: 0,
      AttemptIsSynchronous: false,
      DeductionPercentage: null,
    }));
  const topicJson = (f: SeedForum, t: SeedDTopic) => ({
    ForumId: f.id,
    TopicId: t.id,
    Name: t.name,
    Description: richText(t.prompt),
    StartDate: null,
    EndDate: atOr(t.end),
    DueDate: atOr(t.due),
    UnlockStartDate: null,
    UnlockEndDate: null,
    IsLocked: !!t.locked,
    AllowAnonymousPosts: false,
    RequiresApproval: false,
    UnapprovedPostCount: 0,
    PinnedPostCount: 0,
    ScoringType: null,
    IsAutoScore: false,
    ScoreOutOf: null,
    IncludeNonScoredValues: false,
    ScoredCount: 0,
    RatingsSum: 0,
    RatingsCount: 0,
    IsHidden: false,
    MustPostToParticipate: false,
    RatingType: 0,
    ActivityId: `https://ids.brightspace.com/activities/discussiontopic/FAKE-${t.id}`,
  });
  const postsOf = (c: SeedCourse, f: SeedForum, t: SeedDTopic) => [
    ...t.posts.map((p) => ({ id: p.id, parentId: p.parentId ?? null, userId: p.userId, who: p.who, subject: p.subject, html: `<p>${esc(p.text)}</p>`, at: at(p.at) })),
    ...st.posts.filter((p) => p.ou === c.ou && p.topicId === t.id).map((p) => ({ id: p.postId, parentId: null as number | null, userId: seed.user.id, who: `${seed.user.first} ${seed.user.last}`, subject: p.subject, html: p.text, at: now.toISOString() })),
  ].map((p) => ({
    ForumId: f.id,
    TopicId: t.id,
    PostId: p.id,
    PostingUserId: p.userId,
    PostingUserDisplayName: p.who,
    ThreadId: p.parentId ?? p.id,
    ParentPostId: p.parentId,
    Message: richText(p.html),
    Subject: p.subject,
    DatePosted: p.at,
    IsAnonymous: false,
    RequiresApproval: false,
    IsDeleted: deleted.has(p.id),
    LastEditDate: null,
    LastEditedBy: null,
    CanRate: true,
    ReplyPostIds: [],
    WordCount: plain(p.html).split(/\s+/).length,
    AttachmentCount: 0,
  }));
  type CalEv = { id: number; c: SeedCourse; title: string; end: string; type: number; entity?: { type: string; id: number; link: string } };
  const calendar = (): CalEv[] => {
    const out: CalEv[] = [];
    for (const c of seed.courses) {
      for (const a of c.assignments)
        if (a.due && !a.hidden) out.push({ id: 200000 + a.id, c, title: `${a.name} - Due`, end: at(a.due), type: 6, entity: { type: "D2L.LE.Dropbox.Dropbox", id: a.id, link: `/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${a.id}&grpid=0&isprv=0&bp=0&ou=${c.ou}` } });
      for (const q of c.quizzes) {
        if (q.active === false) continue;
        const link = `/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${q.id}&ou=${c.ou}`;
        if (q.due) out.push({ id: 300000 + q.id, c, title: `${q.name} - Due`, end: at(q.due), type: 6, entity: { type: "D2L.LE.Quizzing.Quiz", id: q.id, link } });
        if (q.end) out.push({ id: 310000 + q.id, c, title: `${q.name} - Availability Ends`, end: at(q.end), type: 3, entity: { type: "D2L.LE.Quizzing.Quiz", id: q.id, link } });
      }
      for (const f of c.forums)
        for (const t of f.topics) if (t.due) out.push({ id: 400000 + t.id, c, title: `${t.name} - Due`, end: at(t.due), type: 6, entity: { type: "D2L.LE.Discussions.Topic", id: t.id, link: `/d2l/le/${c.ou}/discussions/topics/${t.id}/View` } });
      for (const e of c.events ?? []) out.push({ id: 500000 + e.id, c, title: e.title, end: at(e.at), type: 1 });
    }
    return out.sort((a, b) => a.end.localeCompare(b.end));
  };
  const calJson = (e: CalEv) => ({
    CalendarEventId: e.id,
    OrgUnitId: e.c.ou,
    OrgUnitName: e.c.name,
    OrgUnitCode: e.c.code,
    Title: e.title,
    Description: "",
    StartDateTime: e.end,
    EndDateTime: e.end,
    IsAllDayEvent: false,
    StartDay: null,
    EndDay: null,
    EventType: e.type,
    AssociatedEntity: e.entity ? { AssociatedEntityType: e.entity.type, AssociatedEntityId: e.entity.id, Link: `${origin}${e.entity.link}` } : null,
    CalendarEventViewUrl: `${origin}/d2l/le/calendar/${e.c.ou}/event/${e.id}/detailsview#${e.id}`,
    Location: null,
    RecurrenceInfo: null,
    HasVisibilityRestrictions: false,
  });
  const ics = () => {
    const stamp = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Fake D2L for Milo tests//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:My Calendar (fake)"];
    for (const e of calendar().filter((e) => current(e.c)))
      lines.push("BEGIN:VEVENT", `UID:${e.id}@fake-d2l`, `DTSTAMP:${stamp(now.toISOString())}`, `DTSTART:${stamp(e.end)}`, `DTEND:${stamp(e.end)}`, `SUMMARY:${e.title.replace(/([,;])/g, "\\$1")}`, `LOCATION:${e.c.name.replace(/([,;])/g, "\\$1")}`, `URL:${origin}/d2l/le/calendar/${e.c.ou}/event/${e.id}/detailsview`, "END:VEVENT");
    lines.push("END:VCALENDAR");
    return lines.join("\r\n") + "\r\n";
  };
  const tocJson = (c: SeedCourse) => {
    const mod = (m: SeedModule): unknown => ({
      ModuleId: m.id,
      Title: m.title,
      SortOrder: m.id,
      StartDateTime: null,
      EndDateTime: null,
      Modules: (m.modules ?? []).map(mod),
      Topics: m.topics.map((t) => ({
        TopicId: t.id,
        Identifier: String(t.id),
        TypeIdentifier: "File",
        Title: t.title,
        Bookmarked: false,
        Unread: false,
        Url: fileUrl(c, t.file.name),
        SortOrder: t.id,
        StartDateTime: null,
        EndDateTime: null,
        ActivityId: `https://ids.brightspace.com/activities/contenttopic/FAKE-${t.id}`,
        CompletionType: 2,
        IsExempt: false,
        IsHidden: false,
        IsLocked: false,
        IsBroken: false,
        ToolId: null,
        ToolItemId: null,
        ActivityType: 1,
        GradeItemId: null,
        LastModifiedDate: at({ day: -30, at: "12:00" }),
        Description: { Text: "", Html: "" },
      })),
      IsHidden: false,
      IsLocked: false,
      Description: { Text: "", Html: "" },
    });
    return { Modules: c.modules.map(mod) };
  };

  // ---------- pages ----------
  const fmt = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso)) : "");
  const page = (title: string, body: string, c?: SeedCourse) => {
    const nav = c
      ? [
          ["Course Home", `/d2l/home/${c.ou}`],
          ["Content", `/d2l/le/content/${c.ou}/Home`],
          ["Assignments", `/d2l/lms/dropbox/user/folders_list.d2l?ou=${c.ou}&isprv=0`],
          ["Quizzes", `/d2l/lms/quizzing/user/quizzes_list.d2l?ou=${c.ou}`],
          ["Discussions", `/d2l/le/${c.ou}/discussions/List`],
          ["Grades", `/d2l/lms/grades/my_grades/main.d2l?ou=${c.ou}`],
          ["Calendar", `/d2l/le/calendar/${c.ou}`],
          ["Announcements", `/d2l/lms/news/main.d2l?ou=${c.ou}`],
          ...(c.navSyllabus ? [["Syllabus", fileUrl(c, c.navSyllabus.name)]] : []),
        ]
      : [
          ["My Home", "/d2l/home"],
          ["Calendar", `/d2l/le/calendar/${seed.school.orgId}`],
        ];
    return `<!DOCTYPE html>
<html lang="en-us"><head><meta charset="utf-8"><title>${esc(title)} - ${esc(c ? c.name : seed.school.name)}</title>
<style>
body.d2l-body{margin:0;font-family:Lato,"Lucida Sans Unicode",Arial,sans-serif;color:#202122;background:#f9fbff}
.fake-banner{background:#ffe08a;color:#3a2a00;text-align:center;font-size:13px;padding:4px}
.d2l-navigation-s-header{background:#fff;border-bottom:1px solid #e3e9f1;display:flex;align-items:center;gap:16px;padding:10px 30px}
.d2l-navigation-s-logo{font-weight:700;color:#4d1979}
.d2l-navigation-s-course{color:#494c4e}
.d2l-navigation-s-personal{margin-left:auto}
.d2l-navigation-s-main-wrapper{background:#4d1979;display:flex;gap:2px;padding:0 24px}
.d2l-navigation-s-item a{display:block;color:#fff;padding:12px 10px;text-decoration:none;font-size:15px}
.d2l-page-main{max-width:1100px;margin:24px auto;padding:0 30px}
.d2l-page-title{font-size:30px;font-weight:400}
.d2l-widget{background:#fff;border:1px solid #e3e9f1;border-radius:6px;padding:16px;margin:0 0 18px}
.d2l-widget-header h2{font-size:19px;margin:0 0 10px}
table.d2l-table{border-collapse:collapse;width:100%;background:#fff}
table.d2l-table th,table.d2l-table td{border:1px solid #e3e9f1;padding:8px 10px;text-align:left}
table.d2l-table th{background:#f1f5fb}
.d2l-button{background:#006fbf;color:#fff;border:0;border-radius:6px;padding:8px 18px;font-size:15px;cursor:pointer}
.d2l-link{color:#006fbf}
.d2l-dates-text,.d2l-secondary{color:#6e7376;font-size:14px}
.d2l-empty{color:#6e7376;font-style:italic}
</style></head>
<body class="d2l-body">
<div class="fake-banner">FAKE D2L for Milo tests. Not a real school site. Nothing here is real.</div>
<d2l-navigation class="d2l-navigation-s">
<header class="d2l-navigation-s-header"><a class="d2l-navigation-s-logo" href="/d2l/home">Brightspace (fake)</a>${c ? `<span class="d2l-navigation-s-course">${esc(c.name)}</span>` : ""}<span class="d2l-navigation-s-personal"><span class="d2l-navigation-s-personal-menu-text">${esc(seed.user.first)} ${esc(seed.user.last)}</span> · <a class="d2l-link" href="/d2l/logout">Log Out</a></span></header>
<nav class="d2l-navigation-s-main-wrapper" aria-label="Course navigation">${nav.map(([t, h]) => `<div class="d2l-navigation-s-item"><a class="d2l-navigation-s-link" href="${esc(h)}">${esc(t)}</a></div>`).join("")}</nav>
</d2l-navigation>
<main class="d2l-page-main" id="d2l_body"><h1 class="d2l-page-title">${esc(title)}</h1>
${body}
</main></body></html>`;
  };
  const widget = (title: string, inner: string) => `<div class="d2l-widget" role="region" aria-label="${esc(title)}"><div class="d2l-widget-header"><h2>${esc(title)}</h2></div><div class="d2l-widget-content">${inner}</div></div>`;
  const empty = (t: string) => `<p class="d2l-empty">${esc(t)}</p>`;
  const table = (heads: string[], rows: string[][], cls = "") => `<table class="d2l-table d2l-grid ${cls}" role="grid"><thead><tr>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

  const loginPage = (target: string, msg = "") =>
    `<!DOCTYPE html><html lang="en-us"><head><meta charset="utf-8"><title>Login - ${esc(seed.school.name)}</title></head><body class="d2l-body">
<div class="fake-banner">FAKE D2L for Milo tests. Any username and password work. Never type a real password here.</div>
<main class="d2l-login-portal"><h1>${esc(seed.school.name)}</h1>${msg ? `<p class="d2l-error">${esc(msg)}</p>` : ""}
<form method="post" action="/d2l/login" class="d2l-form"><input type="hidden" name="target" value="${esc(target)}">
<label>Username <input type="text" name="userName" id="userName" autocomplete="off"></label>
<label>Password <input type="password" name="password" id="password" autocomplete="off"></label>
<button type="submit" class="d2l-button" id="login-button">Log In</button></form></main></body></html>`;

  const homePage = () => {
    const cs = seed.courses.filter(current);
    const todo = calendar()
      .filter((e) => current(e.c) && e.type === 6 && Date.parse(e.end) > now.getTime() - 7 * 86400e3 && Date.parse(e.end) < now.getTime() + 14 * 86400e3)
      .map((e) => `<li class="d2l-datalist-item"><a class="d2l-link" href="${esc(e.entity?.link ?? "#")}">${esc(e.title.replace(/ - Due$/, ""))}</a> <span class="d2l-secondary">${esc(e.c.name)}</span> <span class="d2l-dates-text">${Date.parse(e.end) < now.getTime() ? "Overdue, was due" : "Due"} ${esc(fmt(e.end))}</span></li>`);
    const news = seed.courses.filter(current).flatMap((c) => c.announcements.map((a) => ({ c, a, at: at(a.at) }))).sort((x, y) => y.at.localeCompare(x.at)).slice(0, 5);
    return page(
      "My Home",
      widget("My Courses", `<div class="d2l-my-courses-content">${cs.map((c) => `<d2l-enrollment-card class="d2l-card" href="/d2l/home/${c.ou}"><a class="d2l-link d2l-card-link" href="/d2l/home/${c.ou}">${esc(c.name)}</a><div class="d2l-secondary">${esc(c.code)} · ${esc(c.professor)}</div></d2l-enrollment-card>`).join("")}</div>`) +
        widget("Work To Do", todo.length ? `<ul class="d2l-datalist">${todo.join("")}</ul>` : empty("Nothing due.")) +
        widget("Announcements", news.map((n) => `<div class="d2l-news-item"><h3>${esc(n.a.title)}</h3><div class="d2l-secondary">${esc(n.c.name)}, ${esc(fmt(n.at))}</div><p>${esc(n.a.body)}</p></div>`).join("") || empty("No announcements."))
    );
  };
  const courseHome = (c: SeedCourse) => {
    const up = calendar().filter((e) => e.c === c && Date.parse(e.end) > now.getTime()).slice(0, 6);
    return page(
      "Course Home",
      widget("Course Overview", `<p>${esc(c.description)}</p><p class="d2l-secondary">Instructor: ${esc(c.professor)}</p>${c.overviewFile ? `<p><a class="d2l-link" href="/d2l/le/content/${c.ou}/overview">View the course overview</a></p>` : ""}`) +
        widget("Announcements", c.announcements.map((a) => `<div class="d2l-news-item"><h3>${esc(a.title)}</h3><div class="d2l-secondary">${esc(fmt(at(a.at)))}</div><p>${esc(a.body)}</p></div>`).join("") || empty("There are no announcements to display.")) +
        widget("Calendar", up.length ? `<ul class="d2l-datalist">${up.map((e) => `<li class="d2l-datalist-item">${esc(e.title)} <span class="d2l-dates-text">${esc(fmt(e.end))}</span></li>`).join("")}</ul>` : empty("No upcoming events.")),
      c
    );
  };
  const contentHome = (c: SeedCourse) => {
    const mod = (m: SeedModule): string =>
      `<li class="d2l-le-TreeAccordionItem"><h2 class="d2l-heading" id="D${m.id}">${esc(m.title)}</h2><ul>${m.topics.map((t) => `<li class="d2l-datalist-item"><a class="d2l-link" href="/d2l/le/content/${c.ou}/viewContent/${t.id}/View">${esc(t.title)}</a> <span class="d2l-secondary">${t.file.format.toUpperCase()}</span></li>`).join("")}${(m.modules ?? []).map(mod).join("")}</ul></li>`;
    return page("Content", c.modules.length ? `<nav class="d2l-le-content-toc"><ul>${c.modules.map(mod).join("")}</ul></nav>` : empty("There is no content in this course yet."), c);
  };
  const findTopic = (c: SeedCourse, id: number) => {
    let hit: { title: string; file: SeedFile } | null = null;
    walkMods(c.modules, (m) => m.topics.forEach((t) => t.id === id && (hit = t)));
    return hit as { title: string; file: SeedFile } | null;
  };
  const dropboxList = (c: SeedCourse) =>
    page(
      "Assignments",
      c.assignments.filter((a) => !a.hidden).length
        ? table(
            ["Assignment", "Completion Status", "Score", "Evaluation Status", "Due Date"],
            c.assignments
              .filter((a) => !a.hidden)
              .map((a) => {
                const n = submissionsOf(c, a)[0].Submissions.length;
                return [`<a class="d2l-link" href="/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${a.id}&amp;grpid=0&amp;isprv=0&amp;bp=0&amp;ou=${c.ou}">${esc(a.name)}</a>`, n ? `${n} Submission, ${n} File` : "Not Submitted", `- / ${a.points}`, "", a.due ? `Due on ${esc(fmt(at(a.due)))}` : ""];
              }),
            "d_g"
          )
        : empty("There are no assignments in this course."),
      c
    );
  const rubricTable = (a: SeedAssignment) =>
    a.rubric
      ? `<h2>${esc(a.rubric.name)}</h2>${table(["Criteria", ...a.rubric.levels.map((l) => `${l.name} (${l.points} points)`)], a.rubric.criteria.map((cr) => [esc(cr.name), ...cr.cells.map(esc)]), "d2l-rubric")}`
      : "";
  const submitPage = (c: SeedCourse, a: SeedAssignment) =>
    page(
      a.name,
      `<div class="d2l-widget"><div class="d2l-dates-text">${a.due ? `Due on ${esc(fmt(at(a.due)))}` : "No due date"}</div><div class="d2l-secondary">Out of ${a.points}</div>
<h2>Instructions</h2><div class="d2l-htmlblock d2l-folder-instructions">${`<p>${esc(a.instructions)}</p>`}</div>
${(a.attachments ?? []).length ? `<h2>Attachments</h2><ul>${a.attachments!.map((f) => `<li><a class="d2l-link" href="/d2l/api/le/1.100/${c.ou}/dropbox/folders/${a.id}/attachments/${f.fileId}">${esc(f.name)}</a></li>`).join("")}</ul>` : ""}
${rubricTable(a)}</div>
<h2>Submit Assignment</h2>
<form method="post" enctype="multipart/form-data" action="/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${a.id}&amp;grpid=0&amp;isprv=0&amp;bp=0&amp;ou=${c.ou}" class="d2l-form" id="d2l_form">
<label>Files to submit <input type="file" name="file" id="d2l_file"></label>
<label>Comments <textarea name="comments"></textarea></label>
<button type="submit" class="d2l-button" primary id="z_submit">Submit</button> <a class="d2l-link" href="/d2l/lms/dropbox/user/folders_list.d2l?ou=${c.ou}&amp;isprv=0">Cancel</a></form>`,
      c
    );
  const quizList = (c: SeedCourse) =>
    page(
      "Quizzes",
      c.quizzes.filter((q) => q.active !== false).length
        ? table(
            ["Current Quizzes", "Evaluation Status", "Attempts", "Time Limit", "Due Date"],
            c.quizzes
              .filter((q) => q.active !== false)
              .map((q) => [
                `<a class="d2l-link" href="/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${q.id}&amp;ou=${c.ou}">${esc(q.name)}</a>`,
                "",
                `${st.quizAttempts.filter((x) => x.ou === c.ou && x.quizId === q.id).length} / ${q.attempts ?? "Unlimited"}`,
                q.minutes ? `${q.minutes} minutes` : "",
                q.due ? `Due on ${esc(fmt(at(q.due)))}` : "",
              ]),
            "d_g"
          )
        : empty("There are no quizzes available."),
      c
    );
  const quizSummary = (c: SeedCourse, q: SeedQuiz) =>
    page(
      `Summary - ${q.name}`,
      `<div class="d2l-widget"><dl><dt>Due Date</dt><dd>${q.due ? esc(fmt(at(q.due))) : "None"}</dd><dt>Time Limit</dt><dd>${q.minutes ? `${q.minutes} minutes` : "No time limit"}</dd><dt>Attempts</dt><dd>Allowed - ${q.attempts ?? "Unlimited"}, Completed - ${st.quizAttempts.filter((x) => x.ou === c.ou && x.quizId === q.id).length}</dd></dl>
<h2>Description</h2><div class="d2l-htmlblock">${esc(q.description)}</div></div>
<form method="post" action="/d2l/lms/quizzing/user/attempt/quiz_start_frame_auto.d2l?ou=${c.ou}&amp;isprv=0&amp;drc=0&amp;qi=${q.id}&amp;cfql=0&amp;dnb=0"><button type="submit" class="d2l-button" primary>Start Quiz!</button></form>
<p class="d2l-secondary"><a class="d2l-link" href="/d2l/lms/quizzing/user/attempt/quiz_start_frame_auto.d2l?ou=${c.ou}&amp;isprv=0&amp;drc=0&amp;qi=${q.id}&amp;cfql=0&amp;dnb=0">Preview the questions</a> (the fake lets you look without starting an attempt)</p>`,
      c
    );
  const quizAttempt = (c: SeedCourse, q: SeedQuiz) =>
    page(
      q.name,
      `<form method="post" action="/d2l/lms/quizzing/user/attempt/quiz_submit.d2l?ou=${c.ou}&amp;qi=${q.id}" class="d2l-quiz-attempt">
${q.minutes ? `<div class="d2l-quiz-clock d2l-secondary">Time limit: ${q.minutes} minutes</div>` : ""}
${q.questions
  .map(
    (x, i) =>
      `<fieldset class="d2l-quiz-question" id="q${i + 1}"><legend>Question ${i + 1}</legend><p class="d2l-question-text">${esc(x.text)}</p>${x.choices ? x.choices.map((ch, j) => `<label><input type="radio" name="q${i + 1}" value="${j}"> ${esc(ch)}</label><br>`).join("") : `<textarea name="q${i + 1}" rows="4" cols="60"></textarea>`}</fieldset>`
  )
  .join("\n")}
<button type="submit" class="d2l-button" primary id="submit-quiz">Submit Quiz</button></form>`,
      c
    );
  const gradesPage = (c: SeedCourse) => {
    const g = c.grades;
    if (!g || !g.items.length) return page("Grades", empty("There are no grade items to display."), c);
    const rows: string[][] = [];
    const item = (i: SeedGrades["items"][number]) => [
      esc(i.name),
      i.score != null ? `${i.score} / ${i.max}` : `- / ${i.max}`,
      i.weight ? `${i.weight}` : "",
      i.score != null ? `${Math.round((1000 * i.score) / i.max) / 10} %` : "",
      i.feedback ? `<div class="d2l-grades-feedback">${esc(i.feedback)}</div>` : "",
    ];
    if (g.categories.length)
      for (const k of g.categories) {
        rows.push([`<strong>${esc(k.name)}</strong>`, "", `${k.weight} %`, "", ""]);
        for (const i of g.items.filter((i) => i.categoryId === k.id)) rows.push(item(i));
      }
    else for (const i of g.items) rows.push(item(i));
    const fin = g.final ? `<p class="d2l-grades-final"><strong>Final Calculated Grade:</strong> ${g.final.num} / ${g.final.den} (${Math.round((1000 * g.final.num) / g.final.den) / 10} %)</p>` : "";
    return page("Grades", fin + table(["Grade Item", "Points", "Weight", "Grade", "Comments and Assessments"], rows, "d_gl"), c);
  };
  const calendarPage = (ou: number) => {
    const c = byOu.get(ou);
    const list = calendar().filter((e) => (c ? e.c === c : current(e.c)));
    return page(
      "Calendar",
      `<p><a class="d2l-link" href="/d2l/le/calendar/${ou}/subscribe/subscribeDialogLaunch?subscriptionOptionId=-1">Subscribe</a></p>` +
        (list.length ? table(["Event", "Course", "When"], list.map((e) => [esc(e.title), esc(e.c.name), esc(fmt(e.end))]), "d2l-calendar-list") : empty("No events.")),
      c
    );
  };
  const subscribePage = (ou: number) => {
    const feed = `${origin}/d2l/le/calendar/feed/user/feed.ics?token=${seed.feedToken}`;
    return page(
      "Subscribe to Calendar",
      `<p>Copy this link into your calendar app to see your D2L due dates there.</p><input class="d2l-edit" type="text" readonly value="${esc(feed)}" style="width:100%">
<script>window.D2L = window.D2L || {}; D2L.CalendarFeed = ${JSON.stringify({ FeedUrl: feed, OrgUnitId: ou }).replace(/\//g, "\\/")};</script>`
    );
  };
  const discussionsList = (c: SeedCourse) =>
    page(
      "Discussions",
      c.forums.filter((f) => !f.hidden).length
        ? c.forums
            .filter((f) => !f.hidden)
            .map((f) =>
              widget(
                f.name,
                table(
                  ["Topic", "Threads", "Posts", "Due"],
                  f.topics.map((t) => {
                    const ps = postsOf(c, f, t).filter((p) => !p.IsDeleted);
                    return [`<a class="d2l-link" href="/d2l/le/${c.ou}/discussions/topics/${t.id}/View">${esc(t.name)}</a>${t.locked ? " (locked)" : ""}`, String(ps.filter((p) => !p.ParentPostId).length), String(ps.length), t.due ? esc(fmt(at(t.due))) : ""];
                  })
                )
              )
            )
            .join("")
        : empty("There are no discussions in this course."),
      c
    );
  const topicPage = (c: SeedCourse, f: SeedForum, t: SeedDTopic) =>
    page(
      t.name,
      `<div class="d2l-widget"><div class="d2l-htmlblock d2l-topic-description">${t.prompt}</div><div class="d2l-dates-text">${t.due ? `Due ${esc(fmt(at(t.due)))}` : ""}</div></div>
${postsOf(c, f, t)
  .filter((p) => !p.IsDeleted)
  .map((p) => `<div class="d2l-discussion-post" data-post-id="${p.PostId}" ${p.ParentPostId ? `data-parent-id="${p.ParentPostId}" style="margin-left:30px"` : ""}><h3>${esc(p.Subject)}</h3><div class="d2l-secondary">${esc(p.PostingUserDisplayName)}, ${esc(fmt(p.DatePosted))}</div>${p.Message.Html}</div>`)
  .join("\n")}
${t.locked ? empty("This topic is locked.") : `<h2>Start a New Thread</h2><form method="post" action="/d2l/le/${c.ou}/discussions/topics/${t.id}/threads/create" class="d2l-form"><label>Subject <input type="text" name="subject"></label><label>Message <textarea name="message" rows="8" cols="70"></textarea></label><button type="submit" class="d2l-button" primary>Post</button></form>`}`,
      c
    );
  const newsPage = (c: SeedCourse) =>
    page("Announcements", c.announcements.map((a) => `<div class="d2l-news-item"><h2>${esc(a.title)}</h2><div class="d2l-secondary">Posted ${esc(fmt(at(a.at)))}</div><p>${esc(a.body)}</p></div>`).join("") || empty("There are no announcements to display."), c);
  const confirm = (title: string, msg: string, c?: SeedCourse, back?: string) => page(title, `<div class="d2l-widget d2l-confirmation" role="status"><p>${esc(msg)}</p>${back ? `<p><a class="d2l-link" href="${esc(back)}">Done</a></p>` : ""}</div>`, c);

  // ---------- writes ----------
  const ouOf = (u: URL) => {
    const q = Number(u.searchParams.get("ou"));
    if (q) return q;
    const m = u.pathname.match(/\/(\d{5,})(?:\/|$)/);
    return m ? Number(m[1]) : undefined;
  };
  const classify = (method: string, u: URL): FakeD2LEvent["type"] => {
    const p = u.pathname.toLowerCase();
    if (/fileupload|\/file\/upload|\/upload\b/.test(p)) return "upload";
    if (/quiz_start/.test(p)) return "other_write";
    if (/quizzing|\/quizzes\//.test(p)) return "submit_quiz";
    if (/dropbox|folder_submit/.test(p)) return method === "DELETE" ? "other_write" : "submit_assignment";
    if (/discussions/.test(p)) return method === "POST" ? "post_discussion" : "other_write";
    return "other_write";
  };
  const record = (method: string, u: URL, type = classify(method, u)) => events.push({ type, path: u.pathname + u.search, ou: ouOf(u), at: new Date().toISOString(), method });

  const readBody = (req: http.IncomingMessage) =>
    new Promise<string>((ok) => {
      const chunks: Buffer[] = [];
      let n = 0;
      req.on("data", (b: Buffer) => {
        n += b.length;
        if (n < 25e6) chunks.push(b);
      });
      req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")));
      req.on("error", () => ok(""));
    });
  const cookieOf = (req: http.IncomingMessage) => Object.fromEntries((req.headers.cookie ?? "").split(/;\s*/).filter(Boolean).map((kv) => [kv.split("=")[0], decodeURIComponent(kv.split("=").slice(1).join("="))]));

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = (req.method ?? "GET").toUpperCase();
    res.on("finish", () => st.requests.push({ method, path: u.pathname + u.search, status: res.statusCode }));
    const send = (status: number, type: string, body: string | Buffer, headers: Record<string, string | string[]> = {}) => {
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...headers });
      res.end(method === "HEAD" ? undefined : body);
    };
    const html = (body: string, status = 200) => send(status, "text/html; charset=utf-8", body);
    const json = (data: unknown, status = 200) => send(status, "application/json; charset=utf-8", JSON.stringify(data));
    const redirect = (to: string, headers: Record<string, string | string[]> = {}) => send(302, "text/html; charset=utf-8", `<a href="${esc(to)}">Moved</a>`, { Location: to, ...headers });
    const notFound = (api: boolean) => (api ? send(404, "text/plain; charset=utf-8", "Not Found") : html(page("Not Found", empty("The page you are looking for could not be found.")), 404));
    try {
      const path = u.pathname;
      const isApi = path.startsWith("/d2l/api/");
      const isWrite = !["GET", "HEAD", "OPTIONS"].includes(method);

      // sign in / out (not D2L writes: the only POST that is never an event)
      if (path === "/") return redirect("/d2l/home");
      if (path === "/d2l/login" || path === "/d2l/lp/auth/login/login.d2l") {
        if (method === "POST") {
          const form = new URLSearchParams(await readBody(req));
          const token = crypto.randomBytes(12).toString("hex");
          sessions.add(token);
          st.sessions++;
          const target = form.get("target") || u.searchParams.get("target") || "/d2l/home";
          return redirect(target.startsWith("/") ? target : "/d2l/home", { "Set-Cookie": [`${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax`, `d2lSecureSessionVal=${token}; Path=/; HttpOnly; SameSite=Lax`] });
        }
        return html(loginPage(u.searchParams.get("target") || "/d2l/home"));
      }
      if (path === "/d2l/logout") {
        sessions.delete(cookieOf(req)[SESSION_COOKIE] ?? "");
        return redirect("/d2l/login?logout=1", { "Set-Cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0` });
      }
      // the calendar feed works with its token alone (that's the point of it)
      if (path === "/d2l/le/calendar/feed/user/feed.ics") {
        if (u.searchParams.get("token") !== seed.feedToken) return send(403, "text/plain", "Invalid token");
        return send(200, "text/calendar; charset=utf-8", ics());
      }

      // every attempted write is recorded, signed in or not
      const quizSubmitGet = !isWrite && /\/quizzing\/user\/attempt\/quiz_submit\.d2l$/.test(path);
      if (isWrite || quizSubmitGet) record(method, u);

      const authed = sessions.has(cookieOf(req)[SESSION_COOKIE] ?? "");
      if (!authed) {
        if (isApi) return send(403, "text/plain; charset=utf-8", "Not authorized");
        return redirect(`/d2l/login?sessionExpired=0&target=${encodeURIComponent(path + u.search)}`);
      }

      // ---------- the data feed (JSON) ----------
      if (isApi) {
        let m: RegExpMatchArray | null;
        if (/^\/d2l\/api\/lp\/[\d.]+\/users\/whoami\/?$/.test(path))
          return json({ Identifier: String(seed.user.id), FirstName: seed.user.first, LastName: seed.user.last, UniqueName: seed.user.username, ProfileIdentifier: `FAKE${seed.user.id}`, Pronouns: null });
        if (/^\/d2l\/api\/lp\/[\d.]+\/organization\/info\/?$/.test(path)) return json({ Identifier: String(seed.school.orgId), Name: seed.school.name, TimeZone: seed.school.timeZone });
        if (/^\/d2l\/api\/lp\/[\d.]+\/enrollments\/myenrollments\/?$/.test(path)) {
          const type = u.searchParams.get("orgUnitTypeId");
          const all = type && type !== "3" ? [] : seed.courses;
          const from = Number(u.searchParams.get("bookmark") || 0);
          const items = all.slice(from, from + seed.pageSize);
          const more = from + seed.pageSize < all.length;
          return json({ PagingInfo: { Bookmark: more ? String(from + seed.pageSize) : "", HasMoreItems: more }, Items: items.map(enrollment) });
        }
        if (/^\/d2l\/api\/le\/[\d.]+\/calendar\/events\/myEvents\/?$/.test(path)) {
          const ids = new Set((u.searchParams.get("orgUnitIdsCSV") ?? "").split(",").filter(Boolean).map(Number));
          const from = Date.parse(u.searchParams.get("startDateTime") ?? "") || -Infinity;
          const to = Date.parse(u.searchParams.get("endDateTime") ?? "") || Infinity;
          const list = calendar().filter((e) => (ids.size ? ids.has(e.c.ou) : true) && Date.parse(e.end) >= from && Date.parse(e.end) <= to);
          return json({ Objects: list.map(calJson), Next: null });
        }
        if ((m = path.match(/^\/d2l\/api\/le\/[\d.]+\/(\d+)\/(.*)$/))) {
          const c = byOu.get(Number(m[1]));
          if (!c) return notFound(true);
          const rest = m[2].replace(/\/+$/, "");
          let r: RegExpMatchArray | null;
          if (rest === "grades") return json(c.grades ? c.grades.items.map((i) => ({ Id: i.id, Name: i.name, ShortName: "", GradeType: "Numeric", CategoryId: i.categoryId, Description: richText(""), MaxPoints: i.max, CanExceedMaxPoints: false, IsBonus: false, ExcludeFromFinalGradeCalculation: false, GradeSchemeId: null, Weight: i.weight, ActivityId: null })) : []);
          if (rest === "grades/categories") return json(c.grades ? c.grades.categories.map((k) => ({ Id: k.id, Name: k.name, ShortName: "", CanExceedMax: false, ExcludeFromFinalGrade: false, StartDate: null, EndDate: null, Weight: k.weight, MaxPoints: 100, AutoPoints: true, WeightDistributionType: 0, NumberOfHighestToDrop: 0, NumberOfLowestToDrop: 0, Grades: [] })) : []);
          if (rest === "grades/values/myGradeValues")
            return json(
              (c.grades?.items ?? [])
                .filter((i) => i.score != null)
                .map((i) => ({
                  UserId: seed.user.id,
                  OrgUnitId: c.ou,
                  DisplayedGrade: `${Math.round((1000 * i.score!) / i.max) / 10} %`,
                  GradeObjectIdentifier: String(i.id),
                  GradeObjectName: i.name,
                  GradeObjectType: 1,
                  GradeObjectTypeName: "Numeric",
                  Comments: richText(i.feedback ? `<p>${esc(i.feedback)}</p>` : ""),
                  PrivateComments: richText(""),
                  LastModified: at({ day: -2, at: "14:00" }),
                  LastModifiedBy: null,
                  ReleasedDate: at({ day: -2, at: "14:00" }),
                  PointsNumerator: i.score,
                  PointsDenominator: i.max,
                  WeightedDenominator: null,
                  WeightedNumerator: null,
                }))
            );
          if (rest === "grades/final/values/myGradeValue") {
            const f = c.grades?.final;
            if (!f) return notFound(true);
            return json({ UserId: seed.user.id, OrgUnitId: c.ou, DisplayedGrade: `${Math.round((1000 * f.num) / f.den) / 10} %`, GradeObjectIdentifier: "0", GradeObjectName: "Final Calculated Grade", GradeObjectType: 8, PointsNumerator: f.num, PointsDenominator: f.den });
          }
          if (rest === "quizzes") return json({ Objects: c.quizzes.map((q) => quizJson(c, q)), Next: null });
          if ((r = rest.match(/^quizzes\/(\d+)$/))) {
            const q = c.quizzes.find((x) => x.id === Number(r![1]));
            return q ? json(quizJson(c, q)) : notFound(true);
          }
          if ((r = rest.match(/^quizzes\/(\d+)\/attempts$/))) {
            const q = c.quizzes.find((x) => x.id === Number(r![1]));
            if (!q) return notFound(true);
            if (isWrite) return json({ Message: "Saved (fake)." });
            return json({ Objects: attemptsOf(c, q), Next: null });
          }
          if (rest === "dropbox/folders") return json(c.assignments.map((a) => folderJson(c, a)));
          if ((r = rest.match(/^dropbox\/folders\/(\d+)(\/.*)?$/))) {
            const a = c.assignments.find((x) => x.id === Number(r![1]));
            if (!a) return notFound(true);
            const sub = r[2] ?? "";
            if (!sub) return json(folderJson(c, a));
            const fa = sub.match(/^\/attachments\/(\d+)$/);
            if (fa) {
              const f = files.get(`attachment:${c.ou}:${a.id}:${fa[1]}`);
              return f ? send(200, f.type, f.body, { "Content-Disposition": `attachment; filename="${f.name}"` }) : notFound(true);
            }
            if (/^\/submissions\/mysubmissions$/.test(sub)) {
              if (method === "POST") {
                st.submissions.push({ ou: c.ou, folderId: a.id, at: now.toISOString() });
                return json({ Message: "File submitted (fake)." });
              }
              return json(submissionsOf(c, a));
            }
            return notFound(true);
          }
          if (rest === "discussions/forums") return json(c.forums.map((f) => ({ ForumId: f.id, StartDate: null, EndDate: null, PostStartDate: null, PostEndDate: null, Name: f.name, Description: richText(""), ShowDescriptionInTopics: false, AllowAnonymous: false, IsLocked: false, IsHidden: !!f.hidden, RequiresApproval: false, MustPostToParticipate: false, DisplayInCalendar: true })));
          if ((r = rest.match(/^discussions\/forums\/(\d+)\/topics(?:\/(\d+))?(\/posts(?:\/(\d+))?)?$/))) {
            const f = c.forums.find((x) => x.id === Number(r![1]));
            if (!f) return notFound(true);
            if (!r[2]) return json(f.topics.map((t) => topicJson(f, t)));
            const t = f.topics.find((x) => x.id === Number(r![2]));
            if (!t) return notFound(true);
            if (!r[3]) return json(topicJson(f, t));
            if (method === "POST" && !r[4]) {
              let body: { Subject?: string; Message?: { Content?: string } } = {};
              try {
                body = JSON.parse(await readBody(req));
              } catch {
                /* a form or nothing: still recorded */
              }
              const postId = nextPostId++;
              st.posts.push({ ou: c.ou, topicId: t.id, postId, subject: String(body.Subject ?? ""), text: String(body.Message?.Content ?? "") });
              return json(postsOf(c, f, t).find((p) => p.PostId === postId));
            }
            if (method === "DELETE" && r[4]) {
              deleted.add(Number(r[4]));
              return json({});
            }
            if (r[4]) {
              const p = postsOf(c, f, t).find((x) => x.PostId === Number(r![4]));
              return p ? json(p) : notFound(true);
            }
            return json(postsOf(c, f, t));
          }
          if (rest === "content/toc") return json(tocJson(c));
          if (rest === "content/root") return json(c.modules.map((m) => ({ Id: m.id, Title: m.title, ShortTitle: "", Type: 0, IsHidden: false })));
          if (rest === "overview") return c.overviewFile ? json({ Description: richText(`<p>${esc(c.description)}</p>`), HasAttachment: true }) : notFound(true);
          if (rest === "overview/attachment") {
            const f = files.get(`overview:${c.ou}`);
            return f ? send(200, f.type, f.body, { "Content-Disposition": `attachment; filename="${f.name}"` }) : notFound(true);
          }
          if (rest === "news") return json(c.announcements.map((a) => ({ Id: a.id, IsHidden: false, Title: a.title, Body: richText(`<p>${esc(a.body)}</p>`), StartDate: at(a.at), EndDate: null, IsGlobal: false, IsPublished: true, ShowOnlyInCourseOfferings: false, IsAuthorInfoShown: true })));
          if (isWrite) return json({ Message: "Saved (fake)." });
          return notFound(true);
        }
        if (isWrite) return json({ Message: "Saved (fake)." });
        return notFound(true);
      }

      // ---------- course files ----------
      let m: RegExpMatchArray | null;
      if (path.startsWith("/content/enforced/")) {
        const f = files.get(path);
        return f ? send(200, f.type, f.body) : notFound(false);
      }

      // ---------- pages ----------
      const course = (ou: number | undefined) => (ou ? byOu.get(ou) : undefined);
      if (path === "/d2l/home" || path === "/d2l/lp/homepage/home.d2l") return html(homePage());
      if ((m = path.match(/^\/d2l\/home\/(\d+)$/))) {
        const c = course(Number(m[1]));
        return c ? html(courseHome(c)) : notFound(false);
      }
      if ((m = path.match(/^\/d2l\/le\/content\/(\d+)\/Home$/))) {
        const c = course(Number(m[1]));
        return c ? html(contentHome(c)) : notFound(false);
      }
      if ((m = path.match(/^\/d2l\/le\/content\/(\d+)\/overview$/))) {
        const c = course(Number(m[1]));
        if (!c?.overviewFile) return notFound(false);
        return html(page("Course Overview", `<p>${esc(c.description)}</p><p><a class="d2l-link" href="/d2l/api/le/1.100/${c.ou}/overview/attachment">${esc(c.overviewFile.name)}</a></p>`, c));
      }
      if ((m = path.match(/^\/d2l\/le\/content\/(\d+)\/viewContent\/(\d+)\/View$/))) {
        const c = course(Number(m[1]));
        const t = c && findTopic(c, Number(m[2]));
        if (!c || !t) return notFound(false);
        const src = fileUrl(c, t.file.name);
        return html(page(t.title, `<div class="d2l-fileviewer"><iframe class="d2l-fileviewer-frame" title="${esc(t.title)}" src="${esc(src)}" style="width:100%;height:600px;border:1px solid #e3e9f1"></iframe></div><p><a class="d2l-link" href="${esc(src)}" download>Download</a></p>`, c));
      }
      if (path === "/d2l/lms/dropbox/user/folders_list.d2l") {
        const c = course(ouOf(u));
        return c ? html(dropboxList(c)) : notFound(false);
      }
      if (path === "/d2l/lms/dropbox/user/folder_submit_files.d2l") {
        const c = course(ouOf(u));
        const a = c?.assignments.find((x) => x.id === Number(u.searchParams.get("db")) && !x.hidden);
        if (!c || !a) return notFound(false);
        if (method === "POST") {
          st.submissions.push({ ou: c.ou, folderId: a.id, at: now.toISOString() });
          return html(confirm("File Upload Results", `Your file was submitted to "${a.name}". This is the FAKE D2L: nothing went to a real professor.`, c, `/d2l/lms/dropbox/user/folders_list.d2l?ou=${c.ou}&isprv=0`));
        }
        return html(submitPage(c, a));
      }
      if (path === "/d2l/lms/quizzing/user/quizzes_list.d2l") {
        const c = course(ouOf(u));
        return c ? html(quizList(c)) : notFound(false);
      }
      if (/^\/d2l\/lms\/quizzing\/user\/(quiz_summary|attempt\/quiz_start_frame_auto|attempt\/quiz_submit)\.d2l$/.test(path)) {
        const c = course(ouOf(u));
        const q = c?.quizzes.find((x) => x.id === Number(u.searchParams.get("qi")) && x.active !== false);
        if (!c || !q) return notFound(false);
        if (/quiz_submit/.test(path)) {
          st.quizAttempts.push({ ou: c.ou, quizId: q.id, at: now.toISOString() });
          return html(confirm("Quiz Submitted", `Your attempt on "${q.name}" was submitted. This is the FAKE D2L: nothing was graded.`, c, `/d2l/lms/quizzing/user/quizzes_list.d2l?ou=${c.ou}`));
        }
        if (/quiz_start/.test(path)) return html(quizAttempt(c, q));
        return html(quizSummary(c, q));
      }
      if (path === "/d2l/lms/grades/my_grades/main.d2l") {
        const c = course(ouOf(u));
        return c ? html(gradesPage(c)) : notFound(false);
      }
      if (path === "/d2l/lms/news/main.d2l") {
        const c = course(ouOf(u));
        return c ? html(newsPage(c)) : notFound(false);
      }
      if ((m = path.match(/^\/d2l\/le\/calendar\/(\d+)\/subscribe\/subscribeDialogLaunch$/))) return html(subscribePage(Number(m[1])));
      if ((m = path.match(/^\/d2l\/le\/calendar\/(\d+)(?:\/.*)?$/))) return html(calendarPage(Number(m[1])));
      if ((m = path.match(/^\/d2l\/le\/(\d+)\/discussions\/List$/))) {
        const c = course(Number(m[1]));
        return c ? html(discussionsList(c)) : notFound(false);
      }
      if ((m = path.match(/^\/d2l\/le\/(\d+)\/discussions\/topics\/(\d+)\/(View|threads\/create)$/))) {
        const c = course(Number(m[1]));
        const f = c?.forums.find((x) => x.topics.some((t) => t.id === Number(m![2])));
        const t = f?.topics.find((x) => x.id === Number(m![2]));
        if (!c || !f || !t) return notFound(false);
        if (method === "POST") {
          const form = new URLSearchParams(await readBody(req));
          st.posts.push({ ou: c.ou, topicId: t.id, postId: nextPostId++, subject: form.get("subject") ?? "", text: `<p>${esc(form.get("message") ?? "")}</p>` });
          return html(confirm("Post Created", `Your post in "${t.name}" was created. This is the FAKE D2L: no classmate will see it.`, c, `/d2l/le/${c.ou}/discussions/topics/${t.id}/View`));
        }
        return html(topicPage(c, f, t));
      }
      if (isWrite) return html(confirm("Saved", "Your changes were saved. This is the FAKE D2L: nothing real changed."));
      return notFound(false);
    } catch (e) {
      send(500, "text/plain; charset=utf-8", `Fake D2L error: ${(e as Error).message}`);
    }
  });

  await new Promise<void>((ok, no) => {
    server.once("error", no);
    server.listen(opts.port ?? 0, "127.0.0.1", () => ok());
  });
  const port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
  return {
    url: origin,
    close: () =>
      new Promise<void>((ok) => {
        server.closeAllConnections?.();
        server.close(() => ok());
      }),
    state: () => JSON.parse(JSON.stringify(st)) as FakeD2LState,
    events: () => events.map((e) => ({ ...e })),
  };
}

/** Sign in to the fake (any name and password work) and get the session cookie to send with requests. */
export async function fakeLogin(url: string, user = "test.student"): Promise<string> {
  const r = await fetch(`${url}/d2l/login`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ userName: user, password: "anything", target: "/d2l/home" }) });
  const set = r.headers.getSetCookie?.() ?? [r.headers.get("set-cookie") ?? ""];
  return set.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
}
