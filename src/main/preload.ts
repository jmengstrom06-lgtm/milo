import { contextBridge, ipcRenderer, webUtils } from "electron";

function on(channel: string, cb: () => void) {
  const listener = () => cb();
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("milo", {
  lib: {
    save: (item: unknown) => ipcRenderer.invoke("lib:save", item),
    list: (f?: unknown) => ipcRenderer.invoke("lib:list", f),
    move: (id: string, classId: string | null) => ipcRenderer.invoke("lib:move", id, classId),
    remove: (id: string) => ipcRenderer.invoke("lib:delete", id),
    counts: () => ipcRenderer.invoke("lib:counts"),
  },
  kit: {
    study: (request: string, mode: string, count: number, context?: string, extra?: { topics?: string[]; id?: string; stop?: string }) => ipcRenderer.invoke("kit:study", request, mode, count, context, extra),
    mastery: () => ipcRenderer.invoke("kit:mastery"),
    check: (item: unknown, answer: string) => ipcRenderer.invoke("kit:check", item, answer),
    mark: (skill: string, correct: boolean, item?: string) => ipcRenderer.invoke("kit:mark", skill, correct, item),
    weak: () => ipcRenderer.invoke("kit:weak"),
    sketch: (request: string, context?: string) => ipcRenderer.invoke("kit:sketch", request, context),
    image: (prompt: string) => ipcRenderer.invoke("kit:image", prompt),
    hasImages: () => ipcRenderer.invoke("kit:has-images"),
    table: (request: string) => ipcRenderer.invoke("kit:table", request),
    tableOps: (request: string, t: unknown, stats: string) => ipcRenderer.invoke("kit:table-ops", request, t, stats),
    notes: () => ipcRenderer.invoke("kit:notes"),
    saveNote: (n: unknown) => ipcRenderer.invoke("kit:note-save", n),
    deleteNote: (id: string) => ipcRenderer.invoke("kit:note-delete", id),
    makeNote: (request: string) => ipcRenderer.invoke("kit:note-make", request),
    exportNote: (n: unknown) => ipcRenderer.invoke("kit:note-export", n),
    askNotes: (q: string) => ipcRenderer.invoke("kit:notes-ask", q),
    pocket: () => ipcRenderer.invoke("kit:pocket"),
    hold: (text?: string) => ipcRenderer.invoke("kit:hold", text),
    pocketCopy: (id: string) => ipcRenderer.invoke("kit:pocket-copy", id),
    pocketRemove: (id: string) => ipcRenderer.invoke("kit:pocket-remove", id),
    plan: (request: string, items: unknown[]) => ipcRenderer.invoke("kit:plan", request, items),
    planToCalendar: (plan: unknown) => ipcRenderer.invoke("kit:plan-ics", plan),
    copy: (text: string) => ipcRenderer.invoke("kit:copy", text),
    copyImage: (dataUrl: string) => ipcRenderer.invoke("kit:copy-image", dataUrl),
    saveImage: (dataUrl: string, name: string) => ipcRenderer.invoke("kit:save-image", dataUrl, name),
    openCsv: (title: string, columns: string[], rows: unknown[][]) => ipcRenderer.invoke("kit:open-csv", title, columns, rows),
    classes: () => ipcRenderer.invoke("kit:classes"),
    saveClasses: (classes: unknown[], active: string | null) => ipcRenderer.invoke("kit:classes-save", classes, active),
    setActiveClass: (id: string | null) => ipcRenderer.invoke("kit:class-active", id),
    classFor: (text: string) => ipcRenderer.invoke("kit:class-for", text),
    taskClass: (q: unknown) => ipcRenderer.invoke("kit:task-class", q),
    fileCheck: (q: unknown) => ipcRenderer.invoke("kit:file-check", q),
    guide: (request: string, portal?: string) => ipcRenderer.invoke("kit:guide", request, portal ?? ""),
    guideToDocs: (noteId: string) => ipcRenderer.invoke("kit:guide-docs", noteId),
    // what Milo is doing while he makes a study set, and the questions that join a set that is open already
    onStudyProgress: (fn: (t: string, id: string) => void) => {
      const h = (_e: unknown, t: string, id: string) => fn(t, id);
      ipcRenderer.on("kit:study-progress", h);
      return () => ipcRenderer.removeListener("kit:study-progress", h);
    },
    onStudyMore: (fn: (m: unknown) => void) => {
      const h = (_e: unknown, m: unknown) => fn(m);
      ipcRenderer.on("kit:study-more", h);
      return () => ipcRenderer.removeListener("kit:study-more", h);
    },
    onGuideProgress: (fn: (t: string) => void) => {
      const h = (_e: unknown, t: string) => fn(t);
      ipcRenderer.on("kit:guide-progress", h);
      return () => ipcRenderer.removeListener("kit:guide-progress", h);
    },
    parseClasses: (text: string, useScreen: boolean) => ipcRenderer.invoke("kit:classes-parse", text, useScreen),
    studyFiles: (classId: string) => ipcRenderer.invoke("kit:study-files", classId),
    setStudyFiles: (classId: string, on: boolean) => ipcRenderer.invoke("kit:study-files-set", classId, on),
    studyIndex: (classId: string, portal: string) => ipcRenderer.invoke("kit:study-index", classId, portal),
    studyMap: (classId: string) => ipcRenderer.invoke("kit:study-map", classId),
    refreshStudyMap: (classId: string, portal: string) => ipcRenderer.invoke("kit:study-map-refresh", classId, portal),
    sayStudyMap: (classId: string, said: unknown) => ipcRenderer.invoke("kit:study-map-say", classId, said),
    addStudyFile: (classId: string) => ipcRenderer.invoke("kit:study-file-add", classId),
    removeStudyFile: (classId: string, key: string) => ipcRenderer.invoke("kit:study-file-remove", classId, key),
    studyPiece: (classId: string, pieceId: string) => ipcRenderer.invoke("kit:study-piece", classId, pieceId),
    studyToday: (portal: string, due?: unknown[]) => ipcRenderer.invoke("kit:study-today", portal, due),
    startStudyToday: (classId: string, size?: number) => ipcRenderer.invoke("kit:study-today-start", classId, size),
    studyTodayAt: (classId: string, id: string, at: number) => ipcRenderer.invoke("kit:study-today-start", classId, undefined, { id, at }),
    studyScore: (classId: string, exam: string, score: number | null) => ipcRenderer.invoke("kit:study-score", classId, exam, score),
    studyReady: (classId: string) => ipcRenderer.invoke("kit:study-ready", classId),
    studyLesson: (q: unknown) => ipcRenderer.invoke("kit:study-lesson", q),
    studyLessonResume: (classId: string | null) => ipcRenderer.invoke("kit:study-lesson-resume", classId),
    onStudyTodayMore: (fn: (m: unknown) => void) => {
      const h = (_e: unknown, m: unknown) => fn(m);
      ipcRenderer.on("kit:study-today-more", h);
      return () => ipcRenderer.removeListener("kit:study-today-more", h);
    },
    onStudyIndexProgress: (fn: (p: { classId: string; done: number; total: number }) => void) => {
      const h = (_e: unknown, p: { classId: string; done: number; total: number }) => fn(p);
      ipcRenderer.on("kit:study-index-progress", h);
      return () => ipcRenderer.removeListener("kit:study-index-progress", h);
    },
  },
  log: (src: string, ev: string, data: Record<string, unknown> = {}) => ipcRenderer.send("milo:log", src, ev, data),
  flag: (note?: string) => ipcRenderer.invoke("milo:log-flag", note ?? ""),
  openLogs: () => ipcRenderer.send("milo:open-logs"),
  fluxAvailable: () => ipcRenderer.invoke("milo:flux-available"),
  fluxOpen: () => ipcRenderer.invoke("milo:flux-open"),
  fluxAudio: (pcm: ArrayBuffer) => ipcRenderer.send("milo:flux-audio", pcm),
  fluxForce: () => ipcRenderer.send("milo:flux-force"),
  fluxClose: () => ipcRenderer.send("milo:flux-close"),
  onFlux: (fn: (e: unknown) => void) => {
    const l = (_e: unknown, ev: unknown) => fn(ev);
    ipcRenderer.on("milo:flux-event", l);
    return () => ipcRenderer.removeListener("milo:flux-event", l);
  },
  // debug mode only, and only a line said TO Milo (addressed); the main process decides, the words are never sent
  saveClip: (wav: ArrayBuffer, addressed: boolean) => ipcRenderer.send("milo:save-clip", wav, "", addressed),
  /** "Hey Milo" checked ON this Mac: "woke" | "no" | "unavailable". */
  wakePrepare: () => ipcRenderer.invoke("milo:wake-prepare"),
  wakeCheck: (wav: ArrayBuffer, cmds?: { lesson: boolean; waiting: boolean; single?: boolean; answering?: boolean; barged?: boolean; about?: string; answer?: { question: string; answer: string }; answerOnly?: boolean } | null) => ipcRenderer.invoke("milo:wake-check", wav, cmds ?? null),
  partDo: (a: { problem: string; topic: string; part: string; taught: string; mode?: "teach" | "help" | "do" }) => ipcRenderer.invoke("milo:part-do", a),
  /** One mic frame for the wake engine on this Mac (16 kHz float); answers a hit, if "Milo" just ended. */
  wakeFeed: (pcm: ArrayBuffer, at: number) => ipcRenderer.invoke("milo:wake-feed", pcm, at),
  wakeReset: () => ipcRenderer.send("milo:wake-reset"),
  /** The mic is open (or closed): for the menu bar. */
  micLive: (on: boolean) => ipcRenderer.send("milo:mic-live", on),
  /** Cmd+Shift+0 or the menu bar: mic off / back on. */
  onMicToggle: (fn: () => void) => {
    const l = () => fn();
    ipcRenderer.on("milo:mic-toggle", l);
    return () => ipcRenderer.removeListener("milo:mic-toggle", l);
  },
  /** Milo is quitting: close the mic now (and save a lecture's last piece), then call done(). */
  onShutdown: (fn: () => Promise<void> | void) => {
    const l = () => void Promise.resolve()
      .then(fn)
      .catch(() => {})
      .finally(() => ipcRenderer.send("milo:shutdown-done"));
    ipcRenderer.on("milo:shutdown", l);
    return () => ipcRenderer.removeListener("milo:shutdown", l);
  },
  /** Keep words out of the log for a while (a line that may not have been for Milo). */
  quietLog: (ms: number) => ipcRenderer.send("milo:log-quiet", ms),
  clipsInfo: () => ipcRenderer.invoke("milo:clips-info"),
  clipsDelete: () => ipcRenderer.invoke("milo:clips-delete"),
  macSay: (text: string) => ipcRenderer.invoke("milo:mac-say", text),
  bridgeStatus: () => ipcRenderer.invoke("milo:bridge-status"),
  screenAsk: (q: string) => ipcRenderer.invoke("milo:screen-ask", q),
  gameplan: (hint: string, brief?: { text: string; url: string; title: string }) => ipcRenderer.invoke("milo:gameplan", hint, brief),
  assignmentOpen: (q: { portal: string; title: string; course: string; show?: boolean }) => ipcRenderer.invoke("milo:assignment-open", q),
  chromeD2lState: (portal: string) => ipcRenderer.invoke("milo:chrome-d2l-state", portal),
  assignmentRoute: (q: { portal: string; title: string; course: string; show?: boolean; noSyllabus?: boolean; chosen?: "writing" | "problems" | "other" }) => ipcRenderer.invoke("milo:assignment-route", q),
  assignmentPending: () => ipcRenderer.invoke("milo:assignment-pending"),
  assignmentResume: () => ipcRenderer.invoke("milo:assignment-resume"),
  assignmentDiscard: () => ipcRenderer.invoke("milo:assignment-discard"),
  assignmentWrite: (name?: string, answers?: Record<string, string | string[]>) => ipcRenderer.invoke("milo:assignment-write", name, answers),
  syllabusPick: () => ipcRenderer.invoke("milo:syllabus-pick"),
  assignmentSolve: (portal: string) => ipcRenderer.invoke("milo:assignment-solve", portal),
  onFlag: (fn: () => void) => {
    const l = () => fn();
    ipcRenderer.on("milo:flag", l);
    return () => ipcRenderer.removeListener("milo:flag", l);
  },
  setClickable: (clickable: boolean) => ipcRenderer.send("milo:set-clickable", clickable),
  frogRect: (r: { x: number; y: number; width: number; height: number }, card?: { x: number; y: number; width: number; height: number } | null) => ipcRenderer.send("milo:frog-rect", r, card),
  ask: (history: unknown) => ipcRenderer.invoke("milo:ask", history),
  route: (text: string, ctx?: Record<string, unknown>) => ipcRenderer.invoke("milo:route", text, ctx ?? {}),
  convo: {
    resolve: (text: string, portal?: string, local?: boolean) => ipcRenderer.invoke("milo:convo-resolve", text, portal ?? "", !!local),
    note: (n: Record<string, unknown>) => ipcRenderer.send("milo:convo-note", n),
    draftGuard: (ask: string) => ipcRenderer.invoke("milo:discussion-guard", ask),
  },
  look: (mode: string, request: string, focus?: unknown, again?: unknown, opts?: unknown) => ipcRenderer.invoke("milo:look", mode, request, focus ?? null, again ?? null, opts ?? null),
  precapture: () => ipcRenderer.invoke("milo:precapture"),
  lookForget: () => ipcRenderer.send("milo:look-forget"),
  onLookProgress: (fn: (ev: Record<string, unknown>) => void) => {
    const h = (_e: unknown, ev: Record<string, unknown>) => fn(ev);
    ipcRenderer.on("milo:look-progress", h);
    return () => ipcRenderer.removeListener("milo:look-progress", h);
  },
  askStream: (id: string, history: unknown, remember?: boolean, page?: boolean) => ipcRenderer.invoke("milo:ask-stream", id, history, remember !== false, page === true),
  askUsed: (id: string) => ipcRenderer.send("milo:ask-used", id),
  askAbort: (id: string) => ipcRenderer.send("milo:ask-abort", id),
  lookPrepare: (request: string) => ipcRenderer.invoke("milo:look-prepare", request),
  lookPrepareDrop: () => ipcRenderer.send("milo:look-prepare-drop"),
  onAskChunk: (fn: (c: { id: string; text: string }) => void) => {
    const h = (_e: unknown, c: { id: string; text: string }) => fn(c);
    ipcRenderer.on("milo:ask-chunk", h);
    return () => ipcRenderer.removeListener("milo:ask-chunk", h);
  },
  regionCheck: (whose?: "tags") => ipcRenderer.invoke("milo:region-check", whose),
  regionRelocate: () => ipcRenderer.invoke("milo:region-relocate"),
  regionClear: () => ipcRenderer.send("milo:region-clear"),
  feedSource: () => ipcRenderer.invoke("milo:feed-source"),
  regionSet: (box: unknown, label: string, request: string) => ipcRenderer.invoke("milo:region-set", box, label, request),
  refine: (box: unknown, topic: string) => ipcRenderer.invoke("milo:refine", box, topic),
  check: (lesson: unknown, answer: string) => ipcRenderer.invoke("milo:check", lesson, answer),
  practice: (lesson: unknown) => ipcRenderer.invoke("milo:practice", lesson),
  stt: (audio: ArrayBuffer) => ipcRenderer.invoke("milo:stt", audio),
  micAccess: () => ipcRenderer.invoke("milo:mic-access"),
  tts: (text: string, urgent?: boolean, around?: { previous?: string; next?: string }) => ipcRenderer.invoke("milo:tts", text, !!urgent, around),
  account: () => ipcRenderer.invoke("milo:account"),
  accountSend: (email: string) => ipcRenderer.invoke("milo:account-send", email),
  accountVerify: (email: string, code: string) => ipcRenderer.invoke("milo:account-verify", email, code),
  accountSignOut: () => ipcRenderer.invoke("milo:account-signout"),
  memories: () => ipcRenderer.invoke("milo:memories"),
  remember: (fact: string) => ipcRenderer.invoke("milo:remember", fact),
  onAccountChange: (cb: () => void) => on("milo:account-changed", cb),
  focusStart: (minutes: number) => ipcRenderer.invoke("milo:focus-start", minutes),
  focusStop: () => ipcRenderer.invoke("milo:focus-stop"),
  focusAllow: (label: string) => ipcRenderer.invoke("milo:focus-allow", label),
  focusBack: () => ipcRenderer.invoke("milo:focus-back"),
  focusSave: (s: unknown) => ipcRenderer.invoke("milo:focus-save", s),
  onFocusState: (cb: (s: unknown) => void) => {
    const l = (_e: unknown, s: unknown) => cb(s);
    ipcRenderer.on("milo:focus-state", l);
    return () => ipcRenderer.removeListener("milo:focus-state", l);
  },
  forgetAll: () => ipcRenderer.invoke("milo:forget-all"),
  feedback: (message: string, kind?: string) => ipcRenderer.invoke("milo:feedback", message, kind),
  onOpenFeedback: (cb: () => void) => on("milo:open-feedback", cb),
  wrongReport: {
    consent: (yes?: boolean) => ipcRenderer.invoke("milo:wrong-consent", yes),
    send: (input: unknown) => ipcRenderer.invoke("milo:wrong-send", input),
    list: () => ipcRenderer.invoke("milo:wrong-list"),
    remove: (id: string) => ipcRenderer.invoke("milo:wrong-delete", id),
  },
  /** what Milo knows about one class (src/main/classMemory.ts) */
  classAbout: (id: string) => ipcRenderer.invoke("milo:class-about", id),
  /** Friends: a room two students share (src/main/friendsIpc.ts) */
  friends: (a: unknown) => ipcRenderer.invoke("milo:friends", a),
  /** Write Like Me (src/main/ownVoiceIpc.ts) */
  ownVoice: {
    ask: (a: unknown) => ipcRenderer.invoke("milo:own-voice", a),
    hear: (wav: ArrayBuffer) => ipcRenderer.invoke("milo:own-voice-hear", wav),
  },
  accountDelete: (words: string) => ipcRenderer.invoke("milo:account-delete", words),
  phone: (a: unknown) => ipcRenderer.invoke("milo:phone", a),
  onPhone: (cb: (a: unknown) => void) => {
    const l = (_e: unknown, a: unknown) => cb(a);
    ipcRenderer.on("milo:phone-do", l);
    return () => ipcRenderer.removeListener("milo:phone-do", l);
  },
  due: {
    do: (a: unknown) => ipcRenderer.invoke("milo:due", a),
    onChange: (cb: () => void) => on("milo:due-changed", cb),
  },
  work: {
    list: () => ipcRenderer.invoke("milo:work-list"),
    save: (w: unknown) => ipcRenderer.invoke("milo:work-save", w),
    remove: (id: string) => ipcRenderer.invoke("milo:work-remove", id),
    onChange: (cb: () => void) => on("milo:work", cb),
  },
  activity: {
    list: () => ipcRenderer.invoke("milo:activity-list"),
    undo: (id: string) => ipcRenderer.invoke("milo:activity-undo", id),
    undoLast: () => ipcRenderer.invoke("milo:activity-undo-last"),
    say: (since?: number) => ipcRenderer.invoke("milo:activity-say", since),
    onChange: (cb: () => void) => on("milo:activity", cb),
    onOpen: (cb: () => void) => on("milo:open-activity", cb),
  },
  reportError: (err: { name?: string; message?: string; stack?: string }) => ipcRenderer.send("milo:renderer-error", err),
  task: (task: string) => ipcRenderer.invoke("milo:task", task),
  stopTask: () => ipcRenderer.send("milo:task-stop"),
  handsAccess: () => ipcRenderer.invoke("milo:hands-access"),
  perms: () => ipcRenderer.invoke("milo:perms"),
  prefs: {
    get: () => ipcRenderer.invoke("milo:prefs-get"),
    set: (p: unknown) => ipcRenderer.invoke("milo:prefs-set", p),
    onChange: (cb: (p: unknown) => void) => {
      const h = (_e: unknown, p: unknown) => cb(p);
      ipcRenderer.on("milo:prefs", h);
      return () => ipcRenderer.removeListener("milo:prefs", h);
    },
  },
  googleDisconnect: () => ipcRenderer.invoke("milo:google-disconnect"),
  pause: {
    get: () => ipcRenderer.invoke("milo:pause-get"),
    set: (on: boolean, minutes?: number) => ipcRenderer.invoke("milo:pause-set", on, minutes),
    onChange: (cb: (s: { on: boolean; since: number | null; until: number | null }) => void) => {
      const h = (_e: unknown, s: { on: boolean; since: number | null; until: number | null }) => cb(s);
      ipcRenderer.on("milo:pause", h);
      return () => ipcRenderer.removeListener("milo:pause", h);
    },
  },
  profileGet: () => ipcRenderer.invoke("milo:profile-get"),
  profileSet: (patch: Record<string, string>) => ipcRenderer.invoke("milo:profile-set", patch),
  usage: () => ipcRenderer.invoke("milo:usage"),
  google: {
    status: () => ipcRenderer.invoke("milo:google-status"),
    connect: () => ipcRenderer.invoke("milo:google-connect"),
    calendar: (days: number, range: string) => ipcRenderer.invoke("milo:google-calendar", days, range),
    mail: () => ipcRenderer.invoke("milo:google-mail"),
    doc: (title: string, text?: string) => ipcRenderer.invoke("milo:google-doc", title, text),
    draft: (request: string) => ipcRenderer.invoke("milo:google-draft", request),
    send: (draftId: string) => ipcRenderer.invoke("milo:google-send", draftId),
    eventParse: (request: string) => ipcRenderer.invoke("milo:google-event-parse", request),
    eventAdd: (ev: unknown) => ipcRenderer.invoke("milo:google-event-add", ev),
  },
  forecast: (q: { course: string; letter: string; exam?: string; portal?: string; fresh?: boolean }) => ipcRenderer.invoke("milo:forecast", q),
  finalWeight: (course: string, weight: number) => ipcRenderer.invoke("milo:final-weight", course, weight),
  gradeScore: (q: { course: string; name: string; earned: number; possible?: number }) => ipcRenderer.invoke("milo:grade-score", q),
  gradeNow: (course: string, portal?: string) => ipcRenderer.invoke("milo:grade-now", course, portal),
  d2lDue: (portal: string, opts?: { quick?: boolean; brief?: boolean }) => ipcRenderer.invoke("milo:d2l-due", portal, opts ?? null),
  onD2lDueProgress: (fn: (t: string) => void) => {
    const h = (_e: unknown, t: string) => fn(t);
    ipcRenderer.on("milo:d2l-due-progress", h);
    return () => ipcRenderer.removeListener("milo:d2l-due-progress", h);
  },
  onD2lDueLater: (fn: (r: unknown) => void) => {
    const h = (_e: unknown, r: unknown) => fn(r);
    ipcRenderer.on("milo:d2l-due-later", h);
    return () => ipcRenderer.removeListener("milo:d2l-due-later", h);
  },
  d2lCourses: (portal: string) => ipcRenderer.invoke("milo:d2l-courses", portal),
  accountEnsure: () => ipcRenderer.invoke("milo:account-ensure"),
  d2lCheck: (portal: string) => ipcRenderer.invoke("milo:d2l-check", portal),
  classesSync: (portal: string) => ipcRenderer.invoke("milo:classes-sync", portal),
  suggest: (said: string) => ipcRenderer.invoke("milo:suggest", said),
  setContext: (c: { portal?: string; classes?: { name: string; grade: number | null }[]; testWord?: "ok" | "no" | "over" }) => ipcRenderer.send("milo:context-set", c),
  d2lOpenClass: (portal: string, course: string, page: string) => ipcRenderer.invoke("milo:d2l-open-class", portal, course, page),
  rules: {
    get: () => ipcRenderer.invoke("milo:rules-get"),
    set: (q: { classId: string; course: string; on: boolean; portal: string; fromScreen?: boolean }) => ipcRenderer.invoke("milo:rules-set", q),
    level: (classId: string, level: string) => ipcRenderer.invoke("milo:rules-level", classId, level),
    check: (act: string, said: string) => ipcRenderer.invoke("milo:rules-check", act, said),
  },
  preflight: () => ipcRenderer.invoke("milo:preflight"),
  onBack: (fn: (awayMs: number) => void) => {
    const l = (_e: unknown, ms: number) => fn(ms);
    ipcRenderer.on("milo:back", l);
    return () => ipcRenderer.removeListener("milo:back", l);
  },
  openDropped: (what: { path?: string; url?: string }) => ipcRenderer.invoke("milo:open-dropped", what),
  /** The real path of a file dropped on the frog (Electron 32+ hides File.path). */
  pathForFile: (f: File) => {
    try {
      return webUtils.getPathForFile(f);
    } catch {
      return "";
    }
  },
  week: {
    busy: () => ipcRenderer.invoke("milo:week-busy"),
    apply: (blocks: unknown[]) => ipcRenderer.invoke("milo:week-apply", blocks),
  },
  home: {
    open: () => ipcRenderer.invoke("milo:open-home"),
    route: (text: string) => ipcRenderer.send("milo:home-route", text),
    action: (a: unknown) => ipcRenderer.send("milo:home-action", a),
    talk: () => ipcRenderer.send("milo:home-talk"),
    grades: (portal: string, fresh?: boolean) => ipcRenderer.invoke("milo:home-grades", portal, !!fresh),
    onD2lState: (fn: (s: { ok: boolean }) => void) => {
      const l = (_e: unknown, s: { ok: boolean }) => fn(s);
      ipcRenderer.on("milo:d2l-state", l);
      return () => ipcRenderer.removeListener("milo:d2l-state", l);
    },
    onEcho: (fn: (e: { kind: string; payload: unknown }) => void) => {
      const l = (_e: unknown, ev: { kind: string; payload: unknown }) => fn(ev);
      ipcRenderer.on("milo:echo", l);
      return () => ipcRenderer.removeListener("milo:echo", l);
    },
    // (the frog's side)
    echo: (kind: string, payload: unknown) => ipcRenderer.send("milo:echo", kind, payload),
    onRouteText: (fn: (text: string) => void) => {
      const l = (_e: unknown, t: string) => fn(t);
      ipcRenderer.on("milo:route-text", l);
      return () => ipcRenderer.removeListener("milo:route-text", l);
    },
    onAction: (fn: (a: { kind: string; item: { title: string; course: string; due: string } }) => void) => {
      const l = (_e: unknown, a: { kind: string; item: { title: string; course: string; due: string } }) => fn(a);
      ipcRenderer.on("milo:home-action", l);
      return () => ipcRenderer.removeListener("milo:home-action", l);
    },
  },
  lecture: {
    start: (said: string, confirmed?: boolean) => ipcRenderer.invoke("milo:lecture-start", said, confirmed),
    allow: (classId: string | null, allowed: boolean) => ipcRenderer.invoke("milo:lecture-allow", classId, allowed),
    chunk: (id: string, n: number, wav: ArrayBuffer) => ipcRenderer.invoke("milo:lecture-chunk", id, n, wav),
    stop: () => ipcRenderer.invoke("milo:lecture-stop"),
    discard: () => ipcRenderer.invoke("milo:lecture-discard"),
    now: () => ipcRenderer.invoke("milo:lecture-now"),
    file: (lectureId: string, said: string) => ipcRenderer.invoke("milo:lecture-file", lectureId, said),
  },
  paper: (request: string, name?: string) => ipcRenderer.invoke("milo:paper", request, name),
  paperStop: () => ipcRenderer.invoke("milo:paper-stop"),
  paperEdit: (ask: string, docId?: string, portal?: string) => ipcRenderer.invoke("milo:paper-edit", ask, docId, portal),
  paperEditText: (ask: string, text: string, title?: string, portal?: string) => ipcRenderer.invoke("milo:paper-edit-text", ask, text, title, portal),
  paperEditFile: (file: string, ask: string, portal?: string) => ipcRenderer.invoke("milo:paper-edit-file", file, ask, portal),
  paperPreview: (id: string, rejected: number[]) => ipcRenderer.invoke("milo:paper-preview", id, rejected),
  paperApply: (id: string, rejected: number[]) => ipcRenderer.invoke("milo:paper-apply", id, rejected),
  paperExport: (id: string, rejected: number[], to: "google" | "word" | "copy") => ipcRenderer.invoke("milo:paper-export", id, rejected, to),
  onPaperRows: (cb: (p: { rows: unknown[]; n: number }) => void) => {
    const h = (_e: unknown, p: { rows: unknown[]; n: number }) => cb(p);
    ipcRenderer.on("milo:paper-rows", h);
    return () => ipcRenderer.removeListener("milo:paper-rows", h);
  },
  onPaperOpen: (cb: (p: { title: string; rows: unknown[]; source: string }) => void) => {
    const h = (_e: unknown, p: { title: string; rows: unknown[]; source: string }) => cb(p);
    ipcRenderer.on("milo:paper-open", h);
    return () => ipcRenderer.removeListener("milo:paper-open", h);
  },
  paperUndo: (docId: string, edits: unknown[]) => ipcRenderer.invoke("milo:paper-undo", docId, edits),
  paperCite: (ask: string) => ipcRenderer.invoke("milo:paper-cite", ask),
  citePage: (ask: string) => ipcRenderer.invoke("milo:cite-page", ask),
  discussionDraft: (q: unknown) => ipcRenderer.invoke("milo:discussion-draft", q),
  discussionClose: () => ipcRenderer.invoke("milo:discussion-close"),
  discussionPost: (q: unknown) => ipcRenderer.invoke("milo:discussion-post", q),
  readThis: (q: { path?: string; ask: string; portal?: string }) => ipcRenderer.invoke("milo:read-this", q),
  onWritingLive: (fn: (p: { stage: string; text: string; i?: number; n?: number }) => void) => {
    const h = (_e: unknown, p: { stage: string; text: string; i?: number; n?: number }) => fn(p);
    ipcRenderer.on("milo:writing-live", h);
    return () => ipcRenderer.removeListener("milo:writing-live", h);
  },
  onAssignProgress: (fn: (p: unknown) => void) => {
    const l = (_e: unknown, p: unknown) => fn(p);
    ipcRenderer.on("milo:assign-progress", l);
    return () => ipcRenderer.removeListener("milo:assign-progress", l);
  },
  onPaperProgress: (fn: (p: unknown) => void) => {
    const l = (_e: unknown, p: unknown) => fn(p);
    ipcRenderer.on("milo:paper-progress", l);
    return () => ipcRenderer.removeListener("milo:paper-progress", l);
  },
  d2lFeedUrl: (portal: string) => ipcRenderer.invoke("milo:d2l-feed-url", portal),
  d2lSubscribeUrl: (portal: string) => ipcRenderer.invoke("milo:d2l-subscribe-url", portal),
  d2lOpenChrome: (url: string) => ipcRenderer.invoke("milo:d2l-open-chrome", url),
  startupCheck: (portal?: string) => ipcRenderer.invoke("milo:startup-check", portal),
  checkup: (portal?: string) => ipcRenderer.invoke("milo:checkup", portal),
  areaSet: (box: { x: number; y: number; width: number; height: number } | null) => ipcRenderer.invoke("milo:area-set", box),
  onAreaFlash: (fn: (a: { box: { x: number; y: number; width: number; height: number }; label?: string }) => void) => {
    const h = (_e: unknown, a: { box: { x: number; y: number; width: number; height: number }; label?: string }) => fn(a);
    ipcRenderer.on("milo:area-flash", h);
    return () => ipcRenderer.removeListener("milo:area-flash", h);
  },
  onAreaCleared: (fn: () => void) => {
    const h = () => fn();
    ipcRenderer.on("milo:area-cleared", h);
    return () => ipcRenderer.removeListener("milo:area-cleared", h);
  },
  onTargetAsk: (fn: (a: { question: string; options: { label: string; box: { x: number; y: number; width: number; height: number } }[]; redo: string }) => void) => {
    const h = (_e: unknown, a: { question: string; options: { label: string; box: { x: number; y: number; width: number; height: number } }[]; redo: string }) => fn(a);
    ipcRenderer.on("milo:target-ask", h);
    return () => ipcRenderer.removeListener("milo:target-ask", h);
  },
  onPickArea: (fn: () => void) => {
    const h = () => fn();
    ipcRenderer.on("milo:pick-area", h);
    return () => ipcRenderer.removeListener("milo:pick-area", h);
  },
  checkupFix: (kind: string) => ipcRenderer.invoke("milo:checkup-fix", kind),
  syllabus: (course: string) => ipcRenderer.invoke("milo:syllabus", course),
  exam: (q: { course: string; kind?: string; extra?: string }) => ipcRenderer.invoke("milo:exam", q),
  classesAsk: (q: { ask: string; portal: string; fresh?: boolean }) => ipcRenderer.invoke("milo:classes-ask", q),
  quizPrep: (q: { portal: string; course?: string; quiz?: string }) => ipcRenderer.invoke("milo:quiz-prep", q),
  feedFetch: (url: string) => ipcRenderer.invoke("milo:feed-fetch", url),
  feedConnect: (url?: string) => ipcRenderer.invoke("milo:feed-connect", url),
  jobStart: (goal: string, opts?: { approved?: boolean }) => ipcRenderer.invoke("milo:job-start", goal, opts),
  jobResume: (approve?: boolean) => ipcRenderer.invoke("milo:job-resume", approve),
  jobStop: () => ipcRenderer.invoke("milo:job-stop"),
  jobLast: () => ipcRenderer.invoke("milo:job-last"),
  jobIs: (text: string) => ipcRenderer.invoke("milo:job-is", text),
  onJob: (cb: (job: unknown) => void) => {
    const l = (_e: unknown, j: unknown) => cb(j);
    ipcRenderer.on("milo:job", l);
    return () => ipcRenderer.removeListener("milo:job", l);
  },
  updateInstall: () => ipcRenderer.invoke("milo:update-install"),
  /** `refused`: it was ready but doesn't run on this Mac after all, and why. */
  onUpdateReady: (cb: (version: string, refused: string) => void) => {
    const l = (_e: unknown, v: string, refused?: string) => cb(String(v ?? ""), String(refused ?? ""));
    ipcRenderer.on("milo:update-ready", l);
    return () => ipcRenderer.removeListener("milo:update-ready", l);
  },
  syncExchange: (kind: string, rows: unknown) => ipcRenderer.invoke("milo:sync-exchange", kind, rows),
  onSyncNow: (cb: (changed: string[]) => void) => {
    const l = (_e: unknown, changed: string[]) => cb(Array.isArray(changed) ? changed : []);
    ipcRenderer.on("milo:sync-now", l);
    return () => ipcRenderer.removeListener("milo:sync-now", l);
  },
  permAsk: (kind: string) => ipcRenderer.invoke("milo:perm-ask", kind),
  relaunch: () => ipcRenderer.invoke("milo:relaunch"),
  onTaskStep: (cb: (step: unknown) => void) => {
    const l = (_e: unknown, step: unknown) => cb(step);
    ipcRenderer.on("milo:task-step", l);
    return () => ipcRenderer.removeListener("milo:task-step", l);
  },
  research: (q: string, history?: { q: string; a: string }[], how?: unknown) => ipcRenderer.invoke("milo:research", q, history ?? [], how),
  stopResearch: () => ipcRenderer.send("milo:research-stop"),
  openUrl: (url: string) => ipcRenderer.send("milo:open-url", url),
  onResearch: (cb: (ev: unknown) => void) => {
    const l = (_e: unknown, ev: unknown) => cb(ev);
    ipcRenderer.on("milo:research-event", l);
    return () => ipcRenderer.removeListener("milo:research-event", l);
  },
  sweepPlan: (skip: string[], extra?: string, name?: string, opts?: { run: string; show: boolean; whole?: "file" | number[] | true }) => ipcRenderer.invoke("milo:sweep-plan", skip, extra, name, opts),
  sweepStep: (to: "up" | "down" | "back" | "next", at?: unknown, area?: unknown) => ipcRenderer.invoke("milo:sweep-step", to, at, area),
  sweepRead: (look: number, extra?: string, name?: string) => ipcRenderer.invoke("milo:sweep-read", look, extra, name),
  sweepDrop: (look?: number, how?: "done" | "failed") => ipcRenderer.send("milo:sweep-drop", look, how),
  tagsSet: (boxes: unknown[]) => ipcRenderer.invoke("milo:region-set", boxes),
  scrollTop: () => ipcRenderer.invoke("milo:scroll-top"),
  sweepFill: (item: unknown, opts?: { next?: boolean }) => ipcRenderer.invoke("milo:sweep-fill", item, opts),
  studySection: (want: unknown, request: string, known: string[]) => ipcRenderer.invoke("milo:study-section", want, request, known),
  studyStop: () => ipcRenderer.invoke("milo:study-stop"),
  scrollPage: (area?: { x: number; y: number; width: number; height: number }, up?: boolean, once?: boolean) => ipcRenderer.invoke("milo:scroll-page", area, !!up, !!once),
  build: (req: string) => ipcRenderer.invoke("milo:build", req),
  stopBuild: () => ipcRenderer.send("milo:build-stop"),
  onBuild: (cb: (ev: unknown) => void) => {
    const l = (_e: unknown, ev: unknown) => cb(ev);
    ipcRenderer.on("milo:build-event", l);
    return () => ipcRenderer.removeListener("milo:build-event", l);
  },
  watchCheck: (force?: boolean) => ipcRenderer.invoke("milo:watch-check", !!force),
  watchReset: () => ipcRenderer.send("milo:watch-reset"),
  quiz: (focus: string) => ipcRenderer.invoke("milo:quiz", focus),
  brief: (dataUrl: string, pageText?: string) => ipcRenderer.invoke("milo:brief", dataUrl, pageText),
  copy: (text: string) => ipcRenderer.invoke("milo:copy", text),
  onSummon: (cb: () => void) => on("milo:summon", cb),
  onTeachScreen: (cb: () => void) => on("milo:teach-screen", cb),
  onTalk: (cb: () => void) => on("milo:talk", cb),
  setCharacter: (desc: string) => ipcRenderer.send("milo:set-character", desc),
  setName: (name: string) => ipcRenderer.send("milo:set-name", name),
  quit: () => ipcRenderer.send("milo:quit"),
});
