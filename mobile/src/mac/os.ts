// Node's os. The name of this phone is made up once and kept in its Keychain, which no backup copies: two phones are never one
// device (studyStore.ts keeps one log for each).
import { randomUUID } from "./crypto";
import { disk } from "./disk";
import { secrets } from "./secrets";
export const homedir = () => "/data", tmpdir = () => "/data/tmp", platform = () => "ios", release = () => "", arch = () => "arm64";
let name = "";
export function hostname(): string {
  if (name) return name;
  const copy = "/data/.device"; // (only for when the Keychain can't be read just now: then this phone isn't another one)
  if (secrets.unread("device")) return disk.what(copy) === "file" ? disk.text(copy) : "iphone";
  name = secrets.get("device") ?? "";
  if (!name) secrets.set("device", (name = `iphone-${randomUUID()}`));
  if (disk.what("/data") && (disk.what(copy) !== "file" || disk.text(copy) !== name)) disk.write(copy, name);
  return name;
}
const os = { homedir, tmpdir, hostname, platform, release, arch };
export default os;
