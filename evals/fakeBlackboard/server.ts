import http from "node:http";
import type { AddressInfo } from "node:net";
import type { FakeD2LEvent, FakeD2LSeed } from "../fakeD2L/seed";
import { bbId, blackboardSeed, CLIENT_ID, CLIENT_PASSWORD, TOKEN } from "./seed";

export async function startFakeBlackboard(opts: { now?: Date; port?: number; seed?: FakeD2LSeed; rateLimit?: number } = {}) {
  const now = new Date(opts.now ?? Date.now());
  const data = await blackboardSeed(now, opts.seed);
  const events: FakeD2LEvent[] = [];
  const requests: { method: string; path: string; status: number }[] = [];
  let remaining = opts.rateLimit ?? Infinity;
  let base: string;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", base);
    const path = url.pathname + url.search;
    const method = req.method ?? "GET";
    const read = method === "GET";
    const write = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
    const match = url.pathname.match(/^\/learn\/api\/public\/(v[123])\/(.+)$/);
    const version = match?.[1];
    const [root, id, resource, sub, nested, key, action, ...rest] = match?.[2].split("/") ?? [];
    const track = (status: number) => requests.push({ method, path, status });
    function send(status: number, value?: unknown) {
      track(status);
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(value === undefined ? undefined : JSON.stringify(value));
    }
    const fail = (status: number, message: string) => send(status, { status, message });
    const absent = () => fail(404, "The specified resource was not found.");
    const forbidden = () => fail(403, "Access is denied.");
    // https://docs.blackboard.com/docs/blackboard/rest-apis/getting-started/first-steps
    function page(rows: readonly unknown[]) {
      const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset")) || 0));
      const limit = Math.max(1, Math.min(100, Math.floor(Number(url.searchParams.get("limit")) || data.pageSize)));
      const next = offset + limit;
      url.searchParams.set("offset", String(next));
      url.searchParams.set("limit", String(limit));
      return send(200, { results: rows.slice(offset, next), ...(next < rows.length && { paging: { nextPage: url.pathname + url.search } }) });
    }
    const submit = resource === "gradebook" && sub === "columns" && key === "attempts";
    const post = resource === "discussions" && nested === "messages";
    if (write) events.push({ method, path, at: now.toISOString(), type: submit ? "submit_assignment" : post ? "post_discussion" : "other_write" });

    // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/oauth/requestToken
    if (version === "v1" && root === "oauth2" && id === "token" && !resource && method === "POST") {
      const expected = Buffer.from(`${CLIENT_ID}:${CLIENT_PASSWORD}`).toString("base64");
      if (req.headers.authorization !== `Basic ${expected}`) { req.resume(); return fail(401, "Invalid client credentials."); }
      let body = "";
      try { for await (const chunk of req) body += chunk.toString(); } catch { return; }
      if (new URLSearchParams(body).get("grant_type") !== "client_credentials") return fail(400, "Unsupported grant type.");
      return send(200, { access_token: TOKEN, token_type: "bearer", expires_in: 3600 });
    }
    req.resume();
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.setHeader("WWW-Authenticate", "Bearer");
      return fail(401, "Invalid or expired access token.");
    }
    if (remaining-- <= 0) {
      res.setHeader("Retry-After", "1");
      return fail(429, "Rate limit exceeded.");
    }
    if (rest.length || !match) return absent();
    const isSelf = (userId?: string) => userId === "me" || userId === data.user.id || userId === `userName:${data.user.userName}`;
    // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/users
    // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/course%20memberships
    if (root === "users" && !sub && read) {
      if (!isSelf(id)) return forbidden();
      if (!resource && version === "v1") return send(200, data.user);
      if (resource === "courses") return page(data.courses.map(({ course }) => ({
        courseId: course.id, userId: data.user.id, courseRoleId: "Student", availability: { available: "Yes" },
        ...(url.searchParams.get("expand")?.split(",").includes("course") && { course }),
      })));
    }
    // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/calendar
    if (version === "v1" && root === "calendars" && id === "items" && !resource && read) {
      // https://docs.anthology.com/docs/blackboard/rest-apis/hands-on/calendar-apis: with neither since nor until,
      // the next two weeks from now; at most 16 weeks between them. type and courseId narrow the list.
      const q = url.searchParams;
      const since = q.get("since") ?? (q.get("until") ? null : now.toISOString());
      const until = q.get("until") ?? (q.get("since") ? null : new Date(now.getTime() + 14 * 86400e3).toISOString());
      if (since && until && Date.parse(until) - Date.parse(since) > 16 * 7 * 86400e3) return fail(400, "The maximum time span between since and until is 16 weeks.");
      const type = q.get("type"), courseId = q.get("courseId");
      return page(data.courses.flatMap(c => c.calendar).filter(e =>
        (!since || Date.parse(e.start) >= Date.parse(since)) && (!until || Date.parse(e.end) <= Date.parse(until)) &&
        (!type || e.type === type) && (!courseId || e.calendarId === courseId))
        .sort((a,b) => a.start.localeCompare(b.start)));
    }

    // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/courses
    const c = data.courses.find(c => c.course.id === id || `courseId:${c.course.courseId}` === id);
    if (root !== "courses" || !c) return absent();
    if (!resource && read) return send(200, c.course);

    // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/content
    if (version === "v1" && resource === "contents") {
      const view = ({ fileId: _, ...item }: typeof c.contents[number]) => item;
      const item = c.contents.find(item => item.id === sub);
      if (!sub && read) return page(c.contents.filter(i => !i.parentId && i.availability.available === "Yes").map(view));
      if (!item) return absent();
      if (item.availability.available === "No") return forbidden();
      if (!nested && read) return send(200, view(item));
      if (!nested && write) return method === "DELETE" ? send(204) : send(200, view(item));
      if (nested === "children" && !key && read) return page(c.contents.filter(i => i.parentId === sub && i.availability.available === "Yes").map(view));
      // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/content%20attachments
      if (nested === "attachments" && read) {
        const file = data.files.get(item.fileId ?? "");
        if (!file) return key ? absent() : page([]);
        const { bytes, ...attachment } = file;
        if (!key) return page([attachment]);
        if (key !== file.id) return absent();
        if (!action) return send(200, attachment);
        if (action === "download") {
          track(200);
          res.writeHead(200, { "Content-Type": file.mimeType, "Content-Length": bytes.length });
          return res.end(bytes);
        }
      }
    }
    // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/course%20grades
    if (resource === "gradebook" && (version === "v1" || version === "v2")) {
      if (sub === "users" && nested && !key && read) return isSelf(nested) ? page(c.grades) : forbidden();
      if (sub === "columns") {
        const column = c.columns.find(item => item.id === nested);
        if (!nested && read) return page(c.columns.filter(i => i.availability.available === "Yes"));
        if (!column) return absent();
        if (column.availability.available === "No") return forbidden();
        if (!key && read) return send(200, column);
        if (key === "attempts") {
          const attempts = c.attempts.filter(a => a.columnId === column.id);
          if (read && !action) return page(attempts);
          if (read && action) {
            const attempt = attempts.find(a => a.id === action);
            return attempt ? send(200, attempt) : absent();
          }
          if (method === "POST" && !action && version === "v2") return send(201, { id: bbId(800000 + events.length),
            userId: data.user.id, status: "Completed", attemptDate: now.toISOString() });
        }
      }
      // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/course%20gradebook%20categories
      if (version === "v1" && read && !key && (sub === "categories" || sub === "schemas")) {
        const rows = sub === "categories" ? c.categories : c.schemas;
        if (!nested) return page(rows);
        const row = rows.find(row => row.id === nested);
        return row ? send(200, row) : absent();
      }
    }
    // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/course%20announcements
    if (version === "v1" && resource === "announcements" && !nested && read) {
      if (!sub) return page(c.announcements);
      const row = c.announcements.find(a => a.id === sub);
      return row ? send(200, row) : absent();
    }
    // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/course%20assessments
    if (version === "v1" && resource === "assessments" && nested === "questions" && !action && read) {
      const q = c.quizzes.find(q => bbId(q.id) === sub && q.active !== false);
      if (!q) return absent();
      const questions = q.questions.map((question, i) => ({
        id: bbId(q.id * 100 + i + 1), questionText: question.text,
        questionHandler: question.choices ? { id: "MultipleChoice", choices: question.choices.map(text => ({ text })) } : { id: "Essay" },
      }));
      if (!key) return page(questions);
      const row = questions.find(q => q.id === key);
      return row ? send(200, row) : absent();
    }
    // https://developer.blackboard.com/assets/lib/swagger-ui/swagger-index.html#/discussions
    if (version === "v1" && resource === "discussions") {
      if (!sub && read) return page(c.discussions.map(d => d.discussion));
      const d = c.discussions.find(d => d.discussion.id === sub);
      if (!d) return absent();
      if (!nested && read) return send(200, d.discussion);
      if (nested === "messages" && !key) {
        if (read) return page(d.messages);
        if (method === "POST") return send(201, { id: bbId(900000 + events.length), authorId: data.user.id,
          title: "Test entry", body: "<p>Test entry</p>", created: now.toISOString() });
      }
    }
    return absent();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: base,
    close: () => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())),
    events: () => structuredClone(events),
    state: () => ({ now: now.toISOString(), requests: structuredClone(requests) }),
  };
}

export type FakeBlackboard = Awaited<ReturnType<typeof startFakeBlackboard>>;
