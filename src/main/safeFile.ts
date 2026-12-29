// The one way Milo writes and reads his small files: a whole new file is put in the old one's place, so a full disk, a
// crash or a power cut never leaves half of one, and a file that can't be read is set aside, never written over.
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";

/** Write the whole file, or leave the old one as it was (then it throws). Private to this Mac user unless `mode` says else. */
export function writeSafe(file: string, data: string | Buffer, mode = 0o600): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  try {
    const fd = fs.openSync(tmp, "w", mode);
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd); // (on the disk before it takes the old one's place)
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (e) {
    try {
      fs.rmSync(tmp, { force: true }); // (a full disk gets its room back)
    } catch {
      /* the next write goes over it */
    }
    throw e;
  }
}

/** Not readable as what it should be: kept beside itself as "name.bad" (never over an older one). */
export function setAside(file: string): void {
  try {
    const bad = fs.existsSync(`${file}.bad`) ? `${file}.${Date.now().toString(36)}.bad` : `${file}.bad`;
    fs.renameSync(file, bad);
    bb("file", "set_aside", { name: path.basename(file) });
  } catch {
    /* it can't be moved either */
  }
}

/** A JSON file's contents. null: there is none, or it could not be read (then it has been set aside). `ok` says if what
 *  is in it has the right shape. */
export function readSafe<T>(where: string | (() => string), ok: (v: unknown) => boolean = (v) => v !== null && typeof v === "object"): T | null {
  let text: string, file = "";
  try {
    file = typeof where === "string" ? where : where();
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (code !== "ENOENT") bb("file", "read_failed", { name: path.basename(file), code });
    if (file && code !== "ENOENT") setAside(file);
    return null;
  }
  try {
    const v = JSON.parse(text) as unknown;
    if (ok(v)) return v as T;
  } catch {
    /* set aside below */
  }
  setAside(file);
  return null;
}
