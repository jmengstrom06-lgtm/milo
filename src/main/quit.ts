// Quitting Milo always works, and fast: every way to quit (the menu bar's Quit, Cmd+Q, "Quit Milo" buttons,
// "Milo, quit", the Mac shutting down) ends here. The first request holds the quit once, runs the cleanup steps
// side by side (free the on-device voice, close the mic and the speech stream), each with its own time limit, then
// quits for real. Whatever hangs (a stream that never closes, a busy window, a stuck helper), the hard deadline
// force-exits: Milo is gone within ~3 seconds, every time. (Dec 3 2026: a student could not quit while listening.)

import { spawn } from "node:child_process";

export const QUIT_DEADLINE_MS = 3000; // the student pressed Quit: gone by then, no matter what
export const QUIT_STEP_MS = 2000; // each cleanup step gets this long; one that runs over is skipped
// After Milo's own code is done, the app's shutdown (windows, audio) can still stall where no timer of ours runs
// (seen on a slow CI Mac: 3.3s after will-quit; the cause found since is dropGraphics, below). A tiny separate process ends Milo if he's still there by then.
export const QUIT_WATCHDOG_MS = 4000;

export type QuitStep = [name: string, run: () => unknown];

export type QuitDeps = {
  /** Quit for real (app.quit). Called once, when the steps are done or timed out. */
  proceed: () => void;
  /** Last resort when even that doesn't finish: exit now (app.exit, through exitSafely). */
  force: () => void;
  /** Started with the quit: ends this process from outside after `ms` if it is still running. */
  watchdog?: (ms: number) => void;
  log: (ev: string, data: Record<string, unknown>) => void;
  deadlineMs?: number;
  stepMs?: number;
  now?: () => number;
};

export class Quitter {
  private state: "running" | "closing" | "done" = "running";
  private startedAt = 0;
  private hard: ReturnType<typeof setTimeout> | null = null;
  constructor(private d: QuitDeps) {}

  get closing() {
    return this.state !== "running";
  }

  /**
   * The app wants to quit (before-quit). Returns true when this quit must be held (the caller calls preventDefault):
   * the first request starts the cleanup and the deadline; a repeat while cleaning up is held too (the deadline
   * already runs); after the cleanup, the real quit goes through.
   */
  request(steps: QuitStep[]): boolean {
    if (this.state === "done") return false;
    if (this.state === "closing") return true;
    this.state = "closing";
    const now = this.d.now ?? Date.now;
    this.startedAt = now();
    const deadline = this.d.deadlineMs ?? QUIT_DEADLINE_MS;
    const stepMs = this.d.stepMs ?? QUIT_STEP_MS;
    this.d.log("quit_start", { steps: steps.map(([n]) => n) });
    try {
      this.d.watchdog?.(QUIT_WATCHDOG_MS);
    } catch {
      /* the in-process deadline below still runs */
    }
    this.hard = setTimeout(() => {
      this.d.log("quit_forced", { ms: now() - this.startedAt });
      try {
        this.d.force();
      } catch {
        /* nothing left to try */
      }
    }, deadline);
    const slow: string[] = [];
    const each = steps.map(([name, run]) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          slow.push(name);
          resolve();
        }, stepMs);
        let p: Promise<unknown>;
        try {
          p = Promise.resolve(run());
        } catch (e) {
          p = Promise.reject(e);
        }
        p.catch(() => {}).finally(() => {
          clearTimeout(t);
          resolve();
        });
      })
    );
    void Promise.all(each).then(() => {
      this.state = "done";
      this.d.log("quit_ready", { ms: now() - this.startedAt, ...(slow.length ? { slow } : {}) });
      this.d.proceed();
    });
    return true;
  }

  /** will-quit: the hard deadline stays armed until the process is really gone. */
  willQuit() {
    this.state = "done";
  }
}

/**
 * will-quit, last: nothing is drawn any more, so the graphics helper (Chromium's own GPU process) goes now. Taking
 * a window down makes the main thread wait, with no time limit, for everything still queued there. Right after the
 * first start on a Mac that is every shader being compiled: seconds on GitHub's Macs, where no timer of ours runs,
 * until the watchdog's kill -9 (Jan 1 2027). With the helper gone the wait ends at once and the app closes normally.
 * It holds nothing of the student's. Returns how many it ended.
 */
export function dropGraphics(helpers: () => { pid: number; type: string }[], kill: (pid: number) => void = (pid) => void process.kill(pid, "SIGKILL")): number {
  let n = 0;
  try {
    for (const h of helpers()) if (h.type === "GPU" && h.pid > 1) (kill(h.pid), n++);
  } catch {
    /* already gone: nothing to wait for */
  }
  return n;
}

/** The watchdog. $1 = pid, $2 = seconds, $3 = the process's start time (empty: read it now, while it's surely
 *  Milo), $4 = Milo's exact executable path. After the wait it kills only if that pid still has the same start
 *  time (a reused pid never matches) and is still that exact executable. Fixed tool paths only. */
export const WATCHDOG_SH = [
  's0=${3:-$(/bin/ps -o lstart= -p "$1" 2>/dev/null)}; s0=$(echo $s0); [ -n "$s0" ] || exit 0',
  '/bin/sleep "$2"',
  's1=$(/bin/ps -o lstart= -p "$1" 2>/dev/null); s1=$(echo $s1); [ "$s1" = "$s0" ] || exit 0',
  'c=$(/bin/ps -o comm= -p "$1" 2>/dev/null); b=${4##*/}; short=$(printf %.15s "$b")',
  'if [ "$c" = "$4" ] || [ "$c" = "$b" ] || [ "$c" = "$short" ]; then kill -9 "$1"; fi',
].join("; ");

/** A separate tiny process that ends Milo `ms` from now if he is somehow still running. No-op once he has exited. */
export function startQuitWatchdog(pid: number, ms: number, exe = process.execPath) {
  if (process.platform !== "darwin" && process.platform !== "linux") return;
  const child = spawn("/bin/sh", ["-c", WATCHDOG_SH, "milo-quit-watchdog", String(pid), (ms / 1000).toFixed(1), "", exe], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}
